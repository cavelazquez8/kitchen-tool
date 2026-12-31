import {
  canConvert,
  groupFoods,
  isGone,
  isSoon,
  soonestDate,
  isStockedStaple,
  plainUnit,
  sentenceCase,
} from '../domain/foods';
import type { Food } from '../domain/foods';
import { convertQuantity, formatQuantity, todayDate } from '../domain/inventory';
import { doubt, useBy } from '../domain/stock';
import type { InventoryState } from '../domain/types';
import { canonicalIngredientName, canStandIn, KNOWN } from '../recipes/identity';
import { matchRecipe } from '../recipes/matching';
import { parseIngredientLine } from '../recipes/parse';
import { isRecipe, type Recipe, type RecipeIngredient } from '../recipes/types';
import { askAi, LocalAiError, type AiTurn } from './localAi';

export const UNITS = [
  'each',
  'g',
  'kg',
  'oz',
  'lb',
  'mL',
  'L',
  'fl oz',
  'qt',
  'gal',
  'tsp',
  'tbsp',
  'cup',
  'can',
  'package',
  'bottle',
  'clove',
  'slice',
  'pinch',
  'handful',
];
const RETRIES = 2;

/** Foods that can be cooked today: something is left, and it isn't past its date. */
export function usableFoods(inventory: InventoryState, today = todayDate()): Food[] {
  return groupFoods(inventory)
    .map((food) => ({
      ...food,
      purchases: food.purchases.filter(
        (purchase) =>
          !isGone(purchase) && !(purchase.batch.expiresOn && purchase.batch.expiresOn < today),
      ),
    }))
    .filter((food) => food.purchases.length);
}

/** A name that recipe matching will recognise as this food. */
function recipeName(food: Food): string {
  return canonicalIngredientName(food.name) === food.key ? food.name : sentenceCase(food.key);
}

export function foodLine(food: Food, name = food.name): string {
  const amounts = food.purchases.some(isStockedStaple)
    ? 'plenty'
    : food.purchases
        .map(({ batch }) =>
          batch.quantity === null
            ? 'some, amount unknown'
            : formatQuantity(
                Math.round(batch.quantity * 100) / 100,
                plainUnit(food.name, batch.unit),
              ) + (batch.level ? { some: ', opened', low: ', nearly gone' }[batch.level] : ''),
        )
        .join(' + ');
  const use = soonestDate(food.purchases);
  const soon = !use ? '' : !use.guess ? `, use by ${use.date}` : isSoon(use) ? ', use soon' : '';
  return `${name}: ${amounts}${soon}`;
}

const EXTRA_FOODS = ['oil', 'cheese', 'cream', 'broth', 'stock', 'scallion', 'chive', 'lemongrass'];
/** Kitchen words that contain a food's name but aren't that food. */
const NOT_FOOD =
  /\b(?:rice cookers?|cookie sheets?|tea towels?|coffee grinders?|potato mashers?|garlic press(?:es)?|(?:pasta|rice|egg) (?:pot|water|mixture)|oil-free|stock ?pots?|egg timers?|water)\b/g;
const CUTS = /^(?:breasts?|thighs?|wings?|legs?|drumsticks?|fillets?|cloves?|lea(?:f|ves)|chops?)$/;
const KINDS: Record<string, RegExp> = {
  pasta: /spaghetti|macaroni|penne|fettuccine|linguine|rigatoni|fusilli|lasagna|noodle|orzo/,
  cheese: /cheddar|mozzarella|parmesan|feta|gouda|swiss|ricotta|provolone|brie/,
  'green onion': /scallion|spring onion/,
  scallion: /green onion|spring onion/,
};

function covers(name: string, term: string): boolean {
  if (name === term) return true;
  if (KINDS[term]?.test(name)) return true;
  if (term === 'butter' && /peanut|almond|nut/.test(name)) return false;
  if (name.endsWith(` ${term}`)) return true;
  return name.startsWith(`${term} `) && CUTS.test(name.slice(term.length + 1));
}

/** Foods named in the title or steps that none of `allowed` accounts for. */
export function strayFoods(recipe: Recipe, allowed: readonly string[]): string[] {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const names = [
    ...new Set(
      allowed.flatMap((name) => [name.toLowerCase().trim(), canonicalIngredientName(name)]),
    ),
  ].filter(Boolean);
  let text = [recipe.title, ...recipe.steps].join('\n').toLowerCase().replace(/[’']/g, '');
  text = text.replace(NOT_FOOD, ' _ ');
  const found: string[] = [];
  const terms = [...new Set([...KNOWN, ...EXTRA_FOODS, ...names])].sort(
    (a, b) => b.length - a.length,
  );
  // Longest first, blanking out each match, so "rice vinegar" is never also "rice".
  for (const term of terms) {
    const pattern = new RegExp(`\\b${escape(term).replace(/y$/, '(?:y|ies)')}(?:e?s)?\\b`, 'g');
    if (!pattern.test(text)) continue;
    text = text.replace(pattern, ' _ ');
    if (term !== 'water' && !names.some((name) => covers(name, term) || canStandIn(term, name)))
      found.push(term);
  }
  return found;
}

export interface RecipeCheck {
  /** Needed but not here. */
  missing: string[];
  /** Here, but not enough. */
  short: string[];
  /** Here, but in an amount that can't be compared. */
  unsure: string[];
}

/** Compare a recipe with the kitchen by code, wording included. The model has no say. */
export function checkRecipe(
  recipe: Recipe,
  inventory: InventoryState,
  servings?: number,
): RecipeCheck {
  const { ingredients } = matchRecipe(
    recipe,
    inventory,
    servings === undefined ? {} : { servings },
  );
  const named = (status: string) =>
    ingredients
      .filter((item) => item.status === status)
      .map((item) => item.ingredient.name)
      .filter((name) => canonicalIngredientName(name) !== 'water');
  const allowed = [
    ...recipe.ingredients.map((item) => item.name),
    ...usableFoods(inventory).flatMap((food) => [
      food.key,
      ...food.purchases.map(({ product }) => product.name),
    ]),
  ];
  return {
    missing: [...named('missing'), ...strayFoods(recipe, allowed)],
    short: named('short'),
    unsure: ingredients
      .filter(
        (item) =>
          item.status === 'check' &&
          // “Salt, to taste” needs no comparing when there is salt.
          (item.required !== null || item.food === undefined),
      )
      .map((item) => item.ingredient.name),
  };
}

/** What keeps a recipe from being cookable exactly as written, in words for the model. */
function complaints(recipe: Recipe, inventory: InventoryState): string[] {
  const { missing, short } = checkRecipe(recipe, inventory);
  const listed = recipe.ingredients.map((item) => item.name);
  const unlisted = strayFoods(recipe, listed).filter((name) => !missing.includes(name));
  return [
    ...missing.map((name) => `${name} isn’t in my kitchen`),
    ...short.map((name) => `there isn’t enough ${name}`),
    ...unlisted.map((name) => `the steps use ${name}, but the ingredients don’t list it`),
  ];
}

function mergeRepeats(ingredients: RecipeIngredient[]): RecipeIngredient[] {
  const merged: RecipeIngredient[] = [];
  for (const item of ingredients) {
    const same = merged.find(({ name }) => name === item.name);
    if (!same) merged.push({ ...item });
    else if (same.quantity === null) Object.assign(same, item);
    else if (item.quantity !== null && canConvert(item.unit, same.unit))
      same.quantity += convertQuantity(item.quantity, item.unit, same.unit);
    else if (item.quantity !== null) merged.push({ ...item });
  }
  return merged;
}

export function recipeRequest(wish: string, inventory: InventoryState) {
  const all = usableFoods(inventory);
  // Months-old yogurt nobody has confirmed is probably not there, and shouldn't be dinner.
  const sure = all.filter((food) =>
    food.purchases.some(
      ({ batch, product }) =>
        batch.expiresOn || !useBy(batch, product) || doubt(batch, product) < 2,
    ),
  );
  const foods = sure.length ? sure : all;
  if (!foods.length)
    throw new LocalAiError('Add some food to your kitchen first, so there’s something to cook.');
  const tools = inventory.tools.map((tool) => tool.name).join(', ');
  const text = [
    wish.trim() || 'Write me a recipe for tonight.',
    [
      'Use only the foods below, and don’t mention any other food, not even salt, pepper or oil.',
      'Water is fine. Stay within the amounts.',
      'Pick only foods that go well together: a few done well beats using everything.',
      'List each food once, with the amount for all servings.',
      'Keep the steps short, with heat, time and what to look for.',
    ].join(' '),
    `My food:\n${foods.map((food) => `- ${foodLine(food, recipeName(food))}`).join('\n')}`,
    ...(tools ? [`My tools: ${tools}`] : []),
  ].join('\n\n');
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'servings', 'minutes', 'ingredients', 'steps'],
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 80 },
      servings: { type: 'integer', minimum: 1, maximum: 20 },
      minutes: { type: 'integer', minimum: 1, maximum: 1440 },
      ingredients: {
        type: 'array',
        minItems: 1,
        maxItems: 14,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['food', 'amount', 'unit'],
          properties: {
            food: { enum: foods.map(recipeName) },
            amount: { type: 'number', exclusiveMinimum: 0 },
            unit: { enum: UNITS },
          },
        },
      },
      steps: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'string', minLength: 1 } },
    },
  };
  return { text, schema };
}

function readRecipe(answer: string): Recipe {
  let value: {
    title?: string;
    servings?: number;
    minutes?: number;
    ingredients?: { food: string; amount: number; unit: string }[];
    steps?: string[];
  };
  try {
    value = JSON.parse(answer);
  } catch {
    throw new LocalAiError('Your AI didn’t finish that recipe. Try again.');
  }
  const recipe = {
    id: crypto.randomUUID(),
    title: value.title?.trim(),
    servings: value.servings,
    totalMinutes: value.minutes,
    ingredients: mergeRepeats(
      (value.ingredients ?? []).map((item) => ({
        name: item.food,
        quantity: item.amount,
        unit: item.unit,
      })),
    ),
    steps: (value.steps ?? [])
      .map((step) => step.trim().replace(/^\d+[.)]\s*/, ''))
      .filter(Boolean),
    source: { type: 'ai', name: 'Your AI' },
  };
  if (!isRecipe(recipe)) throw new LocalAiError('Your AI didn’t finish that recipe. Try again.');
  return recipe;
}

/**
 * Write a recipe from the kitchen alone. The format only allows foods that are here;
 * code then checks amounts and wording, and sends it back at most twice.
 */
export async function writeRecipe(
  address: string,
  request: { text: string; schema: object },
  inventory: InventoryState,
  { signal, onSent }: { signal?: AbortSignal; onSent?: (text: string) => void } = {},
): Promise<Recipe> {
  const messages: AiTurn[] = [{ role: 'user', content: request.text }];
  let best: { recipe: Recipe; problems: number } | null = null;
  const sent = [request.text];
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    onSent?.(sent.join('\n\n'));
    let answer: string;
    try {
      answer = await askAi(address, messages, { signal, schema: request.schema });
    } catch (error) {
      if (best) return best.recipe;
      throw error;
    }
    if (signal?.aborted) throw new LocalAiError('Stopped.');
    const recipe = readRecipe(answer);
    const problems = complaints(recipe, inventory);
    if (!best || problems.length < best.problems) best = { recipe, problems: problems.length };
    if (!problems.length) break;
    const correction = `Fix this and give me the whole recipe again: ${problems.join('; ')}.`;
    messages.push({ role: 'assistant', content: answer }, { role: 'user', content: correction });
    sent.push(correction);
  }
  return best!.recipe;
}

/** A recipe written as ordinary chat text: a list of foods, then numbered steps. */
export function recipeFromText(text: string, title: string): Recipe | null {
  const lines = text.split('\n').map((line) => line.trim().replace(/\*\*/g, ''));
  const steps = lines.flatMap((line) => line.match(/^\d+[.)]\s+(.+)$/)?.[1] ?? []);
  const firstStep = lines.findIndex((line) => /^\d+[.)]\s+/.test(line));
  const foods = lines
    .slice(0, firstStep === -1 ? 0 : firstStep)
    .flatMap((line) => line.match(/^[-*•]\s+(.+)$/)?.[1] ?? []);
  if (steps.length < 2 || foods.length < 2) return null;
  const heading = lines.find((line) => /^#{1,3}\s+/.test(line))?.replace(/^#+\s+/, '');
  const recipe = {
    id: crypto.randomUUID(),
    title: (heading && !/^ingredients|^steps/i.test(heading) ? heading : title).slice(0, 80),
    servings: null,
    ingredients: foods.map(parseIngredientLine),
    steps,
    source: { type: 'ai' as const, name: 'Your AI' },
  };
  return isRecipe(recipe) ? recipe : null;
}
