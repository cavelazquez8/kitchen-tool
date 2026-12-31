import { describe, expect, it } from 'vitest';
import { carryOutAll } from '../domain/say';
import type { InventoryState } from '../domain/types';
import { newsRequest, readNews } from './news';

const state: InventoryState = {
  products: [{ id: 'e', name: 'Eggs', isStaple: false }],
  batches: [
    {
      id: 'e',
      productId: 'e',
      location: 'fridge',
      quantity: 6,
      unit: 'each',
      purchasedOn: '2026-12-01',
      expiresOn: null,
    },
  ],
  tools: [],
};
const change = (what: string, food: string, amount: number | null = null, unit = 'each') => ({
  what,
  food,
  amount,
  unit,
});

describe('news only the AI can take apart', () => {
  it('sends the words and the food, and nothing hidden', () => {
    const { text } = newsRequest('We finished most of the eggs', state);
    expect(text).toContain('“We finished most of the eggs”');
    expect(text).toContain('- Eggs: 6');
  });
  it('turns the answer into the same changes code makes', () => {
    const said = readNews(
      JSON.stringify({
        changes: [
          change('got', 'smoked salmon', 200, 'g'),
          change('used', 'eggs', 2),
          change('need', 'bagels', 0),
          change('finished', 'caviar'),
        ],
      }),
      state,
    );
    const { state: after, lines } = carryOutAll(state, said);
    expect(lines).toEqual([
      '+ Smoked salmon · 200 g · fridge',
      '− Eggs · 2 · 4 left',
      '+ Bagels · shopping list',
    ]);
    expect(after.batches[0].quantity).toBe(4);
  });
  it('refuses an answer that was cut off', () => {
    expect(() => readNews('{"changes":[{"what"', state)).toThrow('didn’t finish');
  });
});
