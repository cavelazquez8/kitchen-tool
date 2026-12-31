import { canonicalIngredientName } from '../recipes/identity';
import { matchRecipe } from '../recipes/matching';
import type { Recipe } from '../recipes/types';
import { approximate } from './approximate';
import { canConvert, findFood, isGone, isStockedStaple, type Purchase } from './foods';
import { convertQuantity, todayDate } from './inventory';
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

/** The amount in a unit this food was bought in: exact, else by usual weight, else by share. */
function wantedAmount(
  use: FoodUse,
  key: string,
  known: readonly Purchase[],
): { amount: number; unit: string; about?: boolean } | null {
  const { amount, unit, share } = use;
  if (amount !== null && known.some(({ batch }) => canConvert(unit, batch.unit)))
    return { amount, unit };
  if (amount !== null)
    for (const { batch } of known) {
      const about = approximate(key, amount, unit, batch.unit);
      if (about !== null) return { amount: about, unit: batch.unit, about: true };
    }
  // Shares only make sense of one total, and "all of it" has its own flag.
  const first = known[0].batch;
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
    if (!known.length) {
      notes.push(`${food.name}: the amount you had wasn’t recorded, so it still shows as some.`);
      continue;
    }
    if (!wanted) {
      notes.push(`${food.name}: couldn’t tell how much was used. Check what’s left.`);
      continue;
    }
    let remaining = wanted.amount;
    for (const { batch, product } of known) {
      if (remaining <= 1e-6) break;
      if (!canConvert(wanted.unit, batch.unit)) continue;
      const taken = round(
        Math.min(batch.quantity!, convertQuantity(remaining, wanted.unit, batch.unit)),
      );
      if (taken <= 0) continue;
      const left = round(batch.quantity! - taken);
      next = setBatch(next, batch.id, { quantity: left });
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
    if (remaining > 1e-3 * wanted.amount)
      notes.push(`${food.name}: you used more than was recorded, so it’s now at zero.`);
  }
  return { state: next, changes, notes };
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
    if (change.amount === null) {
      if (batch.quantity === 0) patch.quantity = null;
    } else if (batch.quantity !== null && canConvert(change.unit, batch.unit)) {
      patch.quantity = round(
        batch.quantity + convertQuantity(change.amount, change.unit, batch.unit),
      );
    }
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
    .ingredients.filter(({ ingredient }) => findFood(inventory, ingredient.name))
    .map(({ ingredient, required }) => ({
      food: canonicalIngredientName(ingredient.name),
      amount: required,
      unit: ingredient.unit,
    }));
}
