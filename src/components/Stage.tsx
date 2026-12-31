import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { Volume2, VolumeX, X } from 'lucide-react';
import { moveStep } from '../app/cooking';
import { setReadAloud, speak, stopSpeaking, useReadAloud } from '../app/speech';
import { clock, minutesText, removeTimer, startTimer, stepMinutes, useTimers } from '../app/timers';
import type { CookingSession, InventoryState } from '../domain/types';
import { IngredientList } from './RecipeParts';

/** Running timers, each with a line that empties as the time does. */
export function Timers() {
  const { timers, now } = useTimers();
  if (!timers.length) return null;
  return (
    <div className="timers">
      {timers.map((timer) => (
        <div key={timer.id} className="timer" data-done={timer.rang || undefined} role="timer">
          <span>{timer.label}</span>
          <strong>{clock(timer, now)}</strong>
          <button
            className="icon-button"
            aria-label={`Clear ${timer.label} timer`}
            onClick={() => removeTimer(timer.id)}
          >
            <X size={18} />
          </button>
          {timer.length && !timer.rang && (
            <i
              aria-hidden="true"
              style={{ scale: `${Math.max(0, (timer.endsAt - now) / timer.length)} 1` }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

/** It stays in its place while it runs, so nothing moves under a second tap. */
function StepTimer({ label, minutes }: { label: string; minutes: number }) {
  const running = useTimers().timers.some((timer) => timer.label === label && !timer.rang);
  return (
    <button className="button wide" disabled={running} onClick={() => startTimer(label, minutes)}>
      {running ? 'Timer running' : `Start ${minutesText(minutes)} timer`}
    </button>
  );
}

/** Hands are busy: the screen stays on for as long as this is showing. */
function useScreenOn(): void {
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
}

/** The dish being cooked: one step at a time, large enough to read from across the kitchen. */
export function Stage({
  session,
  inventory,
  onDone,
  busy,
}: {
  session: CookingSession;
  inventory: InventoryState;
  onDone: () => void;
  busy: boolean;
}) {
  const { recipe, servings, step = 0 } = session;
  const { available, on } = useReadAloud();
  const current = recipe?.steps[step];
  const minutes = current ? stepMinutes(current) : null;
  const spoken = useRef(current);
  const [from, setFrom] = useState(step);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  useScreenOn();
  useEffect(() => {
    if (current && spoken.current !== current) speak(current);
    spoken.current = current;
  }, [current]);

  if (!recipe || !current)
    return (
      <section className="stage" aria-label="Cooking">
        <p className="step">Cook away.</p>
        <p className="hint">
          Say what you use as you go, like “I used two onions”. Your kitchen updates when you’re
          done.
        </p>
      </section>
    );
  const last = step >= recipe.steps.length - 1;
  const move = (to: number) => {
    setFrom(step);
    moveStep(session, to);
  };
  const endSwipe = (event: TouchEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const x = event.changedTouches[0].clientX - start.x;
    const y = event.changedTouches[0].clientY - start.y;
    if (Math.abs(x) > 60 && Math.abs(x) > 2 * Math.abs(y)) move(step + (x < 0 ? 1 : -1));
  };
  return (
    <section
      className="stage"
      aria-label="Cooking"
      onTouchStart={(event) => {
        swipe.current =
          event.touches.length === 1
            ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
            : null;
      }}
      onTouchEnd={endSwipe}
    >
      <div className="stage-top">
        <span>
          Step {step + 1} of {recipe.steps.length}
        </span>
        <span className="progress" aria-hidden="true">
          {recipe.steps.map((_, index) => (
            <i key={index} data-on={index <= step || undefined} />
          ))}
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
            {on ? <Volume2 size={20} /> : <VolumeX size={20} />}
          </button>
        )}
      </div>
      <p key={step} className="step" data-from={step >= from ? 'next' : 'last'}>
        {current}
      </p>
      <div className="stage-controls">
        {minutes !== null && <StepTimer label={`Step ${step + 1}`} minutes={minutes} />}
        <div className="buttons even">
          <button className="button" disabled={step === 0} onClick={() => move(step - 1)}>
            Back a step
          </button>
          {last ? (
            <button className="button primary" disabled={busy} onClick={onDone}>
              That’s it
            </button>
          ) : (
            <button className="button primary" onClick={() => move(step + 1)}>
              Next step
            </button>
          )}
        </div>
      </div>
      <details>
        <summary>Ingredients{servings ? ` for ${servings}` : ''}</summary>
        <IngredientList recipe={recipe} inventory={inventory} servings={servings} />
      </details>
    </section>
  );
}
