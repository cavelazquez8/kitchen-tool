import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowUp, Camera, Square, Volume2, VolumeX, X } from 'lucide-react';
import {
  clearChat,
  finishSession,
  forgetLastRequest,
  getChatActivity,
  photosOf,
  requestRecipe,
  sendMessage,
  sharesKitchen,
  startCooking,
  stopAnswer,
  subscribeChat,
  updateAssistantSession,
} from '../ai/conversation';
import { sessionMessages } from '../ai/finish';
import { readAiAddress } from '../ai/localAi';
import { recipeFromText, usableFoods } from '../ai/recipe';
import { readPhoto } from '../app/photo';
import { go, path } from '../app/router';
import { setReadAloud, speak, stopSpeaking, useReadAloud } from '../app/speech';
import { act, kitchen } from '../app/store';
import { clearTimers, removeTimer, startTimer, stepMinutes, useTimers } from '../app/timers';
import { isSoon, soonestDate } from '../domain/foods';
import { closeSession } from '../domain/usage';
import type { ChatMessage, CookingSession, InventoryState } from '../domain/types';
import type { Recipe } from '../recipes/types';
import { ConversationText } from './ConversationText';
import { PageHeader } from './parts';
import { IngredientList, RecipeStatus } from './RecipeParts';

function minutesText(minutes: number): string {
  return minutes < 1 ? `${Math.round(minutes * 60)} sec` : `${minutes} min`;
}

function Timers() {
  const { timers, now } = useTimers();
  return timers.map((timer) => {
    const left = Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
    return (
      <div key={timer.id} className={`timer ${timer.rang ? 'done' : ''}`} role="timer">
        <span>{timer.label}</span>
        <strong>
          {timer.rang ? 'Done' : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}
        </strong>
        <button
          className="icon-button"
          aria-label={`Clear ${timer.label} timer`}
          onClick={() => removeTimer(timer.id)}
        >
          <X size={20} />
        </button>
      </div>
    );
  });
}

/** The dish being cooked: one large step at a time, with everything else out of the way. */
function CookingPanel({
  session,
  inventory,
}: {
  session: CookingSession;
  inventory: InventoryState;
}) {
  const { recipe, servings, step = 0 } = session;
  const { available, on } = useReadAloud();
  const current = recipe?.steps[step];
  const minutes = current ? stepMinutes(current) : null;
  const spoken = useRef(current);

  // Hands are busy: the screen stays on for as long as this is showing.
  useEffect(() => {
    let lock: { release: () => Promise<void> } | undefined;
    let left = false;
    const hold = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const next = await navigator.wakeLock?.request('screen');
        if (left) await next?.release();
        else lock = next;
      } catch {
        /* The browser may refuse on a low battery. */
      }
    };
    void hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      left = true;
      document.removeEventListener('visibilitychange', hold);
      void lock?.release().catch(() => {});
      stopSpeaking();
    };
  }, []);
  useEffect(() => {
    if (current && spoken.current !== current) speak(current);
    spoken.current = current;
  }, [current]);

  const move = (to: number) =>
    void act((state) =>
      state.cooking?.id === session.id
        ? { ...state, cooking: { ...state.cooking, step: to } }
        : state,
    );
  return (
    <section className="cooking" aria-label="Cooking">
      {recipe && current && (
        <>
          <div className="cooking-top">
            <span>
              Step {step + 1} of {recipe.steps.length}
            </span>
            {available && (
              <button
                className="icon-button"
                aria-label="Read aloud"
                aria-pressed={on}
                onClick={() => {
                  setReadAloud(!on);
                  if (!on) speak(current);
                }}
              >
                {on ? <Volume2 size={22} /> : <VolumeX size={22} />}
              </button>
            )}
          </div>
          <p className="step">{current}</p>
          {minutes !== null && (
            <button className="button" onClick={() => startTimer(`Step ${step + 1}`, minutes)}>
              Start {minutesText(minutes)} timer
            </button>
          )}
          <div className="buttons even">
            <button className="button" disabled={step === 0} onClick={() => move(step - 1)}>
              Back a step
            </button>
            <button
              className="button"
              disabled={step >= recipe.steps.length - 1}
              onClick={() => move(step + 1)}
            >
              Next step
            </button>
          </div>
          <details>
            <summary>Ingredients{servings ? ` for ${servings}` : ''}</summary>
            <IngredientList recipe={recipe} inventory={inventory} servings={servings} />
          </details>
        </>
      )}
      <Timers />
    </section>
  );
}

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
    <div className="group card recipe-card">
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
 * depends on the food.
 */
const Turn = memo(TurnContent, (before, after) => {
  return (
    before.message.id === after.message.id &&
    before.title === after.title &&
    !before.inventory.cooking === !after.inventory.cooking &&
    (!after.message.recipe || before.inventory === after.inventory)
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
    !cooking && message.role === 'assistant' && !message.recipe
      ? recipeFromText(message.text, title)
      : null;
  return (
    <div className={`turn ${message.role}`}>
      <span className="sr-only">{message.role === 'user' ? 'You:' : 'AI:'}</span>
      {images.map((url, index) => (
        <img key={index} src={url} alt={`Photo ${index + 1} you sent`} />
      ))}
      {!images.length && message.photos && <span className="hint">Photo no longer kept</span>}
      {message.recipe ? (
        <RecipeCard recipe={message.recipe} inventory={inventory} cooking={cooking} />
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

export function CookPage({ inventory }: { inventory: InventoryState }) {
  const activity = useSyncExternalStore(subscribeChat, getChatActivity);
  const session = inventory.assistantSession;
  const { cooking, lastCook } = inventory;
  const all = inventory.chatHistory ?? [];
  /** This time's talk. Anything older is folded away, and can no longer change the kitchen. */
  const history = sessionMessages(inventory);
  const earlier = all.slice(0, all.length - history.length);
  const [showEarlier, setShowEarlier] = useState(false);
  const connected = readAiAddress() !== null;
  const [message, setMessage] = useState(session?.draft ?? '');
  const [photos, setPhotos] = useState<string[]>([]);
  const [problem, setProblem] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const turns = useRef<HTMLDivElement>(null);
  const following = useRef(false);
  const wasBusy = useRef(activity.busy);
  const seen = useRef(new Set(history.map((turn) => turn.id)));
  const spokenAnswer = useRef(history.filter((turn) => turn.role === 'assistant').at(-1)?.id);
  const questionId = history.filter((turn) => turn.role === 'user').at(-1)?.id;
  const answer = history.filter((turn) => turn.role === 'assistant').at(-1);
  const soon = usableFoods(inventory)
    .filter((food) => isSoon(soonestDate(food.purchases)))
    .slice(0, 4)
    .map((food) => food.name);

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
    if (cooking && !answer.recipe) speak(answer.text);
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
  }, [questionId, activity.busy, activity.text]);

  function ask(kind: 'chat' | 'recipe', text: string) {
    const address = readAiAddress();
    if (!address) return go('settings');
    if (activity.busy) return;
    setProblem('');
    setMessage('');
    if (kind === 'recipe') void requestRecipe(address, text, kitchen);
    else {
      const sending = photos;
      setPhotos([]);
      void sendMessage(address, text, kitchen, sending).then((sent) => {
        if (!sent) setPhotos((current) => (current.length ? current : sending));
      });
    }
  }
  async function done() {
    setProblem('');
    stopSpeaking();
    const result = await finishSession(readAiAddress(), kitchen);
    if (result === 'updated') {
      clearTimers();
      go('updated');
    } else if (result === 'unclear') go('used');
  }
  async function addPhotos(files: File[]) {
    setProblem('');
    try {
      const read = await Promise.all(files.slice(0, 4).map(readPhoto));
      setPhotos((current) => [...current, ...read].slice(-4));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'That photo couldn’t be opened.');
    }
  }

  const finishing = activity.busy === 'finish';
  const error = problem || activity.error;
  const answering = activity.busy === 'chat' && history.at(-1)?.role === 'user';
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
  return (
    <div className="cook">
      <PageHeader title={cooking ? cooking.title : 'Cook'}>
        {cooking || history.some((turn) => turn.role === 'user') ? (
          <button
            className={`button ${cooking ? 'primary' : ''}`}
            disabled={!!activity.busy}
            onClick={() => void done()}
          >
            {finishing ? 'Updating…' : 'Done cooking'}
          </button>
        ) : null}
        {!cooking && (
          <button className="button" onClick={() => go('recipes')}>
            Recipes
          </button>
        )}
      </PageHeader>
      {cooking && <CookingPanel key={cooking.id} session={cooking} inventory={inventory} />}
      {!cooking && !history.length && !activity.busy && (
        <>
          {connected ? (
            <div className="group">
              {[
                ['Dinner from what I have', 'Write me a dinner recipe for tonight.'],
                ...(soon.length
                  ? [
                      [
                        'Use up what’s expiring',
                        `Write me a recipe that uses up ${soon.join(', ')}, which expire soonest.`,
                      ],
                    ]
                  : []),
                ['Something quick', 'Write me a recipe that takes 20 minutes or less.'],
              ].map(([label, wish]) => (
                <button key={label} className="row" onClick={() => ask('recipe', wish)}>
                  <span className="row-title">{label}</span>
                </button>
              ))}
              <button className="row" onClick={() => void act((state) => startCooking(state))}>
                <span className="row-title">I’m already cooking</span>
              </button>
            </div>
          ) : (
            <div className="empty">
              <h2>Connect your AI</h2>
              <p>
                It writes recipes from your kitchen, helps while you cook, and updates your food.
              </p>
              <button className="button primary" onClick={() => go('settings')}>
                Connect
              </button>
            </div>
          )}
          {lastCook && (
            <a className="hint link" href={path('updated')}>
              Last cooked: {lastCook.title}
            </a>
          )}
        </>
      )}
      {cooking && !history.length && !activity.busy && (
        <p className="hint">
          Ask anything, or say what you change as you go, like “I used two onions”. Tap Done cooking
          at the end and your kitchen updates itself.
        </p>
      )}
      {!cooking && earlier.length > 0 && (
        <details onToggle={(event) => setShowEarlier(event.currentTarget.open)}>
          <summary>Earlier chat</summary>
          {showEarlier && <div className="turns">{turnsOf(earlier)}</div>}
        </details>
      )}
      <div
        ref={turns}
        className="turns"
        role="log"
        aria-label="Conversation"
        aria-busy={!!activity.busy}
      >
        {turnsOf(history)}
        {answering && activity.text && (
          <div className="turn assistant">
            <ConversationText text={activity.text} />
          </div>
        )}
      </div>
      {activity.busy && !activity.text && (
        <p className="hint" role="status">
          {activity.busy === 'recipe'
            ? 'Writing a recipe and checking it against your kitchen…'
            : finishing
              ? 'Working out what you used…'
              : 'Thinking…'}
        </p>
      )}
      {activity.sent && !activity.busy && (
        <details>
          <summary>See what was sent</summary>
          <pre tabIndex={0}>{activity.sent}</pre>
        </details>
      )}
      <form
        className="dock composer"
        onSubmit={(event) => {
          event.preventDefault();
          if (message.trim() || photos.length) ask('chat', message);
        }}
      >
        {error && (
          <p className="error" role="alert">
            {error}{' '}
            {cooking && !activity.busy && <a href={path('used')}>Enter what I used myself</a>}
          </p>
        )}
        <div className="composer-options">
          {cooking ? (
            <button
              type="button"
              className="text-button"
              disabled={!!activity.busy}
              onClick={() => {
                clearTimers();
                void act(closeSession, 'Cancelled. Your kitchen hasn’t changed.', (state) =>
                  state.cooking ? state : { ...state, cooking },
                );
              }}
            >
              Cancel cooking
            </button>
          ) : (
            <button
              type="button"
              className="text-button accent"
              disabled={!!activity.busy}
              onClick={() => ask('recipe', message)}
            >
              Write a recipe
            </button>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={sharesKitchen(session)}
              disabled={!!activity.busy}
              onChange={(event) => {
                const mode = event.target.checked ? 'all' : 'none';
                void act((state) =>
                  updateAssistantSession(state, { inventoryContext: { mode, productIds: [] } }),
                );
              }}
            />
            <span className="sr-only">Include </span>My kitchen
          </label>
          {!cooking && all.length > 0 && (
            <button
              type="button"
              className="text-button"
              disabled={!!activity.busy}
              onClick={() => {
                const before = inventory.chatHistory;
                void act(clearChat, 'Started a new chat.', (state) => ({
                  ...state,
                  chatHistory: [...(before ?? []), ...(state.chatHistory ?? [])],
                })).then((saved) => {
                  if (!saved) return;
                  forgetLastRequest();
                  setMessage('');
                });
              }}
            >
              New chat
            </button>
          )}
        </div>
        {photos.length > 0 && (
          <div className="photo-row">
            {photos.map((url, index) => (
              <button
                key={index}
                type="button"
                aria-label={`Remove photo ${index + 1}`}
                onClick={() => setPhotos(photos.filter((_, other) => other !== index))}
              >
                <img src={url} alt="" />
                <X size={18} />
              </button>
            ))}
          </div>
        )}
        <div className="composer-input">
          <button
            type="button"
            className="icon-button filled"
            aria-label="Add a photo"
            onClick={() => picker.current?.click()}
          >
            <Camera size={22} />
          </button>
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
          <textarea
            className="field"
            aria-label="Message"
            rows={1}
            maxLength={6000}
            placeholder="Ask anything"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
          {activity.busy ? (
            <button
              type="button"
              className="icon-button filled"
              aria-label="Stop"
              onClick={stopAnswer}
            >
              <Square size={18} />
            </button>
          ) : (
            <button
              className="icon-button filled primary"
              aria-label="Send"
              disabled={!message.trim() && !photos.length}
            >
              <ArrowUp size={22} />
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
