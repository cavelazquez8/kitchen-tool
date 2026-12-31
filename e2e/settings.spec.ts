import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { AI, answerWith, expectNoSidewaysScroll, kitchen, omelette, open, saved } from './helpers';

test('connects, checks and disconnects the AI', async ({ page }) => {
  await answerWith(page, []);
  await open(page, kitchen([]), '#/settings', false);
  await page.getByLabel('Address').fill('my-computer.my-network.ts.net');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Connected. Using test-model.')).toBeVisible();
  await expect(page.getByLabel('Address')).toHaveValue(AI);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Check connection' })).toBeVisible();
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.goto('/#/cook');
  await expect(page.getByRole('button', { name: 'Connect your AI' })).toBeVisible();
});

test('backs up everything and restores it only after asking', async ({ page }) => {
  const state = kitchen([['Eggs', 6, 'each', 'fridge', 5]], {
    recipes: [omelette],
    shopFor: [{ recipe: omelette }],
    cooking: { id: 'c', title: 'Omelette', startedOn: '2026-12-30', recipe: omelette, step: 1 },
    chatHistory: [{ id: 'm', role: 'user', text: 'Four eggs' }],
    countedThrough: 'm',
    lastCook: {
      sessionId: 'b',
      title: 'Omelette',
      date: '2026-12-29',
      changes: [{ batchId: 'b0', name: 'Eggs', amount: 4, unit: 'each', left: 6, about: true }],
      notes: ['Check the butter.'],
      undone: true,
      session: { id: 'b', title: 'Omelette', startedOn: '2026-12-29', afterMessageId: 'a' },
    },
  });
  await open(page, state, '#/settings');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup' }).click();
  const file = await readFile(await (await download).path());

  await open(page, kitchen([['Milk', 1, 'L', 'fridge']]), '#/settings');
  const picker = page.getByLabel('Backup file');
  await picker.setInputFiles({
    name: 'x.json',
    mimeType: 'application/json',
    buffer: Buffer.from('not json'),
  });
  await expect(page.getByText('That file isn’t a Mise backup.')).toBeVisible();
  const backup = { name: 'mise.json', mimeType: 'application/json', buffer: file };
  await picker.setInputFiles(backup);
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  expect((await saved(page)).products[0].name).toBe('Milk');
  await picker.setInputFiles(backup);
  await page.getByRole('dialog').getByRole('button', { name: 'Replace' }).click();
  await expect(page.getByText('Kitchen restored.')).toBeVisible();
  expect(await saved(page)).toEqual(state);
});

test('keeps tools and the one way to copy the inventory', async ({ page }) => {
  await open(page, kitchen([['Eggs', 6, 'each', 'fridge']]), '#/settings');
  await page.getByLabel('Tool', { exact: true }).fill('Air fryer');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove Air fryer' })).toBeVisible();
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('blocked')) },
    }),
  );
  await page.getByRole('button', { name: 'Copy inventory' }).click();
  await expect(page.getByLabel('Inventory text')).toHaveValue(/Eggs[\s\S]*Air fryer/);
  await expectNoSidewaysScroll(page);
});

test('never overwrites a kitchen it cannot read', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('kitchen-wrapper.inventory.v1', '{"broken'));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Your original data has been kept');
  await page.goto('/#/add');
  await page.getByLabel('What did you get?').fill('eggs');
  await page.getByRole('button', { name: 'Put away' }).click();
  await expect(page.locator('.toast')).toContainText('original data has been kept');
  expect(await page.evaluate(() => localStorage.getItem('kitchen-wrapper.inventory.v1'))).toBe(
    '{"broken',
  );
});
