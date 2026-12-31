import { expect, test, type Page } from '@playwright/test';
import {
  answerWith,
  choose,
  expectNoSidewaysScroll,
  isWide,
  kitchen,
  omelette,
  open,
  pane,
  saved,
  say,
  tab,
} from './helpers';

const eggsAndButter = (rest = {}) =>
  kitchen(
    [
      ['Eggs', 12, 'each', 'fridge'],
      ['Butter', 1, 'lb', 'fridge'],
      ['Onions', 3, 'each', 'pantry'],
    ],
    rest,
  );
const written = {
  title: 'Omelette',
  servings: 2,
  minutes: 10,
  ingredients: [
    { food: 'Eggs', amount: 4, unit: 'each' },
    { food: 'Butter', amount: 1, unit: 'tbsp' },
  ],
  steps: omelette.steps,
};
const amounts = async (page: Page) =>
  (await saved(page)).batches.map((batch) => Math.round(batch.quantity! * 100) / 100);

test('cooks from an idea to an updated kitchen, and undoes it', async ({ page }) => {
  const requests = await answerWith(page, [
    written,
    'Two is fine.',
    {
      dish: 'Omelette',
      used: [
        { food: 'f2', amount: 4, unit: 'each', share: null, finished: false },
        { food: 'f3', amount: 2, unit: 'each', share: null, finished: false },
      ],
    },
  ]);
  await open(page, eggsAndButter(), '');
  await page.getByRole('button', { name: 'Dinner from what I have' }).click();
  await expect(page.getByText('You have everything')).toBeVisible();
  await page.getByRole('button', { name: 'Cook this' }).click();
  await expect(page.getByText('Whisk the eggs.')).toBeVisible();
  await page.getByRole('button', { name: 'Next step' }).click();
  await page.getByRole('button', { name: 'Start 3 min timer' }).click();
  await expect(page.getByRole('timer')).toContainText('2:5');
  await say(page, 'I added two onions');
  await expect(page.getByText('Two is fine.')).toBeVisible();
  await expectNoSidewaysScroll(page);

  // Wandering off or reloading keeps the step, the timer, and the reminder.
  await page.reload();
  await expect(page.getByText('Step 2 of 3')).toBeVisible();
  await expect(page.getByRole('timer')).toBeVisible();
  await tab(page, 'Shop').click();
  if (isWide(page)) await tab(page, 'Cook').click();
  else await page.getByRole('link', { name: /Cooking: Omelette/ }).click();
  await expect(page.getByText('Step 2 of 3')).toBeVisible();
  await page.getByRole('button', { name: 'Done cooking' }).click();

  await expect(page.getByRole('heading', { name: 'Kitchen updated' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Onions.*1 left/ })).toBeVisible();
  expect((await amounts(page))[0]).toBe(8);
  expect((await amounts(page))[2]).toBe(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('heading', { name: 'Update undone' })).toBeVisible();
  expect(await amounts(page)).toEqual([12, 1, 3]);
  expect(requests.flatMap((request) => request.messages).map((turn) => turn.role)).not.toContain(
    'system',
  );
});

test('is run by a few words with full hands', async ({ page }) => {
  await open(page, eggsAndButter({ recipes: [omelette] }), '#/recipe/omelette', false);
  await page.getByRole('button', { name: 'Cook this' }).click();
  await say(page, 'next');
  await expect(page.getByText('Step 2 of 3')).toBeVisible();
  await say(page, 'back');
  await expect(page.getByText('Step 1 of 3')).toBeVisible();
  await say(page, 'timer 10 min for the butter');
  await expect(page.getByRole('timer')).toContainText(/Butter.*(10:00|9:5\d)/);
  await say(page, 'done');
  await expect(page.getByRole('heading', { name: 'Kitchen updated' })).toBeVisible();
  await expect(page.getByRole('timer')).toHaveCount(0);
  expect((await amounts(page))[0]).toBe(8);
});

test('asks the next day about a recipe nobody said they cooked', async ({ page }) => {
  const at = new Date(Date.now() - 20 * 60 * 60 * 1000).toISOString();
  const state = eggsAndButter({
    countedThrough: '',
    chatHistory: [
      { id: 'q', role: 'user', text: 'Dinner?', at },
      { id: 'a', role: 'assistant', text: 'Omelette', recipe: omelette, at },
    ],
  });
  await open(page, state, '', false);
  const question = page.getByRole('group', { name: 'Did you make Omelette?' });
  await question.getByRole('button', { name: 'No' }).click();
  await expect(question).toHaveCount(0);
  expect(await amounts(page)).toEqual([12, 1, 3]);
  await page.getByRole('button', { name: 'Undo' }).click();
  await question.getByRole('button', { name: 'Yes' }).click();
  await expect(page.getByRole('heading', { name: 'Kitchen updated' })).toBeVisible();
  expect((await amounts(page))[0]).toBe(8);
});

test('follows the recipe without the AI when nothing was said', async ({ page }) => {
  await open(page, eggsAndButter({ recipes: [omelette] }), '#/recipe/omelette', false);
  await page.getByRole('button', { name: 'Fewer servings' }).click();
  await page.getByRole('button', { name: 'Cook this' }).click();
  await page.getByRole('button', { name: 'Done cooking' }).click();
  await expect(page.getByRole('heading', { name: 'Kitchen updated' })).toBeVisible();
  expect((await amounts(page))[0]).toBe(10);
});

test('asks how much is left of what can’t be measured', async ({ page }) => {
  const recipe = {
    ...omelette,
    ingredients: [
      { name: 'Eggs', quantity: 4, unit: 'each' },
      { name: 'Salsa', quantity: 0.5, unit: 'cup' },
      { name: 'Soy sauce', quantity: 1, unit: 'tbsp' },
    ],
    steps: ['Scramble the eggs with soy sauce.', 'Top with salsa.'],
  };
  const state = kitchen(
    [
      ['Eggs', 12, 'each', 'fridge'],
      ['Salsa', 1, 'jar', 'fridge'],
      ['Soy sauce', 1, 'bottle', 'pantry'],
    ],
    { recipes: [recipe] },
  );
  await open(page, state, '#/recipe/omelette', false);
  await expect(page.getByText('You have everything')).toBeVisible();
  await page.getByRole('button', { name: 'Cook this' }).click();
  await page.getByRole('button', { name: 'Done cooking' }).click();
  const salsa = page.getByRole('group', { name: 'Salsa' });
  await expect(salsa.getByRole('button', { name: 'Some left' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByText('Soy sauce')).toHaveCount(0);
  await salsa.getByRole('button', { name: 'Low' }).click();
  await expect.poll(async () => (await saved(page)).batches[1].level).toBe('low');
  await salsa.getByRole('button', { name: 'Out' }).click();
  await expect.poll(async () => (await saved(page)).batches[1].quantity).toBe(0);
  await expectNoSidewaysScroll(page);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Update undone' })).toBeVisible();
  expect(await amounts(page)).toEqual([12, 1, 1]);
  expect((await saved(page)).batches[1].level).toBeUndefined();
});

test('works by hand when the computer is off', async ({ page }) => {
  await answerWith(page, ['Sure.', null]);
  await open(page, eggsAndButter(), '');
  await page.getByRole('button', { name: 'I’m already cooking' }).click();
  await say(page, 'Frying some eggs');
  await expect(page.getByText('Sure.')).toBeVisible();
  await page.getByRole('button', { name: 'Done cooking' }).click();
  await expect(page.getByRole('alert')).toContainText('isn’t answering');
  await page.getByRole('link', { name: 'Enter what I used myself' }).click();
  await page.getByLabel('Add a food you used').selectOption('Eggs');
  await page.getByRole('button', { name: 'Update kitchen' }).click();
  await expect(pane(page).getByRole('alert')).toContainText('enter how much');
  await page.getByRole('region', { name: 'Eggs' }).getByLabel('Amount').fill('3');
  await page.getByRole('button', { name: 'Update kitchen' }).click();
  await expect(page.getByRole('heading', { name: 'Kitchen updated' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await amounts(page)).toEqual([9, 1, 3]);
});

test('returns a failed question, and never over newer typing', async ({ page }) => {
  await answerWith(page, [null, 'Yes.']);
  await open(page, eggsAndButter(), '');
  await say(page, 'Is it done?');
  await expect(page.getByRole('alert')).toContainText('isn’t answering');
  await expect(page.getByLabel('Message')).toHaveValue('Is it done?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('log')).toContainText('Yes.');
  await expect(page.getByLabel('Message')).toHaveValue('');

  await page.getByText('See what was sent').click();
  await expect(page.locator('pre')).toContainText('Eggs: 12');
  await choose(page, 'New chat');
  await expect(page.getByText('Yes.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('log')).toContainText('Yes.');
});

test('opens to the shortcuts over an older chat, which can never change the kitchen', async ({
  page,
}) => {
  await answerWith(page, ['Nice.', { dish: 'Eggs', used: [] }]);
  const old = [
    { id: 'o1', role: 'user' as const, text: 'I used all the butter' },
    { id: 'o2', role: 'assistant' as const, text: 'Noted, from last week.' },
  ];
  await open(page, eggsAndButter({ chatHistory: old }), '');
  await expect(page.getByRole('button', { name: 'Dinner from what I have' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Done cooking' })).toHaveCount(0);
  await expect(page.getByText('Noted, from last week.')).toHaveCount(0);
  await page.getByText('Earlier chat').click();
  await expect(page.getByText('Noted, from last week.')).toBeVisible();

  await page.getByRole('button', { name: 'I’m already cooking' }).click();
  await say(page, 'Five eggs so far');
  await expect(page.getByText('Nice.')).toBeVisible();
  await choose(page, 'Cancel cooking');
  await expect(page.getByRole('button', { name: 'Done cooking' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Nice.')).toBeVisible();
  await page.getByRole('button', { name: 'Done cooking' }).click();
  await expect(page.getByRole('heading', { name: 'What did you use?' })).toBeVisible();
  await page.getByRole('button', { name: 'Nothing changed' }).click();
  await expect(page.getByRole('button', { name: 'Dinner from what I have' })).toBeVisible();
  expect(await amounts(page)).toEqual([12, 1, 3]);
  await tab(page, 'Kitchen').click();
  await expect(page.getByText(/Cooking:/)).toHaveCount(0);
});

test('checks the amounts when a recipe was cooked but never started', async ({ page }) => {
  await answerWith(page, [written]);
  await open(page, eggsAndButter(), '');
  await page.getByRole('button', { name: 'Something quick' }).click();
  await expect(page.getByRole('button', { name: 'Cook this' })).toBeVisible();
  await page.getByRole('button', { name: 'Done cooking' }).click();
  const eggs = page.getByRole('region', { name: 'Eggs' });
  await expect(eggs.getByLabel('Amount')).toHaveValue('4');
  await eggs.getByLabel('Amount').fill('5');
  await page.getByRole('button', { name: 'Update kitchen' }).click();
  await expect(page.getByRole('heading', { name: 'Kitchen updated' })).toBeVisible();
  await expect(page.getByText('Omelette', { exact: true })).toBeVisible();
  expect((await amounts(page))[0]).toBe(7);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Enter it myself' }).click();
  await expect(eggs.getByLabel('Amount')).toHaveValue('4');
  await page.getByRole('button', { name: 'Update kitchen' }).click();
  await expect.poll(async () => (await amounts(page))[0]).toBe(8);
});

test('leaves the kitchen out when asked, and remembers that', async ({ page }) => {
  const requests = await answerWith(page, ['Hi.']);
  await open(page, eggsAndButter(), '');
  await page.getByLabel('Include my kitchen').click();
  await expect(page.getByLabel('Include my kitchen')).not.toBeChecked();
  await page.reload();
  await expect(page.getByLabel('Include my kitchen')).not.toBeChecked();
  await say(page, 'Hello');
  await expect(page.getByRole('log')).toContainText('Hi.');
  expect(requests[0].messages).toEqual([{ role: 'user', content: 'Hello' }]);
});

test('sends a photo without saving it', async ({ page }) => {
  const requests = await answerWith(page, ['Looks cooked.']);
  await open(page, eggsAndButter(), '');
  const png = await page.screenshot();
  await page
    .getByLabel('Photos to send')
    .setInputFiles({ name: 'pan.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByRole('button', { name: 'Remove photo 1' })).toBeVisible();
  await say(page, 'Is it done?');
  await expect(page.getByText('Looks cooked.')).toBeVisible();
  expect(JSON.stringify(requests[0].messages[0].content)).toContain('data:image/jpeg;base64,');
  expect(JSON.stringify(await saved(page))).not.toContain('base64');
  await page.reload();
  await expect(page.getByText('Photo no longer kept')).toBeVisible();
});

test('says what is missing and shops for it', async ({ page }) => {
  await answerWith(page, [
    { ...written, steps: ['Whisk the eggs with cilantro.', 'Cook in the butter.'] },
    { ...written, steps: ['Whisk the eggs with cilantro.', 'Cook in the butter.'] },
    { ...written, steps: ['Whisk the eggs with cilantro.', 'Cook in the butter.'] },
  ]);
  await open(page, eggsAndButter(), '');
  await choose(page, 'Write a recipe');
  await expect(page.getByText('Not in your kitchen: cilantro.')).toBeVisible();
  await page.getByRole('button', { name: 'Cook this' }).click();
  await choose(page, 'Cancel cooking');
  await expect.poll(async () => (await saved(page)).cooking).toBeUndefined();
  expect(await amounts(page)).toEqual([12, 1, 3]);
});
