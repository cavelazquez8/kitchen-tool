import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clipboard, MessageCircle, ScanLine, ShoppingCart, Trash2, X } from 'lucide-react';
import type { InventoryState, ShoppingItem } from '../domain/types';
import type { InventoryReducer } from '../lib/repository';
import { formatQuantity } from '../domain/inventory';
import { matchRecipe, buildShoppingList } from '../recipes/matching';
import { isRecipe, type Recipe } from '../recipes/types';
import { attachRecipe, updateAssistantSession } from '../ai/conversation';
import { parseIngredientLine, parseRecipeText } from '../recipes/parse';
import { FOOD_CATALOG } from '../recipes/catalog';
import { Modal } from './Modal';
import { MatchBadge } from './MatchBadge';
import { Autocomplete } from './Autocomplete';
import { RecipeEditor } from './RecipeEditor';
import { FinishCooking } from './FinishCooking';
import { RecipeBrowser } from './RecipeBrowser';
import { Chat } from './Chat';
import { RecipeServingsControl } from './RecipeServingsControl';
import { validRecipeServings } from '../recipes/servings';
import './kitchenPolish.css';

export type HubPage = 'recipes' | 'shopping' | 'chat';
interface Props {
  page: HubPage;
  inventory: InventoryState;
  update: (reducer: InventoryReducer) => Promise<void>;
  onToast: (message: string) => void;
  onQuickAdd: (name: string, quantity?: number | null, unit?: string, shoppingId?: string) => void;
  onScan: () => void;
  onConfigure: () => void;
  onNavigate: (page: HubPage) => void;
}
const sourceLabels = {
  themealdb: 'TheMealDB',
  wikibooks: 'Wikibooks Cookbook',
  imported: 'Imported',
  ai: 'AI-created',
  manual: 'Your recipe',
};
function safeLink(value?: string) {
  try {
    const url = new URL(value ?? '');
    return ['https:', 'http:'].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}
/** Recipes written by an AI are labelled as such, whichever one wrote them. */
function recipeSource(recipe: Recipe): string {
  return recipe.source.type === 'ai'
    ? sourceLabels.ai
    : (recipe.source.name ?? sourceLabels[recipe.source.type]);
}
function blankRecipe(): Recipe {
  return {
    id: crypto.randomUUID(),
    title: '',
    servings: null,
    ingredients: [{ name: '', quantity: null, unit: '' }],
    steps: [],
    source: { type: 'manual' },
  };
}
export function KitchenHub({
  page,
  inventory,
  update,
  onToast,
  onQuickAdd,
  onScan,
  onConfigure,
  onNavigate,
}: Props) {
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Recipe | null>(null);
  const [detail, setDetail] = useState<Recipe | null>(null);
  const [recipeToDelete, setRecipeToDelete] = useState<Recipe | null>(null);
  const [deletingRecipe, setDeletingRecipe] = useState(false);
  const [recipeDeleteError, setRecipeDeleteError] = useState('');
  const deletionPending = useRef(false);
  const [detailServings, setDetailServings] = useState('');
  const [finishing, setFinishing] = useState<{ recipe: Recipe; servings?: number } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importUrl, setImportUrl] = useState('');
  const [clearShoppingOpen, setClearShoppingOpen] = useState(false);
  const [clearingShopping, setClearingShopping] = useState(false);
  const [clearShoppingError, setClearShoppingError] = useState('');
  const [shoppingName, setShoppingName] = useState('');
  const [manualShoppingName, setManualShoppingName] = useState('');
  const [timers, setTimers] = useState<Record<string, number>>({});
  const [minutes, setMinutes] = useState<Record<string, string>>({});
  const [now, setNow] = useState(Date.now());
  const [awake, setAwake] = useState(false);
  const [savedReveal, setSavedReveal] = useState<Recipe | null>(null);
  const savedRevealHandled = useCallback(() => setSavedReveal(null), []);
  const saved = useMemo(() => inventory.recipes ?? [], [inventory.recipes]);
  const plan = inventory.mealPlan ?? [];
  const shopping = inventory.shoppingList ?? [];
  const attached = inventory.assistantSession?.attachedRecipes ?? [];
  useEffect(() => {
    if (!Object.keys(timers).length) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [timers]);
  useEffect(() => {
    if (!awake || !detail) return;
    let lock: { release: () => Promise<void> } | undefined;
    let released = false;
    const manager = (
      navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      }
    ).wakeLock;
    const acquire = async () => {
      if (document.visibilityState !== 'visible' || !manager) return;
      try {
        const next = await manager.request('screen');
        if (released) await next.release();
        else lock = next;
      } catch {
        /* Browser may decline. */
      }
    };
    void acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      released = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release();
    };
  }, [awake, detail]);
  async function mutate(reducer: InventoryReducer, success?: string) {
    try {
      await update(reducer);
      if (success) onToast(success);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
      throw e;
    }
  }
  async function saveRecipe(recipe: Recipe, reveal = false) {
    if (!isRecipe(recipe)) throw new Error('Please review the recipe details before saving.');
    await mutate(
      (state) => ({
        ...state,
        recipes: [...(state.recipes ?? []).filter((r) => r.id !== recipe.id), recipe],
      }),
      'Recipe saved.',
    );
    setDetail((current) => (current?.id === recipe.id ? recipe : current));
    if (reveal) setSavedReveal(recipe);
  }

  async function deleteRecipe(recipe: Recipe) {
    if (deletionPending.current) return;
    deletionPending.current = true;
    setDeletingRecipe(true);
    setRecipeDeleteError('');
    setError('');
    try {
      await mutate((state) => {
        const savedRecipe = state.recipes?.find((item) => item.id === recipe.id);
        if (
          !savedRecipe ||
          savedRecipe.source.type !== recipe.source.type ||
          savedRecipe.title !== recipe.title
        )
          throw new Error(
            recipe.source.type === 'imported'
              ? 'This recipe is no longer a saved import. Close this review and try again.'
              : 'This saved recipe changed. Close this review and try again.',
          );
        const next = {
          ...state,
          recipes: (state.recipes ?? []).filter((item) => item.id !== recipe.id),
          ...(state.mealPlan
            ? { mealPlan: state.mealPlan.filter((item) => item.recipeId !== recipe.id) }
            : {}),
        };
        return state.assistantSession
          ? updateAssistantSession(next, {
              attachedRecipes: (state.assistantSession?.attachedRecipes ?? []).filter(
                (item) => item.id !== recipe.id,
              ),
            })
          : next;
      }, 'Recipe deleted.');
      setDetail((current) => (current?.id === recipe.id ? null : current));
      setSavedReveal((current) => (current?.id === recipe.id ? null : current));
      setAwake(false);
      setTimers((current) =>
        Object.fromEntries(
          Object.entries(current).filter(([key]) => !key.startsWith(`${recipe.id}:`)),
        ),
      );
      setMinutes((current) =>
        Object.fromEntries(
          Object.entries(current).filter(([key]) => !key.startsWith(`${recipe.id}:`)),
        ),
      );
      setRecipeToDelete(null);
    } catch (error) {
      setRecipeDeleteError(
        error instanceof Error ? error.message : 'Could not delete this recipe.',
      );
    } finally {
      deletionPending.current = false;
      setDeletingRecipe(false);
    }
  }

  function discuss(recipe: Recipe) {
    void mutate((state) =>
      updateAssistantSession(state, {
        attachedRecipes: attachRecipe(state.assistantSession?.attachedRecipes ?? [], recipe),
      }),
    )
      .then(() => {
        setDetail(null);
        setAwake(false);
        onNavigate('chat');
      })
      .catch(() => {});
  }
  function importRecipe() {
    const recipe = parseRecipeText(importText, crypto.randomUUID(), importUrl);
    if (!isRecipe(recipe)) {
      setError('Start with a title, then an Ingredients heading and a Steps heading.');
      return;
    }
    setError('');
    setImportOpen(false);
    setEditing(recipe);
  }
  async function addToPlan(recipe: Recipe) {
    const servings = recipe.servings
      ? detailServings.trim()
        ? Number(detailServings)
        : recipe.servings
      : null;
    if (servings !== null && (!Number.isFinite(servings) || servings <= 0))
      throw new Error('Enter a positive number of servings.');
    await saveRecipe(recipe);
    await mutate(
      (state) => ({
        ...state,
        mealPlan: [
          ...(state.mealPlan ?? []).filter((item) => item.recipeId !== recipe.id),
          { recipeId: recipe.id, servings },
        ],
      }),
      'Added to your meal plan.',
    );
  }
  async function generateShopping() {
    const selections = plan.flatMap((item) => {
      const recipe = saved.find((r) => r.id === item.recipeId);
      return recipe
        ? [{ recipe, ...(item.servings !== null ? { servings: item.servings } : {}) }]
        : [];
    });
    const result = buildShoppingList(selections, inventory);
    const items: ShoppingItem[] = result.items.map((item) => ({
      id: crypto.randomUUID(),
      name: item.name,
      quantity: item.quantity,
      unit: item.unit,
      status: item.status,
      checked: false,
      ...(item.reason ? { note: item.reason } : {}),
    }));
    const generated = items.map((item) => ({ ...item, id: 'recipe:' + item.id }));
    await mutate(
      (state) => ({
        ...state,
        shoppingList: [
          ...(state.shoppingList ?? []).filter(
            (item) => !item.checked && !item.id.startsWith('recipe:'),
          ),
          ...generated,
        ],
      }),
      'Shopping list updated.',
    );
    setError(result.warnings.join(' '));
  }
  async function chooseAndShop(recipe: Recipe) {
    const servings = recipe.servings
      ? detailServings.trim()
        ? Number(detailServings)
        : recipe.servings
      : null;
    if (servings !== null && (!Number.isFinite(servings) || servings <= 0)) {
      setError('Enter a positive number of servings.');
      return;
    }
    const requestId = crypto.randomUUID();
    await mutate((state) => {
      const recipes = [...(state.recipes ?? []).filter((item) => item.id !== recipe.id), recipe];
      const mealPlan = [
        ...(state.mealPlan ?? []).filter((item) => item.recipeId !== recipe.id),
        { recipeId: recipe.id, servings },
      ];
      const result = buildShoppingList(
        mealPlan.flatMap((item) => {
          const planned = recipes.find((entry) => entry.id === item.recipeId);
          return planned
            ? [{ recipe: planned, ...(item.servings !== null ? { servings: item.servings } : {}) }]
            : [];
        }),
        state,
      );
      return {
        ...state,
        recipes,
        mealPlan,
        shoppingList: [
          ...(state.shoppingList ?? []).filter(
            (item) => !item.checked && !item.id.startsWith('recipe:'),
          ),
          ...result.items.map((item, index) => ({
            id: `recipe:${requestId}:${index}`,
            name: item.name,
            quantity: item.quantity,
            unit: item.unit,
            status: item.status,
            checked: false,
            ...(item.reason ? { note: item.reason } : {}),
          })),
        ],
      };
    }, 'Recipe chosen. Your shopping list is ready.');
    setError('');
    setDetail(null);
    setAwake(false);
    onNavigate('shopping');
  }
  const detailMatch = detail
    ? matchRecipe(detail, inventory, {
        ...(detail.servings ? { servings: Number(detailServings) } : {}),
      })
    : null;
  const invalidDetailServings = !!detail?.servings && !validRecipeServings(detailServings);
  return (
    <div className="kitchen-hub">
      {page === 'recipes' && (
        <RecipeBrowser
          inventory={inventory}
          onOpen={(recipe) => {
            setDetail(recipe);
            setDetailServings(recipe.servings ? String(recipe.servings) : '');
          }}
          onSave={setEditing}
          onRemoveSaved={(recipe) => {
            setRecipeDeleteError('');
            setRecipeToDelete(recipe);
          }}
          onDiscuss={discuss}
          attachedIds={attached.map((recipe) => recipe.id)}
          onImport={() => {
            setImportText('');
            setImportUrl('');
            setError('');
            setImportOpen(true);
          }}
          onNew={() => setEditing(blankRecipe())}
          savedReveal={savedReveal}
          onSavedRevealHandled={savedRevealHandled}
        />
      )}
      {page === 'shopping' && (
        <>
          <section className="quick-shopping">
            <div className="hub-section-title">
              <div>
                <h2>Quick add</h2>
              </div>
              <button className="button secondary" onClick={onScan}>
                <ScanLine size={18} />
                Scan
              </button>
            </div>
            <form
              className="hub-search"
              onSubmit={(e) => {
                e.preventDefault();
                if (shoppingName.trim()) onQuickAdd(shoppingName.trim());
              }}
            >
              <Autocomplete
                label="Quick-add ingredient"
                value={shoppingName}
                options={[...inventory.products.map((p) => p.name), ...FOOD_CATALOG]}
                onChange={setShoppingName}
                placeholder="Find produce or another ingredient…"
              />
              <button className="button primary" disabled={!shoppingName.trim()}>
                Add to inventory
              </button>
            </form>
          </section>
          <section className="plan-panel">
            <div className="hub-section-title">
              <div>
                <h2>Your meal plan</h2>
                <p>Choose recipes, set portions, then request your shopping list.</p>
              </div>
            </div>
            {!plan.length && (
              <div className="empty-meal-plan">
                <button
                  className="button secondary"
                  onClick={() => {
                    onNavigate('chat');
                  }}
                >
                  <MessageCircle size={17} />
                  Help me choose
                </button>
              </div>
            )}
            {plan.map((item) => {
              const recipe = saved.find((r) => r.id === item.recipeId);
              if (!recipe) return null;
              return (
                <div className="plan-row" key={item.recipeId}>
                  <strong>{recipe.title}</strong>
                  <label>
                    Servings
                    <input
                      aria-label={`Servings for ${recipe.title}`}
                      type="number"
                      min="0.1"
                      step="any"
                      value={item.servings ?? ''}
                      placeholder="Original"
                      disabled={!recipe.servings}
                      onChange={(e) => {
                        const servings = e.target.value === '' ? null : Number(e.target.value);
                        if (servings !== null && (!Number.isFinite(servings) || servings <= 0))
                          return;
                        void mutate((state) => ({
                          ...state,
                          mealPlan: (state.mealPlan ?? []).map((i) =>
                            i.recipeId === item.recipeId ? { ...i, servings } : i,
                          ),
                        })).catch(() => {});
                      }}
                    />
                  </label>
                  <button
                    className="icon-button"
                    aria-label={`Remove ${recipe.title} from meal plan`}
                    onClick={() => {
                      void mutate((state) => ({
                        ...state,
                        mealPlan: (state.mealPlan ?? []).filter(
                          (i) => i.recipeId !== item.recipeId,
                        ),
                      })).catch(() => {});
                    }}
                  >
                    <X size={18} />
                  </button>
                  {!recipe.servings && (
                    <small>Set the original recipe yield to choose portions.</small>
                  )}
                </div>
              );
            })}
            <button
              className="button primary"
              disabled={!plan.length}
              onClick={() => {
                void generateShopping().catch(() => {});
              }}
            >
              <ShoppingCart size={17} />
              Make shopping list
            </button>
          </section>
          <section className="shopping-panel">
            <div className="hub-section-title">
              <h2>What to buy</h2>
              <div className="shopping-list-actions">
                <span>{shopping.filter((item) => !item.checked).length} remaining</span>
                {shopping.length > 0 && (
                  <button
                    className="text-button"
                    onClick={() => {
                      setClearShoppingError('');
                      setClearShoppingOpen(true);
                    }}
                  >
                    Clear all
                  </button>
                )}
              </div>
            </div>
            <form
              className="hub-search"
              onSubmit={(e) => {
                e.preventDefault();
                const ingredient = parseIngredientLine(manualShoppingName);
                if (!ingredient.name.trim()) return;
                const item: ShoppingItem = {
                  id: crypto.randomUUID(),
                  name: ingredient.name,
                  quantity: ingredient.quantity,
                  unit: ingredient.unit,
                  checked: false,
                  status: ingredient.quantity === null ? 'check' : 'missing',
                };
                void mutate((state) => ({
                  ...state,
                  shoppingList: [...(state.shoppingList ?? []), item],
                }))
                  .then(() => setManualShoppingName(''))
                  .catch(() => {});
              }}
            >
              <input
                aria-label="Add shopping-list item"
                value={manualShoppingName}
                onChange={(e) => setManualShoppingName(e.target.value)}
                placeholder="e.g. 2 onions"
              />
              <button className="button secondary" disabled={!manualShoppingName.trim()}>
                Add to list
              </button>
            </form>
            {!shopping.length && (
              <p className="settings-note">
                Your shopping list appears when you request it. You can also add items above.
              </p>
            )}
            {shopping.map((item) => (
              <div className={`shopping-row ${item.checked ? 'checked' : ''}`} key={item.id}>
                <label className="checkbox-hit">
                  <input
                    type="checkbox"
                    aria-label={`Bought ${item.name}`}
                    checked={item.checked}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      void mutate((state) => ({
                        ...state,
                        shoppingList: (state.shoppingList ?? []).map((i) =>
                          i.id === item.id ? { ...i, checked } : i,
                        ),
                      })).catch(() => {});
                    }}
                  />
                </label>
                <div>
                  <strong>{item.name}</strong>
                  <small>
                    {item.status === 'check'
                      ? 'Check amount'
                      : formatQuantity(item.quantity, item.unit)}
                    {item.note ? ` · ${item.note}` : ''}
                  </small>
                </div>
                <button
                  className="button secondary small"
                  disabled={!!item.addedBatchId}
                  onClick={() => onQuickAdd(item.name, item.quantity, item.unit || 'each', item.id)}
                >
                  {item.addedBatchId ? 'Added' : 'Add purchase'}
                </button>
                <button
                  className="icon-button"
                  aria-label={`Remove ${item.name} from shopping list`}
                  onClick={() => {
                    void mutate((state) => ({
                      ...state,
                      shoppingList: (state.shoppingList ?? []).filter((i) => i.id !== item.id),
                    })).catch(() => {});
                  }}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            {shopping.length > 0 && (
              <button
                className="text-button"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(
                      shopping
                        .filter((i) => !i.checked)
                        .map(
                          (i) =>
                            `- ${i.name}: ${i.status === 'check' ? 'Check amount' : formatQuantity(i.quantity, i.unit)}`,
                        )
                        .join('\n'),
                    )
                    .then(() => onToast('Shopping list copied.'))
                    .catch(() =>
                      setError('Clipboard unavailable. You can still use your list here.'),
                    );
                }}
              >
                <Clipboard size={16} />
                Copy shopping list
              </button>
            )}
          </section>
        </>
      )}
      {page === 'chat' && <Chat inventory={inventory} update={update} onConfigure={onConfigure} />}
      {error && page !== 'chat' && !importOpen && (
        <p className="form-error hub-error" role="alert">
          {error}
        </p>
      )}
      <Modal
        open={!!detail}
        onClose={() => {
          setDetail(null);
          setAwake(false);
        }}
        title={detail?.title ?? 'Recipe'}
        description={detail ? recipeSource(detail) : ''}
        className="recipe-detail"
      >
        {detail && detailMatch && (
          <>
            {detail.imageUrl && safeLink(detail.imageUrl) && (
              <img className="recipe-detail-photo" src={detail.imageUrl} alt={detail.title} />
            )}
            {(detail.author || detail.totalMinutes !== undefined) && (
              <p className="recipe-detail-byline">
                {detail.author ? 'By ' + detail.author : ''}
                {detail.author && detail.totalMinutes !== undefined ? ' · ' : ''}
                {detail.totalMinutes !== undefined ? detail.totalMinutes + ' minutes' : ''}
              </p>
            )}
            {(detail.category || detail.cuisine) && (
              <dl className="recipe-label-summary">
                {detail.category && (
                  <div>
                    <dt>Category</dt>
                    <dd>{detail.category}</dd>
                  </div>
                )}
                {detail.cuisine && (
                  <div>
                    <dt>Cuisine</dt>
                    <dd>{detail.cuisine}</dd>
                  </div>
                )}
              </dl>
            )}
            <RecipeServingsControl
              originalServings={detail.servings}
              value={detailServings}
              onChange={setDetailServings}
            />
            <div className="hub-actions">
              <MatchBadge match={detailMatch} />
              <button
                className="button secondary"
                onClick={() => {
                  setDetail(null);
                  setEditing(detail);
                }}
              >
                Edit & save
              </button>
              <button
                className="button secondary"
                disabled={invalidDetailServings}
                onClick={() => {
                  void addToPlan(detail).catch(() => {});
                }}
              >
                {plan.some((item) => item.recipeId === detail.id)
                  ? 'Update meal plan'
                  : 'Add to meal plan'}
              </button>
              <button
                className="button primary"
                disabled={invalidDetailServings}
                onClick={() => {
                  void chooseAndShop(detail).catch(() => {});
                }}
              >
                <ShoppingCart size={17} />
                Make shopping list
              </button>
              <button className="button secondary" onClick={() => discuss(detail)}>
                <MessageCircle size={17} />
                Ask about this
              </button>
            </div>
            {saved.some((recipe) => recipe.id === detail.id) && (
              <button
                className="button destructive full-width"
                onClick={() => {
                  setRecipeDeleteError('');
                  setRecipeToDelete(detail);
                }}
              >
                <Trash2 size={17} />
                {detail.source.type === 'imported' ? 'Delete recipe' : 'Remove saved recipe'}
              </button>
            )}
            <h3>Ingredients</h3>
            <ul className="recipe-ingredient-list">
              {detailMatch.ingredients.map((item, index) => (
                <li key={index}>
                  <span>
                    {item.ingredient.name}
                    <small>
                      {item.required === null
                        ? (item.ingredient.original ?? 'Amount not specified')
                        : formatQuantity(item.required, item.ingredient.unit)}
                    </small>
                    {detail.source.type === 'wikibooks' &&
                      item.required !== null &&
                      item.ingredient.original && (
                        <small>Original: {item.ingredient.original}</small>
                      )}
                  </span>
                  <span className={`ingredient-status ${item.status}`}>
                    {item.status === 'available'
                      ? 'On hand'
                      : item.status === 'check'
                        ? 'Check amount'
                        : item.shortage === null
                          ? 'Missing'
                          : `Need ${formatQuantity(item.shortage, item.ingredient.unit)}`}
                  </span>
                  {item.reason && <small>{item.reason}</small>}
                </li>
              ))}
            </ul>
            <h3>Let’s cook</h3>
            <label className="hub-preferences">
              <input type="checkbox" checked={awake} onChange={(e) => setAwake(e.target.checked)} />
              Keep screen awake while cooking
            </label>
            <ol className="recipe-steps">
              {detail.steps.map((step, index) => {
                const key = detail.id + ':' + index;
                const remaining =
                  timers[key] === undefined
                    ? null
                    : Math.max(0, Math.ceil((timers[key] - now) / 1000));
                return (
                  <li key={key}>
                    <p>{step}</p>
                    <div className="step-timer">
                      <label>
                        Timer
                        <input
                          aria-label={`Minutes for step ${index + 1}`}
                          type="number"
                          min="0.1"
                          step="any"
                          value={minutes[key] ?? ''}
                          placeholder="Minutes"
                          onChange={(e) => setMinutes({ ...minutes, [key]: e.target.value })}
                        />
                      </label>
                      <button
                        className="button secondary small"
                        disabled={!Number(minutes[key]) || Number(minutes[key]) <= 0}
                        onClick={() => {
                          const time = Date.now();
                          setNow(time);
                          setTimers({ ...timers, [key]: time + Number(minutes[key]) * 60000 });
                        }}
                      >
                        Start
                      </button>
                      {remaining !== null && (
                        <>
                          <span role="timer" aria-live={remaining === 0 ? 'polite' : 'off'}>
                            {remaining === 0
                              ? 'Timer finished'
                              : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`}
                          </span>
                          <button
                            className="text-button"
                            onClick={() =>
                              setTimers((current) => {
                                const next = { ...current };
                                delete next[key];
                                return next;
                              })
                            }
                          >
                            Clear
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
            {detailMatch.warnings.map((warning) => (
              <p className="field-note" key={warning}>
                {warning}
              </p>
            ))}
            {safeLink(detail.source.url) && (
              <a className="text-button" href={detail.source.url} target="_blank" rel="noreferrer">
                Original recipe source
              </a>
            )}
            {detail.source.attribution && (
              <p className="field-note recipe-attribution">{detail.source.attribution}</p>
            )}
            {safeLink(detail.source.licenseUrl) && (
              <a
                className="text-button"
                href={detail.source.licenseUrl}
                target="_blank"
                rel="noreferrer"
              >
                {detail.source.license ?? 'Recipe license'}
              </a>
            )}
            <button
              className="button primary full-width"
              disabled={invalidDetailServings}
              onClick={() => {
                const servings =
                  detail.servings && detailServings ? Number(detailServings) : undefined;
                if (servings !== undefined && (!Number.isFinite(servings) || servings <= 0)) {
                  setError('Enter a positive number of servings.');
                  return;
                }
                setFinishing({ recipe: detail, ...(servings !== undefined ? { servings } : {}) });
                setDetail(null);
              }}
            >
              Finished cooking · review inventory
            </button>
          </>
        )}
      </Modal>
      <Modal
        open={!!recipeToDelete}
        onClose={() => {
          if (!deletionPending.current) setRecipeToDelete(null);
        }}
        title={
          recipeToDelete
            ? recipeToDelete.source.type === 'imported'
              ? `Delete “${recipeToDelete.title}”?`
              : `Remove “${recipeToDelete.title}” from saved recipes?`
            : 'Remove recipe?'
        }
        description={
          recipeToDelete && plan.some((item) => item.recipeId === recipeToDelete.id)
            ? 'This removes the saved recipe from your library and meal plan.'
            : 'This removes the saved recipe from your library.'
        }
      >
        {recipeDeleteError && (
          <p className="form-error" role="alert">
            {recipeDeleteError}
          </p>
        )}
        <div className="form-footer">
          <button
            className="button secondary"
            disabled={deletingRecipe}
            onClick={() => setRecipeToDelete(null)}
          >
            Keep recipe
          </button>
          <button
            className="button destructive"
            disabled={deletingRecipe}
            onClick={() => {
              if (recipeToDelete) void deleteRecipe(recipeToDelete);
            }}
          >
            {deletingRecipe
              ? 'Removing…'
              : recipeToDelete?.source.type === 'imported'
                ? 'Delete recipe'
                : 'Remove recipe'}
          </button>
        </div>
      </Modal>
      <Modal
        open={importOpen}
        onClose={() => {
          setError('');
          setImportOpen(false);
        }}
        title="Import a recipe"
        description="Paste the recipe. You can check everything before it is saved."
        className="recipe-import"
      >
        <div className="item-form">
          <label>
            Recipe text
            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={8}
              placeholder={
                'Recipe title\nServings: 2\nIngredients\n2 eggs\n1 tbsp butter\nSteps\nMelt the butter.\nCook the eggs.'
              }
            />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <label>
            Website <span className="optional">optional</span>
            <input
              type="url"
              value={importUrl}
              onChange={(e) => setImportUrl(e.target.value)}
              placeholder="https://…"
            />
          </label>
          <div className="form-footer">
            <button className="button primary" disabled={!importText.trim()} onClick={importRecipe}>
              Review recipe
            </button>
          </div>
        </div>
      </Modal>
      {finishing && (
        <FinishCooking
          key={finishing.recipe.id}
          recipe={finishing.recipe}
          inventory={inventory}
          servings={finishing.servings}
          update={update}
          onClose={() => setFinishing(null)}
          onToast={onToast}
        />
      )}
      <Modal
        open={clearShoppingOpen}
        onClose={() => {
          if (!clearingShopping) setClearShoppingOpen(false);
        }}
        title="Clear shopping list?"
        description={`Remove all ${shopping.length} items, including checked items, from What to buy.`}
      >
        {clearShoppingError && (
          <p className="form-error" role="alert">
            {clearShoppingError}
          </p>
        )}
        <div className="form-footer">
          <button
            className="button secondary"
            disabled={clearingShopping}
            onClick={() => setClearShoppingOpen(false)}
          >
            Keep list
          </button>
          <button
            className="button destructive"
            disabled={clearingShopping}
            onClick={() => {
              setClearingShopping(true);
              void mutate((state) => ({ ...state, shoppingList: [] }), 'Shopping list cleared.')
                .then(() => setClearShoppingOpen(false))
                .catch((error) =>
                  setClearShoppingError(
                    error instanceof Error ? error.message : 'Could not clear the list.',
                  ),
                )
                .finally(() => setClearingShopping(false));
            }}
          >
            {clearingShopping ? 'Clearing…' : 'Clear all items'}
          </button>
        </div>
      </Modal>
      {editing && (
        <RecipeEditor
          key={editing.id}
          initial={editing}
          onClose={() => setEditing(null)}
          onSave={(recipe) => saveRecipe(recipe, true)}
        />
      )}
    </div>
  );
}
