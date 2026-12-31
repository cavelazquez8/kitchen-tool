import { approximate } from '../domain/approximate';
import { convertQuantity } from '../domain/inventory';
import type { Batch, InventoryState } from '../domain/types';
import type { Recipe, RecipeIngredient, RecipeSelection } from './types';

import { canonicalIngredientName, relatedIngredientNames, resolveIngredient } from './identity';

export { canonicalIngredientName } from './identity';

function converted(amount: number, from: string, to: string): number | null {
  try {
    return convertQuantity(amount, from, to);
  } catch {
    return null;
  }
}
function localDate(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
function round(amount: number): number {
  return Math.round(amount * 1e9) / 1e9;
}
/** An estimate counts as enough only with this much to spare. */
const ROUGH_MARGIN = 1.25;

export interface MatchOptions {
  today?: string;
  excludeExpired?: boolean;
  selectedProductIds?: readonly string[];
  prioritizeExpiration?: boolean;
}
export interface IngredientMatch {
  ingredient: RecipeIngredient;
  status: 'available' | 'missing' | 'short' | 'check';
  required: number | null;
  available: number | null;
  shortage: number | null;
  reason?: string;
  recipeIds: string[];
}
export interface RecipeMatch {
  recipe: Recipe;
  status: 'ready' | 'almost' | 'check';
  ingredients: IngredientMatch[];
  missingCount: number;
  uncertainCount: number;
  matchedCount: number;
  /** Distinct exact ingredient identities in usable stock, irrespective of amount. */
  onHandCount: number;
  useSoonCount: number;
  warnings: string[];
}
interface Demand {
  ingredient: RecipeIngredient;
  recipeIds: string[];
}
interface InventoryIndex {
  byIngredient: Map<string, Batch[]>;
  resolve: (name: string) => string;
  stapleProductIds: Set<string>;
  today: string;
}

/** Resolve product names once per library ranking, rather than for every recipe line. */
function indexInventory(inventory: InventoryState, options: MatchOptions): InventoryIndex {
  const selected = options.selectedProductIds ? new Set(options.selectedProductIds) : null;
  const products = new Map(
    inventory.products
      .filter((product) => !selected || selected.has(product.id))
      .map((product) => [product.id, product]),
  );
  const keys = new Set(
    [...products.values()].map((product) =>
      canonicalIngredientName(product.ingredientName ?? product.name),
    ),
  );
  const resolve = (name: string) => resolveIngredient(name, keys);
  const byIngredient = new Map<string, Batch[]>();
  const stapleProductIds = new Set<string>();
  for (const batch of inventory.batches) {
    const product = products.get(batch.productId);
    if (!product) continue;
    if (product.isStaple) stapleProductIds.add(product.id);
    const key = resolve(product.ingredientName ?? product.name);
    const batches = byIngredient.get(key) ?? [];
    batches.push(batch);
    byIngredient.set(key, batches);
  }
  return { byIngredient, resolve, stapleProductIds, today: options.today ?? localDate() };
}

function demandsFor(
  selections: readonly RecipeSelection[],
  resolve: (name: string) => string,
): {
  demands: Demand[];
  warnings: string[];
} {
  const demands: Demand[] = [];
  const warnings: string[] = [];
  for (const { recipe, servings } of selections) {
    const validTarget = servings !== undefined && Number.isFinite(servings) && servings > 0;
    const scale = validTarget && recipe.servings !== null ? servings! / recipe.servings : 1;
    if (servings !== undefined && !validTarget)
      warnings.push(`${recipe.title}: enter a serving count greater than zero.`);
    if (validTarget && recipe.servings === null)
      warnings.push(
        `${recipe.title}: serving yield is unknown; quantities are for the original recipe. Set its yield before scaling.`,
      );
    for (const raw of recipe.ingredients) {
      if (raw.optional || raw.quantity === 0) continue;
      const cannotScale =
        (validTarget && recipe.servings === null) || (servings !== undefined && !validTarget);
      const ingredient = {
        ...raw,
        quantity: raw.quantity === null || cannotScale ? null : round(raw.quantity * scale),
      };
      // By the food in the kitchen, so “bun” and “buns” never count the same ones twice.
      const key = resolve(raw.name);
      const existing = demands.find(
        (demand) =>
          resolve(demand.ingredient.name) === key &&
          (demand.ingredient.unit === ingredient.unit ||
            converted(1, ingredient.unit, demand.ingredient.unit) !== null),
      );
      if (existing) {
        if (existing.ingredient.quantity === null || ingredient.quantity === null)
          existing.ingredient.quantity = null;
        else
          existing.ingredient.quantity = round(
            existing.ingredient.quantity +
              converted(ingredient.quantity, ingredient.unit, existing.ingredient.unit)!,
          );
        if (!existing.recipeIds.includes(recipe.id)) existing.recipeIds.push(recipe.id);
      } else demands.push({ ingredient, recipeIds: [recipe.id] });
    }
  }
  return { demands, warnings };
}

function eligibleBatches(
  index: InventoryIndex,
  name: string,
  options: MatchOptions,
): { batches: Batch[]; expired: boolean } {
  let expired = false;
  const batches = (index.byIngredient.get(name) ?? []).filter((batch) => {
    const assumedStocked =
      index.stapleProductIds.has(batch.productId) &&
      (batch.stapleStatus ?? 'stocked') === 'stocked';
    if (batch.stapleStatus === 'empty' || (batch.quantity === 0 && !assumedStocked)) return false;
    if (batch.expiresOn && batch.expiresOn < index.today && options.excludeExpired !== false) {
      expired = true;
      return false;
    }
    return true;
  });
  return { batches, expired };
}
function compareDemand(
  demand: Demand,
  demands: readonly Demand[],
  index: InventoryIndex,
  options: MatchOptions,
): IngredientMatch {
  const { ingredient, recipeIds } = demand;
  const food = index.resolve(ingredient.name);
  const { batches, expired } = eligibleBatches(index, food, options);
  const base = { ingredient, recipeIds, required: ingredient.quantity };
  if (batches.length === 0) {
    const related = relatedIngredientNames(ingredient.name).filter(
      (name) => eligibleBatches(index, name, options).batches.length > 0,
    );
    if (related.length > 0)
      return {
        ...base,
        status: 'check',
        available: null,
        shortage: null,
        reason: `You have ${related.join(', ')}; confirm it can supply ${ingredient.name}. Quantities have not been compared.`,
      };
    return {
      ...base,
      status: 'missing',
      available: 0,
      shortage: ingredient.quantity,
      ...(expired ? { reason: 'Only past-date stock is recorded. Check it before using.' } : {}),
    };
  }
  const stockedStaple = batches.some(
    (batch) =>
      index.stapleProductIds.has(batch.productId) &&
      (batch.stapleStatus ?? 'stocked') === 'stocked',
  );
  if (stockedStaple)
    return {
      ...base,
      status: 'available',
      available: null,
      shortage: 0,
      reason: 'Assumed stocked until you mark this staple low or empty.',
    };
  let available = 0;
  let unknown = false;
  /** Cups against pounds, by usual weight. Too rough to call anything short. */
  let roughly = 0;
  for (const batch of batches) {
    const value =
      batch.quantity === null ? null : converted(batch.quantity, batch.unit, ingredient.unit);
    if (value === null) {
      unknown = true;
      if (batch.quantity !== null)
        roughly += approximate(ingredient.name, batch.quantity, batch.unit, ingredient.unit) ?? 0;
    } else available += value;
  }
  available = round(available);
  if (ingredient.quantity === null)
    return {
      ...base,
      status: 'check',
      available: unknown ? null : available,
      shortage: null,
      reason: 'The recipe does not specify a precise amount.',
    };
  if (available + 1e-9 >= ingredient.quantity)
    return { ...base, status: 'available', available, shortage: 0 };
  // The same food also wanted in other units could be counted twice, so nothing is assumed then.
  const onlyNeed = !demands.some(
    (other) => other !== demand && index.resolve(other.ingredient.name) === food,
  );
  if (onlyNeed && available + roughly >= ingredient.quantity * ROUGH_MARGIN)
    return { ...base, status: 'available', available: null, shortage: 0 };
  if (unknown)
    return {
      ...base,
      status: 'check',
      available: available > 0 ? available : null,
      shortage: null,
      reason: 'Check the recorded amount or package size; units cannot be safely compared.',
    };
  return {
    ...base,
    status: 'short',
    available,
    shortage: round(Math.max(0, ingredient.quantity - available)),
  };
}

export function matchRecipe(
  recipe: Recipe,
  inventory: InventoryState,
  options: MatchOptions & { servings?: number } = {},
): RecipeMatch {
  return matchIndexedRecipe(recipe, indexInventory(inventory, options), options);
}

function matchIndexedRecipe(
  recipe: Recipe,
  index: InventoryIndex,
  options: MatchOptions & { servings?: number },
): RecipeMatch {
  const { demands, warnings } = demandsFor([{ recipe, servings: options.servings }], index.resolve);
  const ingredients = demands.map((demand) => compareDemand(demand, demands, index, options));
  const missingCount = ingredients.filter(
    (item) => item.status === 'missing' || item.status === 'short',
  ).length;
  const uncertainCount =
    ingredients.filter((item) => item.status === 'check').length + (warnings.length > 0 ? 1 : 0);
  const matchedCount = ingredients.filter(
    (item) => item.status === 'available' || item.status === 'check',
  ).length;
  const onHandCount = new Set(
    demands
      .filter(
        (demand) =>
          eligibleBatches(index, index.resolve(demand.ingredient.name), options).batches.length > 0,
      )
      .map((demand) => canonicalIngredientName(demand.ingredient.name)),
  ).size;
  const today = index.today;
  const cutoff = new Date(`${today}T12:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() + 3);
  const soon = cutoff.toISOString().slice(0, 10);
  const useSoonCount = demands.filter((demand) =>
    eligibleBatches(index, index.resolve(demand.ingredient.name), options).batches.some(
      (batch) => batch.expiresOn && batch.expiresOn >= today && batch.expiresOn <= soon,
    ),
  ).length;
  return {
    recipe,
    ingredients,
    missingCount,
    uncertainCount,
    matchedCount,
    onHandCount,
    useSoonCount,
    warnings,
    status: missingCount > 0 ? 'almost' : uncertainCount > 0 ? 'check' : 'ready',
  };
}

export function rankRecipes(
  recipes: readonly Recipe[],
  inventory: InventoryState,
  options: MatchOptions = {},
): RecipeMatch[] {
  const index = indexInventory(inventory, options);
  return recipes
    .map((recipe) => matchIndexedRecipe(recipe, index, options))
    .sort((a, b) => {
      const tier = { ready: 0, check: 1, almost: 2 };
      return (
        tier[a.status] - tier[b.status] ||
        a.missingCount - b.missingCount ||
        b.matchedCount - a.matchedCount ||
        (options.prioritizeExpiration ? b.useSoonCount - a.useSoonCount : 0) ||
        a.uncertainCount - b.uncertainCount ||
        a.recipe.title.localeCompare(b.recipe.title)
      );
    });
}

export interface ShoppingRequirement {
  id: string;
  name: string;
  quantity: number | null;
  unit: string;
  required: number | null;
  available: number | null;
  status: 'missing' | 'check';
  recipeIds: string[];
  reason?: string;
}
export interface ShoppingListResult {
  items: ShoppingRequirement[];
  warnings: string[];
}

/** Aggregate all meals first, then subtract each compatible inventory supply once. */
export function buildShoppingList(
  selections: readonly RecipeSelection[],
  inventory: InventoryState,
  options: MatchOptions = {},
): ShoppingListResult {
  const index = indexInventory(inventory, options);
  const { demands, warnings } = demandsFor(selections, index.resolve);
  const items: ShoppingRequirement[] = [];
  for (const demand of demands) {
    const match = compareDemand(demand, demands, index, options);
    if (match.status === 'available') continue;
    items.push({
      id: `${canonicalIngredientName(demand.ingredient.name)}:${demand.ingredient.unit}`,
      name: demand.ingredient.name,
      quantity: match.shortage,
      unit: demand.ingredient.unit,
      required: match.required,
      available: match.available,
      status: match.status === 'check' || match.shortage === null ? 'check' : 'missing',
      recipeIds: demand.recipeIds,
      ...(match.reason ? { reason: match.reason } : {}),
    });
  }
  return { items, warnings };
}
