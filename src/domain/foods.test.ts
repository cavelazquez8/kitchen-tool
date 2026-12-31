import { describe, expect, it } from 'vitest';
import {
  addIncoming,
  amountText,
  findFood,
  groupFoods,
  guessLocation,
  incomingItem,
  incomingProblem,
  parseItems,
} from './foods';
import { createEmptyInventory, isInventoryState, type Batch, type InventoryState } from './types';

let count = 0;
function kitchen(
  ...rows: [name: string, quantity: number | null, unit: string, more?: Partial<Batch>][]
): InventoryState {
  const state = createEmptyInventory();
  for (const [name, quantity, unit, more] of rows) {
    const id = `b${++count}`;
    const staple = !!more?.stapleStatus;
    state.products.push({ id: `p-${id}`, name, isStaple: staple });
    state.batches.push({
      id,
      productId: `p-${id}`,
      location: 'fridge',
      quantity,
      unit,
      purchasedOn: '2026-12-01',
      expiresOn: null,
      ...more,
    });
  }
  return state;
}

describe('one row per food', () => {
  it('joins spellings, plurals, and brands without merging the saved products', () => {
    const state = kitchen(
      ['Egg', 6, 'each'],
      ['Eggs', 12, 'each'],
      ['Burger bun', 2, 'each'],
      ['Burger buns', 4, 'each'],
      ['Whole Milk', 1, 'gal'],
      ['whole milk', 1, 'qt'],
    );
    const foods = groupFoods(state);
    expect(foods.map((food) => food.name)).toEqual(['Burger bun', 'Egg', 'whole milk']);
    expect(amountText(foods[1].purchases)).toBe('18');
    expect(amountText(foods[2].purchases)).toBe('1.25 gal');
    expect(state.products).toHaveLength(6);
  });
  it('keeps different foods apart', () => {
    const state = kitchen(
      ['Milk', 1, 'L'],
      ['Almond milk', 1, 'L'],
      ['Couscous', 1, 'package'],
      ['Rice', 1, 'kg'],
      ['Rice flour', 1, 'kg'],
      ['Molasses', 1, 'bottle'],
    );
    expect(groupFoods(state)).toHaveLength(6);
  });
  it('shows mixed units and unknown amounts honestly', () => {
    const state = kitchen(
      ['Rice', 2, 'lb'],
      ['Rice', 1, 'package'],
      ['Rice', null, 'each'],
      ['Tofu', 0, 'each'],
      ['Salt', null, 'each', { stapleStatus: 'stocked' }],
      ['Oil', null, 'each', { stapleStatus: 'low' }],
      ['Kale', null, 'each'],
    );
    const text = (name: string) => amountText(findFood(state, name)!.purchases);
    expect(text('rice')).toBe('2 lb + 1 package + some');
    expect(text('tofu')).toBe('None left');
    expect(text('salt')).toBe('Stocked');
    expect(text('oil')).toBe('Running low');
    expect(text('kale')).toBe('Some');
  });
});

describe('adding food', () => {
  it('reads several items at once', () => {
    expect(parseItems('2 lb chicken thighs, 12 eggs\nmilk; 1.5 cups rice, 3 large onions')).toEqual(
      [
        { name: 'Chicken thighs', quantity: 2, unit: 'lb' },
        { name: 'Eggs', quantity: 12, unit: 'each' },
        { name: 'Milk', quantity: null, unit: 'each' },
        { name: 'Rice', quantity: 1.5, unit: 'cup' },
        { name: 'Onions', quantity: 3, unit: 'each' },
      ],
    );
  });
  it('puts food where it was last kept, else where it usually goes', () => {
    const state = kitchen(['Bread', 1, 'each', { location: 'freezer' }]);
    expect(guessLocation(state, 'bread')).toBe('freezer');
    expect(guessLocation(state, 'Frozen peas')).toBe('freezer');
    expect(guessLocation(state, 'Brown rice')).toBe('pantry');
    expect(guessLocation(state, 'Peanut butter')).toBe('pantry');
    expect(guessLocation(state, 'Butter')).toBe('fridge');
    expect(guessLocation(state, 'Mystery', 'pantry')).toBe('pantry');
  });
  it('adds a new purchase, reuses the product, and clears the shopping rows', () => {
    const state: InventoryState = {
      ...kitchen(['Eggs', 2, 'each', { expiresOn: '2027-01-05' }]),
      shoppingList: [
        { id: 's1', name: 'Eggs', quantity: 12, unit: 'each', checked: true, status: 'missing' },
        { id: 's2', name: 'Milk', quantity: null, unit: '', checked: false, status: 'check' },
      ],
    };
    const item = {
      ...incomingItem(state, { name: 'eggs', quantity: 12, unit: 'each' }),
      shoppingIds: ['s1'],
    };
    const next = addIncoming(state, [item]);
    expect(next.products).toHaveLength(1);
    expect(next.batches.map((batch) => batch.quantity)).toEqual([2, 12]);
    expect(next.batches[0].expiresOn).toBe('2027-01-05');
    expect(next.shoppingList!.map((row) => row.id)).toEqual(['s2']);
    expect(isInventoryState(next)).toBe(true);
    // Saving the same page twice adds nothing.
    expect(addIncoming(next, [item]).batches).toHaveLength(2);
  });
  it('never matches a food by part of its name', () => {
    const next = addIncoming(createEmptyInventory(), [
      incomingItem(createEmptyInventory(), {
        name: 'Chicken flavored noodle soup',
        quantity: 1,
        unit: 'can',
      }),
    ]);
    expect(next.products[0].ingredientName).toBe('Chicken flavored noodle soup');
  });
  it('explains what needs fixing', () => {
    const item = incomingItem(createEmptyInventory(), { name: 'Tea', quantity: 1, unit: 'each' });
    expect(incomingProblem(item)).toBeNull();
    expect(incomingProblem({ ...item, name: ' ' })).toMatch(/name/);
    expect(incomingProblem({ ...item, quantity: '-1' })).toMatch(/above zero/);
    expect(incomingProblem({ ...item, expiresOn: '2027-02-31' })).toMatch(/date/);
  });
});
