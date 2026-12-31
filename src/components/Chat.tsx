import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  aftermathOf,
  clearChat,
  clearChatError,
  forgetLastRequest,
  getChatActivity,
  lastDirect,
  photosOf,
  requestRecipe,
  sayDirectly,
  sendMessage,
  sharesKitchen,
  startCooking,
  stopAnswer,
  subscribeChat,
  takeBack,
  tellNews,
  updateAssistantSession,
} from '../ai/conversation';
import { sessionMessages, sittingTurns } from '../ai/finish';
import { readAiAddress } from '../ai/localAi';
import { recipeFromText } from '../ai/recipe';
import { putAwayFromPhoto } from '../app/groceryPhoto';
import { calm } from '../app/motion';
import { readPhoto } from '../app/photo';
import { go, path } from '../app/router';
import { moveStep } from '../app/cooking';
import { speak } from '../app/speech';
import { act, attempt, kitchen } from '../app/store';
import { clearTimers, startTimer } from '../app/timers';
import { understand } from '../domain/say';
import { closeSession } from '../domain/usage';
import type { ChatMessage, InventoryState } from '../domain/types';
import type { Recipe } from '../recipes/types';
import { Brief } from './Brief';
import { ConversationText } from './ConversationText';
import { Mark } from './parts';
import { Prompt, type Command } from './Prompt';
import { Receipt } from './Receipt';
import { RecipeStatus } from './RecipeParts';
import { Stage, Timers } from './Stage';

const HELP =
  'I can do these without your AI: “got milk and eggs”, “out of butter”, “used 3 eggs”, “need rice”, “do I have onions?”, “timer 10 min”. For anything else, connect your AI in Settings.';

function RecipeCard({
  recipe,
  inventory,
  cooking,
}: {
  recipe: Recipe;
  inventory: InventoryState;
  cooking: boolean;
}) {
  return (
    <div className="recipe-card">
      <strong>{recipe.title}</strong>
      <span className="hint">
        {[
          recipe.servings ? `Serves ${recipe.servings}` : '',
          recipe.totalMinutes ? `${recipe.totalMinutes} min` : '',
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
      <RecipeStatus recipe={recipe} inventory={inventory} />
      <div className="buttons">
        {!cooking && (
          <button
            className="button primary"
            onClick={() => void act((state) => startCooking(state, { recipe }))}
          >
            Cook this
          </button>
        )}
        <button className="button" onClick={() => go('recipe', recipe.id)}>
          See recipe
        </button>
      </div>
    </div>
  );
}

/**
 * Every save replaces the whole kitchen, so messages are compared by id. Only a recipe card
 * and a receipt depend on the food.
 */
const Turn = memo(TurnContent, (before, after) => {
  return (
    before.message.id === after.message.id &&
    before.message.undone === after.message.undone &&
    before.title === after.title &&
    !before.inventory.cooking === !after.inventory.cooking &&
    ((!after.message.recipe && !aftermathOf(after.message.id)) ||
      before.inventory === after.inventory)
  );
});

function TurnContent({
  message,
  inventory,
  title,
}: {
  message: ChatMessage;
  inventory: InventoryState;
  title: string;
}) {
  const images = photosOf(message.id);
  const cooking = !!inventory.cooking;
  const written =
    !cooking && message.role === 'assistant' && !message.recipe && !message.direct
      ? recipeFromText(message.text, title)
      : null;
  return (
    <div className={`turn ${message.role}`}>
      <span className="sr-only">
        {message.role === 'user' ? 'You:' : message.direct ? 'Mise:' : 'AI:'}
      </span>
      {images.map((url, index) => (
        <img key={index} src={url} alt={`Photo ${index + 1} you sent`} />
      ))}
      {!images.length && message.photos && <span className="hint">Photo no longer kept</span>}
      {message.recipe ? (
        <RecipeCard recipe={message.recipe} inventory={inventory} cooking={cooking} />
      ) : message.direct && message.role === 'assistant' ? (
        <Receipt message={message} inventory={inventory} />
      ) : message.role === 'user' ? (
        <p>{message.text}</p>
      ) : (
        <ConversationText text={message.text} />
      )}
      {written && (
        <button
          className="button"
          onClick={() => void act((state) => startCooking(state, { recipe: written }))}
        >
          Cook this
        </button>
      )}
    </div>
  );
}

/** Words arrive from the AI in bursts. They are shown at an even pace that always catches up. */
function useEvenly(text: string): string {
  const [shown, setShown] = useState(0);
  const length = text.length;
  useEffect(() => {
    if (shown >= length) {
      // A new answer starts from nothing.
      if (shown > length) setShown(0);
      return;
    }
    if (calm()) {
      setShown(length);
      return;
    }
    const frame = requestAnimationFrame(() =>
      setShown(Math.min(length, shown + Math.max(2, Math.ceil((length - shown) / 14)))),
    );
    return () => cancelAnimationFrame(frame);
  }, [shown, length]);
  return text.slice(0, shown);
}

function Working({ what }: { what: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((before) => before + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="working">
      <Mark busy />
      <span role="status">{what}</span>
      {seconds > 1 && <small aria-hidden="true">{seconds}s</small>}
    </p>
  );
}

/** The chat runs everything: it keeps the kitchen, starts dinner, and is the cooking session. */
export function ChatPage({
  inventory,
  wide,
  onDone,
}: {
  inventory: InventoryState;
  wide: boolean;
  onDone: () => void;
}) {
  const activity = useSyncExternalStore(subscribeChat, getChatActivity);
  const session = inventory.assistantSession;
  const { cooking } = inventory;
  const all = useMemo(() => inventory.chatHistory ?? [], [inventory.chatHistory]);
  // Coming back after a while starts a clean page, even if the app was never closed.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const look = () => document.visibilityState === 'visible' && setNow(Date.now());
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  const latest = Date.parse(all.at(-1)?.at ?? '') || 0;
  const history = sittingTurns(inventory, Math.max(now, latest));
  const earlier = all.slice(0, all.length - history.length);
  const [showEarlier, setShowEarlier] = useState(false);
  const connected = readAiAddress() !== null;
  const waiting = !cooking && history.some((turn) => !turn.direct && turn.recipe);
  const [message, setMessage] = useState(session?.draft ?? '');
  const [photos, setPhotos] = useState<string[]>([]);
  const [problem, setProblem] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const groceries = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const turns = useRef<HTMLDivElement>(null);
  const following = useRef(false);
  const wasBusy = useRef(activity.busy);
  const seen = useRef(new Set(history.map((turn) => turn.id)));
  const spokenAnswer = useRef(history.filter((turn) => turn.role === 'assistant').at(-1)?.id);
  const questionId = history.filter((turn) => turn.role === 'user').at(-1)?.id;
  const answer = history.filter((turn) => turn.role === 'assistant').at(-1);
  const partial = useEvenly(activity.text);

  // A failed question comes back for another try, without replacing newer typing.
  useEffect(() => {
    if (wasBusy.current && !activity.busy) setMessage((typed) => typed || (session?.draft ?? ''));
    wasBusy.current = activity.busy;
  }, [activity.busy, session?.draft]);
  useEffect(() => {
    if (message === (session?.draft ?? '')) return;
    const timer = window.setTimeout(() => {
      void act((state) => updateAssistantSession(state, { draft: message }));
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save only follows typing
  }, [message]);
  useEffect(() => {
    if (!answer || spokenAnswer.current === answer.id) return;
    spokenAnswer.current = answer.id;
    if (cooking && !answer.recipe && !answer.direct) speak(answer.text);
  }, [answer, cooking]);
  useEffect(() => {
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
  // answer is read from its beginning. Scrolling by hand takes over.
  useEffect(() => {
    if (questionId && !seen.current.has(questionId)) {
      seen.current.add(questionId);
      following.current = true;
    }
    if (!following.current) return;
    const questions = turns.current?.querySelectorAll('.turn.user');
    questions?.[questions.length - 1]?.scrollIntoView?.({ block: 'start' });
    if (!activity.busy) following.current = false;
  }, [questionId, activity.busy, partial]);
  // Like a terminal: start typing anywhere and it lands on the line.
  useEffect(() => {
    const type = (event: KeyboardEvent) => {
      if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === ' ' || document.activeElement !== document.body) return;
      box.current?.focus();
    };
    window.addEventListener('keydown', type);
    return () => window.removeEventListener('keydown', type);
  }, []);

  function ask(kind: 'chat' | 'recipe' | 'news', text: string) {
    const address = readAiAddress();
    if (!address) return go('settings');
    if (activity.busy) return;
    setProblem('');
    setMessage('');
    if (kind === 'recipe') void requestRecipe(address, text, kitchen);
    else if (kind === 'news') void tellNews(address, text, kitchen);
    else {
      const sending = photos;
      setPhotos([]);
      void sendMessage(address, text, kitchen, sending).then((sent) => {
        if (!sent) setPhotos((current) => (current.length ? current : sending));
      });
    }
  }
  const done = useCallback(() => {
    setProblem('');
    onDone();
  }, [onDone]);

  /** Whatever code can do by itself happens at once. The rest goes to the AI. */
  function send(text: string, justAsk = false) {
    if (justAsk || photos.length) return ask('chat', text);
    const said = understand(text, kitchen.read(), { waiting });
    const direct = (what: Parameters<typeof sayDirectly>[1]) => {
      setProblem('');
      setMessage('');
      void attempt(() => sayDirectly(text, what, kitchen)).then(
        (saved) => !saved && setMessage((typed) => typed || text),
      );
    };
    switch (said?.kind) {
      case undefined:
        return connected ? ask('chat', text) : direct(HELP);
      case 'news':
        return connected ? ask('news', text) : direct(HELP);
      case 'recipe':
        if (connected) return ask('recipe', text);
        setMessage('');
        return go('recipes');
      case 'timer':
        setMessage('');
        return startTimer(said.label, said.minutes);
      case 'step':
        setMessage('');
        return cooking && moveStep(cooking, (cooking.step ?? 0) + said.by);
      case 'done':
        setMessage('');
        return done();
      case 'undo': {
        const last = lastDirect(kitchen.read());
        if (!last) return direct('There’s nothing to undo here.');
        setMessage('');
        return void attempt(() => takeBack(last, kitchen));
      }
      default:
        return direct([said!]);
    }
  }
  async function addPhotos(files: File[]) {
    setProblem('');
    try {
      const read = await Promise.all(files.slice(0, 4).map(readPhoto));
      setPhotos((current) => [...current, ...read].slice(-4));
      box.current?.focus();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'That photo couldn’t be opened.');
    }
  }
  const putAway = (photo: Promise<string> | string) => {
    void putAwayFromPhoto(photo);
    go('add');
  };
  const cook = () => void act((state) => startCooking(state));

  const finishing = activity.busy === 'finish';
  const talked = sessionMessages(inventory).some((turn) => turn.role === 'user');
  const commands: Command[] = [
    { word: 'scan', label: 'Scan barcodes', run: () => go('add', 'scan') },
    {
      word: 'receipt',
      label: 'Put away from a photo',
      run: () => groceries.current?.click(),
    },
    { word: 'photo', label: 'Show your AI a photo', run: () => picker.current?.click() },
    ...(cooking
      ? [
          { word: 'done', label: 'Done cooking', run: done },
          {
            word: 'cancel',
            label: 'Cancel cooking',
            run: () => {
              clearTimers();
              clearChatError();
              void act(closeSession, 'Cancelled. Your kitchen hasn’t changed.', (state) =>
                state.cooking ? state : { ...state, cooking },
              );
            },
          },
        ]
      : [
          {
            word: 'recipe',
            label: 'Write a recipe',
            run: () => ask('recipe', message.startsWith('/') ? '' : message),
          },
          { word: 'cook', label: 'I’m already cooking', run: cook },
          ...(talked ? [{ word: 'done', label: 'Done cooking', run: done }] : []),
        ]),
    ...(!cooking && all.length
      ? [
          {
            word: 'new',
            label: 'New chat',
            run: () => {
              const before = inventory.chatHistory;
              void act(clearChat, 'Started a new chat.', (state) => ({
                ...state,
                chatHistory: [...(before ?? []), ...(state.chatHistory ?? [])],
              })).then((saved) => {
                if (!saved) return;
                forgetLastRequest();
                setMessage('');
              });
            },
          },
        ]
      : []),
  ];

  const error = problem || activity.error;
  const answering = activity.busy === 'chat' || activity.busy === 'news';
  const turnsOf = (messages: readonly ChatMessage[]) =>
    messages.map((turn, index) => {
      const asked = messages[index - 1];
      return (
        <Turn
          key={turn.id}
          message={turn}
          inventory={inventory}
          title={(asked?.role === 'user' ? asked.text : 'Recipe').slice(0, 60)}
        />
      );
    });
  const fresh = !cooking && !history.length && !activity.busy;
  return (
    <>
      <header className="page-header">
        <Mark busy={!!activity.busy} />
        <h1>{cooking ? cooking.title : 'Mise'}</h1>
        {(cooking || waiting) && (
          <div className="page-actions">
            <button className="button primary" disabled={!!activity.busy} onClick={done}>
              {finishing ? 'Updating…' : 'Done cooking'}
            </button>
          </div>
        )}
      </header>
      {cooking && !wide && (
        <Stage
          key={cooking.id}
          session={cooking}
          inventory={inventory}
          onDone={done}
          busy={!!activity.busy}
        />
      )}
      <div className="log">
        {!cooking && earlier.length > 0 && (
          <details
            className="earlier"
            onToggle={(event) => setShowEarlier(event.currentTarget.open)}
          >
            <summary>Earlier chat</summary>
            {showEarlier && <div className="turns">{turnsOf(earlier)}</div>}
          </details>
        )}
        {fresh && (
          <Brief
            inventory={inventory}
            connected={connected}
            beside={wide}
            onRecipe={(wish) => ask('recipe', wish)}
            onCooking={cook}
            onDone={done}
          />
        )}
        {cooking && !history.length && !activity.busy && (
          <p className="hint">
            Ask anything, or say what you change, like “I used two onions”. Tap Done cooking at the
            end and your kitchen updates itself.
          </p>
        )}
        <div
          ref={turns}
          className="turns"
          role="log"
          aria-label="Conversation"
          aria-busy={!!activity.busy}
        >
          {turnsOf(history)}
          {answering && partial && history.at(-1)?.role === 'user' && (
            <div className="turn assistant writing">
              <ConversationText text={partial} />
            </div>
          )}
        </div>
        {activity.busy && !activity.text && (
          <Working
            key={activity.busy}
            what={
              {
                recipe: 'Writing a recipe and checking it against your kitchen',
                finish: 'Working out what you used',
                news: 'Working out what changed',
                chat: 'Thinking',
              }[activity.busy]
            }
          />
        )}
        {activity.sent && !activity.busy && all.length > 0 && (
          <details>
            <summary>See what was sent</summary>
            <pre tabIndex={0}>{activity.sent}</pre>
          </details>
        )}
      </div>
      <div className="chat-foot">
        <Timers />
        {error && (
          <p className="error" role="alert">
            {error}{' '}
            {cooking && !activity.busy && <a href={path('used')}>Enter what I used myself</a>}
          </p>
        )}
        <Prompt
          box={box}
          inventory={inventory}
          value={message}
          onChange={setMessage}
          photos={photos}
          onRemovePhoto={(index) => setPhotos(photos.filter((_, other) => other !== index))}
          onPutAwayPhoto={() => {
            const [first] = photos;
            setPhotos([]);
            putAway(first);
          }}
          onSend={send}
          onStop={stopAnswer}
          busy={!!activity.busy}
          connected={connected}
          waiting={waiting}
          shares={sharesKitchen(session)}
          onShare={(on) =>
            void act((state) =>
              updateAssistantSession(state, {
                inventoryContext: { mode: on ? 'all' : 'none', productIds: [] },
              }),
            )
          }
          commands={commands}
        />
        <input
          ref={picker}
          hidden
          type="file"
          accept="image/*"
          multiple
          aria-label="Photos to send"
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = '';
            if (files.length) void addPhotos(files);
          }}
        />
        <input
          ref={groceries}
          hidden
          type="file"
          accept="image/*"
          aria-label="Photo of groceries"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) putAway(readPhoto(file));
          }}
        />
      </div>
    </>
  );
}
