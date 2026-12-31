// @ts-expect-error -- Node types are left out of the app; tests run in Node.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { canonicalIngredientName, KNOWN } from '../recipes/identity';
import { applyUsage, finishCooking, undoCooking } from './usage';
import type { Batch, InventoryState } from './types';

const kitchen = (rows: [string, number, string][]): InventoryState => ({
  products: rows.map(([name], i) => ({ id: `p${i}`, name, isStaple: false })),
  batches: rows.map(([, quantity, unit], i): Batch => ({
    id: `b${i}`,
    productId: `p${i}`,
    location: 'fridge',
    quantity,
    unit,
    purchasedOn: `2026-12-2${i}`,
    expiresOn: null,
  })),
  tools: [],
  cooking: { id: 'c', title: 'Dinner', startedOn: '2026-12-30' },
});

it('gives a name that stays the same when asked about again', () => {
  const { recipes } = JSON.parse(readFileSync('public/data/wikibooks-recipes.json', 'utf8')) as {
    recipes: { ingredients: { name: string }[] }[];
  };
  const names = new Set([
    ...KNOWN,
    'Peppers',
    ...recipes.flatMap((recipe) => recipe.ingredients.map(({ name }) => name)),
  ]);
  const changed = [...names].filter((name) => {
    const once = canonicalIngredientName(name);
    return canonicalIngredientName(once) !== once;
  });
  expect(changed).toEqual([]);
});
it('takes peppers, not black pepper', () => {
  const state = kitchen([['Peppers', 3, 'each']]);
  expect(
    applyUsage(state, [{ food: 'Peppers', amount: 1, unit: 'each' }]).state.batches[0].quantity,
  ).toBe(2);
});
it.each([[[null, null]], [[null, 1]], [[1, null]]])(
  'undoes two uses of one package (%s)',
  (amounts) => {
    const state = kitchen([['Rice', 2, 'package']]);
    const done = finishCooking(
      state,
      'c',
      amounts.map((amount) => ({ food: 'rice', amount, unit: 'package' })),
    );
    const opened = done.lastCook!.changes.filter((change) => change.opened);
    expect(opened.length).toBeLessThanOrEqual(1);
    const back = undoCooking(done, 'c').batches[0];
    expect([back.quantity, back.level]).toEqual([2, undefined]);
  },
);
it('takes cans from the canned food, or opens it when nothing says which', () => {
  const state = kitchen([
    ['Dried pinto beans', 1, 'bag'],
    ['Canned pinto beans', 3, 'package'],
  ]);
  state.products.forEach((product) => (product.ingredientName = 'Pinto beans'));
  const use = (unit: string) =>
    applyUsage(state, [{ food: 'pinto beans', amount: 2, unit }]).state.batches.map(
      (b) => b.quantity,
    );
  expect(use('can')).toEqual([1, 1]);
  expect(use('jar')).toEqual([1, 3]);
});
