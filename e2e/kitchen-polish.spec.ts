import { expect, test, type Page } from '@playwright/test';
import type { InventoryState } from '../src/domain/types';
import type { Recipe } from '../src/recipes/types';
import { chooseRecipeFilter } from './helpers/recipeFilters';

const key = 'kitchen-wrapper.inventory.v1';
const soup: Recipe = {
  id: 'manual:soup',
  title: 'Personal carrot soup',
  servings: 2,
  ingredients: [{ name: 'Carrots', quantity: 200, unit: 'g' }],
  steps: ['Test-only: simmer the carrots.'],
  source: { type: 'manual' },
};
const rice: Recipe = {
  id: 'wikibooks:rice',
  title: 'Cookbook rice',
  servings: 2,
  ingredients: [{ name: 'Rice', quantity: 100, unit: 'g' }],
  steps: ['Test-only: simmer the rice.'],
  source: { type: 'wikibooks' },
};
const inventory: InventoryState = {
  products: [{ id: 'rice', name: 'Rice', isStaple: false, ingredientName: 'Rice' }],
  batches: [
    {
      id: 'rice-batch',
      productId: 'rice',
      location: 'pantry',
      quantity: 500,
      unit: 'g',
      purchasedOn: '2026-01-01',
      expiresOn: null,
    },
  ],
  tools: [],
  recipes: [soup, rice],
  mealPlan: [{ recipeId: rice.id, servings: 2 }],
  shoppingList: [
    {
      id: 'shopping:1',
      name: 'Carrots',
      quantity: 200,
      unit: 'g',
      status: 'missing',
      checked: false,
    },
    {
      id: 'shopping:2',
      name: 'Milk',
      quantity: 1,
      unit: 'bottle',
      status: 'missing',
      checked: true,
    },
  ],
};
async function navigate(page: Page, name: 'Recipes' | 'Shop') {
  const label = name === 'Shop' ? /^(Shop|Shopping list)$/ : new RegExp(`^${name}$`);
  await page.getByRole('button', { name: label }).filter({ visible: true }).first().click();
}
test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    ({ inventoryKey, state }) => {
      if (!localStorage.getItem(inventoryKey))
        localStorage.setItem(inventoryKey, JSON.stringify({ schemaVersion: 1, state }));
    },
    { inventoryKey: key, state: inventory },
  );
  await page.route('**/data/wikibooks-recipes.json', (route) =>
    route.fulfill({ json: { version: 1, recipes: [rice] } }),
  );
  await page.route('https://www.themealdb.com/api/**', (route) =>
    route.fulfill({ json: { meals: null } }),
  );
  await page.goto('/');
});

test('clears all shopping items after review and retains the meal plan and inventory', async ({
  page,
}) => {
  await navigate(page, 'Shop');
  await expect(page.locator('.quick-foods')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Quick-add ingredient' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear all', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Clear shopping list?' });
  await review.getByRole('button', { name: 'Keep list' }).click();
  await expect(page.locator('.shopping-row')).toHaveCount(2);
  await page.getByRole('button', { name: 'Clear all', exact: true }).click();
  await review.getByRole('button', { name: 'Clear all items' }).click();
  await expect(page.locator('.shopping-row')).toHaveCount(0);
  const state = await page.evaluate(
    (inventoryKey) => JSON.parse(localStorage.getItem(inventoryKey)!).state,
    key,
  );
  expect(state).toEqual({ ...inventory, shoppingList: [] });
  await page.reload();
  await navigate(page, 'Shop');
  await expect(page.locator('.shopping-row')).toHaveCount(0);
});

test('removes a saved cookbook recipe while retaining its source in the cookbook', async ({
  page,
}) => {
  await navigate(page, 'Recipes');
  await chooseRecipeFilter(page, 'Recipe collection', 'Saved recipes');
  await page.getByRole('button', { name: `Remove ${rice.title} from saved recipes` }).click();
  const review = page.getByRole('dialog', { name: `Remove “${rice.title}” from saved recipes?` });
  await review.getByRole('button', { name: 'Remove recipe', exact: true }).click();
  await expect(page.getByRole('heading', { name: rice.title, exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: soup.title, exact: true })).toBeVisible();
  const state = await page.evaluate(
    (inventoryKey) => JSON.parse(localStorage.getItem(inventoryKey)!).state,
    key,
  );
  expect(state.recipes).toEqual([soup]);
  expect(state.mealPlan).toEqual([]);
  await chooseRecipeFilter(page, 'Recipe collection', 'All recipes');
  await expect(page.getByRole('heading', { name: rice.title, exact: true })).toBeVisible();
});
