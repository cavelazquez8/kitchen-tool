import { describe, expect, it } from 'vitest';
import {
  doubtfulFoods,
  isSoon,
  levelPatch,
  restorePurchases,
  setPurchases,
  soonestDate,
} from './foods';
import { todayDate } from './inventory';
import { believableSize, isAssumed, isBasic, keepsDays, useBy } from './stock';
import type { Batch, InventoryState, Product } from './types';

const product = (name: string): Product => ({ id: name, name, isStaple: false });
const batch = (id: string, rest: Partial<Batch> = {}): Batch => ({
  id: `${id}-1`,
  productId: id,
  location: 'fridge',
  quantity: 1,
  unit: 'package',
  purchasedOn: '2026-10-08',
  expiresOn: null,
  ...rest,
});
function ago(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return todayDate(date);
}

describe('what is never measured', () => {
  it.each(['Soy sauce', 'Ground cumin', 'Olive oil', 'Black pepper', 'Honey', 'Italian seasoning'])(
    'assumes %s until it is low',
    (name) => {
      expect(isBasic(name)).toBe(true);
      expect(isAssumed(batch(name), product(name))).toBe(true);
      expect(isAssumed(batch(name, { level: 'low' }), product(name))).toBe(false);
      expect(isAssumed(batch(name, { quantity: 0 }), product(name))).toBe(false);
    },
  );
  it.each([
    'Light tuna in oil',
    'Butter with canola oil',
    'Sea salt crackers',
    'Salt & vinegar chips',
    'Bell pepper',
    'Eggs',
  ])('counts %s', (name) => expect(isBasic(name)).toBe(false));
  it('does not take one serving for the size of a package', () => {
    expect(believableSize({ quantity: 30, unit: 'g' })).toBeUndefined();
    expect(believableSize({ quantity: 1, unit: 'fl oz' })).toBeUndefined();
    expect(believableSize({ quantity: 16, unit: 'oz' })).toEqual({ quantity: 16, unit: 'oz' });
  });
});

describe('how long food usually keeps', () => {
  it('guesses only from kind, place and purchase date, and never over an entered date', () => {
    const spinach = product('Spinach');
    expect(useBy(batch('Spinach'), spinach)).toEqual({ date: '2026-10-14', guess: true });
    expect(useBy(batch('Spinach', { expiresOn: '2026-10-20' }), spinach)).toEqual({
      date: '2026-10-20',
      guess: false,
    });
    expect(useBy(batch('Spinach', { location: 'freezer' }), spinach)).toBeNull();
    expect(keepsDays('Canned peaches', 'pantry')).toBeNull();
    expect(keepsDays('Rice', 'pantry')).toBeNull();
  });
  it('stops saying “use soon” about something bought long ago', () => {
    const soon = (days: number) =>
      isSoon(
        soonestDate([
          { batch: batch('S', { purchasedOn: ago(days) }), product: product('Spinach') },
        ]),
      );
    expect([soon(0), soon(5), soon(40)]).toEqual([false, true, false]);
  });
});

describe('asking if food is still there', () => {
  const state: InventoryState = {
    products: ['Spinach', 'Rice', 'Soy sauce', 'Eggs', 'Peas'].map(product),
    batches: [
      batch('Spinach', { purchasedOn: ago(30) }),
      batch('Rice', { purchasedOn: ago(30), location: 'pantry' }),
      batch('Soy sauce', { purchasedOn: ago(300) }),
      batch('Eggs', { purchasedOn: ago(80) }),
      batch('Peas', { purchasedOn: ago(90), location: 'freezer', expiresOn: ago(-90) }),
    ],
    tools: [],
  };
  it('asks about old food without a date, most doubtful first', () => {
    expect(doubtfulFoods(state).map(({ name }) => name)).toEqual(['Spinach', 'Eggs']);
  });
  it('stops asking after Yes or Gone, and both can be undone', () => {
    const [spinach, eggs] = doubtfulFoods(state);
    let next = setPurchases(state, spinach.purchases, () => ({ checkedOn: todayDate() }));
    next = setPurchases(next, eggs.purchases, (b, p) => levelPatch('out', b, p));
    expect(doubtfulFoods(next)).toEqual([]);
    expect(next.batches[3].quantity).toBe(0);
    next = restorePurchases(restorePurchases(next, eggs.purchases), spinach.purchases);
    expect(next).toEqual(state);
  });
});
