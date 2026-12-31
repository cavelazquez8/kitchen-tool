import { describe, expect, it } from 'vitest';
import type { Recipe } from '../recipes/types';
import { addToList, ranOut, shopForRecipe, stopShoppingFor } from './shopping';
import { isInventoryState, type InventoryState } from './types';

const recipe = (id: string, ...ingredients: [string, number | null, string][]): Recipe => ({
  id,
  title: id,
  servings: 2,
  ingredients: ingredients.map(([name, quantity, unit]) => ({ name, quantity, unit })),
  steps: ['Cook.'],
  source: { type: 'manual' },
});
const kitchen: InventoryState = {
  products: [
    { id: 'e', name: 'Eggs', isStaple: false },
    { id: 't', name: 'Tofu', isStaple: false },
  ],
  batches: [
    {
      id: 'e',
      productId: 'e',
      location: 'fridge',
      quantity: 4,
      unit: 'each',
      purchasedOn: '2026-12-01',
      expiresOn: null,
    },
    {
      id: 't',
      productId: 't',
      location: 'fridge',
      quantity: 0,
      unit: 'package',
      purchasedOn: '2026-12-01',
      expiresOn: null,
    },
  ],
  tools: [],
};
const rows = (state: InventoryState) =>
  (state.shoppingList ?? []).map((row) => [row.name, row.quantity, row.unit]);

describe('the shopping list', () => {
  it('raises an amount instead of repeating a food', () => {
    let state = addToList(kitchen, [{ name: 'Onion', quantity: 2, unit: 'each' }]);
    state = addToList(state, [
      { name: 'Onions', quantity: 1, unit: 'each' },
      { name: 'onion', quantity: null, unit: 'each' },
      { name: 'Milk', quantity: null, unit: 'each' },
      { name: 'milk', quantity: 1, unit: 'gal' },
    ]);
    expect(rows(state)).toEqual([
      ['Onion', 3, 'each'],
      ['Milk', 1, 'gal'],
    ]);
  });
  it('counts shared food once across recipes, and forgets a recipe cleanly', () => {
    let state = addToList(kitchen, [{ name: 'Milk', quantity: null, unit: 'each' }]);
    state = shopForRecipe(state, recipe('Omelette', ['eggs', 3, 'each'], ['milk', 1, 'cup']));
    expect(rows(state)).toEqual([['Milk', null, 'each']]);
    state = shopForRecipe(state, recipe('Cake', ['eggs', 3, 'each'], ['flour', 2, 'cup']));
    expect(rows(state).slice(1)).toEqual([
      ['eggs', 2, 'each'],
      ['flour', 2, 'cup'],
    ]);
    expect(isInventoryState(state)).toBe(true);
    state = stopShoppingFor(state, 'Cake');
    expect(rows(state)).toEqual([['Milk', null, 'each']]);
  });
  it('does not ask again for food already in the basket', () => {
    let state = shopForRecipe(kitchen, recipe('Cake', ['flour', 2, 'cup']));
    state.shoppingList![0].checked = true;
    state = shopForRecipe(state, recipe('Bread', ['flour', 3, 'cup'], ['yeast', 1, 'tsp']));
    expect(rows(state)).toEqual([
      ['flour', 2, 'cup'],
      ['yeast', 1, 'tsp'],
    ]);
  });
  it('suggests what ran out until it is listed', () => {
    expect(ranOut(kitchen)).toEqual(['Tofu']);
    expect(ranOut(addToList(kitchen, [{ name: 'tofu', quantity: null, unit: '' }]))).toEqual([]);
  });
});
