import {
  openRecipeFilters,
  closeRecipeFilters,
  chooseRecipeFilter,
  clearRecipeFilters,
  chooseRecipeSort,
} from './helpers/recipeFilters';
import { expect, test, type Page } from '@playwright/test';
import type { InventoryState } from '../src/domain/types';
import type { Recipe } from '../src/recipes/types';

function makeRecipe(
  id: string,
  title: string,
  ingredients: string[],
  category = 'Dinner',
  cuisine = 'American',
): Recipe {
  return {
    id,
    title,
    servings: 2,
    ingredients: ingredients.map((name) => ({
      name,
      quantity: name === 'Eggs' ? 2 : 100,
      unit: name === 'Eggs' ? 'each' : 'g',
    })),
    steps: ['Test-only fixture: prepare and cook the ingredients.'],
    category,
    cuisine,
    source: id.startsWith('recipeapi:')
      ? { type: 'imported', name: 'RecipeAPI.io', attribution: 'RecipeAPI.io test fixture' }
      : { type: 'wikibooks', attribution: 'Wikibooks test fixture' },
  };
}

const library = [
  makeRecipe('wikibooks:1', 'A rice bowl', ['Rice']),
  makeRecipe('wikibooks:2', 'Z carrot soup', ['Carrots'], 'Soup', 'French'),
  makeRecipe('wikibooks:3', 'Egg toast', ['Eggs', 'Bread'], 'Breakfast'),
  makeRecipe('wikibooks:4', 'Pasta bake', ['Pasta', 'Basil', 'Tomatoes'], 'Dinner', 'Italian'),
  makeRecipe('wikibooks:5', 'Rice and eggs', ['Rice', 'Eggs'], 'Dinner', 'Japanese'),
  makeRecipe('wikibooks:6', 'Milk pudding', ['Milk'], 'Dessert'),
];

async function navigateRecipes(page: Page) {
  await page
    .getByRole('button', { name: 'Recipes', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await allRecipes(page);
  await chooseRecipeSort(page, 'Most matches');
}

async function choose(page: Page, name: string, option: string) {
  await chooseRecipeFilter(page, name, option);
}

async function allRecipes(page: Page) {
  await chooseRecipeFilter(page, 'Recipe collection', 'All recipes');
}

async function setPreference(page: Page, label: string, checked: boolean) {
  const drawer = await openRecipeFilters(page);
  await drawer.getByRole('checkbox', { name: label, exact: true }).setChecked(checked);
  await closeRecipeFilters(page);
}

function cards(page: Page) {
  return page.locator('.kitchen-hub .recipe-grid .recipe-card');
}

async function expectCount(page: Page, count: number) {
  await expect(cards(page)).toHaveCount(count);
  await expect(page.locator('.library-results')).toContainText(
    new RegExp(`Showing ${count} of ${count} recipe`),
  );
}

test.beforeEach(async ({ page }) => {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const expiresOn = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
  const inventory: InventoryState = {
    products: ['Rice', 'Carrots', 'Eggs', 'Milk'].map((name, index) => ({
      id: `test-product-${index}`,
      name,
      ingredientName: name,
      isStaple: false,
    })),
    batches: ['Rice', 'Carrots', 'Eggs', 'Milk'].map((name, index) => ({
      id: `test-batch-${index}`,
      productId: `test-product-${index}`,
      location: name === 'Rice' ? 'pantry' : 'fridge',
      quantity: name === 'Milk' ? null : name === 'Eggs' ? 6 : 500,
      unit: name === 'Eggs' ? 'each' : 'g',
      purchasedOn: '2026-01-01',
      expiresOn: name === 'Carrots' ? expiresOn : null,
    })),
    tools: [],
    recipes: [],
  };
  await page.addInitScript((state) => {
    localStorage.setItem(
      'kitchen-wrapper.inventory.v1',
      JSON.stringify({ schemaVersion: 1, state }),
    );
  }, inventory);
  await page.route('**/data/wikibooks-recipes.json', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 1, recipes: library }),
    }),
  );
  await page.route('https://www.themealdb.com/api/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ meals: null }),
    }),
  );
  await page.goto('/');
});

test('updates local results and counts while typing, changing facets, and sorting', async ({
  page,
}) => {
  await navigateRecipes(page);
  await expectCount(page, 6);
  const query = page.getByRole('textbox', { name: 'Find recipes', exact: true });
  await query.fill('rice');
  await expectCount(page, 2);
  await query.fill('not a test recipe');
  await expectCount(page, 0);
  await query.fill('');
  await expectCount(page, 6);

  await choose(page, 'Recipe category', 'Dinner');
  await expectCount(page, 3);
  await choose(page, 'Recipe cuisine', 'Japanese');
  await expectCount(page, 1);
  await expect(cards(page)).toContainText('Rice and eggs');
  await clearRecipeFilters(page);
  await expectCount(page, 6);
  await expect(cards(page).first()).toContainText('Rice and eggs');
  await expect(cards(page).first()).toContainText('2 matching ingredients');
  await chooseRecipeSort(page, 'Name');
  await expect(cards(page).first()).toContainText('A rice bowl');
  await setPreference(page, 'Prioritize expiring ingredients', true);
  await expect(cards(page).first()).toContainText('Z carrot soup');
});

test('filters personal imports separately from saved provider, own, and AI recipes while preserving cuisine and quantity details', async ({
  page,
}) => {
  const saved: Recipe[] = [
    {
      ...makeRecipe('imported:rice', 'Personal rice bowl', ['Rice'], 'Dinner', 'Japanese'),
      source: { type: 'imported' },
    },
    {
      ...makeRecipe('imported:pasta', 'Personal pasta dish', ['Pasta', 'Basil', 'Tomatoes']),
      source: { type: 'imported' },
    },
    makeRecipe('recipeapi:50', 'Saved provider rice', ['Rice']),
    { ...makeRecipe('manual:eggs', 'My own eggs', ['Eggs']), source: { type: 'manual' } },
    { ...makeRecipe('ai:eggs', 'AI eggs', ['Eggs']), source: { type: 'ai' } },
  ];
  await page.evaluate((recipes) => {
    const key = 'kitchen-wrapper.inventory.v1';
    const document = JSON.parse(localStorage.getItem(key)!);
    document.state.recipes = recipes;
    const updated = JSON.stringify(document);
    localStorage.setItem(key, updated);
    window.dispatchEvent(
      new StorageEvent('storage', { key, newValue: updated, storageArea: localStorage }),
    );
  }, saved);
  await navigateRecipes(page);
  await expectCount(page, 11);
  await choose(page, 'Recipe collection', 'Imported recipes');
  await expectCount(page, 2);
  await expect(cards(page).locator('h3')).toHaveText(['Personal rice bowl', 'Personal pasta dish']);
  await expect(page.getByRole('heading', { name: 'Saved provider rice', exact: true })).toHaveCount(
    0,
  );
  await choose(page, 'Recipe cuisine', 'Japanese');
  await expectCount(page, 1);
  const query = page.getByRole('textbox', { name: 'Find recipes', exact: true });
  await query.fill('rice');
  await expectCount(page, 1);
  await query.fill('pasta');
  await expectCount(page, 0);
  await query.fill('');
  await choose(page, 'Recipe collection', 'Your own recipes');
  await expectCount(page, 1);
  await expect(cards(page)).toContainText('My own eggs');
  await choose(page, 'Recipe collection', 'AI-created recipes');
  await expectCount(page, 1);
  await expect(cards(page)).toContainText('AI eggs');
  await choose(page, 'Recipe collection', 'Saved recipes');
  await expectCount(page, 5);
  await expect(cards(page).filter({ hasText: 'Personal pasta dish' })).toContainText('3 short');
  await allRecipes(page);
  await expectCount(page, 11);
  await choose(page, 'Recipe source', 'TheMealDB');
  await expect(cards(page)).toHaveCount(0);
  await choose(page, 'Recipe collection', 'Imported recipes');
  await openRecipeFilters(page);
  await expect(
    page.getByRole('combobox', { name: 'Recipe source', exact: true, includeHidden: true }),
  ).toHaveText('Your collection & community cookbook');
  await closeRecipeFilters(page);
  await expectCount(page, 2);
});
