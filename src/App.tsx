import { useEffect } from 'react';
import { CookingPot, Refrigerator, Settings, ShoppingCart, X } from 'lucide-react';
import { forgetCloudAi } from './ai/localAi';
import { path, useRoute, type Route } from './app/router';
import { act, showToast, useSnapshot, useToast } from './app/store';
import { AddPage } from './components/AddPage';
import { UpdatedPage, UsedPage } from './components/AfterCooking';
import { CookPage } from './components/Cook';
import { FoodPage } from './components/FoodPage';
import { KitchenPage } from './components/Kitchen';
import { RecipeEditPage, RecipePage, RecipesPage } from './components/Recipes';
import { SettingsPage } from './components/Settings';
import { ShopPage } from './components/Shop';
import type { InventoryState } from './domain/types';

const TABS = [
  { page: 'kitchen', label: 'Kitchen', icon: Refrigerator, holds: ['food', 'add'] },
  {
    page: 'cook',
    label: 'Cook',
    icon: CookingPot,
    holds: ['recipes', 'recipe', 'used', 'updated'],
  },
  { page: 'shop', label: 'Shop', icon: ShoppingCart, holds: [] },
  { page: 'settings', label: 'Settings', icon: Settings, holds: [] },
] as const;

function Page({ route, inventory }: { route: Route; inventory: InventoryState }) {
  switch (route.page) {
    case 'food':
      return <FoodPage key={route.id} inventory={inventory} id={route.id} />;
    case 'add':
      return <AddPage inventory={inventory} route={route} />;
    case 'cook':
      return <CookPage inventory={inventory} />;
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
    default:
      return <KitchenPage inventory={inventory} />;
  }
}

export default function App() {
  const { state: inventory, error } = useSnapshot();
  const route = useRoute();
  const toast = useToast();
  useEffect(forgetCloudAi, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.page, route.id, route.part]);
  const { cooking } = inventory;
  return (
    <div className="app">
      <nav aria-label="Main">
        {TABS.map(({ page, label, icon: Icon, holds }) => {
          const active = route.page === page || (holds as readonly string[]).includes(route.page);
          return (
            <a key={page} href={path(page)} aria-current={active ? 'page' : undefined}>
              <Icon size={24} aria-hidden="true" />
              {label}
            </a>
          );
        })}
      </nav>
      <main>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {cooking && !['cook', 'used'].includes(route.page) && (
          // The step that was easiest to forget: it stays here until the kitchen is right.
          <a className="banner" href={path('cook')}>
            <strong>Cooking: {cooking.title}</strong>
            <span>Tap to continue, or to update your kitchen</span>
          </a>
        )}
        <Page route={route} inventory={inventory} />
      </main>
      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              className="text-button accent"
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
