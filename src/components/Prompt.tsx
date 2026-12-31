import { useDeferredValue, useEffect, useMemo, useState, type RefObject } from 'react';
import { ArrowUp, Plus, Square, X } from 'lucide-react';
import { calm } from '../app/motion';
import { minutesText } from '../app/timers';
import { carryOut, understand, type Said } from '../domain/say';
import type { InventoryState } from '../domain/types';
import { Changes } from './Receipt';

/** One thing the menu offers, also reached by typing “/” and the start of its word. */
export interface Command {
  word: string;
  label: string;
  run: () => void;
}

const EXAMPLES = ['got milk and eggs', 'out of butter', 'what’s for dinner?', 'need two onions'];
const RESTING = 'Say what happened, or ask';
const COOKING = 'Ask, or say what you change';

/** Shows what can be said by typing it once, then settles. Never while someone is writing. */
function useExamples(box: RefObject<HTMLTextAreaElement | null>, on: boolean): void {
  useEffect(() => {
    const field = box.current;
    if (!field || !on || calm()) return;
    let timer: ReturnType<typeof setTimeout>;
    let example = 0;
    let shown = 0;
    let erasing = false;
    const tick = () => {
      if (document.activeElement === field || field.value) {
        field.placeholder = RESTING;
        return;
      }
      const text = EXAMPLES[example];
      shown += erasing ? -1 : 1;
      field.placeholder = text.slice(0, shown) || ' ';
      let wait = erasing ? 18 : 55;
      if (!erasing && shown === text.length) {
        erasing = true;
        wait = 1500;
      } else if (erasing && shown <= 0) {
        erasing = false;
        example++;
        wait = 250;
        if (example === EXAMPLES.length) {
          field.placeholder = RESTING;
          return;
        }
      }
      timer = setTimeout(tick, wait);
    };
    timer = setTimeout(tick, 900);
    return () => {
      clearTimeout(timer);
      field.placeholder = RESTING;
    };
  }, [box, on]);
}

function does(said: Said): string {
  switch (said.kind) {
    case 'got':
      return said.items.length === 1 ? 'Put it away' : `Put away ${said.items.length} foods`;
    case 'need':
      return 'Add to your list';
    case 'level':
      return said.level === 'out' ? 'Mark as used up' : 'Mark as low';
    case 'used':
      return 'Take it out';
    case 'move':
      return 'Move it';
    case 'look':
    case 'either':
      return 'In your kitchen';
    case 'timer':
      return `Start a ${minutesText(said.minutes)} timer`;
    case 'step':
      return said.by > 0 ? 'Next step' : 'Back a step';
    case 'done':
      return 'Finish cooking';
    case 'undo':
      return 'Undo the last change';
    case 'recipe':
      return 'Write a recipe';
    case 'news':
      return 'Update your kitchen';
  }
}

/**
 * One line runs the kitchen. What Enter will do is worked out while typing and shown first,
 * so nothing that happens is a surprise.
 */
export function Prompt({
  box,
  inventory,
  value,
  onChange,
  photos,
  onRemovePhoto,
  onPutAwayPhoto,
  onSend,
  onStop,
  busy,
  connected,
  waiting,
  shares,
  onShare,
  commands,
}: {
  box: RefObject<HTMLTextAreaElement | null>;
  inventory: InventoryState;
  value: string;
  onChange: (text: string) => void;
  photos: readonly string[];
  onRemovePhoto: (index: number) => void;
  onPutAwayPhoto: () => void;
  /** `ask` sends it to the AI, whatever code made of it. */
  onSend: (text: string, ask?: boolean) => void;
  onStop: () => void;
  busy: boolean;
  connected: boolean;
  /** A recipe is waiting to be counted, so “used” belongs to that conversation. */
  waiting: boolean;
  shares: boolean;
  onShare: (on: boolean) => void;
  commands: readonly Command[];
}) {
  const [menu, setMenu] = useState(false);
  const typed = useDeferredValue(value);
  const said = useMemo(
    () => (photos.length ? null : understand(typed, inventory, { waiting })),
    [typed, inventory, waiting, photos.length],
  );
  const lines = useMemo(() => {
    if (!said) return '';
    try {
      return carryOut(inventory, said).lines.join('\n');
    } catch {
      return '';
    }
  }, [said, inventory]);
  useExamples(box, !value && !inventory.cooking);

  const search = value.startsWith('/') ? value.slice(1).trim().toLowerCase() : null;
  const listed = commands.filter(
    ({ word, label }) => !search || word.startsWith(search) || label.toLowerCase().includes(search),
  );
  const open = menu || search !== null;
  const choose = (command: Command) => {
    setMenu(false);
    if (search !== null) onChange('');
    command.run();
  };
  const send = () => {
    if (search !== null) {
      if (listed[0]) choose(listed[0]);
    } else if (value.trim() || photos.length) onSend(value);
  };
  const either = said?.kind === 'either';
  const forAi = !said || said.kind === 'recipe' || said.kind === 'news';
  return (
    <form
      className="prompt"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) send();
      }}
    >
      {open && (
        <div className="menu" role="group" aria-label="Actions">
          {listed.map((command) => (
            <button
              key={command.word}
              type="button"
              disabled={busy}
              onClick={() => choose(command)}
            >
              <span aria-hidden="true">/{command.word}</span>
              {command.label}
            </button>
          ))}
          {!listed.length && <p className="hint">Nothing by that name.</p>}
        </div>
      )}
      {!open && lines && (
        <div className="preview" aria-live="polite" aria-label="What this will do">
          <Changes text={lines} />
        </div>
      )}
      {photos.length > 0 && (
        <div className="photo-row">
          {photos.map((url, index) => (
            <button
              key={index}
              type="button"
              aria-label={`Remove photo ${index + 1}`}
              onClick={() => onRemovePhoto(index)}
            >
              <img src={url} alt="" />
              <X size={16} />
            </button>
          ))}
        </div>
      )}
      <div className="prompt-line">
        <span aria-hidden="true">›</span>
        <textarea
          ref={box}
          aria-label="Message"
          rows={1}
          maxLength={6000}
          enterKeyHint="send"
          autoComplete="off"
          placeholder={inventory.cooking ? COOKING : RESTING}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setMenu(false);
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!busy) send();
          }}
        />
      </div>
      <div className="prompt-foot">
        <button
          type="button"
          className="icon-button"
          aria-label="Actions"
          aria-expanded={open}
          onClick={() => {
            if (search !== null) onChange('');
            setMenu(!open);
          }}
        >
          <Plus size={20} />
        </button>
        <span className="prompt-does">
          {photos.length > 0 && !value.trim() ? (
            <button type="button" className="text-button accent" onClick={onPutAwayPhoto}>
              Put away what’s in it
            </button>
          ) : (
            said && !either && !open && <span className="does">{does(said)}</span>
          )}
          {either && !open && (
            <>
              <button
                type="button"
                className="text-button accent"
                onClick={() => onSend(`got ${value.trim()}`)}
              >
                Got it
              </button>
              <button
                type="button"
                className="text-button accent"
                onClick={() => onSend(`need ${value.trim()}`)}
              >
                Need it
              </button>
            </>
          )}
          {said && !either && !open && connected && !busy && (
            <button type="button" className="text-button" onClick={() => onSend(value, true)}>
              Just ask
            </button>
          )}
          {(forAi && !said) || open ? (
            <label className="check share">
              <input
                type="checkbox"
                checked={shares}
                disabled={busy}
                onChange={(event) => onShare(event.target.checked)}
              />
              <span>
                <span className="sr-only">Include </span>my kitchen
              </span>
            </label>
          ) : null}
        </span>
        {busy ? (
          <button type="button" className="send" aria-label="Stop" onClick={onStop}>
            <Square size={14} fill="currentColor" />
          </button>
        ) : (
          <button className="send" aria-label="Send" disabled={!value.trim() && !photos.length}>
            <ArrowUp size={20} />
          </button>
        )}
      </div>
    </form>
  );
}
