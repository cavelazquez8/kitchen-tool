import { expect, type Page, type Route } from '@playwright/test';
import type { InventoryState } from '../src/domain/types';
import type { Recipe } from '../src/recipes/types';

export const AI = 'https://my-computer.my-network.ts.net';

export function day(offset: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
}

type FoodRow = [
  name: string,
  quantity: number | null,
  unit: string,
  location: 'fridge' | 'freezer' | 'pantry',
  expiresIn?: number,
];

export function kitchen(foods: FoodRow[], rest: Partial<InventoryState> = {}): InventoryState {
  return {
    products: foods.map(([name], index) => ({ id: `p${index}`, name, isStaple: false })),
    batches: foods.map(([, quantity, unit, location, expiresIn], index) => ({
      id: `b${index}`,
      productId: `p${index}`,
      location,
      quantity,
      unit,
      purchasedOn: day(-3),
      expiresOn: expiresIn === undefined ? null : day(expiresIn),
    })),
    tools: [],
    ...rest,
  };
}

export const omelette: Recipe = {
  id: 'omelette',
  title: 'Omelette',
  servings: 2,
  ingredients: [
    { name: 'Eggs', quantity: 4, unit: 'each' },
    { name: 'Butter', quantity: 1, unit: 'tbsp' },
  ],
  steps: ['Whisk the eggs.', 'Melt the butter and cook for 3 minutes.', 'Fold and serve.'],
  source: { type: 'ai', name: 'Your AI' },
};

/** Opens the app with a kitchen already saved, and with the AI connected unless told otherwise. */
export async function open(page: Page, state: InventoryState, hash = '', connected = true) {
  await page.goto('/');
  await page.evaluate(
    ([saved, address]) => {
      localStorage.setItem(
        'kitchen-wrapper.inventory.v1',
        JSON.stringify({ schemaVersion: 1, state: saved }),
      );
      if (address) localStorage.setItem('mise.local-ai.address.v1', address);
    },
    [state, connected ? AI : ''] as const,
  );
  await page.goto(`/${hash}`);
  await page.reload();
}

export async function saved(page: Page): Promise<InventoryState> {
  return page.evaluate(
    () => JSON.parse(localStorage.getItem('kitchen-wrapper.inventory.v1')!).state,
  );
}

export interface Request {
  messages: { role: string; content: unknown }[];
  response_format?: unknown;
}

/** Answers each request in turn. `null` stands for the computer being off. */
export async function answerWith(page: Page, answers: (string | object | null)[]) {
  const requests: Request[] = [];
  await page.route(`${AI}/**`, async (route: Route) => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (!route.request().url().endsWith('/chat'))
      return route.fulfill({ headers, json: { ready: true, model: 'test-model' } });
    requests.push(route.request().postDataJSON() as Request);
    const answer = answers.shift();
    if (answer === null || answer === undefined) return route.abort();
    const content = typeof answer === 'string' ? answer : JSON.stringify(answer);
    return route.fulfill({
      headers: { ...headers, 'content-type': 'text/event-stream' },
      body: `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`,
    });
  });
  return requests;
}

export async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
}

export const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name });

/** The kitchen side. On an open phone it is next to the chat. */
export const pane = (page: Page) => page.getByRole('main');
export const chat = (page: Page) => page.getByRole('region', { name: 'Chat' });
export const isWide = (page: Page) => page.viewportSize()!.width >= 640;

export async function say(page: Page, text: string) {
  await page.getByLabel('Message').fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
export async function choose(page: Page, action: string) {
  await page.getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('group', { name: 'Actions' }).getByRole('button', { name: action }).click();
}
