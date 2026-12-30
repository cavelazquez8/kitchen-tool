import { describe, expect, it } from 'vitest';
import type { Batch, InventoryState, Product } from '../domain/types';
import { buildMessages, kitchenText } from './messages';

function kitchen(
  items: (Partial<Product> & Partial<Omit<Batch, 'id'>> & { name: string })[],
): InventoryState {
  return {
    products: items.map((item, index) => ({
      id: `p${index}`,
      name: item.name,
      isStaple: item.isStaple ?? false,
      ...(item.brand ? { brand: item.brand } : {}),
    })),
    batches: items.map((item, index) => ({
      id: `b${index}`,
      productId: `p${index}`,
      location: item.location ?? 'fridge',
      quantity: item.quantity === undefined ? 1 : item.quantity,
      unit: item.unit ?? 'each',
      purchasedOn: '2026-12-01',
      expiresOn: item.expiresOn ?? null,
      ...(item.stapleStatus ? { stapleStatus: item.stapleStatus } : {}),
    })),
    tools: [{ id: 't', name: 'Air fryer' }],
  };
}

describe('what the AI is told about the kitchen', () => {
  it('lists each purchase plainly and never guesses', () => {
    const text = kitchenText(
      kitchen([
        { name: 'Eggs', quantity: 7, expiresOn: '2027-01-04' },
        { name: 'Milk', brand: 'Meadow', quantity: null, expiresOn: '2026-12-20' },
        { name: 'Finished jam', quantity: 0 },
        { name: 'Cumin', isStaple: true, quantity: null, location: 'pantry' },
        { name: 'Rice', isStaple: true, quantity: 0, location: 'pantry', stapleStatus: 'low' },
        { name: 'Salt', isStaple: true, quantity: null, stapleStatus: 'empty', location: 'pantry' },
      ]),
      '2026-12-30',
    );
    expect(text.split('\n')).toEqual([
      'My kitchen on 2026-12-30:',
      '- Eggs: 7 each, fridge, use by 2027-01-04',
      '- Milk (Meadow): amount unknown, fridge, past its date 2026-12-20',
      '- Cumin: in stock, pantry',
      'Tools: Air fryer',
    ]);
  });
  it('puts the current kitchen under the newest message only', () => {
    const history = [
      { id: '1', role: 'user' as const, text: 'Hi' },
      { id: '2', role: 'assistant' as const, text: 'Hello' },
    ];
    const messages = buildMessages(history, ' Dinner? ', { kitchen: kitchen([{ name: 'Eggs' }]) });
    expect(messages.map((item) => item.role)).toEqual(['user', 'assistant', 'user']);
    expect(messages[0].content).toBe('Hi');
    expect(messages[2].content).toMatch(/^Dinner\?\n\nMy kitchen on .*\n- Eggs/);
    expect(buildMessages([], 'Dinner?', {})).toEqual([{ role: 'user', content: 'Dinner?' }]);
  });
  it('drops the oldest turns of a very long chat, starting again at a question', () => {
    const history = Array.from({ length: 10 }, (_, index) => ({
      id: String(index),
      role: index % 2 ? ('assistant' as const) : ('user' as const),
      text: String(index).repeat(9000),
    }));
    const messages = buildMessages(history, 'Next', {});
    expect(messages.map((item) => item.content[0])).toEqual(['6', '7', '8', '9', 'N']);
    expect(messages[0].role).toBe('user');
  });
});
