import { describe, expect, it } from 'vitest';
import { carryOut, understand, undoOf, type Said } from './say';
import type { InventoryState, StorageLocation } from './types';

function kitchen(
  foods: [string, number | null, string, StorageLocation][],
  rest: Partial<InventoryState> = {},
): InventoryState {
  return {
    products: foods.map(([name], id) => ({ id: `p${id}`, name, isStaple: false })),
    batches: foods.map(([, quantity, unit, location], id) => ({
      id: `b${id}`,
      productId: `p${id}`,
      location,
      quantity,
      unit,
      purchasedOn: '2026-12-01',
      expiresOn: null,
    })),
    tools: [],
    ...rest,
  };
}
const state = kitchen([
  ['Eggs', 12, 'each', 'fridge'],
  ['Butter', 1, 'lb', 'fridge'],
  ['Milk', 1, 'gal', 'fridge'],
  ['Chicken thighs', 2, 'lb', 'fridge'],
  ['Salsa', 1, 'jar', 'fridge'],
  ['Rice', 0, 'lb', 'pantry'],
  ['Soy sauce', 1, 'bottle', 'pantry'],
]);
const cooking = { ...state, cooking: { id: 'c', title: 'Dinner', startedOn: '2026-12-30' } };
const kind = (text: string, at = state, waiting = false) =>
  understand(text, at, { waiting })?.kind ?? null;
const does = (text: string, at = state) => carryOut(at, understand(text, at)!);

describe('understanding everyday sentences', () => {
  it.each([
    ['got milk and eggs', 'got'],
    ['I just bought a dozen eggs, 2 lb of chicken and a loaf of bread.', 'got'],
    ['Picked up mac and cheese', 'got'],
    ['put frozen peas in the freezer', 'got'],
    ['froze the chicken thighs', 'move'],
    ['put the butter in the freezer', 'move'],
    ['need milk', 'need'],
    ['We need to buy two onions', 'need'],
    ['add olive oil to my shopping list', 'need'],
    ['out of butter', 'level'],
    ['The milk went bad', 'level'],
    ['threw away the salsa', 'level'],
    ['finished the eggs and milk', 'level'],
    ['almost out of soy sauce', 'level'],
    ['milk is running low', 'level'],
    ['used 3 eggs', 'used'],
    ['finished 2 eggs', 'used'],
    ['ate some salsa', 'used'],
    ['do I have butter?', 'look'],
    ['how many eggs do I have left', 'look'],
    ['what’s in the pantry?', 'look'],
    ['what’s expiring?', 'look'],
    ['set a timer for 10 minutes', 'timer'],
    ['20 min timer for the rice', 'timer'],
    ['what’s for dinner?', 'recipe'],
    ['make me something with chicken', 'recipe'],
    ['what can I make with eggs', 'recipe'],
    ['something quick', 'recipe'],
    ['butter', 'either'],
    ['milk, eggs, sourdough bread', 'either'],
    ['undo', 'undo'],
    ['I have no milk', 'level'],
    ['there’s no butter left', 'level'],
    ['we don’t have any eggs', 'level'],
    ['used my last egg', 'level'],
    ['ate the rest of the salsa', 'level'],
    ['drank a glass of milk', 'news'],
    ['used half the butter', 'news'],
    ['got a baguette', 'got'],
    ['got no sugar added jam', 'got'],
    ['I got a new job', 'news'],
    ['we got married', 'news'],
    ['My sister came by and we finished off most of the rice she brought', 'news'],
  ])('%s → %s', (text, expected) => expect(kind(text)).toBe(expected));

  it.each([
    'How long do I boil eggs?',
    'I have a question',
    'got home late, too tired to think',
    'Is it safe to eat chicken that was out of the fridge overnight?',
    'the recipe was good',
    'dinner was great',
    'out of curiosity, what is miso',
    'I need help',
    'get rid of the smell',
    'thanks',
    'don’t buy milk',
    'dont need eggs',
    'I didn’t get milk',
    'we never got the butter',
    'I have no saffron',
    'Can I use butter instead of oil?',
    '',
  ])('leaves “%s” for the AI', (text) => expect(kind(text)).toBeNull());

  it('keeps what was used while cooking for the end, where it is counted once', () => {
    for (const text of ['used 3 eggs', 'finished the milk', 'got eggs', 'need more salt'])
      expect(kind(text, cooking)).toBeNull();
    expect(kind('used 3 eggs', state, true)).toBeNull();
    expect(kind('next', cooking)).toBe('step');
    expect(kind('done', cooking)).toBe('done');
    expect(kind('done?', cooking)).toBeNull();
    expect(kind('timer 5 min', cooking)).toBe('timer');
    expect(kind('buy eggs', cooking)).toBe('need');
    expect(kind('next')).toBeNull();
  });

  it('reads amounts, places and names said in words', () => {
    expect(
      understand('got a dozen eggs, half a gallon of milk and two bags of spinach', state),
    ).toEqual({
      kind: 'got',
      items: [
        { name: 'Eggs', quantity: 12, unit: 'each' },
        { name: 'Milk', quantity: 0.5, unit: 'gal' },
        { name: 'Spinach', quantity: 2, unit: 'bag' },
      ],
    });
    expect(understand('bought mac and cheese and salt and pepper chips', state)).toMatchObject({
      items: [{ name: 'Mac and cheese' }, { name: 'Salt and pepper chips' }],
    });
    // Spoken lists come without commas. A dish or a kind of food stays whole.
    expect(understand('got milk eggs peanut butter bread', state)).toMatchObject({
      items: [{ name: 'Milk' }, { name: 'Eggs' }, { name: 'Peanut butter' }, { name: 'Bread' }],
    });
    for (const [said, name] of [
      ['got rice milk', 'Rice milk'],
      ['got butter chicken', 'Butter chicken'],
      ['got chicken noodle soup', 'Chicken noodle soup'],
    ])
      expect(understand(said, state)).toMatchObject({ items: [{ name }] });
    expect(understand('90 second timer', state)).toMatchObject({ minutes: 1.5 });
    expect(understand('timer 1 hour for the rice', state)).toMatchObject({
      minutes: 60,
      label: 'Rice',
    });
  });
});

describe('carrying them out', () => {
  it('says each change in one line', () => {
    expect(does('got 2 lb chicken and frozen peas').lines).toEqual([
      '+ Chicken · 2 lb · fridge',
      '+ Frozen peas · freezer',
    ]);
    expect(does('used 3 eggs').lines).toEqual(['− Eggs · 3 · 9 left']);
    expect(does('put the butter in the freezer').lines).toEqual(['→ Butter · freezer']);
    expect(does('do I have eggs and saffron').lines).toEqual([
      '· Eggs · 12 · fridge',
      '· Saffron · none',
    ]);
    expect(does('do I have eggs and saffron').offer).toEqual(['Saffron']);
  });

  it('never invents a fraction or puts anything on the list by itself', () => {
    const { state: after, opened, lines } = does('ate some salsa');
    expect(lines).toEqual(['~ Salsa · opened']);
    expect(opened).toHaveLength(1);
    expect(after.batches[4]).toMatchObject({ quantity: 1, level: 'some' });
    const gone = does('out of butter');
    expect(gone.state.batches[1].quantity).toBe(0);
    expect(gone.offer).toEqual(['Butter']);
    expect(gone.state.shoppingList).toBeUndefined();
    expect(does('used soy sauce').lines).toEqual(['· Soy sauce · stocked']);
    expect(does('used 20 eggs').state.batches[0].quantity).toBe(0);
  });

  it('takes a bought food off the shopping list', () => {
    const listed = carryOut(state, understand('need milk, onions', state)!).state;
    const { state: after, lines } = does('got milk', listed);
    expect(lines).toEqual(['+ Milk · fridge · off your list']);
    expect(after.shoppingList!.map((row) => row.name)).toEqual(['Onions']);
    // Undo brings the row back, and only that.
    const undone = undoOf(listed, after)(after);
    expect(undone.batches).toEqual(listed.batches);
    expect(undone.shoppingList!.map((row) => row.name).sort()).toEqual(['Milk', 'Onions']);
  });

  it('undoes one change without touching what was edited since', () => {
    const after = does('used 3 eggs').state;
    const later = carryOut(after, { kind: 'level', level: 'out', foods: ['butter'] } as Said).state;
    const undone = undoOf(state, after)(later);
    expect(undone.batches[0].quantity).toBe(12);
    expect(undone.batches[1].quantity).toBe(0);
  });
});
