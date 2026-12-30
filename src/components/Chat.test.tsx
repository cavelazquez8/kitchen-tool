import { useSyncExternalStore } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetLastRequest } from '../ai/conversation';
import { askAi, LocalAiError, saveAiAddress } from '../ai/localAi';
import { createEmptyInventory, type InventoryState } from '../domain/types';
import { createLocalRepository, LOCAL_STORAGE_KEY } from '../lib/localRepository';
import { Chat } from './Chat';

vi.mock('../ai/localAi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ai/localAi')>()),
  askAi: vi.fn(),
}));

const stocked: InventoryState = {
  ...createEmptyInventory(),
  products: [{ id: 'eggs', name: 'Eggs', isStaple: false }],
  batches: [
    {
      id: 'b',
      productId: 'eggs',
      location: 'fridge',
      quantity: 6,
      unit: 'each',
      purchasedOn: '2026-12-01',
      expiresOn: null,
    },
  ],
};

function open(state: InventoryState = stocked) {
  localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify({ schemaVersion: 1, state }));
  const repository = createLocalRepository(localStorage);
  const onConfigure = vi.fn();
  function Screen() {
    const { state: inventory } = useSyncExternalStore(repository.subscribe, repository.getSnapshot);
    return <Chat inventory={inventory} update={repository.update} onConfigure={onConfigure} />;
  }
  return { repository, onConfigure, Screen, ...render(<Screen />) };
}
const sentMessage = (call = 0) => vi.mocked(askAi).mock.calls[call][1].at(-1)!.content;

beforeEach(() => {
  localStorage.clear();
  vi.mocked(askAi).mockReset();
  forgetLastRequest();
  saveAiAddress('my-computer.my-network.ts.net');
});
afterEach(cleanup);

describe('chat', () => {
  it('answers, shows exactly what was sent, and saves the conversation', async () => {
    vi.mocked(askAi).mockResolvedValue('Make an omelette.');
    const { repository } = open();
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Dinner?{Tab}');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Make an omelette.')).toBeVisible();
    expect(sentMessage()).toContain('- Eggs: 6 each, fridge');
    await user.click(screen.getByText('See what was sent'));
    expect(screen.getByText(/My kitchen on/)).toHaveTextContent('Dinner? My kitchen on');
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('');
    expect(repository.getSnapshot().state.chatHistory?.map((turn) => turn.text)).toEqual([
      'Dinner?',
      'Make an omelette.',
    ]);
  });

  it('leaves the kitchen out when asked to, including in the next chat', async () => {
    vi.mocked(askAi).mockResolvedValue('Sure.');
    const card = {
      id: 'ai:old',
      title: 'Old suggestion',
      servings: 2,
      ingredients: [{ name: 'Eggs', quantity: 2, unit: 'each' as const }],
      steps: ['Cook.'],
      source: { type: 'ai' as const },
    };
    const { repository } = open({
      ...stocked,
      assistantSession: { recipes: [card], attachedRecipes: [], draft: '', mode: 'discover' },
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: 'Include my kitchen' }));
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'One');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('Sure.');
    expect(sentMessage()).toBe('One');
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    await user.click(screen.getAllByRole('button', { name: 'New chat' }).at(-1)!);
    await waitFor(() => expect(screen.queryByText('Sure.')).not.toBeInTheDocument());
    expect(screen.getByRole('checkbox', { name: 'Include my kitchen' })).not.toBeChecked();
    expect(repository.getSnapshot().state.assistantSession?.recipes).toEqual([card]);
  });

  it('returns the question for another try after a failure, without repeating it', async () => {
    vi.mocked(askAi)
      .mockRejectedValueOnce(new LocalAiError('Your AI isn’t answering.'))
      .mockResolvedValueOnce('Back now.');
    const { repository } = open();
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Dinner?');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('isn’t answering');
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Dinner?'),
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('Back now.');
    expect(repository.getSnapshot().state.chatHistory).toHaveLength(2);
  });

  it('finishes an answer after leaving the screen and keeps kitchen changes made meanwhile', async () => {
    let finish!: (text: string) => void;
    vi.mocked(askAi).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { repository, unmount, Screen } = open();
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Dinner?');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('Thinking…');
    unmount();
    await repository.update((state) => ({ ...state, tools: [{ id: 'pan', name: 'Pan' }] }));
    finish('Omelette.');
    await waitFor(() => expect(repository.getSnapshot().state.chatHistory).toHaveLength(2));
    render(<Screen />);
    expect(screen.getByText('Omelette.')).toBeVisible();
    expect(repository.getSnapshot().state.tools).toHaveLength(1);
  });

  it('asks for a connection instead of failing when none is set', async () => {
    localStorage.clear();
    const { onConfigure } = open();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Connect' }));
    expect(onConfigure).toHaveBeenCalledOnce();
    expect(askAi).not.toHaveBeenCalled();
  });
});
