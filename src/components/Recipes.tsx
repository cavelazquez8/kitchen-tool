import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { startCooking } from '../ai/conversation';
import { back, go, path, replace } from '../app/router';
import { act } from '../app/store';
import { shopForRecipe } from '../domain/shopping';
import { todayDate } from '../domain/inventory';
import type { InventoryState } from '../domain/types';
import { findRecipe, keptRecipe } from '../recipes/find';
import { loadLocalRecipes, searchLocalRecipes, uniqueRecipes } from '../recipes/localLibrary';
import { matchRecipe, rankGently, type RecipeMatch } from '../recipes/matching';
import { recipeFromEdit, recipeToText } from '../recipes/text';
import type { Recipe } from '../recipes/types';
import { checkRecipe } from '../ai/recipe';
import { Heading, PageHeader, Row } from './parts';
import { IngredientList, RecipeStatus } from './RecipeParts';

const SHOWN = 20;

function RecipeRow({ match }: { match: RecipeMatch }) {
  const { recipe, missingCount, uncertainCount } = match;
  return (
    <Row
      href={path('recipe', recipe.id)}
      title={recipe.title}
      note={recipe.totalMinutes ? `${recipe.totalMinutes} min` : undefined}
      value={missingCount ? `${missingCount} to buy` : uncertainCount ? 'Check amounts' : 'Ready'}
    />
  );
}

/** The last ranking, so coming back to Recipes is instant while nothing has changed. */
let lastRanking: { by: readonly unknown[]; ranked: RecipeMatch[] } | null = null;

/** The cookbook, closest to what is here first. The old order stays up while a new one is made. */
function useRanked(
  cookbook: Recipe[] | null,
  own: Recipe[],
  { products, batches }: InventoryState,
): RecipeMatch[] | null {
  const [ranked, setRanked] = useState(lastRanking?.ranked ?? null);
  useEffect(() => {
    if (!cookbook) return;
    const mine = new Set(own.map((recipe) => recipe.id));
    const by = [cookbook, products, batches, todayDate(), [...mine].join()];
    if (lastRanking?.by.every((value, index) => value === by[index])) {
      setRanked(lastRanking.ranked);
      return;
    }
    let left = false;
    void rankGently(
      cookbook.filter((recipe) => !mine.has(recipe.id)),
      { products, batches, tools: [] },
      { prioritizeExpiration: true },
      () => left,
    ).then((next) => {
      if (!next || left) return;
      lastRanking = { by, ranked: next };
      setRanked(next);
    });
    return () => {
      left = true;
    };
  }, [cookbook, own, products, batches]);
  return ranked;
}

export function RecipesPage({ inventory }: { inventory: InventoryState }) {
  const [search, setSearch] = useState('');
  const wanted = useDeferredValue(search);
  const [cookbook, setCookbook] = useState<Recipe[] | null>(null);
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(SHOWN);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let left = false;
    setError('');
    loadLocalRecipes()
      .then((recipes) => !left && setCookbook(recipes))
      .catch((cause: unknown) => !left && setError((cause as Error).message));
    return () => {
      left = true;
    };
  }, [attempt]);
  // Recipe cards from earlier versions had no screen for a while. They are found here again.
  const own = useMemo(
    () =>
      uniqueRecipes([...(inventory.recipes ?? []), ...(inventory.assistantSession?.recipes ?? [])]),
    [inventory.recipes, inventory.assistantSession?.recipes],
  );
  const ranked = useRanked(cookbook, own, inventory);
  const found = useMemo(() => {
    if (!ranked || !wanted.trim()) return ranked ?? [];
    const ids = new Set(
      searchLocalRecipes(
        ranked.map((match) => match.recipe),
        wanted,
      ).map((recipe) => recipe.id),
    );
    return ranked.filter((match) => ids.has(match.recipe.id));
  }, [ranked, wanted]);
  const mine = searchLocalRecipes(own, wanted);
  return (
    <>
      <PageHeader title="Recipes">
        <button className="button" onClick={() => go('recipe', 'new', 'edit')}>
          Add recipe
        </button>
      </PageHeader>
      <input
        className="field"
        type="search"
        aria-label="Search recipes"
        placeholder="Search by dish or ingredient"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setLimit(SHOWN);
        }}
      />
      {mine.length > 0 && (
        <section>
          <Heading count={mine.length}>Yours</Heading>
          <div className="group">
            {mine.map((recipe) => (
              <RecipeRow key={recipe.id} match={matchRecipe(recipe, inventory)} />
            ))}
          </div>
        </section>
      )}
      <section>
        <Heading count={ranked ? found.length : undefined}>Cookbook</Heading>
        {error ? (
          <p className="error" role="alert">
            {error}{' '}
            <button className="text-button" onClick={() => setAttempt(attempt + 1)}>
              Try again
            </button>
          </p>
        ) : !ranked ? (
          <p className="hint" role="status">
            Opening the cookbook…
          </p>
        ) : found.length ? (
          <>
            <p className="hint">Closest to what you have first. From Wikibooks.</p>
            <div className="group">
              {found.slice(0, limit).map((match) => (
                <RecipeRow key={match.recipe.id} match={match} />
              ))}
            </div>
            {found.length > limit && (
              <button className="button wide" onClick={() => setLimit(limit + SHOWN)}>
                Show more
              </button>
            )}
          </>
        ) : (
          <p className="hint">No recipes match “{search.trim()}”.</p>
        )}
      </section>
    </>
  );
}

function safeLink(value?: string): string | undefined {
  try {
    const url = new URL(value ?? '');
    return ['https:', 'http:'].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function useRecipe(inventory: InventoryState, id: string) {
  // Kept after deletion or a cleared chat, so the page never empties under your thumb.
  const [loaded, setLoaded] = useState<Recipe | null | undefined>(() => keptRecipe(inventory, id));
  useEffect(() => {
    if (id === 'new') return;
    let left = false;
    void findRecipe(inventory, id)
      .catch(() => undefined)
      .then((recipe) => !left && setLoaded((before) => recipe ?? before ?? null));
    return () => {
      left = true;
    };
  }, [id, inventory]);
  return loaded;
}

export function RecipePage({ inventory, id }: { inventory: InventoryState; id: string }) {
  const recipe = useRecipe(inventory, id);
  const [chosen, setChosen] = useState<number | null>(null);
  if (!recipe)
    return (
      <>
        <PageHeader title="Recipe" parent={['recipes']} />
        <p className="hint" role="status">
          {recipe === undefined ? 'Opening…' : 'This recipe is no longer here.'}
        </p>
      </>
    );
  const servings = recipe.servings ? (chosen ?? recipe.servings) : undefined;
  const saved = inventory.recipes?.some((item) => item.id === recipe.id);
  const { missing, short } = checkRecipe(recipe, inventory, servings);
  const shopping = inventory.shopFor?.some((item) => item.recipe.id === recipe.id);
  const { source } = recipe;
  const license = safeLink(source.licenseUrl);
  const link = safeLink(source.url);
  return (
    <>
      <PageHeader title={recipe.title} parent={['recipes']} />
      {recipe.totalMinutes ? <p className="lead">{recipe.totalMinutes} min</p> : null}
      <RecipeStatus recipe={recipe} inventory={inventory} servings={servings} />
      {servings !== undefined && (
        <div className="line">
          <span>Servings</span>
          <span className="stepper">
            <button
              className="icon-button filled"
              aria-label="Fewer servings"
              disabled={servings <= 1}
              onClick={() => setChosen(Math.max(1, Math.ceil(servings) - 1))}
            >
              <Minus size={20} />
            </button>
            <output>{servings}</output>
            <button
              className="icon-button filled"
              aria-label="More servings"
              disabled={servings >= 100}
              onClick={() => setChosen(Math.floor(servings) + 1)}
            >
              <Plus size={20} />
            </button>
          </span>
        </div>
      )}
      <div className="buttons">
        <button
          className="button primary"
          disabled={!!inventory.cooking}
          onClick={() =>
            void act((state) => startCooking(state, { recipe, servings })).then(
              (started) => started && go('chat'),
            )
          }
        >
          {inventory.cooking ? 'Already cooking' : 'Cook this'}
        </button>
        {(missing.length > 0 || short.length > 0) && (
          <button
            className="button"
            onClick={() =>
              void act(
                (state) => shopForRecipe(state, recipe, servings),
                'Your shopping list is ready.',
              ).then((added) => added && go('shop'))
            }
          >
            {shopping ? 'Update shopping list' : 'Shop for this'}
          </button>
        )}
      </div>
      <h2>Ingredients</h2>
      <IngredientList recipe={recipe} inventory={inventory} servings={servings} />
      {servings !== recipe.servings && servings !== undefined && (
        <p className="hint">
          Amounts are for {servings}. The steps are as written, for {recipe.servings}.
        </p>
      )}
      <h2>Steps</h2>
      <ol className="steps">
        {recipe.steps.map((step, index) => (
          <li key={index}>{step}</li>
        ))}
      </ol>
      {source.type !== 'manual' && (
        <p className="hint">
          {source.type === 'ai' ? 'Written by AI. ' : ''}
          {source.attribution ?? (source.type === 'ai' ? '' : (source.name ?? ''))}{' '}
          {link && (
            <a href={link} target="_blank" rel="noreferrer">
              Original recipe
            </a>
          )}{' '}
          {license && (
            <a href={license} target="_blank" rel="noreferrer">
              {source.license ?? 'License'}
            </a>
          )}
        </p>
      )}
      <div className="buttons">
        {!saved && (
          <button
            className="button"
            onClick={() =>
              void act(
                (state) => ({
                  ...state,
                  recipes: uniqueRecipes([...(state.recipes ?? []), recipe]),
                }),
                'Recipe saved.',
              )
            }
          >
            Save recipe
          </button>
        )}
        <button className="button" onClick={() => go('recipe', recipe.id, 'edit')}>
          Edit
        </button>
        {saved && (
          <button
            className="button quiet"
            onClick={() =>
              void act(
                (state) => ({
                  ...state,
                  recipes: state.recipes?.filter((item) => item.id !== recipe.id),
                  ...(state.mealPlan
                    ? { mealPlan: state.mealPlan.filter((item) => item.recipeId !== recipe.id) }
                    : {}),
                }),
                'Recipe deleted.',
                (state) => ({
                  ...state,
                  recipes: uniqueRecipes([...(state.recipes ?? []), recipe]),
                }),
              ).then((deleted) => deleted && back('recipes'))
            }
          >
            Delete
          </button>
        )}
      </div>
    </>
  );
}

const EXAMPLE =
  'Fried rice\nServes 2\n\nIngredients\n2 cups rice\n3 eggs\n\nSteps\nCook the rice.\nAdd the eggs.';

export function RecipeEditPage({ inventory, id }: { inventory: InventoryState; id: string }) {
  const isNew = id === 'new';
  const original = useRecipe(inventory, id);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');
  const value = text ?? (original ? recipeToText(original) : '');
  return (
    <>
      <PageHeader title={isNew ? 'Add recipe' : 'Edit recipe'} parent={['recipes']} />
      <p className="hint">
        Type or paste it: a title, then Ingredients and Steps, with one thing on each line.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const recipe = recipeFromEdit(
            value,
            isNew ? crypto.randomUUID() : id,
            original ?? undefined,
          );
          if (typeof recipe === 'string') {
            setError(recipe);
            return;
          }
          void act(
            (state) => ({
              ...state,
              recipes: [...(state.recipes ?? []).filter((item) => item.id !== recipe.id), recipe],
            }),
            'Recipe saved.',
          ).then((saved) => {
            if (!saved) return;
            if (isNew) replace('recipe', recipe.id);
            else back('recipe', recipe.id);
          });
        }}
      >
        <textarea
          className="field editor"
          aria-label="Recipe"
          rows={18}
          maxLength={40_000}
          placeholder={EXAMPLE}
          value={value}
          onChange={(event) => setText(event.target.value)}
        />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="dock">
          <button className="button primary wide" disabled={!value.trim()}>
            Save recipe
          </button>
        </div>
      </form>
    </>
  );
}
