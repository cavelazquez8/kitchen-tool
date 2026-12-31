import { useEffect, useRef, useState } from 'react';
import { Camera, ScanLine, X } from 'lucide-react';
import { UNITS } from '../ai/recipe';
import { changeDraft, useDraft } from '../app/draft';
import { putAwayFromPhoto, useGroceryPhoto } from '../app/groceryPhoto';
import { readPhoto } from '../app/photo';
import { lastPlace, rememberPlace } from '../app/place';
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
import { boughtItems } from '../domain/shopping';
import { LOCATION_LABELS, STORAGE_LOCATIONS, type InventoryState } from '../domain/types';
import { FOOD_CATALOG } from '../recipes/catalog';
import { ScanPage } from './ScanPage';
import { Mark, PageHeader, Segments } from './parts';

export function AddPage({ inventory, route }: { inventory: InventoryState; route: Route }) {
  const items = useDraft();
  const [text, setText] = useState(route.id === 'name' ? route.part : '');
  const [error, setError] = useState('');
  const photo = useGroceryPhoto();
  const [saving, setSaving] = useState(false);
  // Opened straight from another screen, scanning has no Add page behind it to go back to.
  const scanFirst = useRef(route.id === 'scan');
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (route.id === 'bought')
      changeDraft((waiting) => [...waiting, ...boughtItems(inventory, lastPlace(), waiting)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- gathers the basket once, on arrival
  }, [route.id]);

  const parsed = (value: string) =>
    parseItems(value).map((item) => incomingItem(inventory, item, lastPlace()));
  const change = (id: string, patch: Partial<IncomingItem>) =>
    changeDraft((all) => all.map((item) => (item.id === id ? { ...item, ...patch } : item)));

  async function save() {
    const all = [...items, ...parsed(text)];
    const problem = all.map(incomingProblem).find(Boolean);
    if (problem) {
      changeDraft(() => all);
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
    rememberPlace(all.at(-1)!.location);
    changeDraft(() => []);
    setText('');
    back('kitchen');
  }

  if (route.id === 'scan')
    return (
      <ScanPage
        inventory={inventory}
        items={items}
        place={lastPlace()}
        onChange={changeDraft}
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
          changeDraft((all) => [...all, ...parsed(text)]);
          setText('');
          setError('');
        }}
      >
        <input
          className="field"
          aria-label="What did you get?"
          placeholder="2 lb chicken, eggs"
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
          <ScanLine size={18} aria-hidden="true" /> Scan barcodes
        </button>
        <button className="button" disabled={photo.busy} onClick={() => picker.current?.click()}>
          <Camera size={18} aria-hidden="true" />{' '}
          {photo.busy ? 'Reading photo…' : 'Photo or receipt'}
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
            if (file) void putAwayFromPhoto(readPhoto(file));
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
              onClick={() => changeDraft((all) => all.filter((other) => other.id !== item.id))}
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
          <Segments label="Goes in">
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
          </Segments>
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
      {photo.busy && (
        <p className="working">
          <Mark busy />
          <span role="status">Reading your photo</span>
        </p>
      )}
      {photo.sent && (
        <details>
          <summary>See what was sent</summary>
          <pre tabIndex={0}>{photo.sent}</pre>
        </details>
      )}
      {(error || photo.error) && (
        <p className="error" role="alert">
          {error || photo.error}
        </p>
      )}
      <div className="dock">
        <button
          className="button primary wide"
          disabled={!count || saving || photo.busy}
          onClick={() => void save()}
        >
          {count > 1 ? `Put away ${count} foods` : 'Put away'}
        </button>
      </div>
    </>
  );
}
