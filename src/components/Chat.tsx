import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowUp, Square, X } from 'lucide-react';
import type { InventoryState } from '../domain/types';
import type { InventoryReducer } from '../lib/repository';
import {
  emptyAssistantSession,
  forgetLastRequest,
  getChatActivity,
  sendMessage,
  sharesKitchen,
  stopAnswer,
  subscribeChat,
  updateAssistantSession,
} from '../ai/conversation';
import { readAiAddress } from '../ai/localAi';
import { ConversationText } from './ConversationText';
import { Modal } from './Modal';
import './chat.css';

interface Props {
  inventory: InventoryState;
  update: (reducer: InventoryReducer) => Promise<void>;
  onConfigure: () => void;
}

const STARTERS = [
  'What can I cook tonight with only what I have?',
  'What should I use up first?',
  'Help me plan a few easy meals this week.',
];

export function Chat({ inventory, update, onConfigure }: Props) {
  const activity = useSyncExternalStore(subscribeChat, getChatActivity);
  const session = inventory.assistantSession;
  const history = inventory.chatHistory ?? [];
  const attached = session?.attachedRecipes ?? [];
  const sharing = sharesKitchen(session);
  const connected = readAiAddress() !== null;
  // The question is saved just after an answer starts, and the answer just before it ends.
  // Between those moments the last saved turn is the question being answered.
  const answering = activity.busy && history.at(-1)?.role === 'user';
  const [message, setMessage] = useState(session?.draft ?? '');
  const [saveError, setSaveError] = useState('');
  const [clearing, setClearing] = useState(false);
  const wasBusy = useRef(activity.busy);
  const end = useRef<HTMLDivElement>(null);
  const turns = useRef<HTMLDivElement>(null);
  const following = useRef(false);
  const questionId = history.filter((turn) => turn.role === 'user').at(-1)?.id;
  const seen = useRef(new Set(history.map((turn) => turn.id)));

  async function save(reducer: InventoryReducer) {
    try {
      await update(reducer);
      setSaveError('');
      return true;
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save on this device.');
      return false;
    }
  }

  // A failed question comes back for another try, without replacing newer typing.
  useEffect(() => {
    if (wasBusy.current && !activity.busy) setMessage((typed) => typed || (session?.draft ?? ''));
    wasBusy.current = activity.busy;
  }, [activity.busy, session?.draft]);
  useEffect(() => {
    if (message === (session?.draft ?? '')) return;
    const timer = window.setTimeout(() => {
      void save((state) => updateAssistantSession(state, { draft: message }));
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save only follows typing
  }, [message]);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' });
    const release = () => {
      following.current = false;
    };
    window.addEventListener('wheel', release, { passive: true });
    window.addEventListener('touchmove', release, { passive: true });
    return () => {
      window.removeEventListener('wheel', release);
      window.removeEventListener('touchmove', release);
    };
  }, []);
  // Bring a new question to the top as its answer fills the page below, so that a long
  // recipe is read from its beginning. Scrolling by hand takes over.
  useEffect(() => {
    if (questionId && !seen.current.has(questionId)) {
      seen.current.add(questionId);
      following.current = true;
    }
    if (!following.current) return;
    const questions = turns.current?.querySelectorAll('.chat-turn.user');
    questions?.[questions.length - 1]?.scrollIntoView?.({ block: 'start' });
    if (!activity.busy) following.current = false;
  }, [questionId, activity.busy, activity.text]);

  function send(text: string) {
    const address = readAiAddress();
    if (!address) return onConfigure();
    if (!text.trim() || activity.busy) return;
    setMessage('');
    setSaveError('');
    void sendMessage(address, text, inventory, update);
  }

  const error = saveError || activity.error;
  return (
    <section className="chat" aria-label="Chat">
      {!history.length && !activity.busy && (
        <div className="chat-start">
          {connected ? (
            STARTERS.map((text) => (
              <button key={text} onClick={() => send(text)}>
                {text}
              </button>
            ))
          ) : (
            <>
              <p>Connect your AI to start chatting.</p>
              <button className="button primary" onClick={onConfigure}>
                Connect
              </button>
            </>
          )}
        </div>
      )}
      <div
        ref={turns}
        className="chat-turns"
        role="log"
        aria-label="Conversation"
        aria-busy={activity.busy}
      >
        {history.map((turn) => (
          <div key={turn.id} className={`chat-turn ${turn.role}`}>
            <span className="sr-only">{turn.role === 'user' ? 'You:' : 'AI:'}</span>
            <ConversationText text={turn.text} />
          </div>
        ))}
        {answering && activity.text && (
          <div className="chat-turn assistant">
            <ConversationText text={activity.text} />
          </div>
        )}
      </div>
      {activity.busy && !activity.text && (
        <p className="chat-note" role="status">
          Thinking…
        </p>
      )}
      {activity.sent && !activity.busy && (
        <details className="chat-sent">
          <summary>See what was sent</summary>
          <pre tabIndex={0}>{activity.sent}</pre>
        </details>
      )}
      <div ref={end} className="chat-end" />
      <form
        className="chat-composer"
        onSubmit={(event) => {
          event.preventDefault();
          send(message);
        }}
      >
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="chat-options">
          <label className="chat-share">
            <input
              type="checkbox"
              checked={sharing}
              disabled={activity.busy}
              onChange={(event) => {
                const mode = event.target.checked ? 'all' : 'none';
                void save((state) =>
                  updateAssistantSession(state, { inventoryContext: { mode, productIds: [] } }),
                );
              }}
            />
            Include my kitchen
          </label>
          {history.length > 0 && (
            <button
              type="button"
              className="text-button"
              disabled={activity.busy}
              onClick={() => setClearing(true)}
            >
              New chat
            </button>
          )}
        </div>
        {attached.length > 0 && (
          <ul className="chat-recipes" aria-label="Attached recipes">
            {attached.map((recipe) => (
              <li key={recipe.id}>
                <span>{recipe.title}</span>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove ${recipe.title} from chat`}
                  onClick={() =>
                    void save((state) =>
                      updateAssistantSession(state, {
                        attachedRecipes: (state.assistantSession?.attachedRecipes ?? []).filter(
                          (item) => item.id !== recipe.id,
                        ),
                      }),
                    )
                  }
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="chat-input">
          <textarea
            aria-label="Message"
            value={message}
            rows={2}
            maxLength={6000}
            placeholder="Ask anything"
            onChange={(event) => setMessage(event.target.value)}
          />
          {activity.busy ? (
            <button
              type="button"
              className="button secondary"
              aria-label="Stop"
              onClick={stopAnswer}
            >
              <Square size={18} />
            </button>
          ) : (
            <button className="button primary" aria-label="Send" disabled={!message.trim()}>
              <ArrowUp size={20} />
            </button>
          )}
        </div>
      </form>
      <Modal
        open={clearing}
        onClose={() => setClearing(false)}
        title="Start a new chat?"
        description="This conversation will be deleted. Your kitchen and saved recipes stay."
      >
        <div className="form-footer">
          <button className="button secondary" onClick={() => setClearing(false)}>
            Keep chat
          </button>
          <button
            className="button primary"
            onClick={() => {
              void save((state) => ({
                ...state,
                chatHistory: [],
                assistantSession: {
                  ...emptyAssistantSession(),
                  // Recipe cards from earlier versions have no screen but stay in backups.
                  recipes: state.assistantSession?.recipes ?? [],
                  inventoryContext: {
                    mode: sharesKitchen(state.assistantSession) ? 'all' : 'none',
                    productIds: [],
                  },
                },
              })).then((saved) => {
                if (!saved) return;
                forgetLastRequest();
                setMessage('');
                setClearing(false);
              });
            }}
          >
            New chat
          </button>
        </div>
      </Modal>
    </section>
  );
}
