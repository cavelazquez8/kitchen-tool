import { useRef, useState } from 'react';
import { Plus, ScanLine } from 'lucide-react';
import { useDraft } from '../app/draft';
import { useGlide } from '../app/motion';
import { go, path } from '../app/router';
import { act } from '../app/store';
import {
  amountText,
  groupFoods,
  isGone,
  isSoon,
  levelPatch,
  restorePurchases,
  setPurchases,
  soonestDate,
  type Food,
  type Purchase,
  type UseBy,
  soonText,
} from '../domain/foods';
import { addToList } from '../domain/shopping';
import {
  LOCATION_LABELS,
  STORAGE_LOCATIONS,
  type InventoryState,
  type StorageLocation,
} from '../domain/types';
import { canonicalIngredientName } from '../recipes/identity';
import { Heading, PageHeader, Row, Segments, Swipe } from './parts';

interface Entry {
  food: Food;
  purchases: Purchase[];
  date: UseBy | null;
}

function matches(food: Food, search: string): boolean {
  const wanted = search.trim().toLowerCase();
  if (!wanted) return true;
  const words = [
    food.key,
    food.name,
    ...food.purchases.flatMap(({ product }) => [product.name, product.brand ?? '']),
  ]
    .join(' ')
    .toLowerCase();
  return words.includes(wanted) || words.includes(canonicalIngredientName(wanted));
}

function FoodRow({ entry, place }: { entry: Entry; place?: string }) {
  const { food, purchases, date } = entry;
  const soon = isSoon(date);
  const note = [...(date && soon ? [soonText(date)] : []), ...(place ? [place] : [])].join(' · ');
  return (
    <Swipe
      id={food.key + purchases[0].batch.location}
      left={{
        label: 'Used up',
        act: () =>
          void act(
            (state) =>
              setPurchases(state, purchases, (batch, product) => levelPatch('out', batch, product)),
            `${food.name} used up.`,
            (state) => restorePurchases(state, purchases),
          ),
      }}
      right={{
        label: 'Add to list',
        act: () =>
          void act(
            (state) => addToList(state, [{ name: food.name, quantity: null, unit: 'each' }]),
            `${food.name} is on your list.`,
          ),
      }}
    >
      <Row
        href={path('food', food.key)}
        title={food.name}
        note={note}
        noteTone={soon ? 'warn' : undefined}
        value={amountText(purchases)}
      />
    </Swipe>
  );
}

export function KitchenPage({ inventory }: { inventory: InventoryState }) {
  const [search, setSearch] = useState('');
  const [place, setPlace] = useState<StorageLocation | 'all'>('all');
  const waiting = useDraft().length;
  const page = useRef<HTMLDivElement>(null);
  useGlide(page, inventory);
  const foods = groupFoods(inventory);
  const shown = foods.filter((food) => matches(food, search));
  const places = STORAGE_LOCATIONS.filter((location) => place === 'all' || place === location);
  const entries = (location: StorageLocation): Entry[] =>
    shown.flatMap((food) => {
      const purchases = food.purchases.filter(
        (purchase) => purchase.batch.location === location && !isGone(purchase),
      );
      return purchases.length ? [{ food, purchases, date: soonestDate(purchases) }] : [];
    });
  const here = places.map((location) => ({ location, entries: entries(location) }));
  const soon = here
    .flatMap(({ location, entries }) => entries.map((entry) => ({ ...entry, location })))
    .filter((entry) => isSoon(entry.date))
    .sort((a, b) => a.date!.date.localeCompare(b.date!.date));
  const gone = shown.filter((food) => food.purchases.every(isGone));
  const nothingShown = here.every(({ entries }) => !entries.length) && !gone.length;

  return (
    <div className="page" ref={page}>
      <PageHeader title="Kitchen">
        <button className="button" onClick={() => go('add', 'scan')}>
          <ScanLine size={18} aria-hidden="true" /> Scan
        </button>
        <button className="button primary" onClick={() => go('add')}>
          <Plus size={18} aria-hidden="true" /> Add
        </button>
      </PageHeader>
      {waiting > 0 && (
        <a className="banner" href={path('add')}>
          <strong>
            {waiting} {waiting === 1 ? 'food' : 'foods'} not put away yet
          </strong>
          <span>Tap to finish</span>
        </a>
      )}
      {!foods.length ? (
        <div className="empty">
          <h2>Nothing here yet</h2>
          <p>
            Tell the chat what you got, or add it here. Mise keeps count, suggests dinner, and
            writes your shopping list.
          </p>
          <button className="button primary" onClick={() => go('add')}>
            Add food
          </button>
        </div>
      ) : (
        <>
          <input
            className="field"
            type="search"
            aria-label="Search your kitchen"
            placeholder="Search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <Segments label="Where">
            {(['all', ...STORAGE_LOCATIONS] as const).map((value) => (
              <button key={value} aria-pressed={place === value} onClick={() => setPlace(value)}>
                {value === 'all' ? 'All' : LOCATION_LABELS[value]}
              </button>
            ))}
          </Segments>
          {soon.length > 0 && (
            <section>
              <Heading count={soon.length}>Use soon</Heading>
              <div className="group">
                {soon.map((entry) => (
                  <FoodRow
                    key={entry.food.key + entry.location}
                    entry={entry}
                    place={LOCATION_LABELS[entry.location]}
                  />
                ))}
              </div>
            </section>
          )}
          {here.map(({ location, entries }) => {
            const rest = entries.filter((entry) => !isSoon(entry.date));
            return (
              rest.length > 0 && (
                <section key={location}>
                  <Heading count={rest.length}>{LOCATION_LABELS[location]}</Heading>
                  <div className="group">
                    {rest.map((entry) => (
                      <FoodRow key={entry.food.key} entry={entry} />
                    ))}
                  </div>
                </section>
              )
            );
          })}
          {nothingShown && (
            <div className="empty">
              <p>
                {search.trim() ? `No “${search.trim()}” in your kitchen.` : 'Nothing here yet.'}
              </p>
              <button className="button" onClick={() => go('add', 'name', search.trim())}>
                {search.trim() ? `Add ${search.trim()}` : 'Add food'}
              </button>
            </div>
          )}
          {gone.length > 0 && place === 'all' && (
            <details open={!!search.trim()}>
              <summary>Used up ({gone.length})</summary>
              <div className="group">
                {gone.map((food) => (
                  <Row key={food.key} href={path('food', food.key)} title={food.name} />
                ))}
              </div>
            </details>
          )}
          <p className="hint touch-only">
            Swipe a food left when it’s used up, or right to put it on your list.
          </p>
        </>
      )}
    </div>
  );
}
