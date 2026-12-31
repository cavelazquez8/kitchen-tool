import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import { Settings, X } from 'lucide-react';
import { forgetCloudAi } from './ai/localAi';
import { getChatActivity, subscribeChat } from './ai/conversation';
import { finishCookingNow } from './app/cooking';
import { useSlide } from './app/motion';
import { addressOf, path, replace, useRoute, wentBack, type Route } from './app/router';
import { useFolding, useWide } from './app/screen';
import { act, showToast, useSnapshot, useToast } from './app/store';
import { clock, useTimers } from './app/timers';
import { AddPage } from './components/AddPage';
import { UpdatedPage, UsedPage } from './components/AfterCooking';
import { ChatPage } from './components/Chat';
import { FoodPage } from './components/FoodPage';
import { KitchenPage } from './components/Kitchen';
import { RecipeEditPage, RecipePage, RecipesPage } from './components/Recipes';
import { SettingsPage } from './components/Settings';
import { ShopPage } from './components/Shop';
import { Stage } from './components/Stage';
import { groupFoods, isGone, isSoon, soonestDate } from './domain/foods';
import type { InventoryState } from './domain/types';

const TABS = [
  { page: 'chat', label: 'Chat', holds: [] },
  { page: 'kitchen', label: 'Kitchen', holds: ['food', 'add', 'used', 'updated'] },
  { page: 'shop', label: 'Shop', holds: [] },
  { page: 'recipes', label: 'Recipes', holds: ['recipe'] },
  { page: 'settings', label: 'Settings', holds: [] },
] as const;

function Page({
  route,
  inventory,
  onDone,
  busy,
}: {
  route: Route;
  inventory: InventoryState;
  onDone: () => void;
  busy: boolean;
}) {
  switch (route.page) {
    case 'food':
      return <FoodPage key={route.id} inventory={inventory} id={route.id} />;
    case 'add':
      return <AddPage inventory={inventory} route={route} />;
    case 'recipes':
      return <RecipesPage inventory={inventory} />;
    case 'recipe':
      return route.part === 'edit' ? (
        <RecipeEditPage key={route.id} inventory={inventory} id={route.id} />
      ) : (
        <RecipePage key={route.id} inventory={inventory} id={route.id} />
      );
    case 'used':
      return <UsedPage key={inventory.cooking?.id} inventory={inventory} />;
    case 'updated':
      return <UpdatedPage inventory={inventory} />;
    case 'shop':
      return <ShopPage inventory={inventory} />;
    case 'settings':
      return <SettingsPage inventory={inventory} />;
    case 'chat':
      // Beside the chat: what is being cooked, or else the kitchen it changes.
      if (inventory.cooking)
        return (
          <Stage
            key={inventory.cooking.id}
            session={inventory.cooking}
            inventory={inventory}
            onDone={onDone}
            busy={busy}
          />
        );
  }
  return <KitchenPage inventory={inventory} />;
}

function Nav({
  route,
  inventory,
  wide,
}: {
  route: Route;
  inventory: InventoryState;
  wide: boolean;
}) {
  const { timers, now } = useTimers();
  const bar = useRef<HTMLElement>(null);
  useSlide(bar);
  const { products, batches, cooking } = inventory;
  const soon = useMemo(
    () =>
      groupFoods({ products, batches, tools: [] }).filter((food) =>
        isSoon(soonestDate(food.purchases.filter((item) => !isGone(item)))),
      ).length,
    [products, batches],
  );
  const toBuy = (inventory.shoppingList ?? []).filter((row) => !row.checked).length;
  const next = timers.toSorted((a, b) => a.endsAt - b.endsAt)[0];
  const notes: Record<string, string | number> = {
    chat: next ? clock(next, now) : '',
    kitchen: soon,
    shop: toBuy,
  };
  // Side by side the chat is always there, and its tab stands for the dish being cooked.
  const tabs = TABS.filter(({ page }) => page !== 'chat' || !wide || cooking);
  const page = wide && !cooking && route.page === 'chat' ? 'kitchen' : route.page;
  return (
    <nav ref={bar} aria-label="Main">
      {tabs.map(({ page: tab, label, holds }) => (
        <a
          key={tab}
          href={path(tab)}
          aria-label={tab === 'settings' ? label : undefined}
          aria-current={
            page === tab || (holds as readonly string[]).includes(page) ? 'page' : undefined
          }
        >
          {tab === 'settings' ? (
            <Settings size={18} aria-hidden="true" />
          ) : tab === 'chat' && cooking ? (
            <span className="tab-cook">Cook</span>
          ) : (
            label
          )}
          {!!notes[tab] && (
            <small data-warn={(tab === 'kitchen' && soon > 0) || undefined}>{notes[tab]}</small>
          )}
        </a>
      ))}
    </nav>
  );
}

export default function App() {
  const { state: inventory, error } = useSnapshot();
  const route = useRoute();
  const wide = useWide();
  const folding = useFolding(wide);
  const toast = useToast();
  const busy = useSyncExternalStore(subscribeChat, () => !!getChatActivity().busy);
  const pane = useRef<HTMLDivElement>(null);
  const scrolled = useRef(new Map<string, number>());
  const side = useRef<'chat' | 'pane'>('pane');
  const address = addressOf(route);
  const here = useRef(address);
  const onChat = route.page === 'chat';
  const { cooking } = inventory;
  const done = useCallback(() => void finishCookingNow(), []);

  useEffect(forgetCloudAi, []);
  // A new screen starts at its top. Going back returns to where you were in the list.
  useLayoutEffect(() => {
    here.current = address;
    if (pane.current)
      pane.current.scrollTop = wentBack() ? (scrolled.current.get(address) ?? 0) : 0;
  }, [address]);
  // Folding the phone keeps the half you were using.
  useEffect(() => {
    if (!wide && folding === 'closing' && side.current === 'chat' && !onChat) replace('chat');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only at the moment it folds
  }, [folding]);

  return (
    <div
      className="app"
      data-wide={wide || undefined}
      data-folding={folding}
      data-cooking={!!cooking || undefined}
    >
      {error && (
        <p className="error notice" role="alert">
          {error}
        </p>
      )}
      <section
        className="chat"
        aria-label="Chat"
        hidden={!wide && !onChat}
        onPointerDown={() => (side.current = 'chat')}
        onFocus={() => (side.current = 'chat')}
      >
        <ChatPage inventory={inventory} wide={wide} onDone={done} />
      </section>
      {(wide || !onChat) && (
        <main
          ref={pane}
          className="pane"
          onPointerDown={() => (side.current = 'pane')}
          onFocus={() => (side.current = 'pane')}
          onScroll={(event) => scrolled.current.set(here.current, event.currentTarget.scrollTop)}
        >
          {cooking && !wide && route.page !== 'used' && (
            // The step that was easiest to forget: it stays here until the kitchen is right.
            <a className="banner" href={path('chat')}>
              <strong>Cooking: {cooking.title}</strong>
              <span>Tap to continue, or to update your kitchen</span>
            </a>
          )}
          <Page route={route} inventory={inventory} onDone={done} busy={busy} />
        </main>
      )}
      <Nav route={route} inventory={inventory} wide={wide} />
      {toast && (
        <div className="toast" role="status" key={toast.text} data-undo={!!toast.undo || undefined}>
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              className="text-button"
              onClick={() => {
                const { undo } = toast;
                showToast(null);
                void act(undo!, 'Undone.');
              }}
            >
              Undo
            </button>
          )}
          <button className="icon-button" aria-label="Dismiss" onClick={() => showToast(null)}>
            <X size={18} />
          </button>
        </div>
      )}
    </div>
  );
}
