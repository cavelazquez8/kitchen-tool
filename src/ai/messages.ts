import { formatQuantity, groupInventory, todayDate } from '../domain/inventory';
import { LOCATION_LABELS, type ChatMessage, type InventoryState } from '../domain/types';
import type { Recipe } from '../recipes/types';
import type { AiTurn } from './localAi';

/** About 10,000 tokens: a few seconds to read, and far below the model's limit. */
const HISTORY_CHARACTERS = 40_000;

/** One short line per purchase. Finished food is left out; unknown amounts say so. */
export function kitchenText(inventory: InventoryState, today = todayDate()): string {
  const lines: string[] = [];
  for (const { product, location, batches } of groupInventory(inventory)) {
    for (const batch of batches) {
      if (batch.stapleStatus === 'empty') continue;
      const stocked = product.isStaple && (batch.stapleStatus ?? 'stocked') === 'stocked';
      if (batch.quantity === 0 && !stocked) continue;
      const notes = [
        batch.quantity
          ? formatQuantity(batch.quantity, batch.unit)
          : stocked
            ? 'in stock'
            : 'amount unknown',
        LOCATION_LABELS[location].toLowerCase(),
        ...(batch.stapleStatus === 'low' ? ['running low'] : []),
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
    `Recipe: ${recipe.title}${recipe.servings ? `, serves ${recipe.servings}` : ''}`,
    ...recipe.ingredients.map(
      (item) =>
        `- ${item.original ?? [item.quantity, item.unit, item.name].filter((part) => part !== null && part !== '').join(' ')}`,
    ),
    ...recipe.steps.map((step, index) => `${index + 1}. ${step}`),
  ].join('\n');
}

/**
 * What the model receives: earlier turns, then the new message with the kitchen and any
 * attached recipes written underneath. The user can read this exact text in the chat.
 * The kitchen goes last so that it is always current, and so that the unchanged earlier
 * turns can be reused from the server's cache.
 */
export function buildMessages(
  history: readonly ChatMessage[],
  text: string,
  { kitchen, recipes = [] }: { kitchen?: InventoryState; recipes?: readonly Recipe[] },
): AiTurn[] {
  const earlier: AiTurn[] = [];
  let room = HISTORY_CHARACTERS;
  for (const turn of [...history].reverse()) {
    room -= turn.text.length;
    if (room < 0) break;
    earlier.unshift({ role: turn.role, content: turn.text });
  }
  // A conversation starts with the person, even after older turns are dropped.
  while (earlier[0]?.role === 'assistant') earlier.shift();
  const content = [
    text.trim(),
    ...recipes.map(recipeText),
    ...(kitchen ? [kitchenText(kitchen)] : []),
  ].join('\n\n');
  return [...earlier, { role: 'user', content }];
}
