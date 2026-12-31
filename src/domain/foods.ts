import {
  canonicalIngredientName,
  resolveIngredient,
  suggestIngredientIdentity,
} from '../recipes/identity';
import { parseIngredientLine } from '../recipes/parse';
import {
  addBatch,
  addProduct,
  compareNames,
  convertQuantity,
  daysBetween,
  daysUntil,
  formatQuantity,
  todayDate,
  updateProduct,
} from './inventory';
import { doubt, isAssumed, isContainer, useBy } from './stock';
import {
  STORAGE_LOCATIONS,
  isDateOnly,
  type Batch,
  type BatchLevel,
  type InventoryState,
  type Product,
  type StorageLocation,
} from './types';

/** Dated within this many days counts as "use soon". */
const SOON_DAYS = 3;

export interface Purchase {
  batch: Batch;
  product: Product;
}
/** Every purchase of one food, whatever its brand, spelling, or place. */
export interface Food {
  key: string;
  name: string;
  purchases: Purchase[];
}

function productKey(product: Product): string {
  return canonicalIngredientName(product.ingredientName ?? product.name);
}

export function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One entry per food. Products stay separate records: barcodes and brands live there. */
export function groupFoods(state: InventoryState): Food[] {
  const products = new Map(state.products.map((product) => [product.id, product]));
  const keys = new Set(state.products.map(productKey));
  const foods = new Map<string, Food>();
  for (const batch of state.batches) {
    const product = products.get(batch.productId);
    if (!product) continue;
    const key = resolveIngredient(productKey(product), keys);
    const food = foods.get(key) ?? { key, name: '', purchases: [] };
    food.purchases.push({ batch, product });
    foods.set(key, food);
  }
  for (const food of foods.values()) {
    const names = new Map(
      food.purchases.map(({ product }) => [product.name.trim().toLowerCase(), product.name.trim()]),
    );
    // “Eggs” rather than “Large eggs”, and the plain food when only brand names were entered.
    const plain = [...names.values()]
      .filter((name) => resolveIngredient(name, keys) === food.key)
      .sort((a, b) => a.length - b.length);
    food.name = names.size === 1 ? [...names.values()][0] : (plain[0] ?? sentenceCase(food.key));
    food.purchases.sort((a, b) => useOrder(a.batch, b.batch));
  }
  return [...foods.values()].sort((a, b) => compareNames(a.name, b.name));
}

/** The key a food name would have here, so "Eggs" finds the row called "Egg". */
export function foodKey(state: InventoryState, name: string): string {
  return resolveIngredient(name, new Set(state.products.map(productKey)));
}

export function findFood(state: InventoryState, name: string): Food | undefined {
  const key = foodKey(state, name);
  return groupFoods(state).find((food) => food.key === key);
}

/** Soonest date first, then undated by age. Food past its date goes last, not first. */
function useOrder(a: Batch, b: Batch, today = todayDate()): number {
  const rank = (batch: Batch) => (!batch.expiresOn ? 1 : batch.expiresOn < today ? 2 : 0);
  return (
    rank(a) - rank(b) ||
    (a.expiresOn ?? '').localeCompare(b.expiresOn ?? '') ||
    a.purchasedOn.localeCompare(b.purchasedOn) ||
    a.id.localeCompare(b.id)
  );
}

/** Counts as here without measuring: a staple, or a seasoning, oil or condiment. */
export function isStockedStaple({ batch, product }: Purchase): boolean {
  return isAssumed(batch, product);
}

export function isGone({ batch, product }: Purchase): boolean {
  if (product.isStaple && batch.stapleStatus) return batch.stapleStatus === 'empty';
  return batch.quantity === 0;
}

/** Adds what can be added. Mixed units are listed instead of guessed at. */
export function amountText(purchases: readonly Purchase[]): string {
  const here = purchases.filter((purchase) => !isGone(purchase));
  if (!here.length) return 'None left';
  if (here.some(isStockedStaple)) return 'Stocked';
  if (here.every(({ batch }) => batch.stapleStatus === 'low' || batch.level === 'low'))
    return 'Running low';
  const totals: { quantity: number; unit: string }[] = [];
  let unknown = false;
  for (const { batch } of here) {
    if (batch.quantity === null) {
      unknown = true;
      continue;
    }
    const total = totals.find(({ unit }) => canConvert(batch.unit, unit));
    if (total) total.quantity += convertQuantity(batch.quantity, batch.unit, total.unit);
    else totals.push({ quantity: batch.quantity, unit: batch.unit });
  }
  if (!totals.length) return 'Some';
  const text = [
    ...totals.map(({ quantity, unit }) => shortAmount(quantity, unit)),
    ...(unknown ? ['some'] : []),
  ].join(' + ');
  if (!here.some(({ batch }) => batch.level)) return text;
  return `${text}, ${here.every(({ batch }) => isContainer(batch.unit)) ? 'opened' : 'some used'}`;
}

/** “Garlic: 2” is two heads. Said plainly, so nobody takes it for two cloves. */
export function plainUnit(food: string, unit: string): string {
  return /\bgarlic$/.test(canonicalIngredientName(food)) && /^each$/i.test(unit.trim())
    ? 'heads'
    : unit;
}

export function shortAmount(quantity: number, unit: string): string {
  const rounded = Math.round(quantity * 100) / 100;
  return formatQuantity(rounded, /^(?:each|items?|counts?|ct)$/i.test(unit.trim()) ? '' : unit);
}

export function canConvert(from: string, to: string): boolean {
  try {
    convertQuantity(1, from, to);
    return true;
  } catch {
    return false;
  }
}

export interface UseBy {
  date: string;
  /** Worked out from the kind of food, not read from a package. */
  guess: boolean;
}

export function soonestDate(purchases: readonly Purchase[]): UseBy | null {
  return (
    purchases
      .filter((purchase) => !isGone(purchase))
      .flatMap(({ batch, product }) => useBy(batch, product) ?? [])
      .sort((a, b) => a.date.localeCompare(b.date))[0] ?? null
  );
}

/** A guess long past says nothing about today. By then the question is if it's still here. */
export function isSoon(use: UseBy | null): boolean {
  if (!use) return false;
  const days = daysUntil(use.date);
  return days <= SOON_DAYS && (!use.guess || days >= -SOON_DAYS);
}

export function soonText(use: UseBy): string {
  return use.guess ? 'Probably use soon' : dateText(use.date);
}

/** Food worth asking about, most doubtful first. Its last sighting is long past. */
export function doubtfulFoods(state: InventoryState, today = todayDate()): Food[] {
  const worst = (food: Food) =>
    Math.max(...food.purchases.map(({ batch, product }) => doubt(batch, product, today)));
  return groupFoods(state)
    .map((food) => ({
      ...food,
      purchases: food.purchases.filter(
        (purchase) =>
          !isGone(purchase) &&
          !purchase.batch.expiresOn &&
          doubt(purchase.batch, purchase.product, today) >= 1,
      ),
    }))
    .filter((food) => food.purchases.length)
    .map((food) => ({ food, worst: worst(food) }))
    .sort((a, b) => b.worst - a.worst)
    .map(({ food }) => food);
}

export function setPurchases(
  state: InventoryState,
  purchases: readonly Purchase[],
  patch: (batch: Batch, product: Product) => Partial<Batch>,
): InventoryState {
  const chosen = new Map(purchases.map(({ batch, product }) => [batch.id, product]));
  return {
    ...state,
    batches: state.batches.map((batch) => {
      const product = chosen.get(batch.id);
      return product ? { ...batch, ...patch(batch, product) } : batch;
    }),
  };
}

export type Level = 'full' | BatchLevel | 'out';

/** What one tap on Full, Some, Low or Out changes. */
export function levelPatch(level: Level, batch: Batch, product: Product): Partial<Batch> {
  const staple = (stapleStatus: Batch['stapleStatus']) =>
    product.isStaple ? { stapleStatus } : {};
  if (level === 'out') return { quantity: 0, level: undefined, ...staple('empty') };
  return {
    level: level === 'full' ? undefined : level,
    checkedOn: todayDate(),
    ...(batch.quantity === 0 ? { quantity: 1 } : {}),
    ...staple(level === 'low' ? 'low' : 'stocked'),
  };
}

export function levelOf(purchase: Purchase): Level {
  const { batch } = purchase;
  if (isGone(purchase)) return 'out';
  return batch.stapleStatus === 'low' ? 'low' : (batch.level ?? 'full');
}

/** Puts these purchases back as they were, leaving everything else alone. */
export function restorePurchases(
  state: InventoryState,
  purchases: readonly Purchase[],
): InventoryState {
  const before = new Map(purchases.map(({ batch }) => [batch.id, batch]));
  return { ...state, batches: state.batches.map((batch) => before.get(batch.id) ?? batch) };
}

export function dateText(date: string): string {
  const days = daysUntil(date);
  if (days < -1) return `${-days} days past date`;
  if (days === -1) return 'Past date yesterday';
  if (days === 0) return 'Use today';
  if (days === 1) return 'Use by tomorrow';
  if (days <= 6) return `Use in ${days} days`;
  return `Use by ${new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
    new Date(`${date}T12:00:00`),
  )}`;
}

const FREEZER = /\b(?:frozen|ice cream|popsicles?|ice pops?)\b/;
const FRIDGE =
  /\b(?:milk|yogurt|cheese|butter|cream|eggs?|chicken|beef|pork|turkey|bacon|ham|sausages?|steaks?|fish|salmon|shrimp|prawns?|cod|tilapia|tofu|tempeh|lettuce|spinach|kale|broccoli|carrots?|celery|cucumbers?|peppers?|zucchini|mushrooms?|berr(?:y|ies)|strawberr(?:y|ies)|blueberr(?:y|ies)|raspberr(?:y|ies)|grapes?|cilantro|parsley|juice|leftovers?|hummus|salsa|mayonnaise|ketchup|mustard|green onions?|cabbage|cauliflower)\b/;
const PANTRY =
  /\b(?:rice|pasta|spaghetti|macaroni|noodles?|flour|sugar|salt|oil|vinegar|beans?|lentils?|chickpeas?|canned|cans?|cereal|oats|oatmeal|granola|crackers?|cookies?|chips?|bread|tortillas?|bagels?|spices?|seasoning|cumin|paprika|cinnamon|oregano|honey|syrup|peanut butter|jam|coffee|tea|broth|stock|soup|tomato (?:paste|sauce)|soy sauce|baking|cornstarch|cocoa|vanilla|nuts?|almonds?|walnuts?|peanuts?|potato(?:es)?|onions?|garlic|bananas?|popcorn|water|powder|dried)\b/;

/** Where it was kept last time, else the usual place for it, else the last place used. */
export function guessLocation(
  state: InventoryState,
  name: string,
  fallback: StorageLocation = 'fridge',
): StorageLocation {
  const text = name.toLowerCase();
  if (FREEZER.test(text)) return 'freezer';
  const last = findFood(state, name)?.purchases.reduce((a, b) =>
    b.batch.purchasedOn >= a.batch.purchasedOn ? b : a,
  );
  if (last) return last.batch.location;
  if (PANTRY.test(text)) return 'pantry';
  if (FRIDGE.test(text)) return 'fridge';
  return fallback;
}

/** Something on its way into the kitchen, as shown on the Add page. */
export interface IncomingItem {
  id: string;
  name: string;
  quantity: string;
  unit: string;
  location: StorageLocation;
  expiresOn: string;
  brand?: string;
  barcode?: string;
  ingredientName?: string;
  packageQuantity?: Product['packageQuantity'];
  /** The shopping rows this purchase answers. */
  shoppingIds?: string[];
}

/** Packages the recipe parser has no word for, because recipes don't measure in them. */
const HELD =
  /^(\d+(?:\.\d+)?)\s+(bags?|jars?|box(?:es)?|tubs?|packs?|loa(?:f|ves))\s+(?:of\s+)?(\D.*)$/i;

/** "2 lb chicken, eggs" becomes two items. Commas inside numbers are left alone. */
export function parseItems(
  text: string,
): { name: string; quantity: number | null; unit: string }[] {
  return text
    .split(/\n|;|,(?!\d)/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const sized = line.match(/^(\d+(?:\.\d+)?)\s+(?:large|medium|small)\s+(.+)$/i);
      const held = line.match(HELD);
      if (held)
        return {
          name: sentenceCase(held[3].trim()),
          quantity: Number(held[1]),
          unit: held[2]
            .toLowerCase()
            .replace(/^loaves$/, 'loaf')
            .replace(/^(box|bag|jar|tub|pack)(?:e?s)$/, '$1'),
        };
      const parsed = parseIngredientLine(sized ? `${sized[1]} ${sized[2]}` : line);
      return {
        name: sentenceCase(parsed.name),
        quantity: parsed.quantity,
        unit: parsed.quantity === null ? 'each' : parsed.unit,
      };
    });
}

export function incomingItem(
  state: InventoryState,
  item: { name: string; quantity: number | null; unit: string },
  fallback?: StorageLocation,
): IncomingItem {
  return {
    id: crypto.randomUUID(),
    name: item.name,
    quantity: item.quantity === null ? '' : String(item.quantity),
    unit: item.unit || 'each',
    location: guessLocation(state, item.name, fallback),
    expiresOn: '',
  };
}

/** Null when it can be saved, otherwise what to fix. */
export function incomingProblem(item: IncomingItem): string | null {
  if (!item.name.trim()) return 'Give every item a name.';
  const quantity = item.quantity.trim() === '' ? null : Number(item.quantity);
  if (quantity !== null && (!Number.isFinite(quantity) || quantity <= 0))
    return `${item.name}: enter an amount above zero, or leave it blank.`;
  if (item.expiresOn && !isDateOnly(item.expiresOn)) return `${item.name}: check the date.`;
  return null;
}

/** Always a new purchase, so dates and amounts of older ones are never disturbed. */
export function addIncoming(
  state: InventoryState,
  items: readonly IncomingItem[],
  today = todayDate(),
): InventoryState {
  let next = state;
  for (const item of items) {
    const problem = incomingProblem(item);
    if (problem) throw new Error(problem);
    if (next.batches.some((batch) => batch.id === item.id)) continue;
    const name = item.name.trim();
    const brand = item.brand?.trim() ?? '';
    const existing =
      (item.barcode && next.products.find((product) => product.barcode === item.barcode)) ||
      next.products.find(
        (product) =>
          (!item.barcode || !product.barcode) &&
          product.name.trim().toLowerCase() === name.toLowerCase() &&
          (product.brand ?? '').toLowerCase() === brand.toLowerCase(),
      );
    const product: Product = existing
      ? { ...existing, name, ...(item.barcode ? { barcode: item.barcode } : {}) }
      : {
          id: `${item.id}:product`,
          name,
          isStaple: false,
          ingredientName: item.ingredientName ?? automaticIngredientName(name, brand),
          ...(brand ? { brand } : {}),
          ...(item.barcode ? { barcode: item.barcode } : {}),
          ...(item.packageQuantity ? { packageQuantity: item.packageQuantity } : {}),
        };
    next = existing ? updateProduct(next, existing.id, product) : addProduct(next, product);
    next = addBatch(next, {
      id: item.id,
      productId: product.id,
      location: item.location,
      quantity: item.quantity.trim() === '' ? null : Number(item.quantity),
      unit: item.unit.trim() || 'each',
      purchasedOn: today,
      expiresOn: item.expiresOn || null,
      ...(product.isStaple ? { stapleStatus: 'stocked' as const } : {}),
    });
    const bought = new Set(item.shoppingIds);
    if (bought.size)
      next = { ...next, shoppingList: next.shoppingList?.filter((row) => !bought.has(row.id)) };
  }
  return next;
}

/** A clear match or the food's own name. Never a guess from part of a name. */
export function automaticIngredientName(name: string, brand?: string): string {
  const identity = suggestIngredientIdentity(name, { brand });
  return identity.confidence === 'clear' ? identity.candidates[0] : name.trim();
}

export function inLocation(food: Food, location: StorageLocation): Purchase[] {
  return food.purchases.filter(({ batch }) => batch.location === location);
}

export const LOCATIONS = STORAGE_LOCATIONS;

export function boughtText(date: string): string {
  const days = daysBetween(date, todayDate());
  if (days <= 0) return 'Bought today';
  if (days === 1) return 'Bought yesterday';
  if (days < 60) return `Bought ${days} days ago`;
  return `Bought ${new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    ...(days > 300 ? { year: 'numeric' } : {}),
  }).format(new Date(`${date}T12:00:00`))}`;
}
