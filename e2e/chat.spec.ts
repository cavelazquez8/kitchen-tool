import { expect, test, type Page } from '@playwright/test';
import { openSettings } from './helpers/settings';

const address = 'https://my-computer.my-network.ts.net';

async function openChat(page: Page) {
  await page
    .getByRole('button', { name: 'Chat', exact: true })
    .filter({ visible: true })
    .first()
    .click();
}

test('connects once in Settings, chats with the kitchen included, and keeps the chat', async ({
  page,
}) => {
  const requests: { messages: { role: string; content: string }[] }[] = [];
  await page.route(`${address}/health`, (route) =>
    route.fulfill({ json: { ready: true, model: 'qwen4' } }),
  );
  await page.route(`${address}/chat`, (route) => {
    requests.push(route.request().postDataJSON());
    const long = Array.from({ length: 40 }, (_, index) => `\n${index + 1}. Stir once more.`);
    const events = ['Make **fried rice**.', ...long].map(
      (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
    );
    return route.fulfill({
      contentType: 'text/event-stream',
      body: `${events.join('')}data: [DONE]\n\n`,
    });
  });
  await page.addInitScript(() => {
    if (localStorage.getItem('kitchen-wrapper.inventory.v1')) return;
    localStorage.setItem('mise.gemini.connection.v1', 'left over from the cloud version');
    localStorage.setItem(
      'kitchen-wrapper.inventory.v1',
      JSON.stringify({
        schemaVersion: 1,
        state: {
          products: [{ id: 'eggs', name: 'Eggs', isStaple: false }],
          batches: [
            {
              id: 'b',
              productId: 'eggs',
              location: 'fridge',
              quantity: 6,
              unit: 'each',
              purchasedOn: '2026-12-01',
              expiresOn: null,
            },
          ],
          tools: [],
        },
      }),
    );
  });
  await page.goto('/');
  await openChat(page);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByRole('textbox', { name: 'Address' }).fill('example.com');
  await settings.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(settings.getByRole('alert')).toContainText('Tailscale address');
  await settings.getByRole('textbox', { name: 'Address' }).fill(address.replace('https://', ''));
  await settings.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(settings.getByRole('status')).toHaveText('Connected. Using qwen4.');
  await settings.getByRole('button', { name: 'Close', exact: true }).click();

  const message = page.getByRole('textbox', { name: 'Message' });
  await message.fill('What can I make?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('log')).toContainText('Make fried rice.');
  await expect(message).toHaveValue('');
  expect(requests).toHaveLength(1);
  expect(requests[0].messages).toHaveLength(1);
  expect(requests[0].messages[0].role).toBe('user');
  expect(requests[0].messages[0].content).toContain('- Eggs: 6 each, fridge');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  for (const control of [message, page.getByRole('button', { name: 'Send', exact: true })])
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // The next question must come into view even after an answer longer than the screen.
  await message.fill('And for dessert?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.chat-turn.assistant')).toHaveCount(2);
  await expect(page.locator('.chat-turn.user').last()).toBeInViewport();

  await page.reload();
  expect(await page.evaluate(() => localStorage.getItem('mise.gemini.connection.v1'))).toBeNull();
  await openChat(page);
  await expect(page.getByRole('log')).toContainText('fried rice');
  await openSettings(page);
  await expect(page.getByRole('textbox', { name: 'Address' })).toHaveValue(address);
});
