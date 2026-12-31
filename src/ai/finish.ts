import { approximate } from '../domain/approximate';
import { canConvert, groupFoods, isGone, type Food } from '../domain/foods';
import { convertQuantity } from '../domain/inventory';
import type { FoodUse } from '../domain/usage';
import type { ChatMessage, CookingSession, InventoryState } from '../domain/types';
import type { Recipe } from '../recipes/types';
import { askAi, LocalAiError } from './localAi';
import { recipeText } from './messages';
import { foodLine, UNITS } from './recipe';

/** Every turn since cooking began or, without an open session, since the last one ended. */
export function sessionTurns(state: InventoryState): ChatMessage[] {
  const history = state.chatHistory ?? [];
  if (!state.cooking && state.countedThrough === undefined) return [];
  const from = state.cooking ? state.cooking.afterMessageId : state.countedThrough;
  const start = from ? history.findIndex((message) => message.id === from) : -1;
  return history.slice(start + 1);
}

/**
 * The turns that can still change the kitchen. What code carried out on the spot is already
 * counted, and nothing else that was ever said counts at all.
 */
export function sessionMessages(state: InventoryState): ChatMessage[] {
  return sessionTurns(state).filter((turn) => !turn.direct);
}

/** A longer silence than this and the next visit starts with a clean page. */
const SITTING_MS = 4 * 60 * 60 * 1000;

/** The turns of this visit. Older ones are folded away, though they may still be counted. */
export function sittingTurns(state: InventoryState, now = Date.now()): ChatMessage[] {
  const turns = sessionTurns(state);
  if (state.cooking) return turns;
  let next = now;
  let from = turns.length;
  while (from > 0) {
    const { at } = turns[from - 1];
    // Turns from before times were kept stay with whatever follows them.
    if (at && next - Date.parse(at) > SITTING_MS) break;
    if (at) next = Date.parse(at);
    from--;
  }
  return turns.slice(from);
}

/** The recipe being cooked: the one that was started, or else the last one written. */
export function sessionRecipe(state: InventoryState): Recipe | undefined {
  return (
    state.cooking?.recipe ??
    sessionMessages(state).findLast((message) => message.recipe !== undefined)?.recipe
  );
}

/** Whether anything was said besides asking for recipes. */
export function saidSomething(state: InventoryState): boolean {
  const said = sessionMessages(state);
  return said.some((turn, index) => turn.role === 'user' && !said[index + 1]?.recipe);
}

export function finishRequest(state: InventoryState, session: CookingSession) {
  const foods = groupFoods(state)
    .map((food) => ({ ...food, purchases: food.purchases.filter((item) => !isGone(item)) }))
    .filter((food) => food.purchases.length);
  if (!foods.length) throw new LocalAiError('There’s no food in your kitchen to update.');
  const said = sessionMessages(state);
  const text = [
    [
      'I’ve finished cooking. List the food I really used, so my kitchen can be updated.',
      'Go by what I said. The last thing I said counts if I changed my mind.',
      session.recipe
        ? 'Where I said nothing, assume I followed the recipe.'
        : said.some((turn) => turn.recipe)
          ? 'Only count the dish I actually cooked, not other ideas. If it was a recipe you wrote, list all of its food, in its amounts wherever I said nothing different.'
          : 'Only count the dish I actually cooked, not other ideas.',
      session.recipe
        ? 'Leave out only food I said I skipped. Asking about a food in the recipe still means I used it.'
        : 'Leave out food I skipped or only asked about.',
      'Include food I spilled or threw away.',
      'Give each amount the way I said it. The share is how much of what I had that was, from 0 to 1:',
      'half a bag is 0.5, a splash of milk is about 0.02.',
      'Mark a food finished only if I said I used it all up.',
    ].join(' '),
    `My food:\n${foods.map((food, index) => `f${index + 1}. ${foodLine(food)}`).join('\n')}`,
    ...(session.recipe
      ? [
          `The recipe${
            session.servings && session.servings !== session.recipe.servings
              ? `, which I made for ${session.servings} servings`
              : ''
          }:\n${recipeText(session.recipe)}`,
        ]
      : []),
    `What we said:\n${
      said.map((turn) => `${turn.role === 'user' ? 'Me' : 'You'}: ${turn.text}`).join('\n') ||
      '(nothing)'
    }`,
  ].join('\n\n');
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['dish', 'used'],
    properties: {
      dish: { type: 'string', maxLength: 60 },
      used: {
        type: 'array',
        maxItems: 40,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['food', 'amount', 'unit', 'share', 'finished'],
          properties: {
            food: { enum: foods.map((_, index) => `f${index + 1}`) },
            amount: { type: ['number', 'null'], minimum: 0 },
            unit: { enum: UNITS },
            share: { type: ['number', 'null'], minimum: 0, maximum: 1 },
            finished: { type: 'boolean' },
          },
        },
      },
    },
  };
  return { text, schema, foods };
}

type Used = {
  food: string;
  amount: number | null;
  unit: string;
  share: number | null;
  finished: boolean;
};

/** How much of the recorded food an amount is. Worked out by code where it can be. */
function usedShare(food: Food, { amount, unit, share }: Used): number {
  const known = food.purchases.filter(({ batch }) => batch.quantity);
  if (amount !== null && known.length) {
    let used = 0;
    for (const { batch } of known) {
      const inUnit = canConvert(batch.unit, unit)
        ? convertQuantity(batch.quantity!, batch.unit, unit)
        : approximate(food.key, batch.quantity!, batch.unit, unit);
      if (inUnit === null) return share ?? 1;
      used += inUnit;
    }
    return amount / used;
  }
  return share ?? 1;
}

/** Turn the model's list into uses that code can check, one per food. */
export function readUses(
  answer: string,
  foods: ReturnType<typeof finishRequest>['foods'],
): { title: string; uses: FoodUse[] } {
  let value: { dish?: string; used?: Used[] };
  try {
    value = JSON.parse(answer);
  } catch {
    throw new LocalAiError('Your AI didn’t finish the list. Try again.');
  }
  const uses = new Map<string, FoodUse>();
  for (const item of value.used ?? []) {
    const food = foods[Number(item.food.slice(1)) - 1];
    // A food listed with no amount at all is one that was skipped.
    if (!food || !(item.amount || item.share || item.finished)) continue;
    const { amount, unit } = item;
    // "Finished" next to a small amount is a slip; the amount is the safer of the two.
    const finished = item.finished && !(usedShare(food, item) < 0.6);
    const previous = uses.get(food.key);
    const together =
      previous?.amount && amount !== null && canConvert(unit, previous.unit)
        ? {
            amount: previous.amount + convertQuantity(amount, unit, previous.unit),
            unit: previous.unit,
          }
        : { amount, unit };
    const share = Math.min(1, (item.share ?? 0) + (previous?.share ?? 0));
    uses.set(food.key, {
      food: food.key,
      ...together,
      ...(share ? { share } : {}),
      ...(finished || previous?.finished ? { finished: true } : {}),
    });
  }
  return { title: value.dish?.trim() ?? '', uses: [...uses.values()] };
}

export async function askWhatWasUsed(
  address: string,
  request: ReturnType<typeof finishRequest>,
  signal?: AbortSignal,
) {
  const answer = await askAi(address, [{ role: 'user', content: request.text }], {
    signal,
    schema: request.schema,
  });
  if (signal?.aborted) throw new LocalAiError('Stopped. Your kitchen hasn’t changed.');
  return readUses(answer, request.foods);
}
