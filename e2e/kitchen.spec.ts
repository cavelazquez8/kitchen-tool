import { expect, test } from '@playwright/test';
import { chat, day, expectNoSidewaysScroll, kitchen, open, pane, saved, tab } from './helpers';

test('starts empty, and puts several foods away in one go', async ({ page }) => {
  await page.goto('/#/kitchen');
  await expect(page.getByRole('heading', { name: 'Nothing here yet' })).toBeVisible();
  await page.getByRole('button', { name: 'Add food' }).click();
  await page.getByLabel('What did you get?').fill('2 lb chicken thighs, eggs, frozen peas');
  await page.getByRole('button', { name: 'Next' }).click();

  const chicken = page.getByRole('region', { name: 'chicken thighs' });
  await expect(chicken.getByLabel('Amount')).toHaveValue('2');
  await expect(chicken.getByLabel('Unit')).toHaveValue('lb');
  await expect(
    page.getByRole('region', { name: 'frozen peas' }).getByRole('button', { name: 'Freezer' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await chicken.getByLabel('Use by').fill(day(1));

  // A reload, a call, or a folded screen loses nothing.
  await page.reload();
  await expect(chicken.getByLabel('Use by')).toHaveValue(day(1));
  await tab(page, 'Kitchen').click();
  await page.getByRole('link', { name: '3 foods not put away yet' }).click();
  await page.getByRole('button', { name: 'Put away 3 foods' }).click();

  await expect(page.getByRole('heading', { name: 'Use soon', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /chicken thighs.*tomorrow.*2 lb/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /eggs.*some/i })).toBeVisible();
  await expect(page.getByText('not put away yet')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('heading', { name: 'Nothing here yet' })).toBeVisible();
});

test('groups purchases of one food and edits each on its own', async ({ page }) => {
  const state = kitchen([
    ['Eggs', 8, 'each', 'fridge', 10],
    ['Large eggs', 12, 'each', 'fridge', 20],
    ['Milk', 1, 'L', 'fridge'],
  ]);
  await open(page, state, '#/kitchen');
  await expect(page.getByRole('link', { name: /^eggs/i })).toHaveCount(1);
  await page.getByRole('link', { name: /^eggs.*20/i }).click();
  const large = page.getByRole('region', { name: /^Large eggs/ });
  await large.getByRole('button', { name: 'One less' }).click();
  await expect(large.getByLabel('Amount')).toHaveValue('11');
  await large.getByLabel('Amount').fill('lots');
  await large.getByLabel('Amount').blur();
  await expect(large.getByRole('alert')).toContainText('Enter a number');
  expect((await saved(page)).batches[1].quantity).toBe(11);
  await large.getByLabel('Amount').fill('');
  await large.getByLabel('Amount').blur();
  await expect(large.getByRole('alert')).toHaveCount(0);
  expect((await saved(page)).batches[1].quantity).toBeNull();

  await large.getByRole('button', { name: 'Used up' }).click();
  await expect.poll(async () => (await saved(page)).batches[1].quantity).toBe(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await saved(page)).batches[1].quantity).toBeNull();
  expect((await saved(page)).batches[0].quantity).toBe(8);
  await expectNoSidewaysScroll(page);
});

test('finds food by search and place, and offers to add what is missing', async ({ page }) => {
  await open(
    page,
    kitchen([
      ['Milk', 1, 'L', 'fridge'],
      ['Rice', 2, 'lb', 'pantry'],
      ['Tofu', 0, 'package', 'fridge'],
    ]),
    '#/kitchen',
  );
  await page.getByRole('button', { name: 'Pantry' }).click();
  await expect(page.getByRole('link', { name: /rice/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /milk/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'All' }).click();
  await expect(page.getByText('Used up (1)')).toBeVisible();
  await page.getByLabel('Search your kitchen').fill('Saffron');
  await page.getByRole('button', { name: 'Add Saffron' }).click();
  await expect(page.getByLabel('What did you get?')).toHaveValue('Saffron');
});

test('Back follows the screens you came through, even after the browser’s own', async ({
  page,
}) => {
  await open(page, kitchen([['Milk', 1, 'L', 'fridge']]), '#/food/milk');
  // Opened right here, with nothing behind it: Back still leads somewhere.
  await page.goto('about:blank');
  await page.goto('/#/food/milk');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'Kitchen', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: /milk/i }).click();
  await page.goBack();
  await page.getByRole('link', { name: /milk/i }).click();
  await page.getByRole('button', { name: 'Add more' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'Milk', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'Kitchen', level: 1 })).toBeVisible();
  await page.goto('/#/food/nonsense');
  await expect(page.getByText('This food was removed or renamed.')).toBeVisible();
});

test('scans without a camera, then checks the foods before saving', async ({ page }) => {
  await page.route('https://world.openfoodfacts.org/**', (route) =>
    route.request().url().includes('4006381333931')
      ? route.fulfill({
          json: {
            status: 1,
            code: '4006381333931',
            product: {
              product_name: 'Rolled Oats',
              brands: 'Meadow',
              quantity: '500 g',
              product_quantity: 500,
              product_quantity_unit: 'g',
            },
          },
        })
      : route.fulfill({ status: 404, json: { status: 0 } }),
  );
  await page.goto('/#/kitchen');
  await pane(page).getByRole('button', { name: 'Scan' }).click();
  await expect(page.getByRole('alert')).toContainText('type the barcode', { ignoreCase: true });
  const type = async (code: string) => {
    await page.getByLabel('Barcode', { exact: true }).fill(code);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  };
  await type('123');
  await expect(page.getByRole('alert')).toContainText('whole barcode');
  await type('4006381333931');
  await expect(pane(page).getByRole('status')).toContainText('Rolled Oats added.');
  await type('4006381333931');
  await expect(pane(page).getByRole('status')).toContainText('Rolled Oats again');
  await type('5901234123457');
  await expect(pane(page).getByRole('status')).toContainText('Name it on the next screen');
  await page.getByRole('button', { name: 'Check 2 foods' }).click();
  await page.getByRole('button', { name: 'Put away 2 foods' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('region', { name: 'New food' }).getByLabel('Name').fill('Plum jam');
  await page.getByRole('button', { name: 'Put away 2 foods' }).click();
  await expect(page.getByRole('heading', { name: 'Kitchen', level: 1 })).toBeVisible();
  const { products, batches } = await saved(page);
  expect(products.map((product) => product.barcode)).toEqual(['4006381333931', '5901234123457']);
  expect(batches[0]).toMatchObject({ quantity: 1000, unit: 'g' });
});

test('asks about old food a few at a time, and says when a date is a guess', async ({ page }) => {
  const state = kitchen([
    ['Spinach', 1, 'bag', 'fridge'],
    ['Yogurt', 1, 'tub', 'fridge'],
    ['Mushrooms', 1, 'package', 'fridge'],
    ['Celery', 1, 'package', 'fridge'],
    ['Broccoli', 1, 'each', 'fridge'],
    ['Soy sauce', 1, 'bottle', 'pantry'],
  ]);
  state.batches.slice(0, 4).forEach((batch) => (batch.purchasedOn = day(-60)));
  state.batches[4].purchasedOn = day(-7);
  await open(page, state);
  const section = chat(page).getByRole('region', { name: 'Still have these?' });
  await expect(section.getByRole('group')).toHaveCount(3);
  await section
    .getByRole('group', { name: 'Spinach' })
    .getByRole('button', { name: 'Gone' })
    .click();
  await expect.poll(async () => (await saved(page)).batches[0].quantity).toBe(0);
  await expect(section.getByRole('group', { name: 'Spinach' })).toHaveCount(0);
  await expect(section.getByRole('group')).toHaveCount(3);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await saved(page)).batches[0].quantity).toBe(1);
  await section
    .getByRole('group', { name: 'Spinach' })
    .getByRole('button', { name: 'Yes' })
    .click();
  await expect.poll(async () => (await saved(page)).batches[0].checkedOn).toBe(day(0));
  await expectNoSidewaysScroll(page);
  await section.getByRole('button', { name: 'Later' }).click();
  await expect(section).toHaveCount(0);

  await tab(page, 'Kitchen').click();
  await page.getByRole('link', { name: /Broccoli.*Probably use soon/ }).click();
  await expect(page.getByText('That’s a guess from the kind of food')).toBeVisible();
  await page.goBack();
  await page.getByRole('link', { name: /Soy sauce.*Stocked/ }).click();
  await page.getByRole('button', { name: 'Low', exact: true }).click();
  await expect(page.getByText('Running low')).toBeVisible();
  await expect.poll(async () => (await saved(page)).batches[5].level).toBe('low');
  await page.reload();
  await expect(page.getByText('Running low')).toBeVisible();
});
