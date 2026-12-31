import { useState } from 'react';
import { X } from 'lucide-react';
import { sessionRecipe } from '../ai/finish';
import { UNITS } from '../ai/recipe';
import { back, go, path, replace } from '../app/router';
import { act } from '../app/store';
import { clearTimers } from '../app/timers';
import {
  findFood,
  foodKey,
  groupFoods,
  isGone,
  isStockedStaple,
  shortAmount,
} from '../domain/foods';
import {
  answerOpened,
  closeSession,
  openedLevel,
  finishCooking,
  recipeUses,
  reopenSession,
  undoCooking,
  type FoodUse,
} from '../domain/usage';
import { isContainer } from '../domain/stock';
import type { InventoryState, StockChange } from '../domain/types';
import { uniqueRecipes } from '../recipes/localLibrary';
import { PageHeader, Row } from './parts';

function used(change: StockChange): string {
  if (change.amount === null || (change.staple && !change.amount)) return 'Used up';
  if (change.amount < 0.005) return 'A little';
  return `${change.about ? 'about ' : ''}−${shortAmount(change.amount, change.unit)}`;
}

/** What the last session changed. Tapping a food opens it, which is where to correct it. */
export function UpdatedPage({ inventory }: { inventory: InventoryState }) {
  const receipt = inventory.lastCook;
  if (!receipt)
    return (
      <>
        <PageHeader title="Kitchen updates" parent={['cook']} />
        <p className="hint">What you use will show here after you cook.</p>
      </>
    );
  const productOf = (change: StockChange) => {
    const batch = inventory.batches.find((item) => item.id === change.batchId);
    return inventory.products.find((product) => product.id === batch?.productId);
  };
  const cooked =
    receipt.session?.recipe ??
    inventory.chatHistory?.findLast((turn) => turn.recipe?.title === receipt.title)?.recipe;
  const unsaved =
    cooked && !inventory.recipes?.some((item) => item.id === cooked.id) ? cooked : undefined;
  return (
    <>
      <PageHeader title={receipt.undone ? 'Update undone' : 'Kitchen updated'} parent={['cook']} />
      <p className="lead">{receipt.title}</p>
      {receipt.changes.length > 0 && (
        <div className={`group ${receipt.undone ? 'undone' : ''}`}>
          {receipt.changes.map((change) => {
            const product = productOf(change);
            if (change.opened && change.left !== 0)
              return (
                <div className="ask" key={change.batchId} role="group" aria-label={change.name}>
                  <strong>{change.name}</strong>
                  {!receipt.undone && (
                    <div className="segments">
                      {(['some', 'low', 'out'] as const).map((level) => (
                        <button
                          key={level}
                          aria-pressed={openedLevel(inventory, change) === level}
                          onClick={() => void act((state) => answerOpened(state, change, level))}
                        >
                          {{ some: 'Some left', low: 'Low', out: 'Out' }[level]}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            return (
              <Row
                key={change.batchId}
                href={
                  product
                    ? path('food', foodKey(inventory, product.ingredientName ?? product.name))
                    : path('kitchen')
                }
                title={change.name}
                note={change.left ? `${shortAmount(change.left, change.unit)} left` : 'None left'}
                value={used(change)}
              />
            );
          })}
        </div>
      )}
      {!receipt.changes.length && <p className="hint">Nothing in your kitchen changed.</p>}
      {receipt.notes.map((note) => (
        <p className="warn" key={note}>
          {note}
        </p>
      ))}
      <div className="buttons">
        <button className="button primary" onClick={() => go('kitchen')}>
          Done
        </button>
        {!receipt.undone && receipt.changes.length > 0 && (
          <button
            className="button"
            onClick={() =>
              void act((state) => undoCooking(state, receipt.sessionId), 'Everything was put back.')
            }
          >
            Undo
          </button>
        )}
        {receipt.undone && receipt.session && !inventory.cooking && (
          <button
            className="button"
            onClick={() => void act(reopenSession).then((opened) => opened && replace('used'))}
          >
            Enter it myself
          </button>
        )}
        {!receipt.undone && (
          <button
            className="button"
            onClick={() => go('add', 'name', `${receipt.title} leftovers`)}
          >
            Add leftovers
          </button>
        )}
        {unsaved && (
          <button
            className="button"
            onClick={() =>
              void act(
                (state) => ({
                  ...state,
                  recipes: uniqueRecipes([...(state.recipes ?? []), unsaved]),
                }),
                'Recipe saved.',
              )
            }
          >
            Save recipe
          </button>
        )}
      </div>
    </>
  );
}

interface Line {
  key: string;
  name: string;
  amount: string;
  unit: string;
  all: boolean;
}

/** For when the AI is off, or nothing said was clear enough to act on. */
export function UsedPage({ inventory }: { inventory: InventoryState }) {
  const session = inventory.cooking;
  const recipe = sessionRecipe(inventory);
  const foods = groupFoods(inventory).filter(
    (food) => !food.purchases.every(isGone) && !food.purchases.some(isStockedStaple),
  );
  const [lines, setLines] = useState<Line[]>(() =>
    session && recipe
      ? recipeUses(recipe, inventory, session.servings).flatMap((use) => {
          const food = findFood(inventory, use.food);
          return food && foods.some((item) => item.key === food.key)
            ? [
                {
                  key: food.key,
                  name: food.name,
                  amount: use.amount === null ? '' : String(Math.round(use.amount * 100) / 100),
                  unit: use.unit || 'each',
                  all: false,
                },
              ]
            : [];
        })
      : [],
  );
  const [error, setError] = useState('');
  if (!session)
    return (
      <>
        <PageHeader title="What did you use?" parent={['cook']} />
        <p className="hint">Nothing is being cooked right now.</p>
      </>
    );
  const change = (key: string, patch: Partial<Line>) =>
    setLines(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  async function save() {
    const uses: FoodUse[] = [];
    for (const line of lines) {
      const amount = line.amount.trim() === '' ? null : Number(line.amount);
      const food = findFood(inventory, line.key);
      // Part of a package has no number. Left blank, it's opened.
      const open = food?.purchases.some((item) => !isGone(item) && isContainer(item.batch.unit));
      if (
        !line.all &&
        !(amount === null && open) &&
        (amount === null || !Number.isFinite(amount) || amount < 0)
      ) {
        setError(`${line.name}: enter how much, or tick “All of it”.`);
        return;
      }
      uses.push({
        food: line.key,
        amount,
        unit: line.unit,
        ...(line.all ? { finished: true } : {}),
      });
    }
    if (await act((state) => finishCooking(state, session!.id, uses, recipe?.title))) {
      clearTimers();
      replace('updated');
    }
  }
  return (
    <>
      <PageHeader title="What did you use?" parent={['cook']} />
      <p className="lead">
        {recipe
          ? `These are the amounts in ${recipe.title}. Change what was different.`
          : 'Nothing has changed yet. Add what you used.'}
      </p>
      <datalist id="units">
        {UNITS.map((unit) => (
          <option key={unit} value={unit} />
        ))}
      </datalist>
      {lines.map((line) => (
        <section className="group card" key={line.key} aria-label={line.name}>
          <div className="entry">
            <strong>{line.name}</strong>
            <button
              className="icon-button"
              aria-label={`Didn’t use ${line.name}`}
              onClick={() => setLines(lines.filter((other) => other.key !== line.key))}
            >
              <X size={20} />
            </button>
          </div>
          <div className="columns">
            <input
              className="field"
              aria-label="Amount"
              inputMode="decimal"
              disabled={line.all}
              value={line.amount}
              onChange={(event) => change(line.key, { amount: event.target.value })}
            />
            <input
              className="field"
              aria-label="Unit"
              list="units"
              disabled={line.all}
              value={line.unit}
              onChange={(event) => change(line.key, { unit: event.target.value })}
            />
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={line.all}
              onChange={(event) => change(line.key, { all: event.target.checked })}
            />
            All of it
          </label>
        </section>
      ))}
      <select
        className="field"
        aria-label="Add a food you used"
        value=""
        onChange={(event) => {
          const food = foods.find((item) => item.key === event.target.value);
          if (!food) return;
          const unit = food.purchases.find((purchase) => !isGone(purchase))!.batch.unit;
          setLines([...lines, { key: food.key, name: food.name, amount: '', unit, all: false }]);
        }}
      >
        <option value="">Add a food you used…</option>
        {foods
          .filter((food) => !lines.some((line) => line.key === food.key))
          .map((food) => (
            <option key={food.key} value={food.key}>
              {food.name}
            </option>
          ))}
      </select>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="buttons">
        <button className="button primary" disabled={!lines.length} onClick={() => void save()}>
          Update kitchen
        </button>
        <button
          className="button quiet"
          onClick={() =>
            void act(closeSession, 'Your kitchen hasn’t changed.', (state) =>
              state.cooking ? state : { ...state, cooking: session },
            ).then((saved) => saved && back('cook'))
          }
        >
          Nothing changed
        </button>
      </div>
    </>
  );
}
