import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { act } from '../app/store';
import { back, go, replace } from '../app/router';
import {
  amountText,
  automaticIngredientName,
  boughtText,
  foodKey,
  groupFoods,
  isGone,
  levelOf,
  levelPatch,
  type Purchase,
} from '../domain/foods';
import { removeBatch, updateBatch, updateProduct } from '../domain/inventory';
import { isBasic, isContainer, useBy } from '../domain/stock';
import { addToList } from '../domain/shopping';
import {
  LOCATION_LABELS,
  STORAGE_LOCATIONS,
  type Batch,
  type InventoryState,
  type StapleStatus,
} from '../domain/types';
import { PageHeader } from './parts';
import { UNITS } from '../ai/recipe';

function change(batch: Batch, patch: Partial<Omit<Batch, 'id' | 'productId'>>, done?: string) {
  const before = Object.fromEntries(
    Object.keys(patch).map((key) => [key, batch[key as keyof Batch]]),
  );
  return act(
    (state) => updateBatch(state, batch.id, patch),
    done,
    done ? (state) => updateBatch(state, batch.id, before) : undefined,
  );
}

function shortDate(date: string): string {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
    new Date(`${date}T12:00:00`),
  );
}

/** Saves as soon as a field is left. A field that can't be saved keeps what was typed. */
function PurchaseCard({ purchase, showName }: { purchase: Purchase; showName: boolean }) {
  const { batch, product } = purchase;
  const [amount, setAmount] = useState<string | null>(null);
  const [unit, setUnit] = useState<string | null>(null);
  const [error, setError] = useState('');
  const shown = amount ?? (batch.quantity === null ? '' : String(batch.quantity));
  const label = `${product.name}, ${boughtText(batch.purchasedOn).toLowerCase()}`;

  async function saveAmount() {
    if (amount === null) return;
    const quantity = amount.trim() === '' ? null : Number(amount);
    if (quantity !== null && (!Number.isFinite(quantity) || quantity < 0)) {
      setError('Enter a number, or leave it blank if you don’t know.');
      return;
    }
    setError('');
    if (quantity === batch.quantity || (await change(batch, { quantity }))) setAmount(null);
  }
  async function saveUnit() {
    if (unit === null) return;
    if (unit.trim() === batch.unit || !unit.trim() || (await change(batch, { unit: unit.trim() })))
      setUnit(null);
  }
  const guess = useBy(batch, product);
  const levels =
    !product.isStaple &&
    (isContainer(batch.unit) || isBasic(product.ingredientName ?? product.name));
  const step = (by: number) =>
    void change(batch, { quantity: Math.max(0, Math.round((batch.quantity! + by) * 1e6) / 1e6) });

  return (
    <section className="group card" aria-label={label}>
      <p className="card-title">
        {showName && <strong>{product.name}</strong>}
        <span>{[product.brand, boughtText(batch.purchasedOn)].filter(Boolean).join(' · ')}</span>
      </p>
      <div className="amount">
        <button
          className="icon-button filled"
          aria-label="One less"
          disabled={!batch.quantity || amount !== null}
          onClick={() => step(-1)}
        >
          <Minus size={20} />
        </button>
        <input
          className="field"
          aria-label="Amount"
          inputMode="decimal"
          placeholder="Some"
          value={shown}
          onChange={(event) => setAmount(event.target.value)}
          onBlur={() => void saveAmount()}
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        />
        <input
          className="field"
          aria-label="Unit"
          list="units"
          maxLength={30}
          value={unit ?? batch.unit}
          onChange={(event) => setUnit(event.target.value)}
          onBlur={() => void saveUnit()}
        />
        <button
          className="icon-button filled"
          aria-label="One more"
          disabled={batch.quantity === null || amount !== null}
          onClick={() => step(1)}
        >
          <Plus size={20} />
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {levels && (
        <div className="segments" role="group" aria-label="How much is left">
          {(['full', 'some', 'low', 'out'] as const).map((level) => (
            <button
              key={level}
              aria-pressed={levelOf(purchase) === level}
              onClick={() =>
                void change(
                  batch,
                  levelPatch(level, batch, product),
                  level === 'out' ? `${product.name} used up.` : undefined,
                )
              }
            >
              {{ full: 'Full', some: 'Some', low: 'Low', out: 'Out' }[level]}
            </button>
          ))}
        </div>
      )}
      <div className="segments" role="group" aria-label="Kept in">
        {STORAGE_LOCATIONS.map((location) => (
          <button
            key={location}
            aria-pressed={batch.location === location}
            onClick={() => void change(batch, { location })}
          >
            {LOCATION_LABELS[location]}
          </button>
        ))}
      </div>
      <label className="line">
        <span>Use by</span>
        <input
          className="field"
          type="date"
          value={batch.expiresOn ?? ''}
          onChange={(event) => void change(batch, { expiresOn: event.target.value || null })}
        />
      </label>
      {guess?.guess && !isGone(purchase) && (
        <p className="hint">
          Usually best by about {shortDate(guess.date)}. That’s a guess from the kind of food, so go
          by the package and how it looks and smells.
        </p>
      )}
      <div className="buttons">
        {!levels && !isGone(purchase) && (
          <button
            className="button"
            onClick={() =>
              void change(
                batch,
                { quantity: 0, ...(product.isStaple ? { stapleStatus: 'empty' as const } : {}) },
                `${product.name} used up.`,
              )
            }
          >
            Used up
          </button>
        )}
        <button
          className="button quiet"
          onClick={() =>
            void act(
              (state) => removeBatch(state, batch.id),
              'Purchase removed.',
              (state) =>
                state.batches.some((item) => item.id === batch.id)
                  ? state
                  : { ...state, batches: [...state.batches, batch] },
            )
          }
        >
          Remove
        </button>
      </div>
    </section>
  );
}

const LEVELS: readonly [StapleStatus | null, string][] = [
  [null, 'Off'],
  ['stocked', 'Plenty'],
  ['low', 'Low'],
  ['empty', 'Out'],
];

export function FoodPage({ inventory, id }: { inventory: InventoryState; id: string }) {
  const food = groupFoods(inventory).find((item) => item.key === id);
  const [names, setNames] = useState<Record<string, { name?: string; as?: string }>>({});
  if (!food)
    return (
      <>
        <PageHeader title="Not here any more" parent={['kitchen']} />
        <div className="empty">
          <p>This food was removed or renamed.</p>
          <button className="button" onClick={() => go('kitchen')}>
            Back to Kitchen
          </button>
        </div>
      </>
    );
  const products = [...new Map(food.purchases.map((p) => [p.product.id, p.product])).values()];
  const staple = products.some((product) => product.isStaple);
  const level = staple
    ? (food.purchases.find((p) => p.product.isStaple)?.batch.stapleStatus ?? 'stocked')
    : null;
  const ids = new Set(products.map((product) => product.id));
  const listed = inventory.shoppingList?.some(
    (row) => !row.checked && foodKey(inventory, row.name) === food.key,
  );

  function setLevel(next: StapleStatus | null) {
    void act((state) => ({
      ...state,
      products: state.products.map((product) =>
        ids.has(product.id) ? { ...product, isStaple: next !== null } : product,
      ),
      batches: state.batches.map((batch) => {
        if (!ids.has(batch.productId)) return batch;
        const changed = { ...batch };
        if (next) changed.stapleStatus = next;
        else delete changed.stapleStatus;
        return changed;
      }),
    }));
  }
  async function rename(productId: string) {
    const product = products.find((item) => item.id === productId)!;
    const typed = names[productId] ?? {};
    const name = typed.name?.trim() || product.name;
    // A new name gets a new automatic match, unless the match was typed too.
    const ingredientName =
      typed.as?.trim() ||
      (name === product.name ? product.ingredientName : undefined) ||
      automaticIngredientName(name, product.brand);
    const saved = await act(
      (state) => updateProduct(state, productId, { name, ingredientName }),
      'Saved.',
    );
    if (!saved) return;
    setNames({});
    const latest = { ...product, name, ingredientName };
    const next = {
      ...inventory,
      products: inventory.products.map((item) => (item.id === productId ? latest : item)),
    };
    replace('food', foodKey(next, ingredientName));
  }

  return (
    <>
      <PageHeader title={food.name} parent={['kitchen']} />
      <p className="lead">{amountText(food.purchases)}</p>
      <datalist id="units">
        {UNITS.map((unit) => (
          <option key={unit} value={unit} />
        ))}
      </datalist>
      <div className="buttons">
        <button className="button" onClick={() => go('add', 'name', food.name)}>
          Add more
        </button>
        <button
          className="button"
          disabled={listed}
          onClick={() =>
            void act(
              (state) => addToList(state, [{ name: food.name, quantity: null, unit: 'each' }]),
              `${food.name} is on your shopping list.`,
            )
          }
        >
          {listed ? 'On your list' : 'Add to list'}
        </button>
      </div>
      {food.purchases.map((purchase) => (
        <PurchaseCard key={purchase.batch.id} purchase={purchase} showName={products.length > 1} />
      ))}
      {!(isBasic(food.key) && !staple) && (
        <section>
          <h2>Always keep some</h2>
          <div className="segments" role="group" aria-label="Always keep some">
            {LEVELS.filter(([value]) => staple || value === null || value === 'stocked').map(
              ([value, label]) => (
                <button key={label} aria-pressed={level === value} onClick={() => setLevel(value)}>
                  {value === 'stocked' && !staple ? 'On' : label}
                </button>
              ),
            )}
          </div>
          <p className="hint">
            For things like salt and oil. Cooking doesn’t subtract from them: you say when they’re
            low.
          </p>
        </section>
      )}
      <details>
        <summary>Name and matching</summary>
        {products.map((product) => (
          <form
            key={product.id}
            className="group card"
            onSubmit={(event) => {
              event.preventDefault();
              void rename(product.id);
            }}
          >
            <label>
              Name
              <input
                className="field"
                maxLength={120}
                value={names[product.id]?.name ?? product.name}
                onChange={(event) =>
                  setNames({
                    ...names,
                    [product.id]: { ...names[product.id], name: event.target.value },
                  })
                }
              />
            </label>
            <label>
              Counts as
              <input
                className="field"
                maxLength={120}
                value={names[product.id]?.as ?? product.ingredientName ?? product.name}
                onChange={(event) =>
                  setNames({
                    ...names,
                    [product.id]: { ...names[product.id], as: event.target.value },
                  })
                }
              />
            </label>
            <p className="hint">
              Foods that count as the same thing share one row, and recipes look for that name.
            </p>
            <button className="button" disabled={!names[product.id]}>
              Save
            </button>
          </form>
        ))}
      </details>
      {food.purchases.every(isGone) && (
        <button
          className="button quiet"
          onClick={() => {
            const removed = food.purchases.map(({ batch }) => batch);
            void act(
              (state) => ({
                ...state,
                batches: state.batches.filter((batch) => !removed.some((r) => r.id === batch.id)),
              }),
              `${food.name} removed.`,
              (state) => ({ ...state, batches: [...state.batches, ...removed] }),
            ).then((saved) => saved && back('kitchen'));
          }}
        >
          Remove {food.name} from Mise
        </button>
      )}
    </>
  );
}
