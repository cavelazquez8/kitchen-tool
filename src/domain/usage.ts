import { cookedRatio, matchRecipe } from '../recipes/matching';
import type { Recipe } from '../recipes/types';
import { approximate } from './approximate';
import {
  canConvert,
  findFood,
  isGone,
  isStockedStaple,
  levelOf,
  levelPatch,
  type Level,
  type Purchase,
} from './foods';
import { convertQuantity, todayDate } from './inventory';
import { isContainer } from './stock';
import type { Batch, CookingReceipt, InventoryState, StockChange } from './types';

/** What was used of one food, in the words of whoever cooked. */
export interface FoodUse {
  food: string;
  amount: number | null;
  unit: string;
  /** The part of what's there that was used, 0 to 1, for when `unit` can't be compared. */
  share?: number;
  finished?: boolean;
}

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function setBatch(state: InventoryState, id: string, patch: Partial<Batch>): InventoryState {
  return {
    ...state,
    batches: state.batches.map((batch) => (batch.id === id ? { ...batch, ...patch } : batch)),
  };
}

/** Two cans from three packages are counted. Part of one can't be, so that one is opened. */
function wholeOnes({ amount, unit }: FoodUse, known: readonly Purchase[]) {
  if (amount === null || !isContainer(unit) || !Number.isInteger(amount)) return null;
  const same = known.find(({ batch }) => canConvert(unit, batch.unit));
  if (same) return { amount, unit: same.batch.unit };
  // “2 cans” came out of the cans, not out of the bag of the same food beside them.
  const word = unit.trim().toLowerCase().replace(/s$/, '');
  const products = new Set(known.map(({ product }) => product.id));
  const from =
    products.size === 1
      ? known[0]
      : known.find(({ product }) =>
          product.name
            .toLowerCase()
            .split(/\W+/)
            .some((part) => part.startsWith(word)),
        );
  return from ? { amount, unit: from.batch.unit, only: from.product.id } : null;
}

/** One line per purchase, even when two lines of a recipe used the same one. */
function mergeChanges(changes: readonly StockChange[]): StockChange[] {
  const merged = new Map<string, StockChange>();
  for (const change of changes) {
    const first = merged.get(change.batchId);
    merged.set(
      change.batchId,
      first
        ? {
            ...change,
            ...first,
            amount:
              first.amount === null || change.amount === null
                ? null
                : round(first.amount + change.amount),
            left: change.left,
            ...(first.about || change.about ? { about: true } : {}),
          }
        : change,
    );
  }
  return [...merged.values()];
}

/** The amount in a unit this food was bought in: exact, else by usual weight, else by share. */
function wantedAmount(
  use: FoodUse,
  key: string,
  known: readonly Purchase[],
): { amount: number; unit: string; about?: boolean; only?: string } | null {
  const { amount, unit, share } = use;
  if (
    amount !== null &&
    !isContainer(unit) &&
    known.some(({ batch }) => canConvert(unit, batch.unit))
  )
    return { amount, unit };
  if (amount !== null)
    for (const { batch } of known) {
      const about = approximate(key, amount, unit, batch.unit);
      if (about !== null) return { amount: about, unit: batch.unit, about: true };
    }
  const first = known[0].batch;
  if (isContainer(first.unit)) return wholeOnes(use, known);
  // Shares only make sense of one total, and "all of it" has its own flag.
  if (!share || share >= 0.95 || !known.every(({ batch }) => canConvert(batch.unit, first.unit)))
    return null;
  const total = known.reduce(
    (sum, { batch }) => sum + convertQuantity(batch.quantity!, batch.unit, first.unit),
    0,
  );
  return { amount: total * share, unit: first.unit, about: true };
}

/**
 * Take food out of the kitchen: soonest date first, food past its date last. It never
 * goes below zero and never turns an unknown amount into a number. Whatever could not
 * be done exactly is said in a note.
 */
export function applyUsage(
  state: InventoryState,
  uses: readonly FoodUse[],
): { state: InventoryState; changes: StockChange[]; notes: string[] } {
  let next = state;
  const changes: StockChange[] = [];
  const notes: string[] = [];
  for (const use of uses) {
    const food = findFood(next, use.food);
    const purchases = food?.purchases.filter((purchase) => !isGone(purchase)) ?? [];
    if (!food || !purchases.length) {
      notes.push(`${food?.name ?? use.food}: none was recorded, so nothing changed.`);
      continue;
    }
    if (use.finished) {
      for (const { batch, product } of purchases) {
        const staple = product.isStaple ? (batch.stapleStatus ?? 'stocked') : undefined;
        next = setBatch(next, batch.id, {
          quantity: 0,
          ...(staple ? { stapleStatus: 'empty' as const } : {}),
        });
        changes.push({
          batchId: batch.id,
          name: product.name,
          amount: batch.quantity,
          unit: batch.unit,
          left: 0,
          ...(staple ? { staple } : {}),
        });
      }
      continue;
    }
    // Staples stay stocked until the cook says one ran out.
    if (purchases.some(isStockedStaple)) continue;
    if (use.amount !== null && use.amount <= 0) continue;
    const known = purchases.filter(({ batch }) => batch.quantity !== null);
    const wanted = known.length ? wantedAmount(use, food.key, known) : null;
    if (!wanted) {
      // Used, but not in a way that can be measured. It is open now, and the receipt asks.
      const { batch, product } = purchases[0];
      next = setBatch(next, batch.id, { level: batch.level ?? 'some', checkedOn: todayDate() });
      changes.push({
        batchId: batch.id,
        name: product.name,
        amount: 0,
        unit: batch.unit,
        left: batch.quantity,
        opened: batch.level ?? 'full',
        ...(product.isStaple ? { staple: batch.stapleStatus ?? 'stocked' } : {}),
      });
      continue;
    }
    let remaining = wanted.amount;
    for (const { batch, product } of known) {
      if (remaining <= 1e-6) break;
      if (!canConvert(wanted.unit, batch.unit)) continue;
      if (wanted.only && wanted.only !== product.id) continue;
      const taken = round(
        Math.min(batch.quantity!, convertQuantity(remaining, wanted.unit, batch.unit)),
      );
      if (taken <= 0) continue;
      const left = round(batch.quantity! - taken);
      next = setBatch(next, batch.id, { quantity: left, checkedOn: todayDate() });
      changes.push({
        batchId: batch.id,
        name: product.name,
        amount: taken,
        unit: batch.unit,
        left,
        ...(wanted.about ? { about: true } : {}),
      });
      remaining -= convertQuantity(taken, batch.unit, wanted.unit);
    }
    if (!wanted.only && remaining > 1e-3 * wanted.amount)
      notes.push(`${food.name}: you used more than was recorded, so it’s now at zero.`);
  }
  return { state: next, changes: mergeChanges(changes), notes };
}

/**
 * End a session and change the kitchen in one step. The session must still be open, so
 * a double tap, a second tab, or a reload can never take the same food twice.
 */
/** Ends a session. What was said in it has been dealt with, whether or not it was used. */
export function closeSession(state: InventoryState): InventoryState {
  const closed = { ...state, countedThrough: state.chatHistory?.at(-1)?.id ?? '' };
  delete closed.cooking;
  return closed;
}

/** After an undone update: the same session again, to enter by hand. */
export function reopenSession(state: InventoryState): InventoryState {
  const { session, undone } = state.lastCook ?? {};
  if (!session || !undone || state.cooking) return state;
  return { ...state, cooking: { ...session, id: crypto.randomUUID() } };
}

export function finishCooking(
  state: InventoryState,
  sessionId: string,
  uses: readonly FoodUse[],
  title?: string,
): InventoryState {
  const session = state.cooking;
  if (session?.id !== sessionId) throw new Error('This cooking session was already finished.');
  const { state: next, changes, notes } = applyUsage(state, uses);
  const receipt: CookingReceipt = {
    sessionId,
    title: title?.trim() || session.title,
    date: todayDate(),
    changes,
    notes,
    session,
  };
  const finished = { ...closeSession(next), lastCook: receipt };
  if (session.recipe)
    finished.shopFor = finished.shopFor?.filter((item) => item.recipe.id !== session.recipe!.id);
  if (!finished.shopFor) delete finished.shopFor;
  return finished;
}

/** Give back what was taken, on top of any edits made since. */
export function undoCooking(state: InventoryState, sessionId: string): InventoryState {
  const receipt = state.lastCook;
  if (receipt?.sessionId !== sessionId || receipt.undone) return state;
  let next = state;
  for (const change of receipt.changes) {
    const batch = next.batches.find((item) => item.id === change.batchId);
    if (!batch) continue;
    const patch: Partial<Batch> = {};
    let quantity = batch.quantity;
    if (change.opened) {
      patch.level = change.opened === 'full' ? undefined : change.opened;
      if (change.staple) patch.stapleStatus = change.staple;
      // Answered “Out” on the receipt since.
      const oneOut = isContainer(batch.unit) && quantity === (change.left ?? 0) - 1;
      if (quantity === 0 || oneOut) quantity = change.left;
    }
    if (change.amount === null) {
      if (batch.quantity === 0) quantity = null;
    } else if (quantity !== null && canConvert(change.unit, batch.unit)) {
      quantity = round(quantity + convertQuantity(change.amount, change.unit, batch.unit));
    }
    patch.quantity = quantity;
    if (change.staple && batch.stapleStatus === 'empty') patch.stapleStatus = change.staple;
    next = setBatch(next, batch.id, patch);
  }
  return { ...next, lastCook: { ...receipt, undone: true } };
}

/** The recipe as written, for when nothing was said about what was really used. */
export function recipeUses(
  recipe: Recipe,
  inventory: InventoryState,
  servings?: number,
): FoodUse[] {
  return matchRecipe(recipe, inventory, servings === undefined ? {} : { servings })
    .ingredients.filter(({ food }) => food !== undefined)
    .map(({ ingredient, required, food }) => ({
      food: food!,
      amount: required === null ? null : required / cookedRatio(ingredient.name, food!),
      unit: ingredient.unit,
    }));
}

/** The receipt's answer about something opened. “Out” means the open one, not its spares. */
export function answerOpened(
  state: InventoryState,
  change: StockChange,
  level: Exclude<Level, 'full'>,
): InventoryState {
  const batch = state.batches.find((item) => item.id === change.batchId);
  const product = state.products.find((item) => item.id === batch?.productId);
  if (!batch || !product) return state;
  const spares = isContainer(batch.unit) && (change.left ?? 0) > 1;
  return setBatch(
    state,
    batch.id,
    level === 'out' && spares
      ? { quantity: change.left! - 1, level: undefined }
      : { ...levelPatch(level, batch, product), quantity: level === 'out' ? 0 : change.left },
  );
}

export function openedLevel(state: InventoryState, change: StockChange): Level | null {
  const batch = state.batches.find((item) => item.id === change.batchId);
  const product = state.products.find((item) => item.id === batch?.productId);
  if (!batch || !product) return null;
  if (batch.quantity !== null && change.left !== null && batch.quantity < change.left) return 'out';
  return levelOf({ batch, product });
}
