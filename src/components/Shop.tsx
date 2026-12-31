import { useRef, useState } from 'react';
import { ScanLine, X } from 'lucide-react';
import { useGlide } from '../app/motion';
import { lastPlace } from '../app/place';
import { go, path } from '../app/router';
import { act } from '../app/store';
import { addIncoming, parseItems, shortAmount } from '../domain/foods';
import { undoOf } from '../domain/say';
import { addToList, boughtItems, ranOut, stopShoppingFor } from '../domain/shopping';
import type { InventoryState, ShoppingItem } from '../domain/types';
import { Heading, PageHeader } from './parts';

function ShoppingRow({ item }: { item: ShoppingItem }) {
  return (
    <div className="row shopping" data-flip={item.id} data-checked={item.checked || undefined}>
      <label className="check">
        <input
          type="checkbox"
          checked={item.checked}
          onChange={(event) => {
            const checked = event.target.checked;
            void act((state) => ({
              ...state,
              shoppingList: state.shoppingList?.map((row) =>
                row.id === item.id ? { ...row, checked } : row,
              ),
            }));
          }}
        />
        <span className="row-main">
          <span className="row-title">{item.name}</span>
        </span>
        {item.quantity !== null && (
          <>
            <span className="leader" aria-hidden="true" />
            <span className="row-value">{shortAmount(item.quantity, item.unit)}</span>
          </>
        )}
      </label>
      <button
        className="icon-button"
        aria-label={`Remove ${item.name}`}
        onClick={() =>
          void act(
            (state) => ({
              ...state,
              shoppingList: state.shoppingList?.filter((row) => row.id !== item.id),
            }),
            `${item.name} removed.`,
            (state) =>
              state.shoppingList?.some((row) => row.id === item.id)
                ? state
                : { ...state, shoppingList: [...(state.shoppingList ?? []), item] },
          )
        }
      >
        <X size={18} />
      </button>
    </div>
  );
}

/** Places are guessed the way they always are, and Undo is right there. */
async function putAway(count: number): Promise<void> {
  let undo: ReturnType<typeof undoOf> | undefined;
  await act(
    (state) => {
      const next = addIncoming(state, boughtItems(state, lastPlace()));
      undo = undoOf(state, next);
      return next;
    },
    count === 1 ? 'Put away.' : `${count} foods put away.`,
    (state) => undo?.(state) ?? state,
  );
}

export function ShopPage({ inventory }: { inventory: InventoryState }) {
  const [text, setText] = useState('');
  const list = inventory.shoppingList ?? [];
  const wanted = list.filter((item) => !item.checked);
  const bought = list.filter((item) => item.checked);
  // Earlier versions kept bought rows after adding them to the kitchen. They're finished.
  const waiting = bought.filter((item) => !item.addedBatchId);
  const suggestions = ranOut(inventory).slice(0, 8);
  const recipes = inventory.shopFor ?? [];
  const page = useRef<HTMLDivElement>(null);
  useGlide(page, inventory.shoppingList);
  return (
    <div className="page" ref={page}>
      <PageHeader title="Shop">
        <button className="button" onClick={() => go('add', 'scan')}>
          <ScanLine size={18} aria-hidden="true" /> Scan
        </button>
      </PageHeader>
      <form
        className="entry"
        onSubmit={(event) => {
          event.preventDefault();
          const items = parseItems(text);
          if (!items.length) return;
          // Whatever was typed since then stays.
          void act((state) => addToList(state, items)).then(
            (saved) => saved && setText((now) => (now === text ? '' : now)),
          );
        }}
      >
        <input
          className="field"
          aria-label="Add to your list"
          placeholder="Milk, 2 onions"
          autoComplete="off"
          maxLength={2000}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button className="button primary" disabled={!text.trim()}>
          Add
        </button>
      </form>
      {recipes.length > 0 && (
        <div className="chips" aria-label="Shopping for" role="group">
          {recipes.map(({ recipe }) => (
            <span className="chip" key={recipe.id}>
              <a href={path('recipe', recipe.id)}>{recipe.title}</a>
              <button
                aria-label={`Stop shopping for ${recipe.title}`}
                onClick={() => void act((state) => stopShoppingFor(state, recipe.id))}
              >
                <X size={16} />
              </button>
            </span>
          ))}
        </div>
      )}
      {wanted.length > 0 && (
        <div className="group">
          {wanted.map((item) => (
            <ShoppingRow key={item.id} item={item} />
          ))}
        </div>
      )}
      {!list.length && (
        <div className="empty">
          <p>Your list is empty. Add something, or open a recipe and tap Shop for this.</p>
        </div>
      )}
      {suggestions.length > 0 && (
        <section>
          <Heading>Ran out</Heading>
          <div className="chips">
            {suggestions.map((name) => (
              <button
                key={name}
                className="chip"
                onClick={() =>
                  void act((state) => addToList(state, [{ name, quantity: null, unit: 'each' }]))
                }
              >
                + {name}
              </button>
            ))}
          </div>
        </section>
      )}
      {bought.length > 0 && (
        <section>
          <Heading count={bought.length}>In your basket</Heading>
          <div className="group">
            {bought.map((item) => (
              <ShoppingRow key={item.id} item={item} />
            ))}
          </div>
          <div className="dock">
            {waiting.length > 0 ? (
              <div className="buttons even">
                <button className="button" onClick={() => go('add', 'bought')}>
                  Check amounts
                </button>
                <button className="button primary" onClick={() => void putAway(waiting.length)}>
                  Put away {waiting.length}
                </button>
              </div>
            ) : (
              <button
                className="button wide"
                onClick={() =>
                  void act(
                    (state) => ({
                      ...state,
                      shoppingList: state.shoppingList?.filter((row) => !row.checked),
                    }),
                    'Cleared.',
                    (state) => ({
                      ...state,
                      shoppingList: [...(state.shoppingList ?? []), ...bought],
                    }),
                  )
                }
              >
                Clear what’s already put away
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
