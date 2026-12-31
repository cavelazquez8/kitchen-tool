import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InventoryState } from '../domain/types';
import type { Recipe } from '../recipes/types';
import { checkRecipe, recipeFromText, recipeRequest, strayFoods, writeRecipe } from './recipe';

const kitchen = (...foods: [string, number | null, string, string?][]): InventoryState => ({
  products: foods.map(([name], i) => ({ id: `p${i}`, name, isStaple: false })),
  batches: foods.map(([, quantity, unit, expiresOn], i) => ({
    id: `b${i}`,
    productId: `p${i}`,
    location: 'fridge',
    quantity,
    unit,
    purchasedOn: '2026-12-01',
    expiresOn: expiresOn ?? null,
  })),
  tools: [{ id: 't', name: 'Air fryer' }],
});
const recipe = (ingredients: [string, number, string][], ...steps: string[]): Recipe => ({
  id: 'r',
  title: 'Dinner',
  servings: 2,
  ingredients: ingredients.map(([name, quantity, unit]) => ({ name, quantity, unit })),
  steps,
  source: { type: 'ai' },
});

describe('checking a recipe against the kitchen', () => {
  const state = kitchen(
    ['Eggs', 6, 'each'],
    ['White rice', 5, 'lb'],
    ['Peanut butter', 1, 'package'],
    ['Rice vinegar', 1, 'bottle'],
    ['Chicken thighs', 2, 'lb'],
    ['Cherry tomatoes', 1, 'package'],
  );
  it('finds food that only the wording mentions', () => {
    const steps = ['Fry the rice in butter.', 'Top with cilantro and berries of any kind.'];
    const { missing } = checkRecipe(recipe([['White rice', 1, 'cup']], ...steps), state);
    expect(missing.sort()).toEqual(['butter', 'cilantro']);
  });
  it('accepts short names, cuts, plurals, water, and kitchen tools', () => {
    const { missing, short } = checkRecipe(
      recipe(
        [
          ['White rice', 1, 'cup'],
          ['Chicken thighs', 1, 'lb'],
          ['Eggs', 2, 'each'],
        ],
        'Cook the rice in a rice cooker with 2 cups water. Brown the chicken on a cookie sheet.',
        'Whisk each egg with the rice vinegar and add the tomatoes.',
      ),
      state,
    );
    expect({ missing, short }).toEqual({ missing: [], short: [] });
  });
  it('names what there is too little of', () => {
    expect(checkRecipe(recipe([['Eggs', 8, 'each']], 'Boil.'), state).short).toEqual(['Eggs']);
    expect(checkRecipe(recipe([['Eggs', 4, 'each']], 'Boil.'), state, 6).short).toEqual(['Eggs']);
  });
  it('does not treat one food’s name inside another as the food itself', () => {
    expect(strayFoods(recipe([], 'Add rice.'), ['rice vinegar'])).toEqual(['rice']);
    expect(strayFoods(recipe([], 'Add butter.'), ['peanut butter'])).toEqual(['butter']);
    expect(strayFoods(recipe([], 'Add peanut butter.'), ['peanut butter'])).toEqual([]);
  });
});

describe('asking for a recipe', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (food: string, amount: number, step: string) =>
    new Response(
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {
              content: JSON.stringify({
                title: 'Eggs',
                servings: 1,
                minutes: 5,
                ingredients: [
                  { food, amount, unit: 'each' },
                  { food, amount: 1, unit: 'each' },
                ],
                steps: [step],
              }),
            },
          },
        ],
      })}\n\ndata: [DONE]\n\n`,
    );
  const state = kitchen(['Eggs', 6, 'each'], ['Old milk', 1, 'L', '2020-01-01']);

  it('offers only food that is here and in date, and says so in plain sight', () => {
    const { text, schema } = recipeRequest('Something quick', state);
    expect(text).toMatch(/^Something quick\n/);
    expect(text).toContain('- Eggs: 6 each');
    expect(text).toContain('My tools: Air fryer');
    expect(recipeRequest('', kitchen(['Garlic', 2, 'each'])).text).toContain('Garlic: 2 heads');
    expect(JSON.stringify(schema)).toContain('"enum":["Eggs"]');
    expect(() => recipeRequest('', kitchen(['Tofu', 0, 'each']))).toThrow(/Add some food/);
  });
  it('sends a recipe back when code finds a problem, and keeps the better one', async () => {
    const fetcher = vi
      .fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(answer('Eggs', 2, 'Fry the eggs in butter.'))
      .mockResolvedValueOnce(answer('Eggs', 2, 'Boil the eggs.'));
    vi.stubGlobal('fetch', fetcher);
    const sent: string[] = [];
    const written = await writeRecipe('https://a.b.ts.net', recipeRequest('', state), state, {
      onSent: (text) => sent.push(text),
    });
    expect(written.steps).toEqual(['Boil the eggs.']);
    expect(written.ingredients).toEqual([{ name: 'Eggs', quantity: 3, unit: 'each' }]);
    const second = JSON.parse(String(fetcher.mock.calls[1][1].body));
    expect(second.messages.map((turn: { role: string }) => turn.role)).toEqual([
      'user',
      'assistant',
      'user',
    ]);
    expect(sent.at(-1)).toContain('butter isn’t in my kitchen');
  });
  it('gives up after two corrections and returns the closest recipe', async () => {
    const fetcher = vi.fn(() => Promise.resolve(answer('Eggs', 2, 'Fry the eggs in butter.')));
    vi.stubGlobal('fetch', fetcher);
    const written = await writeRecipe('https://a.b.ts.net', recipeRequest('', state), state);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(checkRecipe(written, state).missing).toEqual(['butter']);
  });
});

it('reads a recipe out of ordinary chat text, and nothing out of advice', () => {
  const text =
    '## Fried rice\n**Ingredients**\n- 2 cups rice\n- 3 eggs\n\n1. Cook rice.\n2. Add eggs.';
  expect(recipeFromText(text, 'x')).toMatchObject({
    title: 'Fried rice',
    ingredients: [
      { name: 'rice', quantity: 2, unit: 'cup' },
      { name: 'eggs', quantity: 3, unit: 'each' },
    ],
    steps: ['Cook rice.', 'Add eggs.'],
  });
  expect(recipeFromText('- Keep it cold\n- Pat it dry', 'x')).toBeNull();
});
