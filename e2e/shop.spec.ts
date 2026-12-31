import { expect, test } from '@playwright/test';
import { expectNoSidewaysScroll, kitchen, omelette, open, pane, saved, tab } from './helpers';

test('goes from list, to basket, to kitchen', async ({ page }) => {
  await open(page, kitchen([['Tofu', 0, 'package', 'fridge']]), '#/shop');
  await page.getByLabel('Add to your list').fill('milk, 2 onions');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Add to your list').fill('1 onion');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(pane(page).getByRole('checkbox')).toHaveCount(2);
  await expect(page.locator('.row', { hasText: 'Onions' })).toContainText('3');
  await page.getByRole('button', { name: '+ Tofu' }).click();
  await expect(page.getByRole('heading', { name: 'Ran out' })).toHaveCount(0);

  await pane(page)
    .getByRole('checkbox', { name: /^Onions/ })
    .click();
  await pane(page).getByRole('checkbox', { name: 'Tofu' }).click();
  await page.getByRole('button', { name: 'Put away 2' }).click();
  await expect(pane(page).getByRole('checkbox')).toHaveCount(1);
  expect((await saved(page)).batches).toHaveLength(3);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(pane(page).getByRole('checkbox')).toHaveCount(3);
  expect((await saved(page)).batches).toHaveLength(1);
  // Or with a look at each amount first.
  await page.getByRole('button', { name: 'Check amounts' }).click();
  await expect(page.getByRole('region', { name: 'Tofu' })).toBeVisible();
  await page.getByRole('button', { name: 'Put away 2 foods' }).click();
  await expect(page.getByRole('heading', { name: 'Shop' })).toBeVisible();
  await expect(pane(page).getByRole('checkbox')).toHaveCount(1);
  const state = await saved(page);
  expect(state.batches).toHaveLength(3);
  await page.getByRole('button', { name: 'Remove Milk' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(pane(page).getByRole('checkbox', { name: 'Milk' })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('shops for a recipe, counting what is already here', async ({ page }) => {
  await open(page, kitchen([['Eggs', 1, 'each', 'fridge']], { recipes: [omelette] }), '#/recipes');
  await page.getByRole('link', { name: /Omelette.*2 to buy/ }).click();
  await page.getByRole('button', { name: 'Shop for this' }).click();
  await expect(page.locator('.row', { hasText: 'Eggs' })).toContainText('3');
  await expect(page.locator('.row', { hasText: 'Butter' })).toContainText('1 tbsp');
  await page.getByRole('button', { name: 'Stop shopping for Omelette' }).click();
  await expect(page.getByText('Your list is empty.', { exact: false })).toBeVisible();
});

test('keeps what was typed while the last item was being saved', async ({ page }) => {
  await open(page, kitchen([]), '#/shop');
  const field = page.getByLabel('Add to your list');
  // Hold the save, as a slow phone would, and keep typing.
  await page.evaluate(() => {
    const { locks } = navigator;
    const request = locks.request.bind(locks) as (name: string, work: () => unknown) => unknown;
    locks.request = (async (name: string, work: () => unknown) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return request(name, work);
    }) as typeof locks.request;
  });
  await field.fill('milk');
  await field.press('Enter');
  await field.fill('eggs');
  await expect(pane(page).getByRole('checkbox', { name: 'Milk' })).toBeVisible();
  await expect(field).toHaveValue('eggs');
});

test('clears rows an earlier version had already put away', async ({ page }) => {
  const old = { id: 'x', name: 'Rice', quantity: 1, unit: 'lb', checked: true };
  await open(
    page,
    kitchen([['Rice', 1, 'lb', 'pantry']], {
      shoppingList: [{ ...old, status: 'missing', addedBatchId: 'b0' }],
    }),
    '#/shop',
  );
  await expect(page.getByRole('button', { name: /^Put away/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear what’s already put away' }).click();
  await expect(pane(page).getByRole('checkbox')).toHaveCount(0);
  expect((await saved(page)).batches).toHaveLength(1);
});

test('searches the cookbook and credits it', async ({ page }) => {
  await open(page, kitchen([['Eggs', 6, 'each', 'fridge']]), '#/recipes');
  await expect(page.getByText('From Wikibooks', { exact: false })).toBeVisible();
  await page.getByLabel('Search recipes').fill('pancake');
  await page
    .getByRole('link', { name: /pancake/i })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: 'Ingredients' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Original recipe' })).toHaveAttribute(
    'href',
    /wikibooks\.org/,
  );
  await expect(page.getByRole('link', { name: /CC BY-SA|Creative Commons/i })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('adds, edits and deletes a recipe', async ({ page }) => {
  await open(page, kitchen([]), '#/recipes');
  await page.getByRole('button', { name: 'Add recipe' }).click();
  await page.getByLabel('Recipe', { exact: true }).fill('Toast');
  await page.getByRole('button', { name: 'Save recipe' }).click();
  await expect(page.getByRole('alert')).toContainText('Ingredients');
  await page
    .getByLabel('Recipe', { exact: true })
    .fill('Toast\nServes 1\n\nIngredients\n2 slices bread\n1 tbsp butter\n\nSteps\nToast it.');
  await page.getByRole('button', { name: 'Save recipe' }).click();
  await expect(page.getByRole('heading', { name: 'Toast' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit' }).click();
  const editor = page.getByLabel('Recipe', { exact: true });
  await editor.fill((await editor.inputValue()).replace('Toast it.', 'Toast it well.'));
  await page.getByRole('button', { name: 'Save recipe' }).click();
  await expect(page.getByText('Toast it well.')).toBeVisible();
  expect((await saved(page)).recipes).toHaveLength(1);
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect.poll(async () => (await saved(page)).recipes).toEqual([]);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await saved(page)).recipes).toHaveLength(1);
  await tab(page, 'Kitchen').click();
  await expect(page.getByRole('heading', { name: 'Kitchen', level: 1 })).toBeVisible();
});
