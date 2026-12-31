import { canonicalIngredientName } from '../recipes/identity';
import { convertQuantity } from './inventory';

/** Typical kitchen weights in grams, per US cup and per piece. Results are always "about". */
const WEIGHTS: [food: RegExp, cup: number | null, each: number | null][] = [
  [/\brice$/, 190, null],
  [/\b(?:oats|oatmeal|granola)$/, 90, null],
  [/\bflour$/, 125, null],
  [/\b(?:powdered|icing) sugar$/, 120, null],
  [/\bsugar$/, 200, null],
  [/\bcocoa powder$/, 85, null],
  [/\b(?:cornstarch|corn starch)$/, 125, null],
  [/\b(?:lentil|quinoa|couscous|chickpea|bean)$/, 180, null],
  [/\b(?:pasta|macaroni|penne|rigatoni|fusilli|noodle)$/, 100, null],
  [/\b(?:breadcrumb|cereal)$/, 60, null],
  [/\b(?:honey|molasses|maple syrup)$/, 330, null],
  [/\bpeanut butter$/, 250, null],
  [/\bbutter$/, 227, null],
  [/\b(?:yogurt|sour cream|cottage cheese|mayonnaise)$/, 240, null],
  [/\b(?:cream cheese|ricotta|ricotta cheese)$/, 240, null],
  [/\bcheese$/, 113, null],
  [/\b(?:milk|water|broth|stock|juice|cream|vinegar|sauce)$/, 240, null],
  [/\boil$/, 218, null],
  [/\bsalt$/, 270, null],
  [/\bgreen onion$/, 60, 15],
  [/\bonion$/, 150, 150],
  [/\b(?:pea|corn)$/, 140, null],
  [/\bspinach$/, 30, null],
  [/\bkale$/, 65, null],
  [/\bmushroom$/, 80, 18],
  [/\bbell pepper$/, 150, 150],
  [/\bcarrot$/, 125, 60],
  [/\bcelery$/, 100, 40],
  [/\btomato$/, 180, 120],
  [/\bsweet potato$/, 135, 200],
  [/\bpotato$/, 150, 170],
  [/\bbroccoli$/, 90, 350],
  [/\bzucchini$/, 120, 200],
  [/\bbanana$/, 150, 120],
  [/\b(?:strawberry|blueberry|raspberry)$/, 145, null],
  [/^egg$/, null, 50],
  [/\bgarlic$/, 136, 40],
  [/\bchicken breast$/, 140, 225],
  [/\bchicken thigh$/, 140, 115],
  [/\b(?:almond|walnut|peanut|cashew|pecan)$/, 130, null],
];
const CLOVES_PER_HEAD = 10;

function convert(amount: number, from: string, to: string): number | null {
  try {
    return convertQuantity(amount, from, to);
  } catch {
    return null;
  }
}

function toGrams(amount: number, unit: string, cup: number | null, each: number | null) {
  const mass = convert(amount, unit, 'g');
  if (mass !== null) return mass;
  const cups = convert(amount, unit, 'cup');
  if (cups !== null) return cup === null ? null : cups * cup;
  const pieces = convert(amount, unit, 'each');
  return pieces === null || each === null ? null : pieces * each;
}

/** "2 cups of rice" in pounds, for foods whose usual weight is known. Otherwise null. */
export function approximate(food: string, amount: number, from: string, to: string): number | null {
  const name = canonicalIngredientName(food);
  const weight = WEIGHTS.find(([pattern]) => pattern.test(name));
  if (!weight) return null;
  const [, cup, each] = weight;
  if (/\bgarlic$/.test(name)) {
    if (/^cloves?$/i.test(from.trim()))
      return approximate(food, amount / CLOVES_PER_HEAD, 'each', to);
    if (/^cloves?$/i.test(to.trim())) {
      const heads = approximate(food, amount, from, 'each');
      return heads === null ? null : heads * CLOVES_PER_HEAD;
    }
    if (/^(?:each|heads?|bulbs?)$/i.test(from) && /^(?:each|heads?|bulbs?)$/i.test(to))
      return amount;
  }
  const grams = toGrams(amount, from, cup, each);
  const one = toGrams(1, to, cup, each);
  return grams === null || one === null ? null : grams / one;
}
