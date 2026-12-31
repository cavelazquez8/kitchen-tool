import { buildShoppingList } from '../recipes/matching';
import type { Recipe } from '../recipes/types';
import { foodKey, groupFoods, canConvert, incomingItem, levelOf, type IncomingItem } from './foods';
import { convertQuantity } from './inventory';
import type { InventoryState, ShoppingItem, StorageLocation } from './types';

/** Rows worked out from recipes. Anything else on the list was put there by hand. */
const FROM_RECIPE = 'for:';

type NewItem = { name: string; quantity: number | null; unit: string };

/** Adding a food that is already on the list raises its amount instead of repeating it. */
export function addToList(state: InventoryState, items: readonly NewItem[]): InventoryState {
  const list = [...(state.shoppingList ?? [])];
  for (const item of items) {
    const key = foodKey(state, item.name);
    const at = list.findIndex((row) => !row.checked && foodKey(state, row.name) === key);
    const row = list[at];
    if (row && item.quantity === null) continue;
    if (row && row.quantity === null) {
      list[at] = { ...row, quantity: item.quantity, unit: item.unit, status: 'missing' };
    } else if (row && row.quantity !== null && canConvert(item.unit, row.unit)) {
      const more = convertQuantity(item.quantity!, item.unit, row.unit);
      list[at] = { ...row, quantity: Math.round((row.quantity + more) * 1000) / 1000 };
    } else {
      list.push({
        id: crypto.randomUUID(),
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
        checked: false,
        status: item.quantity === null ? 'check' : 'missing',
      });
    }
  }
  return { ...state, shoppingList: list };
}

/** Work out all chosen recipes together, so two of them never count the same food. */
function forRecipes(state: InventoryState): InventoryState {
  const kept = (state.shoppingList ?? []).filter(
    (row) => row.checked || !row.id.startsWith(FROM_RECIPE),
  );
  const { items } = buildShoppingList(state.shopFor ?? [], state);
  const needed: ShoppingItem[] = [];
  for (const item of items) {
    // Already on the list by hand, or already in the basket.
    const key = foodKey(state, item.name);
    if (kept.some((row) => foodKey(state, row.name) === key)) continue;
    // The food is here; only the amount could not be compared.
    if (item.status === 'check' && item.here) continue;
    needed.push({
      id: `${FROM_RECIPE}${item.id}`,
      name: item.name,
      quantity: item.quantity,
      unit: item.unit,
      checked: false,
      status: item.quantity === null ? 'check' : 'missing',
    });
  }
  return { ...state, shoppingList: [...kept, ...needed] };
}

export function shopForRecipe(
  state: InventoryState,
  recipe: Recipe,
  servings?: number,
): InventoryState {
  const others = (state.shopFor ?? []).filter((item) => item.recipe.id !== recipe.id);
  return forRecipes({
    ...state,
    shopFor: [...others, { recipe, ...(servings === undefined ? {} : { servings }) }],
  });
}

export function stopShoppingFor(state: InventoryState, recipeId: string): InventoryState {
  return forRecipes({
    ...state,
    shopFor: (state.shopFor ?? []).filter((item) => item.recipe.id !== recipeId),
  });
}

/** Ticked rows on their way into the kitchen, leaving out any in `waiting` already. */
export function boughtItems(
  state: InventoryState,
  fallback: StorageLocation,
  waiting: readonly IncomingItem[] = [],
): IncomingItem[] {
  const taken = new Set(waiting.flatMap((item) => item.shoppingIds ?? []));
  return (state.shoppingList ?? [])
    .filter((row) => row.checked && !row.addedBatchId && !taken.has(row.id))
    .map((row) => ({
      ...incomingItem(state, { ...row, unit: row.unit || 'each' }, fallback),
      shoppingIds: [row.id],
    }));
}

/** Foods low or with nothing left that are not on the list yet, most recently bought first. */
export function ranOut(state: InventoryState): string[] {
  const listed = new Set((state.shoppingList ?? []).map((row) => foodKey(state, row.name)));
  const bought = (food: { purchases: { batch: { purchasedOn: string } }[] }) =>
    food.purchases
      .map(({ batch }) => batch.purchasedOn)
      .sort()
      .at(-1)!;
  return groupFoods(state)
    .filter(
      (food) =>
        !listed.has(food.key) &&
        !/\b(?:cooked|leftovers?)\b/i.test(food.name) &&
        food.purchases.every((item) => ['low', 'out'].includes(levelOf(item))),
    )
    .sort((a, b) => bought(b).localeCompare(bought(a)))
    .map((food) => food.name);
}
