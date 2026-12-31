import { useState } from 'react';
import { cookedAlready } from '../ai/conversation';
import { sessionRecipe } from '../ai/finish';
import { usableFoods } from '../ai/recipe';
import { go, path } from '../app/router';
import { act } from '../app/store';
import {
  boughtText,
  doubtfulFoods,
  groupFoods,
  isGone,
  isSoon,
  levelPatch,
  restorePurchases,
  setPurchases,
  soonestDate,
  soonText,
  type Food,
} from '../domain/foods';
import { todayDate } from '../domain/inventory';
import type { InventoryState } from '../domain/types';
import { closeSession } from '../domain/usage';
import { Heading, Row } from './parts';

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
    <section aria-label="Still have these?">
      <div className="heading">
        <Heading>Still have these?</Heading>
        <button
          className="text-button"
          onClick={() => {
            later = true;
            setHidden(true);
          }}
        >
          Later
        </button>
      </div>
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
    </section>
  );
}

function today(): string {
  const now = new Date();
  const hour = now.getHours();
  const part =
    hour < 5
      ? 'night'
      : hour < 12
        ? 'morning'
        : hour < 17
          ? 'afternoon'
          : hour < 22
            ? 'evening'
            : 'night';
  return `${new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(now)} ${part}`;
}

function headline(soon: number, toBuy: number): string {
  if (soon) return `${soon} ${soon === 1 ? 'thing' : 'things'} to use soon.`;
  if (toBuy) return `${toBuy} ${toBuy === 1 ? 'thing' : 'things'} to buy.`;
  return 'Nothing needs you.';
}

/** What a glance should tell: what needs using, and dinner one tap away. */
export function Brief({
  inventory,
  connected,
  beside,
  onRecipe,
  onCooking,
  onDone,
}: {
  inventory: InventoryState;
  connected: boolean;
  /** The kitchen is on screen next to this, so there is no need to repeat it. */
  beside: boolean;
  onRecipe: (wish: string) => void;
  onCooking: () => void;
  onDone: () => void;
}) {
  const foods = groupFoods(inventory).filter((food) => !food.purchases.every(isGone));
  const soon = usableFoods(inventory)
    .map((food) => ({ food, use: soonestDate(food.purchases) }))
    .filter(({ use }) => isSoon(use))
    .sort((a, b) => a.use!.date.localeCompare(b.use!.date));
  const toBuy = (inventory.shoppingList ?? []).filter((row) => !row.checked).length;
  const written = inventory.cooking ? undefined : sessionRecipe(inventory);
  const { lastCook } = inventory;
  if (!foods.length && !groupFoods(inventory).length)
    return (
      <div className="brief">
        <p className="eyebrow">{today()}</p>
        <h2 className="headline">What do you have?</h2>
        <p className="lead">
          Type it below, like “got eggs, milk and rice”. That’s all it takes to put food away.
        </p>
        <div className="wishes">
          <button onClick={() => go('add', 'scan')}>Scan barcodes</button>
          <button onClick={() => go('add')}>Add from a list, photo or receipt</button>
          {!connected && <button onClick={() => go('settings')}>Connect your AI</button>}
        </div>
      </div>
    );
  const names = soon.slice(0, 4).map(({ food }) => food.name);
  const wishes: [string, string][] = [
    ['Dinner from what I have', 'Write me a dinner recipe for tonight.'],
    ...(names.length
      ? [
          [
            'Use up what’s expiring',
            `Write me a recipe that uses up ${names.join(', ')}, which expire soonest.`,
          ] as [string, string],
        ]
      : []),
    ['Something quick', 'Write me a recipe that takes 20 minutes or less.'],
  ];
  return (
    <div className="brief">
      <p className="eyebrow">{today()}</p>
      <h2 className="headline">{headline(soon.length, toBuy)}</h2>
      {soon.length > 0 && !beside && (
        <div className="group">
          {soon.slice(0, 4).map(({ food, use }) => (
            <Row
              key={food.key}
              href={path('food', food.key)}
              title={food.name}
              value={soonText(use!)}
            />
          ))}
        </div>
      )}
      {written && (
        <div className="ask" role="group" aria-label={`Did you make ${written.title}?`}>
          <span className="row-main">
            <span className="row-title">Did you make {written.title}?</span>
            <span className="row-note">Yes takes what it used out of your kitchen.</span>
          </span>
          <button
            className="button primary"
            onClick={() =>
              void act((state) => cookedAlready(state, written)).then((saved) => saved && onDone())
            }
          >
            Yes
          </button>
          <button
            className="button"
            onClick={() => {
              const { countedThrough } = inventory;
              void act(closeSession, 'Your kitchen hasn’t changed.', (state) => ({
                ...state,
                countedThrough,
              }));
            }}
          >
            No
          </button>
        </div>
      )}
      <StillHere inventory={inventory} />
      <div className="wishes">
        {connected ? (
          wishes.map(([label, wish]) => (
            <button key={label} onClick={() => onRecipe(wish)}>
              {label}
            </button>
          ))
        ) : (
          <>
            <button onClick={() => go('recipes')}>See what I can make now</button>
            <button onClick={() => go('settings')}>Connect your AI</button>
          </>
        )}
        <button onClick={onCooking}>I’m already cooking</button>
      </div>
      {lastCook && (
        <a className="hint link" href={path('updated')}>
          Last cooked: {lastCook.title}
        </a>
      )}
    </div>
  );
}
