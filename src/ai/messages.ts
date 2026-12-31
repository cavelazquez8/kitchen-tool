import { plainUnit } from '../domain/foods';
import { isAssumed } from '../domain/stock';
import { formatQuantity, groupInventory, todayDate } from '../domain/inventory';
import {
  LOCATION_LABELS,
  type ChatMessage,
  type CookingSession,
  type InventoryState,
} from '../domain/types';
import type { Recipe } from '../recipes/types';
import type { AiTurn } from './localAi';

/** About 10,000 tokens: a few seconds to read, and far below the model's limit. */
const HISTORY_CHARACTERS = 40_000;
/** Older photos are left out: each one costs as much to read as a page of text. */
const TURNS_WITH_PHOTOS = 2;

/** One short line per purchase. Finished food is left out; unknown amounts say so. */
export function kitchenText(inventory: InventoryState, today = todayDate()): string {
  const lines: string[] = [];
  for (const { product, location, batches } of groupInventory(inventory)) {
    for (const batch of batches) {
      if (batch.stapleStatus === 'empty') continue;
      const stocked = isAssumed(batch, product);
      if (batch.quantity === 0 && !stocked) continue;
      const notes = [
        batch.quantity
          ? formatQuantity(batch.quantity, plainUnit(product.name, batch.unit))
          : stocked
            ? 'in stock'
            : 'amount unknown',
        LOCATION_LABELS[location].toLowerCase(),
        ...(batch.stapleStatus === 'low' || batch.level === 'low'
          ? ['running low']
          : batch.level
            ? ['opened']
            : []),
        ...(batch.expiresOn
          ? [`${batch.expiresOn < today ? 'past its date' : 'use by'} ${batch.expiresOn}`]
          : []),
      ];
      lines.push(
        `- ${product.name}${product.brand ? ` (${product.brand})` : ''}: ${notes.join(', ')}`,
      );
    }
  }
  const tools = inventory.tools.map((tool) => tool.name).join(', ');
  return [
    `My kitchen on ${today}:`,
    ...(lines.length ? lines : ['- nothing recorded']),
    ...(tools ? [`Tools: ${tools}`] : []),
  ].join('\n');
}

export function recipeText(recipe: Recipe): string {
  return [
    `${recipe.title}${recipe.servings ? `, serves ${recipe.servings}` : ''}`,
    ...recipe.ingredients.map(
      (item) =>
        `- ${item.original ?? [item.quantity, item.unit, item.name].filter((part) => part !== null && part !== '').join(' ')}`,
    ),
    ...recipe.steps.map((step, index) => `${index + 1}. ${step}`),
  ].join('\n');
}

function cookingText({ recipe, title, servings, step }: CookingSession): string {
  if (!recipe) return `I’m cooking now (${title}), so keep it short.`;
  return [
    `I’m cooking this now${step === undefined ? '' : ` and I’m on step ${step + 1}`}, so keep it short.`,
    ...(servings && servings !== recipe.servings ? [`I’m making ${servings} servings.`] : []),
    recipeText(recipe),
  ].join('\n');
}

/**
 * What the model receives: earlier turns, then the new message with the dish being cooked
 * and the kitchen written underneath. The user can read this exact text in the chat. The
 * kitchen goes last so that it is always current, and so that the unchanged earlier turns
 * can be reused from the server's cache.
 */
export function buildMessages(
  history: readonly ChatMessage[],
  text: string,
  {
    kitchen,
    cooking,
    photos = [],
    photosOf = () => [],
  }: {
    kitchen?: InventoryState;
    cooking?: CookingSession;
    photos?: readonly string[];
    photosOf?: (messageId: string) => readonly string[];
  },
): AiTurn[] {
  const turn = (role: AiTurn['role'], content: string, images: readonly string[]): AiTurn => ({
    role,
    content: images.length
      ? [
          { type: 'text', text: content },
          ...images.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
        ]
      : content,
  });
  const earlier: AiTurn[] = [];
  let room = HISTORY_CHARACTERS;
  let pictures = TURNS_WITH_PHOTOS - (photos.length ? 1 : 0);
  for (const message of history.filter((turn) => !turn.direct).reverse()) {
    room -= message.text.length;
    if (room < 0) break;
    const images = pictures > 0 ? photosOf(message.id) : [];
    if (images.length) pictures--;
    earlier.unshift(turn(message.role, message.text, images));
  }
  // A conversation starts with the person, even after older turns are dropped.
  while (earlier[0]?.role === 'assistant') earlier.shift();
  const content = [
    text.trim(),
    ...(cooking ? [cookingText(cooking)] : []),
    ...(kitchen ? [kitchenText(kitchen)] : []),
  ].join('\n\n');
  return [...earlier, turn('user', content, photos)];
}

/** The words of a message, for showing exactly what was sent. */
export function sentText(messages: readonly AiTurn[]): string {
  const { content } = messages.at(-1)!;
  if (typeof content === 'string') return content;
  const pictures = content.filter((part) => part.type === 'image_url').length;
  return [
    ...content.flatMap((part) => (part.type === 'text' ? [part.text] : [])),
    `(${pictures} ${pictures === 1 ? 'photo' : 'photos'})`,
  ].join('\n\n');
}
