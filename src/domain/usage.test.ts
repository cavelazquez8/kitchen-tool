import { describe, expect, it } from 'vitest';
import type { Recipe } from '../recipes/types';
import { applyUsage, finishCooking, recipeUses, reopenSession, undoCooking } from './usage';
import { isInventoryState, type Batch, type InventoryState } from './types';

const batch = (id: string, quantity: number | null, unit: string, more: Partial<Batch> = {}) => ({
  id,
  productId: id,
  location: 'fridge' as const,
  quantity,
  unit,
  purchasedOn: '2026-12-01',
  expiresOn: null,
  ...more,
});
function kitchen(foods: Record<string, Batch[]>, staples: string[] = []): InventoryState {
  const state: InventoryState = { products: [], batches: [], tools: [] };
  for (const [name, batches] of Object.entries(foods)) {
    state.products.push({ id: name, name, isStaple: staples.includes(name) });
    state.batches.push(...batches.map((item) => ({ ...item, productId: name })));
  }
  return state;
}
const left = (state: InventoryState) =>
  Object.fromEntries(state.batches.map((item) => [item.id, item.quantity]));

describe('taking food out of the kitchen', () => {
  it('uses the soonest date first and food past its date last', () => {
    const state = kitchen({
      Milk: [
        batch('undated', 1, 'L'),
        batch('expired', 1, 'L', { expiresOn: '2020-01-01' }),
        batch('later', 1, 'L', { expiresOn: '2099-02-01' }),
        batch('sooner', 1, 'L', { expiresOn: '2099-01-01' }),
      ],
    });
    const result = applyUsage(state, [{ food: 'milk', amount: 1500, unit: 'mL' }]);
    expect(left(result.state)).toEqual({ undated: 1, expired: 1, later: 0.5, sooner: 0 });
    expect(result.notes).toEqual([]);
  });
  it('stops at zero and says so', () => {
    const result = applyUsage(kitchen({ Eggs: [batch('e', 2, 'each')] }), [
      { food: 'egg', amount: 3, unit: 'each' },
    ]);
    expect(left(result.state)).toEqual({ e: 0 });
    expect(result.notes[0]).toMatch(/more than was recorded/);
  });
  it('compares cups with pounds by usual weight, and marks it', () => {
    const state = kitchen({
      Rice: [batch('r', 5, 'lb')],
      Garlic: [batch('g', 2, 'each')],
      Oats: [batch('o', 500, 'g')],
      Salsa: [batch('s', 1, 'package')],
    });
    const result = applyUsage(state, [
      // The share is ignored whenever the amount itself can be compared.
      { food: 'rice', amount: 2, unit: 'cup', share: 1 },
      { food: 'garlic', amount: 3, unit: 'clove', share: 0.9 },
      { food: 'oats', amount: 100, unit: 'g', share: 0.9 },
      { food: 'salsa', amount: 1, unit: 'cup', share: 0.5 },
    ]);
    const now = left(result.state);
    expect(now.r).toBeCloseTo(4.16, 1);
    expect(now).toMatchObject({ g: 1.7, o: 400, s: 0.5 });
    expect(result.changes.map((change) => change.about)).toEqual([true, true, undefined, true]);
  });
  it('changes nothing when the amount is unclear', () => {
    const state = kitchen({ Salsa: [batch('r', 2, 'lb')], Kale: [batch('k', null, 'each')] });
    const result = applyUsage(state, [
      { food: 'salsa', amount: 1, unit: 'cup', share: 1 },
      { food: 'kale', amount: 1, unit: 'cup' },
      { food: 'saffron', amount: 1, unit: 'pinch' },
    ]);
    expect(left(result.state)).toEqual({ r: 2, k: null });
    expect(result.changes).toEqual([]);
    expect(result.notes).toHaveLength(3);
  });
  it('leaves stocked staples alone until one is finished', () => {
    const state = kitchen({ Salt: [batch('s', null, 'each')] }, ['Salt']);
    expect(applyUsage(state, [{ food: 'salt', amount: 1, unit: 'tsp' }])).toEqual({
      state,
      changes: [],
      notes: [],
    });
    const gone = applyUsage(state, [{ food: 'salt', amount: null, unit: '', finished: true }]);
    expect(gone.state.batches[0]).toMatchObject({ quantity: 0, stapleStatus: 'empty' });
  });
});

describe('finishing and undoing a session', () => {
  const start = (): InventoryState => ({
    ...kitchen({
      Eggs: [batch('e', 6, 'each')],
      Kale: [batch('k', null, 'each')],
      Salt: [batch('s', null, 'each', { stapleStatus: 'low' })],
    }),
    cooking: { id: 'c1', title: 'Omelette', startedOn: '2026-12-30' },
    chatHistory: [{ id: 'm1', role: 'user', text: 'Two eggs' }],
  });
  const uses = [
    { food: 'eggs', amount: 2, unit: 'each' },
    { food: 'kale', amount: null, unit: '', finished: true },
  ];
  it('can only ever take the food once', () => {
    const done = finishCooking(start(), 'c1', uses);
    expect(left(done)).toEqual({ e: 4, k: 0, s: null });
    expect(done.cooking).toBeUndefined();
    expect(done.lastCook).toMatchObject({ title: 'Omelette', session: { id: 'c1' } });
    expect(done.countedThrough).toBe('m1');
    expect(isInventoryState(done)).toBe(true);
    expect(() => finishCooking(done, 'c1', uses)).toThrow(/already finished/);
  });
  it('gives food back on top of newer edits, once', () => {
    const done = finishCooking(start(), 'c1', uses);
    done.batches[0].quantity = 10;
    const undone = undoCooking(done, 'c1');
    expect(left(undone)).toEqual({ e: 12, k: null, s: null });
    expect(undoCooking(undone, 'c1')).toBe(undone);
    expect(undoCooking(done, 'another')).toBe(done);
    // It can then be entered by hand, as a session of its own.
    expect(reopenSession(done)).toBe(done);
    const again = reopenSession(undone);
    expect(again.cooking).toMatchObject({ title: 'Omelette' });
    expect(() => finishCooking(again, 'c1', uses)).toThrow(/already finished/);
    expect(isInventoryState(again)).toBe(true);
  });
  it('skips food that was removed since', () => {
    const done = finishCooking(start(), 'c1', uses);
    done.batches = done.batches.filter((item) => item.id !== 'e');
    expect(left(undoCooking(done, 'c1'))).toEqual({ k: null, s: null });
  });
});

it('takes a recipe’s own amounts, scaled to the servings', () => {
  const recipe: Recipe = {
    id: 'r',
    title: 'Eggs',
    servings: 2,
    ingredients: [
      { name: 'eggs', quantity: 4, unit: 'each' },
      { name: 'saffron', quantity: 1, unit: 'pinch' },
    ],
    steps: ['Cook.'],
    source: { type: 'manual' },
  };
  expect(recipeUses(recipe, kitchen({ Eggs: [batch('e', 6, 'each')] }), 1)).toEqual([
    { food: 'egg', amount: 2, unit: 'each' },
  ]);
});
