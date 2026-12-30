import type { AssistantSession, ChatMessage, InventoryState } from '../domain/types';
import type { InventoryReducer } from '../lib/repository';
import { isRecipe, type Recipe } from '../recipes/types';
import { askAi, LocalAiError } from './localAi';
import { buildMessages } from './messages';

const MAX_TURNS = 80;

export function emptyAssistantSession(): AssistantSession {
  return { recipes: [], attachedRecipes: [], draft: '', mode: 'discover' };
}

/** Merge only session fields so an answer can never overwrite a concurrent inventory edit. */
export function updateAssistantSession(
  state: InventoryState,
  patch: Partial<AssistantSession>,
): InventoryState {
  const session = { ...emptyAssistantSession(), ...state.assistantSession, ...patch };
  return { ...state, assistantSession: { ...session, draft: session.draft.slice(0, 6000) } };
}

/** Saved kitchens can hold at most twelve attached recipes. */
export function attachRecipe(recipes: readonly Recipe[], recipe: Recipe): Recipe[] {
  if (!isRecipe(recipe) || recipes.some((item) => item.id === recipe.id)) return [...recipes];
  return [...recipes, recipe].slice(-12);
}

/** Earlier versions could share a chosen part of the kitchen; now it is on or off. */
export function sharesKitchen(session?: AssistantSession): boolean {
  return session?.inventoryContext?.mode !== 'none';
}

export interface ChatActivity {
  busy: boolean;
  /** The answer so far, while it is being written. */
  text: string;
  error: string;
  /** Exactly what the last request sent, for the user to read. */
  sent: string;
}

let activity: ChatActivity = { busy: false, text: '', error: '', sent: '' };
let stopper: AbortController | null = null;
const listeners = new Set<() => void>();

function publish(patch: Partial<ChatActivity>): void {
  activity = { ...activity, ...patch };
  listeners.forEach((listener) => listener());
}

export function subscribeChat(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getChatActivity(): ChatActivity {
  return activity;
}

export function stopAnswer(): void {
  stopper?.abort();
}

export function forgetLastRequest(): void {
  if (!activity.busy) publish({ text: '', error: '', sent: '' });
}

function append(state: InventoryState, turn: ChatMessage): InventoryState {
  return { ...state, chatHistory: [...(state.chatHistory ?? []), turn].slice(-MAX_TURNS) };
}

/**
 * Ask, stream, and save. It lives outside the screen so an answer survives switching
 * tabs. After a failure the question returns to the draft, unless a newer one is there.
 */
export async function sendMessage(
  address: string,
  text: string,
  state: InventoryState,
  update: (reducer: InventoryReducer) => Promise<void>,
): Promise<void> {
  const prompt = text.trim();
  if (!prompt || activity.busy) return;
  const session = state.assistantSession;
  const messages = buildMessages(state.chatHistory ?? [], prompt, {
    ...(sharesKitchen(session) ? { kitchen: state } : {}),
    recipes: session?.attachedRecipes,
  });
  const question: ChatMessage = { id: crypto.randomUUID(), role: 'user', text: prompt };
  stopper = new AbortController();
  publish({ busy: true, text: '', error: '', sent: messages.at(-1)!.content });
  let saved = false;
  try {
    await update((current) => append(updateAssistantSession(current, { draft: '' }), question));
    saved = true;
    const answer = await askAi(address, messages, {
      signal: stopper.signal,
      onText: (partial) => publish({ text: partial }),
    });
    if (!answer) throw new LocalAiError('Stopped before an answer arrived.');
    await update((current) =>
      append(current, { id: crypto.randomUUID(), role: 'assistant', text: answer }),
    );
    publish({ busy: false, text: '' });
  } catch (error) {
    if (saved)
      await update((current) => {
        const draft = current.assistantSession?.draft;
        const restored = {
          ...current,
          chatHistory: current.chatHistory?.filter((turn) => turn.id !== question.id),
        };
        return draft ? restored : updateAssistantSession(restored, { draft: prompt });
      }).catch(() => {});
    publish({
      busy: false,
      text: '',
      error: error instanceof Error ? error.message : 'Your AI couldn’t answer. Try again.',
    });
  } finally {
    stopper = null;
  }
}
