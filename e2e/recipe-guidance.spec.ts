import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import type { InventoryState } from '../src/domain/types';
import type { Recipe } from '../src/recipes/types';
import { chooseRecipeFilter } from './helpers/recipeFilters';

const inventoryKey = 'kitchen-wrapper.inventory.v1';
const recipeId = 'wikibooks:202116';
const recipeTitle = 'Southwestern Black Beans and Rice';
const starterIds = new Set([recipeId, 'wikibooks:385022', 'wikibooks:462082']);
const initialInventory: InventoryState = {
  products: [{ id: 'rice', name: 'Cooked rice', ingredientName: 'Cooked rice', isStaple: false }],
  batches: [
    {
      id: 'rice-batch',
      productId: 'rice',
      location: 'fridge',
      quantity: 1,
      unit: 'cup',
      purchasedOn: '2026-10-13',
      expiresOn: null,
    },
  ],
  tools: [],
};

async function navigate(page: Page, name: 'Recipes' | 'Shop') {
  const label = name === 'Shop' ? /^(Shop|Shopping list)$/ : new RegExp(`^${name}$`);
  await page.getByRole('button', { name: label }).filter({ visible: true }).first().click();
}

async function kitchen(page: Page): Promise<InventoryState> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).state, inventoryKey);
}

test.beforeEach(async ({ page }) => {
  const cookbook: { recipes: Recipe[] } = JSON.parse(
    await readFile('public/data/wikibooks-recipes.json', 'utf8'),
  );
  const recipes = cookbook.recipes.filter((recipe) => starterIds.has(recipe.id));
  expect(recipes).toHaveLength(3);
  await page.addInitScript(
    ({ key, state }) => {
      if (!localStorage.getItem(key))
        localStorage.setItem(key, JSON.stringify({ schemaVersion: 1, state }));
    },
    { key: inventoryKey, state: initialInventory },
  );
  await page.route('**/data/wikibooks-recipes.json', (route) =>
    route.fulfill({ json: { version: 1, recipes } }),
  );
  await page.route('https://www.themealdb.com/api/**', (route) =>
    route.fulfill({ json: { meals: null } }),
  );
  await page.goto('/');
});

test('opens a sourced cookbook recipe offline, preserving its amounts and shopping shortages', async ({
  page,
}) => {
  await navigate(page, 'Recipes');
  await chooseRecipeFilter(page, 'Recipe collection', 'All recipes');
  await page.getByRole('textbox', { name: 'Find recipes', exact: true }).fill(recipeTitle);
  const cards = page.locator('.recipe-grid .recipe-card');
  await expect(cards).toHaveCount(1);
  if (['cover', 'unfolded'].includes(test.info().project.name))
    await page.screenshot({ path: `/tmp/mise-guidance-recipes-${test.info().project.name}.png` });
  await cards.getByRole('button', { name: 'View recipe', exact: true }).click();
  const detail = page.getByRole('dialog', { name: recipeTitle, exact: true });
  await expect(detail).toContainText('Original: 2 cups cooked rice');
  await expect(detail).toContainText('Original: 15 ounce can black beans, drained');
  await expect(detail).toContainText('Wikibooks contributors');
  await expect(
    detail.getByRole('link', { name: /Original recipe|Open source|Source recipe/ }),
  ).toHaveAttribute('href', /oldid=4525238/);
  await detail.getByRole('button', { name: 'Add to meal plan', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('Added to your meal plan.');
  await detail.getByRole('button', { name: 'Close', exact: true }).click();
  await navigate(page, 'Shop');
  await page.getByRole('button', { name: 'Make shopping list', exact: true }).click();
  await expect.poll(async () => (await kitchen(page)).shoppingList?.length).toBe(4);
  const state = await kitchen(page);
  expect(state.recipes?.find((recipe) => recipe.id === recipeId)?.ingredients[0].quantity).toBe(2);
  expect(state.mealPlan).toEqual([{ recipeId, servings: 4 }]);
  expect(state.shoppingList?.find((item) => item.name === 'cooked rice')).toMatchObject({
    quantity: 1,
    unit: 'cup',
    status: 'missing',
  });
  expect(state.shoppingList?.find((item) => item.name === 'can black beans')).toMatchObject({
    quantity: 15,
    unit: 'oz',
    status: 'missing',
  });
  expect(state.batches).toEqual(initialInventory.batches);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
