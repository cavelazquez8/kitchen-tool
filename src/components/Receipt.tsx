import { aftermathOf, sayDirectly, takeBack } from '../ai/conversation';
import { path } from '../app/router';
import { act, attempt, kitchen } from '../app/store';
import { findFood } from '../domain/foods';
import { understand } from '../domain/say';
import { addToList } from '../domain/shopping';
import type { ChatMessage, InventoryState, StockChange } from '../domain/types';
import { answerOpened, openedLevel } from '../domain/usage';
import { Segments } from './parts';

const SIGNS: Record<string, string> = {
  '+': 'Added',
  '−': 'Took out',
  '~': 'Changed',
  '→': 'Moved',
  '·': '',
};

/** Changes to the kitchen, written like a diff: what came in, what went out, what moved. */
export function Changes({
  text,
  inventory,
}: {
  text: string;
  /** Given when each food should link to its own page. */
  inventory?: InventoryState;
}) {
  return (
    <ul className="changes">
      {text.split('\n').map((line, index) => {
        const match = line.match(/^([+−~→·]) (.+)$/);
        if (!match) return <li key={index}>{line}</li>;
        const [name, ...details] = match[2].split(' · ');
        const food = inventory && findFood(inventory, name);
        return (
          <li key={index} data-sign={match[1]} style={{ animationDelay: `${index * 45}ms` }}>
            <b aria-hidden="true">{match[1]}</b>
            <span className="sr-only">{SIGNS[match[1]]} </span>
            {food ? <a href={path('food', food.key)}>{name}</a> : <span>{name}</span>}
            <span className="leader" aria-hidden="true" />
            <small>{details.join(' · ')}</small>
          </li>
        );
      })}
    </ul>
  );
}

/** Used, but not in a way anyone can measure. One tap says how much is left. */
export function HowMuchLeft({
  change,
  inventory,
}: {
  change: StockChange;
  inventory: InventoryState;
}) {
  return (
    <Segments label={`${change.name} left`}>
      {(['some', 'low', 'out'] as const).map((level) => (
        <button
          key={level}
          aria-pressed={openedLevel(inventory, change) === level}
          onClick={() => void act((state) => answerOpened(state, change, level))}
        >
          {{ some: 'Some left', low: 'Low', out: 'Out' }[level]}
        </button>
      ))}
    </Segments>
  );
}

/** What code did about the last thing said, with everything needed to put it right. */
export function Receipt({
  message,
  inventory,
}: {
  message: ChatMessage;
  inventory: InventoryState;
}) {
  const after = aftermathOf(message.id);
  const offer = (after?.offer ?? []).filter((name) => {
    const key = findFood(inventory, name)?.key;
    return !inventory.shoppingList?.some(
      (row) => row.name === name || (key && findFood(inventory, row.name)?.key === key),
    );
  });
  const meant = (verb: 'got' | 'need') => {
    const text = `${verb} ${after!.named}`;
    const said = understand(text, inventory);
    if (said) void attempt(() => sayDirectly(text, [said], kitchen));
  };
  return (
    <div className="receipt" data-undone={message.undone}>
      <Changes text={message.text} inventory={inventory} />
      {!message.undone &&
        after?.opened.map((change) => (
          <HowMuchLeft key={change.batchId} change={change} inventory={inventory} />
        ))}
      {message.undone ? (
        <p className="hint">Undone</p>
      ) : (
        after &&
        (after.undo || offer.length > 0 || after.named) && (
          <div className="buttons">
            {after.named && (
              <>
                <button className="button" onClick={() => meant('got')}>
                  Got it
                </button>
                <button className="button" onClick={() => meant('need')}>
                  Need it
                </button>
              </>
            )}
            {offer.length > 0 && (
              <button
                className="button"
                onClick={() =>
                  void act((state) =>
                    addToList(
                      state,
                      offer.map((name) => ({ name, quantity: null, unit: 'each' })),
                    ),
                  )
                }
              >
                {offer.length === 1 ? `Add ${offer[0]} to list` : `Add ${offer.length} to list`}
              </button>
            )}
            {after.undo && (
              <button
                className="button quiet"
                onClick={() => void attempt(() => takeBack(message.id, kitchen))}
              >
                Undo
              </button>
            )}
          </div>
        )
      )}
    </div>
  );
}
