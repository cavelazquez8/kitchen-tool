import { foodKey, groupFoods, isGone, sentenceCase } from '../domain/foods';
import type { Said } from '../domain/say';
import type { InventoryState } from '../domain/types';
import { askAi, LocalAiError } from './localAi';
import { SOLD_BY } from './groceries';
import { foodLine, UNITS } from './recipe';

const KINDS = ['got', 'used', 'finished', 'low', 'need'] as const;
type Kind = (typeof KINDS)[number];
type Change = { what: Kind; food: string; amount: number | null; unit: string };

/** For news that code can't take apart. The words are the user's own, and shown to them. */
export function newsRequest(text: string, state: InventoryState) {
  const foods = groupFoods(state).filter((food) => !food.purchases.every(isGone));
  return {
    text: [
      `“${text.trim()}”`,
      [
        'List what this changes in my kitchen, so it can be updated. Use “got” for food that came in,',
        '“used” for part of a food, “finished” for food that is all gone or thrown away,',
        '“low” for food that is running out, and “need” for food I want to buy.',
        'Give an amount only if I said one, otherwise null. If a food is in my list below, write its',
        'name the same way. Leave out questions, plans and guesses. An empty list is fine.',
      ].join(' '),
      `My food:\n${foods.map((food) => `- ${foodLine(food)}`).join('\n') || '- nothing recorded'}`,
    ].join('\n\n'),
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['changes'],
      properties: {
        changes: {
          type: 'array',
          maxItems: 40,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['what', 'food', 'amount', 'unit'],
            properties: {
              what: { enum: KINDS },
              food: { type: 'string', minLength: 1, maxLength: 80 },
              amount: { type: ['number', 'null'], minimum: 0 },
              unit: { enum: [...new Set([...UNITS, ...SOLD_BY])] },
            },
          },
        },
      },
    },
  };
}

/** The AI only sorts the words. Matching, converting and limits are left to code. */
export function readNews(answer: string, state: InventoryState): Said[] {
  let changes: Change[];
  try {
    changes = (JSON.parse(answer) as { changes: Change[] }).changes;
  } catch {
    throw new LocalAiError('Your AI didn’t finish the list. Try again.');
  }
  const here = new Set(
    groupFoods(state)
      .filter((food) => !food.purchases.every(isGone))
      .map((food) => food.key),
  );
  return changes.flatMap(({ what, food, amount, unit }): Said[] => {
    const name = sentenceCase(food.trim());
    const quantity = amount || null;
    const items = [{ name, quantity, unit: quantity ? unit : 'each' }];
    if (what === 'got') return [{ kind: 'got', items }];
    if (what === 'need') return [{ kind: 'need', items }];
    const key = foodKey(state, name);
    if (!here.has(key)) return [];
    if (what === 'used') return [{ kind: 'used', uses: [{ food: key, amount: quantity, unit }] }];
    return [{ kind: 'level', level: what === 'low' ? 'low' : 'out', foods: [key] }];
  });
}

export async function askForNews(
  address: string,
  request: ReturnType<typeof newsRequest>,
  state: InventoryState,
  signal: AbortSignal,
): Promise<Said[]> {
  const answer = await askAi(address, [{ role: 'user', content: request.text }], {
    signal,
    schema: request.schema,
  });
  if (signal.aborted) throw new LocalAiError('Stopped. Your kitchen hasn’t changed.');
  return readNews(answer, state);
}
