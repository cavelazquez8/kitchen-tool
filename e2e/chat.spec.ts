import { expect, test, type Page } from '@playwright/test';
import {
  answerWith,
  chat,
  expectNoSidewaysScroll,
  isWide,
  kitchen,
  omelette,
  open,
  pane,
  saved,
  say,
} from './helpers';

const basics = () =>
  kitchen([
    ['Eggs', 12, 'each', 'fridge'],
    ['Butter', 1, 'lb', 'fridge'],
    ['Salsa', 1, 'jar', 'fridge'],
  ]);
const amount = async (page: Page, index: number) => (await saved(page)).batches[index].quantity;

test('runs the kitchen from one line, showing first what it will do', async ({ page }) => {
  await open(page, basics(), '', false);
  const line = page.getByLabel('Message');
  await line.fill('got a dozen bagels and 2 lb chicken');
  const preview = page.getByLabel('What this will do');
  await expect(preview).toContainText(/Bagels.*12.*Chicken.*2 lb/s);
  await expect(page.getByText('Put away 2 foods')).toBeVisible();
  expect((await saved(page)).batches).toHaveLength(3);
  await line.press('Enter');
  await expect(line).toHaveValue('');
  const log = page.getByRole('log');
  await expect(log.getByRole('link', { name: 'Chicken' })).toBeVisible();
  expect((await saved(page)).batches).toHaveLength(5);
  if (isWide(page)) await expect(pane(page).getByRole('link', { name: /^Bagels/ })).toBeVisible();

  await say(page, 'used 3 eggs');
  await expect(log).toContainText('9 left');
  await say(page, 'undo');
  await expect(log.getByText('Undone')).toBeVisible();
  expect(await amount(page, 0)).toBe(12);

  await say(page, 'out of butter');
  await expect(log).toContainText('used up');
  expect((await saved(page)).shoppingList).toBeUndefined();
  await log.getByRole('button', { name: 'Add Butter to list' }).click();
  await expect.poll(async () => (await saved(page)).shoppingList?.length).toBe(1);
  await expect(log.getByRole('button', { name: 'Add Butter to list' })).toHaveCount(0);

  await say(page, 'ate some salsa');
  await log.getByRole('group', { name: 'Salsa left' }).getByRole('button', { name: 'Low' }).click();
  await expect.poll(async () => (await saved(page)).batches[2].level).toBe('low');
  await expectNoSidewaysScroll(page);

  // The conversation is still there after a reload, and still correct.
  await page.reload();
  await expect(log).toContainText('used 3 eggs');
  await expect(log.getByText('Undone')).toBeVisible();
});

test('answers from the kitchen at once, and says what it can do without the AI', async ({
  page,
}) => {
  await open(page, basics(), '', false);
  await page.getByLabel('Message').fill('do I have eggs?');
  await expect(page.getByLabel('What this will do')).toContainText(/Eggs.*12.*fridge/);
  await say(page, 'butter');
  const log = page.getByRole('log');
  await expect(log).toContainText('1 lb');
  await log.getByRole('button', { name: 'Need it' }).click();
  await expect(log).toContainText('shopping list');
  expect((await saved(page)).shoppingList![0].name).toBe('Butter');
  await say(page, 'Why is the sky blue?');
  await expect(log).toContainText('without your AI');
});

test('opens every action from the keyboard, and lets the AI have the last word', async ({
  page,
}) => {
  const requests = await answerWith(page, ['Lucky you.']);
  await open(page, basics());
  const line = page.getByLabel('Message');
  await line.fill('/sc');
  await expect(page.getByRole('group', { name: 'Actions' }).getByRole('button')).toHaveCount(1);
  await line.press('Enter');
  await expect(page.getByRole('heading', { name: 'Scan' })).toBeVisible();
  await page.goto('/#/');
  await line.fill('got eggs');
  await page.getByRole('button', { name: 'Just ask' }).click();
  await expect(page.getByRole('log')).toContainText('Lucky you.');
  expect(requests[0].messages[0].content).toContain('got eggs');
  expect((await saved(page)).batches).toHaveLength(3);
});

test('lets the AI sort out loose news, with a receipt and Undo', async ({ page }) => {
  const requests = await answerWith(page, [
    {
      changes: [
        { what: 'got', food: 'smoked salmon', amount: null, unit: 'each' },
        { what: 'used', food: 'Eggs', amount: 4, unit: 'each' },
      ],
    },
  ]);
  await open(page, basics());
  await page
    .getByLabel('Message')
    .fill('My sister brought home smoked salmon and we ate it with four of the eggs');
  await expect(page.getByText('Update your kitchen')).toBeVisible();
  await page.getByLabel('Message').press('Enter');
  const log = page.getByRole('log');
  await expect(log).toContainText('Smoked salmon');
  await expect(log).toContainText('8 left');
  expect(requests[0].messages.map((turn) => turn.role)).toEqual(['user']);
  await log.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => amount(page, 0)).toBe(12);
  expect((await saved(page)).batches).toHaveLength(3);
});

test('opens and folds without losing your place', async ({ page }) => {
  test.skip(isWide(page), 'Starts from a closed phone.');
  await open(page, basics());
  await page.getByLabel('Message').fill('How long do eggs');
  await expect(pane(page)).toHaveCount(0);
  await page.setViewportSize({ width: 829, height: 690 });
  await expect(chat(page)).toBeVisible();
  await expect(pane(page).getByRole('heading', { name: 'Kitchen' })).toBeVisible();
  await expect(page.getByLabel('Message')).toHaveValue('How long do eggs');
  // The two halves meet on the fold, in the middle.
  const half = (await chat(page).boundingBox())!;
  expect(Math.abs(half.x + half.width - 829 / 2)).toBeLessThan(1);

  await pane(page)
    .getByRole('link', { name: /^Salsa/ })
    .click();
  await page.setViewportSize({ width: 412, height: 915 });
  await expect(page.getByRole('heading', { name: 'Salsa' })).toBeVisible();
  await expect(chat(page)).toHaveCount(0);

  // Folded while using the chat, the chat is what stays.
  await page.setViewportSize({ width: 829, height: 690 });
  await page.getByLabel('Message').click();
  await page.setViewportSize({ width: 412, height: 915 });
  await expect(page.getByLabel('Message')).toHaveValue('How long do eggs');
  await expect(pane(page)).toHaveCount(0);
});

test('stands half open on the counter, with the step above the fold', async ({ page }) => {
  test.skip(page.viewportSize()!.width !== 896, 'One size is enough for this.');
  const state = { ...basics(), cooking: { id: 'c', title: 'Omelette', startedOn: '2026-12-30' } };
  await open(page, { ...state, cooking: { ...state.cooking, recipe: omelette, step: 1 } });
  const device = await page.context().newCDPSession(page);
  const fold = (orientation: 'horizontal' | 'vertical', offset: number, maskLength: number) =>
    device.send('Emulation.setDeviceMetricsOverride', {
      width: 896,
      height: 864,
      deviceScaleFactor: 1,
      mobile: true,
      devicePosture: { type: 'folded' },
      displayFeature: { orientation, offset, maskLength },
    });
  const boxOf = async (name: string) => (await page.getByRole('button', { name }).boundingBox())!;
  await fold('horizontal', 432, 0);
  await expect.poll(async () => (await chat(page).boundingBox())!.y).toBe(432);
  const next = await boxOf('Next step');
  expect(next.y + next.height).toBeLessThanOrEqual(432);
  await expect(page.getByLabel('Message')).toBeVisible();

  // Held like a book, nothing sits on the hinge.
  await fold('vertical', 438, 20);
  await expect.poll(async () => (await pane(page).boundingBox())!.x).toBe(458);
  const half = (await chat(page).boundingBox())!;
  expect(half.x + half.width).toBeLessThanOrEqual(438);
});

test('swipes a food away or onto the list', async ({ page }) => {
  test.skip(page.viewportSize()!.width !== 412, 'Fingers only.');
  await open(page, basics(), '#/kitchen');
  const device = await page.context().newCDPSession(page);
  const swipe = async (name: RegExp, by: number) => {
    const box = (await page.getByRole('link', { name }).boundingBox())!;
    const y = box.y + box.height / 2;
    const x = box.x + box.width / 2;
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: number) =>
      device.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: at === undefined ? [] : [{ x: at, y }],
      });
    await touch('touchStart', x);
    for (let step = 1; step <= 8; step++) await touch('touchMove', x + (by * step) / 8);
    await touch('touchEnd');
  };
  // A short pull does nothing, and doesn't open the food either.
  await swipe(/^Eggs/, -40);
  await swipe(/^Butter/, -140);
  await expect(page.getByText('Butter used up.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Kitchen' })).toBeVisible();
  expect(await amount(page, 0)).toBe(12);
  expect(await amount(page, 1)).toBe(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => amount(page, 1)).toBe(1);
  await swipe(/^Eggs/, 140);
  await expect.poll(async () => (await saved(page)).shoppingList?.[0].name).toBe('Eggs');
});
