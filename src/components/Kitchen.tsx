import { useState } from 'react';
import { Plus, ScanLine } from 'lucide-react';
import { waitingFoods } from '../app/draft';
import { go, path } from '../app/router';
import { act } from '../app/store';
import {
  amountText,
  boughtText,
  doubtfulFoods,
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
import { todayDate } from '../domain/inventory';
import {
  LOCATION_LABELS,
  STORAGE_LOCATIONS,
  type InventoryState,
  type StorageLocation,
} from '../domain/types';
import { canonicalIngredientName } from '../recipes/identity';
import { PageHeader, Row } from './parts';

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
    <Row
      href={path('food', food.key)}
      title={food.name}
      note={note}
      noteTone={soon ? 'warn' : undefined}
      value={amountText(purchases)}
    />
  );
}

/** Put off until the app is opened again. */
let later = false;

/** A few at a time: only the person in the kitchen knows what is really still there. */
function StillHere({ inventory }: { inventory: InventoryState }) {
  const [hidden, setHidden] = useState(later);
  const asked = hidden ? [] : doubtfulFoods(inventory).slice(0, 3);
  if (!asked.length) return null;
  const answer = (food: Food, here: boolean) =>
    void act(
      (state) =>
        setPurchases(state, food.purchases, (batch, product) =>
          here ? { checkedOn: todayDate() } : levelPatch('out', batch, product),
        ),
      here ? `${food.name} is still here.` : `${food.name} is gone.`,
      (state) => restorePurchases(state, food.purchases),
    );
  return (
    <section>
      <div className="heading">
        <h2>Still have these?</h2>
        <button
          className="button quiet"
          onClick={() => {
            later = true;
            setHidden(true);
          }}
        >
          Later
        </button>
      </div>
      <div className="group">
        {asked.map((food) => (
          <div className="ask" key={food.key} role="group" aria-label={food.name}>
            <span className="row-main">
              <span className="row-title">{food.name}</span>
              <span className="row-note">{boughtText(food.purchases[0].batch.purchasedOn)}</span>
            </span>
            <button className="button" onClick={() => answer(food, true)}>
              Yes
            </button>
            <button className="button" onClick={() => answer(food, false)}>
              Gone
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

export function KitchenPage({ inventory }: { inventory: InventoryState }) {
  const [search, setSearch] = useState('');
  const [place, setPlace] = useState<StorageLocation | 'all'>('all');
  const [waiting] = useState(waitingFoods);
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
    <>
      <PageHeader title="Kitchen">
        <button className="button" onClick={() => go('add', 'scan')}>
          <ScanLine size={20} aria-hidden="true" /> Scan
        </button>
        <button className="button primary" onClick={() => go('add')}>
          <Plus size={20} aria-hidden="true" /> Add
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
          <h2>What do you have?</h2>
          <p>
            Add a few foods and Mise can suggest dinner, keep count, and write your shopping list.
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
          <div className="segments" role="group" aria-label="Where">
            {(['all', ...STORAGE_LOCATIONS] as const).map((value) => (
              <button key={value} aria-pressed={place === value} onClick={() => setPlace(value)}>
                {value === 'all' ? 'All' : LOCATION_LABELS[value]}
              </button>
            ))}
          </div>
          {soon.length > 0 && (
            <section>
              <h2>Use soon</h2>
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
          {!search.trim() && place === 'all' && <StillHere inventory={inventory} />}
          {here.map(({ location, entries }) => {
            const rest = entries.filter((entry) => !isSoon(entry.date));
            return (
              rest.length > 0 && (
                <section key={location}>
                  <h2>{LOCATION_LABELS[location]}</h2>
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
        </>
      )}
    </>
  );
}
