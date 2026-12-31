import { useEffect, useRef, useState } from 'react';
import { Camera, ScanLine, X } from 'lucide-react';
import { readGroceries } from '../ai/groceries';
import { readAiAddress } from '../ai/localAi';
import { UNITS } from '../ai/recipe';
import { readDraft, writeDraft } from '../app/draft';
import { readPhoto } from '../app/photo';
import { go, back, replace, type Route } from '../app/router';
import { act } from '../app/store';
import {
  addIncoming,
  groupFoods,
  incomingItem,
  incomingProblem,
  parseItems,
  type IncomingItem,
} from '../domain/foods';
import {
  LOCATION_LABELS,
  STORAGE_LOCATIONS,
  type InventoryState,
  type StorageLocation,
} from '../domain/types';
import { FOOD_CATALOG } from '../recipes/catalog';
import { ScanPage } from './ScanPage';
import { PageHeader } from './parts';

const PLACE_KEY = 'mise.last-place.v1';

function lastPlace(): StorageLocation {
  try {
    const saved = localStorage.getItem(PLACE_KEY) as StorageLocation;
    return STORAGE_LOCATIONS.includes(saved) ? saved : 'fridge';
  } catch {
    return 'fridge';
  }
}

/** Ticked shopping rows, ready to be given a place. */
function fromShopping(inventory: InventoryState, waiting: readonly IncomingItem[]): IncomingItem[] {
  const taken = new Set(waiting.flatMap((item) => item.shoppingIds ?? []));
  return (inventory.shoppingList ?? [])
    .filter((row) => row.checked && !row.addedBatchId && !taken.has(row.id))
    .map((row) => ({
      ...incomingItem(inventory, { ...row, unit: row.unit || 'each' }, lastPlace()),
      shoppingIds: [row.id],
    }));
}

export function AddPage({ inventory, route }: { inventory: InventoryState; route: Route }) {
  const [items, setItems] = useState<IncomingItem[]>(() => {
    const waiting = readDraft();
    return route.id === 'bought' ? [...waiting, ...fromShopping(inventory, waiting)] : waiting;
  });
  const [text, setText] = useState(route.id === 'name' ? route.part : '');
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [sent, setSent] = useState('');
  const [saving, setSaving] = useState(false);
  // Opened straight from another screen, scanning has no Add page behind it to go back to.
  const scanFirst = useRef(route.id === 'scan');
  const stopReading = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => writeDraft(items), [items]);
  useEffect(() => () => stopReading.current?.abort(), []);

  const parsed = (value: string) =>
    parseItems(value).map((item) => incomingItem(inventory, item, lastPlace()));
  const change = (id: string, patch: Partial<IncomingItem>) =>
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));

  async function save() {
    const all = [...items, ...parsed(text)];
    const problem = all.map(incomingProblem).find(Boolean);
    if (problem) {
      setItems(all);
      setText('');
      setError(problem);
      return;
    }
    setSaving(true);
    const added = new Set(all.map((item) => item.id));
    const shopping = inventory.shoppingList;
    const saved = await act(
      (state) => addIncoming(state, all),
      all.length === 1 ? `${all[0].name} is in your kitchen.` : `${all.length} foods put away.`,
      (state) => ({
        ...state,
        batches: state.batches.filter((batch) => !added.has(batch.id)),
        ...(shopping
          ? {
              shoppingList: [
                ...(state.shoppingList ?? []),
                ...shopping.filter(
                  (row) =>
                    all.some((item) => item.shoppingIds?.includes(row.id)) &&
                    !state.shoppingList?.some((other) => other.id === row.id),
                ),
              ],
            }
          : {}),
      }),
    );
    setSaving(false);
    if (!saved) return;
    try {
      localStorage.setItem(PLACE_KEY, all.at(-1)!.location);
    } catch {
      /* The usual guess is used next time. */
    }
    writeDraft([]);
    setItems([]);
    setText('');
    back('kitchen');
  }

  async function fromPhoto(file: File) {
    const address = readAiAddress();
    if (!address) {
      setError('Connect your AI in Settings to read food from a photo.');
      return;
    }
    setReading(true);
    setError('');
    stopReading.current = new AbortController();
    try {
      const { text: request, found } = await readGroceries(
        address,
        await readPhoto(file),
        stopReading.current.signal,
      );
      setSent(request);
      setItems((current) => [
        ...current,
        ...found.map((item) => incomingItem(inventory, item, lastPlace())),
      ]);
      if (!found.length) setError('No food was found in that photo.');
    } catch (cause) {
      if (!stopReading.current.signal.aborted)
        setError(cause instanceof Error ? cause.message : 'That photo couldn’t be read.');
    } finally {
      setReading(false);
    }
  }

  if (route.id === 'scan')
    return (
      <ScanPage
        inventory={inventory}
        items={items}
        place={lastPlace()}
        onChange={setItems}
        onDone={() => {
          if (!scanFirst.current || !items.length) return back('kitchen');
          scanFirst.current = false;
          replace('add');
        }}
      />
    );

  const count = items.length + (text.trim() ? parseItems(text).length : 0);
  return (
    <>
      <PageHeader title="Add food" parent={['kitchen']} />
      <datalist id="foods">
        {[...new Set([...groupFoods(inventory).map((food) => food.name), ...FOOD_CATALOG])].map(
          (name) => (
            <option key={name} value={name} />
          ),
        )}
      </datalist>
      <datalist id="units">
        {UNITS.map((unit) => (
          <option key={unit} value={unit} />
        ))}
      </datalist>
      <form
        className="entry"
        onSubmit={(event) => {
          event.preventDefault();
          if (!text.trim()) return;
          setItems([...items, ...parsed(text)]);
          setText('');
          setError('');
        }}
      >
        <input
          className="field"
          aria-label="What did you get?"
          placeholder="2 lb chicken, eggs, milk"
          list="foods"
          autoFocus={!items.length}
          autoComplete="off"
          enterKeyHint="next"
          maxLength={2000}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button className="button" disabled={!text.trim()}>
          Next
        </button>
      </form>
      <div className="buttons">
        <button className="button" onClick={() => go('add', 'scan')}>
          <ScanLine size={20} aria-hidden="true" /> Scan barcodes
        </button>
        <button className="button" disabled={reading} onClick={() => picker.current?.click()}>
          <Camera size={20} aria-hidden="true" /> {reading ? 'Reading photo…' : 'Photo or receipt'}
        </button>
        <input
          ref={picker}
          hidden
          type="file"
          accept="image/*"
          aria-label="Photo of food or a receipt"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void fromPhoto(file);
          }}
        />
      </div>
      {items.map((item) => (
        <section key={item.id} className="group card" aria-label={item.name || 'New food'}>
          <div className="entry">
            <input
              className="field"
              aria-label="Name"
              list="foods"
              maxLength={120}
              placeholder="What is it?"
              value={item.name}
              onChange={(event) => change(item.id, { name: event.target.value })}
            />
            <button
              className="icon-button"
              aria-label={`Remove ${item.name || 'this food'}`}
              onClick={() => setItems(items.filter((other) => other.id !== item.id))}
            >
              <X size={20} />
            </button>
          </div>
          <div className="columns">
            <input
              className="field"
              aria-label="Amount"
              inputMode="decimal"
              placeholder="Some"
              value={item.quantity}
              onChange={(event) => change(item.id, { quantity: event.target.value })}
            />
            <input
              className="field"
              aria-label="Unit"
              list="units"
              maxLength={30}
              value={item.unit}
              onChange={(event) => change(item.id, { unit: event.target.value })}
            />
          </div>
          <div className="segments" role="group" aria-label="Goes in">
            {STORAGE_LOCATIONS.map((location) => (
              <button
                key={location}
                type="button"
                aria-pressed={item.location === location}
                onClick={() => change(item.id, { location })}
              >
                {LOCATION_LABELS[location]}
              </button>
            ))}
          </div>
          <label className="line">
            <span>Use by (optional)</span>
            <input
              className="field"
              type="date"
              value={item.expiresOn}
              onChange={(event) => change(item.id, { expiresOn: event.target.value })}
            />
          </label>
        </section>
      ))}
      {sent && (
        <details>
          <summary>See what was sent</summary>
          <pre tabIndex={0}>{sent}</pre>
        </details>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="dock">
        <button
          className="button primary wide"
          disabled={!count || saving || reading}
          onClick={() => void save()}
        >
          {count > 1 ? `Put away ${count} foods` : 'Put away'}
        </button>
      </div>
    </>
  );
}
