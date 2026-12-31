import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalRepository } from '../lib/localRepository';
import type { InventoryState } from '../domain/types';
import { closeSession } from '../domain/usage';
import type { Recipe } from '../recipes/types';
import { understand } from '../domain/say';
import {
  clearChat,
  cookedAlready,
  finishSession,
  forgetLastRequest,
  getChatActivity,
  lastDirect,
  photosOf,
  requestRecipe,
  sayDirectly,
  sendMessage,
  startCooking,
  takeBack,
  tellNews,
  type Kitchen,
} from './conversation';
import { sessionMessages, sessionRecipe, sittingTurns } from './finish';

const address = 'https://a.b.ts.net';
const recipe: Recipe = {
  id: 'r',
  title: 'Omelette',
  servings: 2,
  ingredients: [{ name: 'Eggs', quantity: 4, unit: 'each' }],
  steps: ['Whisk.', 'Fry.'],
  source: { type: 'ai' },
};
const start: InventoryState = {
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
const omelette = {
  title: 'Omelette',
  servings: 2,
  ingredients: [{ food: 'Eggs', amount: 4, unit: 'each' }],
  steps: ['Whisk the eggs.', 'Fry.'],
};
let kitchen: Kitchen;
const bodies: { messages: { role: string; content: unknown }[]; response_format?: object }[] = [];
function reply(...answers: (string | object | Error)[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn((_: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      const next = answers.shift()!;
      if (next instanceof Error) return Promise.reject(next);
      const content = typeof next === 'string' ? next : JSON.stringify(next);
      return Promise.resolve(
        new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`,
        ),
      );
    }),
  );
}
const eggs = () => kitchen.read().batches[0].quantity;
const used = (amount: number | null, finished = false) => ({
  dish: 'Scrambled eggs',
  used: amount === 0 ? [] : [{ food: 'f1', amount, unit: 'each', share: null, finished }],
});

beforeEach(async () => {
  localStorage.clear();
  bodies.length = 0;
  forgetLastRequest();
  const repository = createLocalRepository();
  await repository.replace(start);
  kitchen = { read: () => repository.getSnapshot().state, update: repository.update };
});
afterEach(() => vi.unstubAllGlobals());

describe('talking', () => {
  it('sends the chat and the kitchen as the user’s own words, never a system prompt', async () => {
    reply('Fry them.');
    expect(await sendMessage(address, 'Ideas?', kitchen)).toBe(true);
    expect(bodies[0].messages).toHaveLength(1);
    expect(bodies[0].messages[0].role).toBe('user');
    expect(getChatActivity().sent).toBe(bodies[0].messages[0].content);
    expect(kitchen.read().chatHistory!.map((turn) => turn.text)).toEqual(['Ideas?', 'Fry them.']);
  });
  it('returns a failed question to the draft and leaves no trace of it', async () => {
    reply(new TypeError('offline'));
    expect(await sendMessage(address, 'Ideas?', kitchen)).toBe(false);
    expect(kitchen.read().chatHistory).toEqual([]);
    expect(kitchen.read().assistantSession?.draft).toBe('Ideas?');
    expect(getChatActivity().error).toMatch(/isn’t answering/);
  });
  it('sends photos but never saves them', async () => {
    reply('Looks done.', 'Yes.');
    await sendMessage(address, '', kitchen, ['data:image/jpeg;base64,AAAA']);
    const question = kitchen.read().chatHistory![0];
    expect(question).toMatchObject({ text: 'What do you think of this photo?', photos: 1 });
    expect(photosOf(question.id)).toHaveLength(1);
    expect(JSON.stringify(localStorage)).not.toContain('base64');
    expect(getChatActivity().sent).toContain('(1 photo)');
    // A follow-up question can still be about the same photo.
    await sendMessage(address, 'Sure?', kitchen);
    expect(JSON.stringify(bodies[1].messages[0].content)).toContain('image_url');
  });
  it('saves a requested recipe with the chat', async () => {
    reply({
      title: 'Boiled eggs',
      servings: 1,
      minutes: 9,
      ingredients: [{ food: 'Eggs', amount: 2, unit: 'each' }],
      steps: ['Boil for 9 minutes.'],
    });
    expect(await requestRecipe(address, '', kitchen)).toBe(true);
    expect(kitchen.read().chatHistory![1].recipe?.title).toBe('Boiled eggs');
    expect(bodies[0].response_format).toBeDefined();
  });
});

describe('finishing', () => {
  it('follows the recipe without any AI when nothing was said', async () => {
    await kitchen.update((state) => startCooking(state, { recipe, servings: 1 }));
    expect(await finishSession(null, kitchen)).toBe('updated');
    expect(eggs()).toBe(4);
    expect(kitchen.read()).toMatchObject({ lastCook: { title: 'Omelette' } });
    expect(kitchen.read().cooking).toBeUndefined();
  });
  it('counts only what was said since cooking began', async () => {
    reply('Before.', 'Noted.', used(3));
    await sendMessage(address, 'An earlier idea', kitchen);
    await kitchen.update((state) => startCooking(state, { recipe }));
    await sendMessage(address, 'I used three eggs', kitchen);
    expect(await finishSession(address, kitchen)).toBe('updated');
    const request = String(bodies[2].messages[0].content);
    expect(request).toContain('Me: I used three eggs');
    expect(request).not.toContain('An earlier idea');
    expect(getChatActivity().sent).toBe(request);
    expect(eggs()).toBe(3);
  });
  it('works for a chat that never formally started, and never counts it twice', async () => {
    reply('Nice.', used(2), used(2));
    await sendMessage(address, 'I scrambled two eggs', kitchen);
    expect(await finishSession(address, kitchen)).toBe('updated');
    expect(kitchen.read().lastCook?.title).toBe('Scrambled eggs');
    expect(eggs()).toBe(4);
    // Nothing new was said, so there is nothing more to take, and no session is left open.
    expect(await finishSession(address, kitchen)).toBe('unclear');
    expect(eggs()).toBe(4);
    expect(bodies).toHaveLength(2);
    expect(kitchen.read().cooking).toBeUndefined();
  });
  it('never counts a chat from before this was recorded', async () => {
    const old = { id: 'old', role: 'user' as const, text: 'I used all the eggs' };
    await kitchen.update((state) => ({ ...state, chatHistory: [old] }));
    expect(await finishSession(address, kitchen)).toBe('unclear');
    expect(kitchen.read().cooking).toBeUndefined();
    reply('Ok.', used(1));
    await sendMessage(address, 'One egg today', kitchen);
    expect(await finishSession(address, kitchen)).toBe('updated');
    const request = String(bodies[1].messages[0].content);
    expect(request).toContain('One egg today');
    expect(request).not.toContain('all the eggs');
  });
  it('forgets what was said in a cancelled session, unless it is undone', async () => {
    reply('Ok.', 'Sure.', used(1));
    await kitchen.update((state) => startCooking(state, { recipe }));
    await sendMessage(address, 'I used five eggs', kitchen);
    const open = kitchen.read().cooking!;
    await kitchen.update(closeSession);
    expect(sessionMessages(kitchen.read())).toEqual([]);
    expect(sessionMessages({ ...kitchen.read(), cooking: open })).toHaveLength(2);
    await sendMessage(address, 'Just one egg', kitchen);
    await finishSession(address, kitchen);
    expect(String(bodies[2].messages[0].content)).not.toContain('five eggs');
  });
  it('asks before counting a recipe that was written but never started', async () => {
    reply({ ...omelette, minutes: 5 });
    await requestRecipe(address, '', kitchen);
    expect(await finishSession(address, kitchen)).toBe('unclear');
    expect(bodies).toHaveLength(1);
    expect(eggs()).toBe(6);
    expect(sessionRecipe(kitchen.read())?.title).toBe('Omelette');
  });
  it('keeps old words counted when a cleared chat is brought back', async () => {
    reply('Ok.', used(2));
    await sendMessage(address, 'Two eggs', kitchen);
    await finishSession(address, kitchen);
    const before = kitchen.read().chatHistory!;
    await kitchen.update(clearChat);
    await kitchen.update((state) => ({ ...state, chatHistory: before }));
    expect(sessionMessages(kitchen.read())).toEqual([]);
  });
  it('changes nothing and keeps the session when it is unclear or the AI is off', async () => {
    reply('Eggs, maybe.', used(0), new TypeError('offline'));
    await sendMessage(address, 'What could I make?', kitchen);
    expect(await finishSession(address, kitchen)).toBe('unclear');
    const session = kitchen.read().cooking!;
    expect(session).toBeDefined();
    expect(await finishSession(address, kitchen)).toBe('failed');
    expect(kitchen.read().cooking?.id).toBe(session.id);
    expect(eggs()).toBe(6);
  });
  it('trusts a small amount over a mistaken “finished”', async () => {
    reply('Ok.', used(1, true));
    await sendMessage(address, 'one egg', kitchen);
    await finishSession(address, kitchen);
    expect(eggs()).toBe(5);
  });
  it('keeps an open session when the chat is cleared', async () => {
    await kitchen.update((state) => clearChat(startCooking(state, { recipe })));
    expect(kitchen.read().cooking?.title).toBe('Omelette');
  });
});

describe('saying what happened', () => {
  const say = (text: string) =>
    sayDirectly(text, [understand(text, kitchen.read())!], kitchen).then(() =>
      kitchen.read().chatHistory!.at(-1)!,
    );

  it('changes the kitchen at once, says so, and takes it back', async () => {
    const answer = await say('used 2 eggs');
    expect(answer.text).toBe('− Eggs · 2 · 4 left');
    expect(eggs()).toBe(4);
    expect(lastDirect(kitchen.read())).toBe(answer.id);
    await takeBack(answer.id, kitchen);
    await takeBack(answer.id, kitchen);
    expect(eggs()).toBe(6);
    expect(kitchen.read().chatHistory!.at(-1)!.undone).toBe(true);
    expect(lastDirect(kitchen.read())).toBeUndefined();
  });

  it('never sends those words to the AI, and never counts them again', async () => {
    await say('used 2 eggs');
    expect(sessionMessages(kitchen.read())).toEqual([]);
    reply('Hi.');
    await sendMessage(address, 'Hello', kitchen);
    expect(bodies[0].messages).toHaveLength(1);
    expect(JSON.stringify(bodies[0])).not.toContain('used 2 eggs');
  });

  it('lets the AI sort out loose news, and code change the kitchen', async () => {
    reply({ changes: [{ what: 'finished', food: 'Eggs', amount: null, unit: 'each' }] });
    expect(await tellNews(address, 'The kids polished off the eggs', kitchen)).toBe(true);
    expect(eggs()).toBe(0);
    expect(kitchen.read().chatHistory!.every((turn) => turn.direct)).toBe(true);
    expect(getChatActivity().sent).toContain('polished off');
  });

  it('treats news that changes nothing as talk', async () => {
    reply({ changes: [] }, 'Nice!');
    await tellNews(address, 'I ate at a great place', kitchen);
    expect(kitchen.read().chatHistory!.map((turn) => [turn.text, turn.direct])).toEqual([
      ['I ate at a great place', undefined],
      ['Nice!', undefined],
    ]);
    expect(eggs()).toBe(6);
  });

  it('puts the words back when the AI fails, with nothing changed', async () => {
    reply(new Error('off'));
    expect(await tellNews(address, 'We ate most of the eggs', kitchen)).toBe(false);
    expect(getChatActivity().error).not.toBe('');
    expect(kitchen.read().assistantSession!.draft).toBe('We ate most of the eggs');
    expect(kitchen.read().chatHistory).toEqual([]);
    expect(eggs()).toBe(6);
    // Said in words code understands, it works, and the failure is no longer worth showing.
    await say('used 2 eggs');
    expect(getChatActivity().error).toBe('');
  });

  it('starts a new visit with a clean page, still able to count the last one', async () => {
    reply(omelette);
    await requestRecipe(address, 'Dinner', kitchen);
    const later = Date.now() + 24 * 60 * 60 * 1000;
    expect(sittingTurns(kitchen.read())).toHaveLength(2);
    expect(sittingTurns(kitchen.read(), later)).toEqual([]);
    const written = sessionRecipe(kitchen.read())!;
    await kitchen.update((state) => cookedAlready(state, written));
    expect(await finishSession(null, kitchen)).toBe('updated');
    expect(eggs()).toBe(2);
  });
});
