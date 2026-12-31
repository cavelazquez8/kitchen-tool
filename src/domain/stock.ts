import { canonicalIngredientName } from '../recipes/identity';
import { convertQuantity, daysBetween, todayDate } from './inventory';
import type { Batch, Product, StorageLocation } from './types';

/**
 * Seasonings, oils and condiments. Nobody weighs what is left of these, so they count as
 * here until someone says they are low or out.
 */
const BASIC =
  /(?:\b(?:salt|pepper flakes?|(?:black|white|cayenne|lemon) pepper|paprika|cumin|cinnamon|nutmeg|turmeric|cardamom|oregano|thyme|rosemary|bay leaf|curry powder|chili powder|garlic powder|onion powder|ginger powder|five spice|garam masala|(?:sesame|coriander|mustard|chia|poppy) seed|sesame seeds|furikake.*|.*seasoning(?:,.*)?|vanilla extract|baking (?:soda|powder)|cornstarch|yeast|ketchup|mustard|mayonnaise|honey|miso|gochujang|gochugaru|dressing|ponzu.*|worcestershire)|\b(?:oil|vinegar|miso)|\b(?:soy|fish|oyster|hot|chili|hoisin|teriyaki|sriracha|worcestershire|steak|bbq) sauce|\b(?:hot pepper|chili|doubanjiang) paste)$/;
/** “Tuna in oil” and “sea salt crackers” aren't seasonings. */
const NOT_BASIC =
  /\b(?:in|with|and|chips?|crisps?|crackers?|popcorn|pretzels?|nuts?|almonds?|cashews?|peanuts?|ramen|noodles?|chicken|salad|flavou?red)\b(?!.*\b(?:oil|vinegar|seasoning)$)|(?:\b(?:in|with|and)\b|&).*\boil$/;
const basics = new Map<string, boolean>();

export function isBasic(food: string): boolean {
  let known = basics.get(food);
  if (known === undefined) {
    const name = canonicalIngredientName(food);
    basics.set(food, (known = BASIC.test(name) && !NOT_BASIC.test(name)));
  }
  return known;
}

/** Sold as a thing whose contents nobody measures. */
export function isContainer(unit: string): boolean {
  return /^(?:packages?|packs?|bags?|box(?:es)?|bottles?|jars?|cartons?|cans?|tubs?|loa(?:f|ves)|bunch(?:es)?)$/i.test(
    unit.trim(),
  );
}

/** Here without counting: said to be stocked, or a basic that isn't low. */
export function isAssumed(batch: Batch, product: Product): boolean {
  if (product.isStaple && (batch.stapleStatus ?? 'stocked') === 'stocked') return true;
  if (product.isStaple || batch.quantity === 0 || batch.level === 'low') return false;
  return isBasic(product.ingredientName ?? product.name);
}

/** Days food usually keeps its quality after buying, raw or opened. Rough, and shown as such. */
const FRIDGE_DAYS: [RegExp, number][] = [
  [/\b(?:cooked|leftovers?|rotisserie)\b/, 4],
  [/\b(?:ground (?:beef|pork|turkey|chicken)|shrimp|prawn|salmon|cod|tilapia|fish)\b/, 2],
  [/\b(?:bacon|ham|deli)\b/, 7],
  [/\bsausage/, 5],
  [/\b(?:chicken|turkey|beef|pork|steak)\b/, 3],
  [/\b(?:kimchi|pickle|butter|parmesan|sauce|paste|dressing|vinegar|jam)\b/, 90],
  [/\begg\b/, 35],
  [/\b(?:yogurt|sour cream|hummus)\b/, 14],
  [/\bcream cheese\b/, 28],
  [/\b(?:milk|cream|tofu|mushroom|tomato)\b/, 8],
  [/\bcheese\b/, 28],
  [/\b(?:spinach|lettuce|kale|herb|cilantro|parsley|basil|strawberry|raspberry|blueberry)\b/, 6],
  [/\b(?:cabbage|carrot|lemon|lime|apple|orange)\b/, 35],
  [/\b(?:celery|grape|kiwi)s?\b/, 18],
  [/\b(?:green onion|broccoli|cauliflower|pepper|cucumber|zucchini|green bean)\b/, 9],
  [/\b(?:bread|tortilla|bagel)\b/, 14],
];
const PANTRY_DAYS: [RegExp, number][] = [
  [/\b(?:banana|avocado|tomato|peach|bread|bagel)\b(?! crumb)/, 6],
  [/\btortilla/, 10],
  [/\b(?:sweet potato|potato)$/, 30],
  [/\bonion$/, 45],
  [/^garlic$/, 60],
];

/** Sealed or dried: the fresh food's time says nothing about these. */
const KEEPS =
  /\b(?:canned|dried|jerky|chips?|crisps?|powder|soup|broth|stock|mix|crumbs?|crackers?|ramen|noodles?)\b/;

/** Null when it keeps for months, so there is nothing useful to say. */
export function keepsDays(food: string, location: StorageLocation): number | null {
  if (location === 'freezer' || isBasic(food)) return null;
  const name = canonicalIngredientName(food);
  if (location === 'pantry' && KEEPS.test(name)) return null;
  const table = location === 'fridge' ? FRIDGE_DAYS : PANTRY_DAYS;
  return table.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}

function addDays(date: string, days: number): string {
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

function nameOf(product: Product): string {
  // "Rotisserie chicken" and "cooked rice" keep like cooked food, whatever they count as.
  return /\b(?:cooked|leftovers?|rotisserie)\b/i.test(product.name)
    ? product.name
    : (product.ingredientName ?? product.name);
}

/** The date on the package, else a guess from the kind of food and when it was bought. */
export function useBy(batch: Batch, product: Product): { date: string; guess: boolean } | null {
  if (batch.expiresOn) return { date: batch.expiresOn, guess: false };
  const days = keepsDays(nameOf(product), batch.location);
  return days === null ? null : { date: addDays(batch.purchasedOn, days), guess: true };
}

/** Days before it is worth asking whether something is still there. */
function askAfter(batch: Batch, product: Product): number | null {
  if (isAssumed(batch, product)) return null;
  const keeps = keepsDays(nameOf(product), batch.location);
  if (keeps !== null) return Math.max(7, keeps);
  return batch.location === 'fridge' ? 21 : 60;
}

/**
 * Barcode records often give one serving where the package size belongs: 30 g of salsa.
 * Anything that small is counted as a package instead.
 */
export function believableSize(
  size: Product['packageQuantity'],
): Product['packageQuantity'] | undefined {
  if (!size) return undefined;
  for (const base of ['g', 'mL']) {
    try {
      return convertQuantity(size.quantity, size.unit, base) < 150 ? undefined : size;
    } catch {
      // Not this kind of measure.
    }
  }
  return size;
}

/** How overdue the question is, as a multiple of its usual wait. Below 1 there is no question. */
export function doubt(batch: Batch, product: Product, today = todayDate()): number {
  const wait = askAfter(batch, product);
  const seen =
    batch.checkedOn && batch.checkedOn > batch.purchasedOn ? batch.checkedOn : batch.purchasedOn;
  return wait === null ? 0 : daysBetween(seen, today) / wait;
}
