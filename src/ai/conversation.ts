import type {
  AssistantSession,
  ChatMessage,
  CookingSession,
  InventoryState,
} from '../domain/types';
import { todayDate } from '../domain/inventory';
import { carryOutAll, undoOf, type Outcome, type Said } from '../domain/say';
import { finishCooking, recipeUses, type FoodUse } from '../domain/usage';
import type { InventoryReducer } from '../lib/repository';
import type { Recipe } from '../recipes/types';
import { askWhatWasUsed, finishRequest, saidSomething, sessionMessages } from './finish';
import { askAi, LocalAiError } from './localAi';
import { buildMessages, recipeText, sentText } from './messages';
import { askForNews, newsRequest } from './news';
import { recipeRequest, writeRecipe } from './recipe';

const MAX_TURNS = 200;
const MAX_DRAFT = 6000;

export interface Kitchen {
  /** The latest saved kitchen, not the one drawn on screen. */
  read: () => InventoryState;
  update: (reducer: InventoryReducer) => Promise<void>;
}

export function emptyAssistantSession(): AssistantSession {
  return { recipes: [], attachedRecipes: [], draft: '', mode: 'discover' };
}

/** Merge only session fields so an answer can never overwrite a concurrent inventory edit. */
export function updateAssistantSession(
  state: InventoryState,
  patch: Partial<AssistantSession>,
): InventoryState {
  const session = { ...emptyAssistantSession(), ...state.assistantSession, ...patch };
  return { ...state, assistantSession: { ...session, draft: session.draft.slice(0, MAX_DRAFT) } };
}

/** Earlier versions could share a chosen part of the kitchen; now it is on or off. */
export function sharesKitchen(session?: AssistantSession): boolean {
  return session?.inventoryContext?.mode !== 'none';
}

export function startCooking(
  state: InventoryState,
  { recipe, servings, title }: { recipe?: Recipe; servings?: number; title?: string } = {},
): InventoryState {
  const last = state.chatHistory?.at(-1)?.id;
  const cooking: CookingSession = {
    id: crypto.randomUUID(),
    title: recipe?.title ?? title ?? 'Cooking',
    startedOn: todayDate(),
    ...(recipe ? { recipe, step: 0 } : {}),
    ...(servings ? { servings } : {}),
    ...(last ? { afterMessageId: last } : {}),
  };
  return { ...state, cooking };
}

/** Clears the talk, never an open session, the kitchen, or cards from earlier versions. */
export function clearChat(state: InventoryState): InventoryState {
  const next = updateAssistantSession(state, { draft: '', attachedRecipes: [] });
  // The marks for what was counted stay: Undo brings the old messages back behind them.
  next.chatHistory = [];
  return next;
}

export interface ChatActivity {
  busy: false | 'chat' | 'recipe' | 'finish' | 'news';
  /** The answer so far, while it is being written. */
  text: string;
  error: string;
  /** Exactly what the last request sent, for the user to read. */
  sent: string;
}

const IDLE: ChatActivity = { busy: false, text: '', error: '', sent: '' };
let activity = IDLE;
let stopper: AbortController | null = null;
const listeners = new Set<() => void>();
/** Photos live only while the page is open: saved ones would crowd out the kitchen. */
const photos = new Map<string, readonly string[]>();
const NONE: readonly string[] = [];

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

export function photosOf(messageId: string): readonly string[] {
  return photos.get(messageId) ?? NONE;
}

export function stopAnswer(): void {
  stopper?.abort();
}

/** A failure is only worth showing until something else has worked. */
export function clearChatError(): void {
  if (activity.error) publish({ error: '' });
}

export function forgetLastRequest(): void {
  if (activity.busy) return;
  photos.clear();
  publish(IDLE);
}

function append(state: InventoryState, turn: ChatMessage): InventoryState {
  return { ...state, chatHistory: [...(state.chatHistory ?? []), turn].slice(-MAX_TURNS) };
}

/** Older chats, from before this was recorded, are taken as dealt with. */
function countedSoFar(state: InventoryState): string {
  return state.countedThrough ?? state.chatHistory?.at(-1)?.id ?? '';
}

function turn(
  role: ChatMessage['role'],
  content: Pick<ChatMessage, 'text'> & Partial<ChatMessage>,
): ChatMessage {
  return { id: crypto.randomUUID(), role, at: new Date().toISOString(), ...content };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'Your AI couldn’t answer. Try again.';
}

/**
 * Save a question, get its answer, save that. It lives outside the screen so an answer
 * survives switching tabs. After a failure the question returns to the draft, unless a
 * newer one is there. Resolves to whether an answer was saved.
 */
async function exchange(
  busy: 'chat' | 'recipe' | 'news',
  question: ChatMessage,
  draft: string,
  kitchen: Kitchen,
  answer: (signal: AbortSignal) => Promise<Pick<ChatMessage, 'text' | 'recipe'> | InventoryReducer>,
): Promise<boolean> {
  stopper = new AbortController();
  publish({ busy, text: '', error: '' });
  let saved = false;
  try {
    await kitchen.update((state) =>
      append(
        {
          ...updateAssistantSession(state, { draft: '' }),
          countedThrough: countedSoFar(state),
        },
        question,
      ),
    );
    saved = true;
    const reply = await answer(stopper.signal);
    await kitchen.update((state) =>
      typeof reply === 'function' ? reply(state) : append(state, turn('assistant', reply)),
    );
    publish({ busy: false, text: '' });
    return true;
  } catch (error) {
    if (saved)
      await kitchen
        .update((state) => {
          const restored = {
            ...state,
            chatHistory: state.chatHistory?.filter((turn) => turn.id !== question.id),
          };
          return state.assistantSession?.draft
            ? restored
            : updateAssistantSession(restored, { draft });
        })
        .catch(() => {});
    publish({ busy: false, text: '', error: message(error) });
    return false;
  } finally {
    stopper = null;
  }
}

export async function sendMessage(
  address: string,
  text: string,
  kitchen: Kitchen,
  images: readonly string[] = [],
): Promise<boolean> {
  const prompt = text.trim() || (images.length ? 'What do you think of this photo?' : '');
  if (!prompt || activity.busy) return false;
  const state = kitchen.read();
  const messages = buildMessages(state.chatHistory ?? [], prompt, {
    ...(sharesKitchen(state.assistantSession) ? { kitchen: state } : {}),
    cooking: state.cooking,
    photos: images,
    photosOf,
  });
  const question = turn('user', {
    text: prompt,
    ...(images.length ? { photos: images.length } : {}),
  });
  if (images.length) photos.set(question.id, images);
  publish({ sent: sentText(messages) });
  return exchange('chat', question, text, kitchen, async (signal) => {
    const answer = await askAi(address, messages, {
      signal,
      onText: (partial) => publish({ text: partial }),
    });
    if (!answer) throw new LocalAiError('Stopped before an answer arrived.');
    return { text: answer };
  });
}

/** What a direct change left behind. It lasts as long as the page: Undo is for right after. */
export interface Aftermath extends Pick<Outcome, 'offer' | 'opened'> {
  undo?: InventoryReducer;
  /** Food that was only named, so the person can say what they meant. */
  named?: string;
}
const aftermaths = new Map<string, Aftermath>();

export function aftermathOf(messageId: string): Aftermath | undefined {
  return aftermaths.get(messageId);
}

/** Change the kitchen and say so in one save. The words are marked, so they never count again. */
function carry(state: InventoryState, said: readonly Said[], named?: string): InventoryState {
  const { state: next, lines, offer, opened } = carryOutAll(state, said);
  const reply = turn('assistant', { text: lines.join('\n'), direct: true });
  const changed = next.batches !== state.batches || next.shoppingList !== state.shoppingList;
  aftermaths.set(reply.id, {
    offer,
    opened,
    ...(changed ? { undo: undoOf(state, next) } : {}),
    ...(named ? { named } : {}),
  });
  return append(next, reply);
}

/** Something code understood by itself: done at once, with or without the AI. */
export async function sayDirectly(
  text: string,
  said: readonly Said[] | string,
  kitchen: Kitchen,
): Promise<void> {
  const list = typeof said !== 'string' && said.find((item) => item.kind === 'either');
  await kitchen.update((state) => {
    const asked = append(
      {
        ...updateAssistantSession(state, { draft: '' }),
        countedThrough: countedSoFar(state),
      },
      turn('user', { text: text.trim(), direct: true }),
    );
    return typeof said === 'string'
      ? append(asked, turn('assistant', { text: said, direct: true }))
      : carry(asked, said, list ? text.trim() : undefined);
  });
  clearChatError();
}

export async function takeBack(messageId: string, kitchen: Kitchen): Promise<void> {
  const undo = aftermaths.get(messageId)?.undo;
  if (!undo) return;
  await kitchen.update((state) => {
    if (state.chatHistory?.find((item) => item.id === messageId)?.undone) return state;
    const next = undo(state);
    return {
      ...next,
      chatHistory: next.chatHistory?.map((item) =>
        item.id === messageId ? { ...item, undone: true as const } : item,
      ),
    };
  });
}

/** The last direct change that can still be taken back. */
export function lastDirect(state: InventoryState): string | undefined {
  return state.chatHistory?.findLast((item) => !item.undone && aftermaths.get(item.id)?.undo)?.id;
}

/** News in words only the AI can take apart. If it changes nothing, it was just talk. */
export async function tellNews(address: string, text: string, kitchen: Kitchen): Promise<boolean> {
  if (activity.busy) return false;
  const state = kitchen.read();
  const request = newsRequest(text, state);
  const question = turn('user', { text: text.trim(), direct: true });
  publish({ sent: request.text });
  return exchange('news', question, text, kitchen, async (signal) => {
    const said = await askForNews(address, request, state, signal);
    if (said.length) return (current) => carry(current, said);
    const messages = buildMessages(state.chatHistory ?? [], text, {
      ...(sharesKitchen(state.assistantSession) ? { kitchen: state } : {}),
      photosOf,
    });
    publish({ sent: sentText(messages) });
    const answer = await askAi(address, messages, {
      signal,
      onText: (partial) => publish({ text: partial }),
    });
    if (!answer) throw new LocalAiError('Stopped before an answer arrived.');
    return (current) =>
      append(
        {
          ...current,
          chatHistory: current.chatHistory?.map((item) => {
            if (item.id !== question.id) return item;
            const talk = { ...item };
            delete talk.direct;
            return talk;
          }),
        },
        turn('assistant', { text: answer }),
      );
  });
}

/** Ask for a recipe that code checks against the kitchen before it is shown. */
export async function requestRecipe(
  address: string,
  wish: string,
  kitchen: Kitchen,
): Promise<boolean> {
  if (activity.busy) return false;
  const state = kitchen.read();
  let request: ReturnType<typeof recipeRequest>;
  try {
    request = recipeRequest(wish, state);
  } catch (error) {
    publish({ error: message(error) });
    return false;
  }
  const question = turn('user', { text: wish.trim() || 'Write me a recipe for tonight.' });
  return exchange('recipe', question, wish, kitchen, async (signal) => {
    const recipe = await writeRecipe(address, request, state, {
      signal,
      onSent: (sent) => publish({ sent }),
    });
    return { text: recipeText(recipe), recipe };
  });
}

/** Cooking that was never formally started: everything said since the last time belongs to it. */
export function cookedAlready(state: InventoryState, recipe?: Recipe): InventoryState {
  const next = startCooking(state, recipe ? { recipe } : {});
  next.cooking = { ...next.cooking! };
  delete next.cooking.afterMessageId;
  if (state.countedThrough) next.cooking.afterMessageId = state.countedThrough;
  return next;
}

/**
 * "Done cooking": work out what was used, then change the kitchen and close the session in
 * one step. `unclear` means nothing was changed and the cook should fill it in by hand.
 */
export async function finishSession(
  address: string | null,
  kitchen: Kitchen,
): Promise<'updated' | 'unclear' | 'failed'> {
  if (activity.busy) return 'failed';
  clearChatError();
  try {
    if (!kitchen.read().cooking) {
      if (!sessionMessages(kitchen.read()).length) return 'unclear';
      await kitchen.update((state) => cookedAlready(state));
    }
    const state = kitchen.read();
    const session = state.cooking!;
    let result: { title: string; uses: FoodUse[] };
    if (!saidSomething(state)) {
      // A recipe was written but never started. It may only have been an idea, so ask.
      if (!session.recipe) return 'unclear';
      // Nothing was said, so the recipe is the best record. No AI is needed.
      result = { title: '', uses: recipeUses(session.recipe, state, session.servings) };
    } else {
      if (!address)
        throw new LocalAiError('Connect your AI in Settings, or enter what you used yourself.');
      const request = finishRequest(state, session);
      stopper = new AbortController();
      publish({ busy: 'finish', text: '', error: '', sent: request.text });
      result = await askWhatWasUsed(address, request, stopper.signal);
    }
    if (!result.uses.length) {
      publish({ busy: false });
      return 'unclear';
    }
    await kitchen.update((current) =>
      finishCooking(
        current,
        session.id,
        result.uses,
        session.recipe ? undefined : result.title || undefined,
      ),
    );
    publish({ busy: false, error: '' });
    return 'updated';
  } catch (error) {
    publish({ busy: false, error: message(error) });
    return 'failed';
  } finally {
    stopper = null;
  }
}
