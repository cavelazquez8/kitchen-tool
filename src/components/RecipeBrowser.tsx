import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  MessageCircle,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { InventoryState } from '../domain/types';
import type { Recipe } from '../recipes/types';
import type { RecipeMatch } from '../recipes/matching';
import {
  browseRecipes,
  dedupeRecipes,
  recipeSourceName,
  requestScopeKey,
  selectRecipeCollection,
  recipeCollectionLabel,
  type RecipeCollection,
  type BrowseOrder,
  type BrowseSource,
} from '../recipes/browse';
import { canonicalIngredientName } from '../recipes/identity';
import { loadLocalRecipes, recipeFacets } from '../recipes/localLibrary';
import { discoverRecipes, searchRecipes } from '../recipes/library';
import { Choice } from './Choice';
import { MatchBadge } from './MatchBadge';
import { Modal } from './Modal';
import './recipeBrowser.css';

const PAGE_SIZE = 24;
type SourceResults = { scope: string; recipes: Recipe[] };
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
function availabilitySummary(match: RecipeMatch, showMatches: boolean): string {
  if (showMatches) {
    const matches = `${match.onHandCount} matching ingredient${match.onHandCount === 1 ? '' : 's'}`;
    const short = `${match.missingCount} short`;
    return `${matches} · ${short}${match.uncertainCount ? ` · ${match.uncertainCount} amount${match.uncertainCount === 1 ? '' : 's'} to check` : ''}`;
  }
  const count = match.missingCount || match.matchedCount;
  const summary = `${count} ingredient${count === 1 ? '' : 's'} ${
    match.missingCount ? 'short' : 'on hand'
  }`;
  return match.uncertainCount
    ? `${summary} · ${match.uncertainCount} amount${match.uncertainCount === 1 ? '' : 's'} to check`
    : summary;
}
function RecipeCard({
  match,
  saved,
  onOpen,
  onSave,
  onDiscuss,
  attached,
  onRemoveSaved,
  showMatches,
}: {
  match: RecipeMatch;
  saved: boolean;
  onOpen: () => void;
  onSave: () => void;
  onDiscuss: () => void;
  attached: boolean;
  onRemoveSaved?: () => void;
  showMatches: boolean;
}) {
  const recipe = match.recipe;
  return (
    <article className="recipe-card">
      {safeLink(recipe.imageUrl) && <img src={recipe.imageUrl} alt="" loading="lazy" />}
      <div className="recipe-card-body">
        <MatchBadge match={match} />
        <button className="recipe-title" onClick={onOpen}>
          <h3>{recipe.title}</h3>
        </button>
        <p>{availabilitySummary(match, showMatches)}</p>
        <small>
          {recipe.source.type === 'ai'
            ? sourceLabels.ai
            : (recipe.source.name ?? sourceLabels[recipe.source.type])}
          {recipe.category ? ` · ${recipe.category}` : ''}
          {recipe.servings ? ` · ${recipe.servings} servings` : ' · Yield not recorded'}
        </small>
        <div className="hub-actions">
          <button className="button secondary" onClick={onOpen}>
            View recipe
          </button>
          <button
            className="icon-button"
            aria-label={saved ? `${recipe.title} saved` : `Save ${recipe.title}`}
            disabled={saved}
            onClick={onSave}
          >
            {saved ? <Check size={18} /> : <Plus size={18} />}
          </button>
        </div>
        <div className="recipe-card-secondary-actions">
          <button className="text-button" onClick={onDiscuss}>
            <MessageCircle size={15} /> {attached ? 'In your chat' : 'Ask about this'}
          </button>
          {onRemoveSaved && (
            <button
              className="icon-button"
              aria-label={`Remove ${recipe.title} from saved recipes`}
              onClick={onRemoveSaved}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

export function RecipeBrowser({
  inventory,
  onOpen,
  onSave,
  onRemoveSaved,
  onDiscuss,
  attachedIds,
  onImport,
  onNew,
  savedReveal,
  onSavedRevealHandled,
}: {
  inventory: InventoryState;
  onOpen: (recipe: Recipe) => void;
  onSave: (recipe: Recipe) => void;
  onRemoveSaved: (recipe: Recipe) => void;
  onDiscuss: (recipe: Recipe) => void;
  attachedIds: readonly string[];
  onImport: () => void;
  onNew: () => void;
  savedReveal: Recipe | null;
  onSavedRevealHandled: () => void;
}) {
  const [source, setSource] = useState<BrowseSource>('library');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [cuisine, setCuisine] = useState('');
  const [collection, setCollection] = useState<RecipeCollection>('saved');
  const [order, setOrder] = useState<BrowseOrder>('browse');
  const [prioritize, setPrioritize] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [local, setLocal] = useState<Recipe[]>([]);
  const [localBusy, setLocalBusy] = useState(true);
  const [localError, setLocalError] = useState('');
  const [online, setOnline] = useState<SourceResults | null>(null);
  const [onlineBusy, setOnlineBusy] = useState(false);
  const [onlineError, setOnlineError] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const localRequest = useRef(0);
  const operation = useRef<{ scope: string; controller: AbortController } | null>(null);
  const saved = useMemo(() => inventory.recipes ?? [], [inventory.recipes]);
  const ingredients = useMemo(() => {
    const active = new Set(
      inventory.batches
        .filter((batch) => batch.quantity !== 0 && batch.stapleStatus !== 'empty')
        .map((batch) => batch.productId),
    );
    return [
      ...new Set(
        inventory.products
          .filter((product) => active.has(product.id) && !product.isStaple)
          .map((product) => canonicalIngredientName(product.ingredientName ?? product.name))
          .filter(Boolean),
      ),
    ]
      .sort()
      .slice(0, 60);
  }, [inventory]);
  const scope = requestScopeKey(source, query, query.trim() ? [] : ingredients);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const results = online?.scope === scope ? online : null;
  const rawRecipes = useMemo(
    () =>
      source === 'library'
        ? dedupeRecipes(local, saved)
        : dedupeRecipes(
            results?.recipes ?? [],
            saved.filter((recipe) => results?.recipes.some((item) => item.id === recipe.id)),
          ),
    [source, local, saved, results],
  );
  const collectionRecipes = useMemo(
    () =>
      selectRecipeCollection(
        rawRecipes,
        collection,
        saved.map((recipe) => recipe.id),
      ),
    [rawRecipes, collection, saved],
  );
  const facets = useMemo(() => recipeFacets(collectionRecipes), [collectionRecipes]);
  const matches = useMemo(
    () =>
      browseRecipes(collectionRecipes, inventory, {
        query: source === 'library' ? query : '',
        category,
        cuisine,
        order,
        prioritizeExpiration: prioritize,
        savedIds: saved.map((recipe) => recipe.id),
      }),
    [source, collectionRecipes, inventory, query, category, cuisine, order, prioritize, saved],
  );
  const sourceName = recipeSourceName(source);
  const resetOnline = useCallback(() => {
    operation.current?.controller.abort();
    operation.current = null;
    setOnlineBusy(false);
    setOnlineError('');
    setOnline(null);
  }, []);
  const openCookbook = useCallback(async () => {
    const request = ++localRequest.current;
    setLocalBusy(true);
    setLocalError('');
    try {
      const recipes = await loadLocalRecipes();
      if (request === localRequest.current) setLocal(recipes);
    } catch (error) {
      if (request === localRequest.current)
        setLocalError(error instanceof Error ? error.message : 'Could not open your cookbook.');
    } finally {
      if (request === localRequest.current) setLocalBusy(false);
    }
  }, []);
  const stopLoads = useCallback(() => {
    localRequest.current++;
    operation.current?.controller.abort();
    operation.current = null;
  }, []);
  useEffect(() => {
    void openCookbook();
    return stopLoads;
  }, [openCookbook, stopLoads]);
  useEffect(() => {
    if (operation.current && operation.current.scope !== scope) {
      operation.current.controller.abort();
      operation.current = null;
      setOnlineBusy(false);
    }
    setOnline((current) => (current?.scope === scope ? current : null));
  }, [scope]);
  useEffect(() => {
    if (!savedReveal) return;
    // Saving an online result keeps its search and page; new personal imports reveal the saved library.
    if (source === 'library' || !savedReveal.id.startsWith(`${source}:`)) {
      resetOnline();
      setSource('library');
      setCollection('saved');
      setQuery('');
      setCategory('');
      setCuisine('');
      setVisibleCount(PAGE_SIZE);
    }
    onSavedRevealHandled();
  }, [savedReveal, source, resetOnline, onSavedRevealHandled]);
  function changeSource(next: BrowseSource) {
    resetOnline();
    setSource(next);
    if (next !== 'library') {
      setCollection('all');
    }
    setCategory('');
    setCuisine('');
    setVisibleCount(PAGE_SIZE);
  }
  function changeCollection(next: RecipeCollection) {
    if (next !== 'all' && source !== 'library') changeSource('library');
    setCollection(next);
    setCategory('');
    setCuisine('');
    setVisibleCount(PAGE_SIZE);
  }
  function changeQuery(next: string) {
    if (requestScopeKey(source, next, next.trim() ? [] : ingredients) !== scope) resetOnline();
    setQuery(next);
    setVisibleCount(PAGE_SIZE);
  }
  function clearFilters() {
    setCategory('');
    setCuisine('');
    setCollection('all');
    setPrioritize(false);
    setVisibleCount(PAGE_SIZE);
  }
  function showLoadedRecipes() {
    setCategory('');
    setCuisine('');
    setCollection('all');
    setVisibleCount(PAGE_SIZE);
  }
  async function searchOnline() {
    if (source === 'library' || operation.current) return;
    if (!query.trim() && !ingredients.length) {
      setOnlineError('Type a dish or ingredient, or add groceries to search with your kitchen.');
      return;
    }
    const request = { scope, controller: new AbortController() };
    operation.current = request;
    const timer = window.setTimeout(() => request.controller.abort(), 25_000);
    setOnlineBusy(true);
    setOnlineError('');
    setOnline(null);
    setVisibleCount(PAGE_SIZE);
    const valid = () =>
      operation.current === request &&
      currentScope.current === request.scope &&
      !request.controller.signal.aborted;
    try {
      // The outer deadline and cancellation cover every bounded discovery request.
      const fetcher: typeof fetch = (input, init) =>
        fetch(input, { ...init, signal: request.controller.signal });
      const recipes = query.trim()
        ? await searchRecipes(query.trim(), fetcher)
        : await discoverRecipes(inventory, fetcher);
      if (valid()) setOnline({ scope: request.scope, recipes });
    } catch (error) {
      if (operation.current === request && currentScope.current === request.scope)
        setOnlineError(
          request.controller.signal.aborted
            ? 'This search took too long. Try again.'
            : error instanceof Error
              ? error.message
              : `Could not search ${sourceName}.`,
        );
    } finally {
      window.clearTimeout(timer);
      if (operation.current === request) {
        operation.current = null;
        setOnlineBusy(false);
      }
    }
  }
  const activeFilters: { id: string; label: string; clear: () => void }[] = [
    ...(collection !== 'all'
      ? [
          {
            id: 'collection',
            label: recipeCollectionLabel(collection),
            clear: () => setCollection('all'),
          },
        ]
      : []),
    ...(category ? [{ id: 'category', label: category, clear: () => setCategory('') }] : []),
    ...(cuisine ? [{ id: 'cuisine', label: cuisine, clear: () => setCuisine('') }] : []),
    ...(prioritize
      ? [{ id: 'expiry', label: 'Use expiring first', clear: () => setPrioritize(false) }]
      : []),
  ];
  const hasFilters = activeFilters.length > 0;
  const showing = Math.min(visibleCount, matches.length);
  let emptyHeading = 'No recipes match these filters.';
  let emptyDescription = 'Try another ingredient, or clear the filters.';
  if (source !== 'library') {
    if (onlineError && !results) {
      emptyHeading = 'Search couldn’t finish.';
      emptyDescription = 'The message above explains the problem. Try again.';
    } else if (!results) {
      emptyHeading = `Ready to search ${sourceName}.`;
      emptyDescription =
        'Enter a dish or ingredient above, or leave it blank to search with your kitchen inventory.';
    } else if (results.recipes.length > 0) {
      emptyHeading = 'Your filters hide these recipes.';
      emptyDescription = `${results.recipes.length} recipes were loaded successfully. Show them all to see which ingredients you have and which are missing.`;
    } else {
      emptyHeading = `No recipes found on ${sourceName}.`;
      emptyDescription =
        'Try a broader dish or a different ingredient. No recipes were returned for this search.';
    }
  } else if (collection === 'saved' && saved.length === 0) {
    emptyHeading = 'Your favorites start here.';
    emptyDescription = 'Save something you like, import a recipe, or add your own.';
  }
  return (
    <section className="recipe-browser" aria-label="Recipe browser">
      <header className="recipe-browser-heading">
        <div>
          <h1>Recipes</h1>
        </div>
        <div className="recipe-browser-actions">
          <button className="button secondary" onClick={onImport}>
            <Upload size={17} /> Import recipe
          </button>
          <button className="button primary" onClick={onNew}>
            <Plus size={17} /> Add recipe
          </button>
        </div>
      </header>
      <div className="recipe-search-panel">
        {source !== 'library' && (
          <div className="recipe-search-scope">
            <span>
              Searching <strong>{sourceName}</strong>
            </span>
            <button className="text-button" onClick={() => changeSource('library')}>
              Use your cookbook <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}
        <form
          className="hub-search recipe-search-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (source === 'library') {
              setVisibleCount(PAGE_SIZE);
              if (localError) void openCookbook();
            } else void searchOnline();
          }}
        >
          <div className="recipe-search-input">
            <input
              aria-label="Find recipes"
              value={query}
              onChange={(event) => changeQuery(event.target.value)}
              placeholder={
                source === 'library' ? 'Search recipes or ingredients' : `Search ${sourceName}`
              }
              maxLength={120}
            />
            {query && (
              <button
                type="button"
                className="icon-button"
                aria-label="Clear recipe search"
                onClick={() => changeQuery('')}
              >
                <X size={17} />
              </button>
            )}
          </div>
          <button
            className="button primary"
            aria-label={
              source === 'library'
                ? 'Search library'
                : onlineBusy
                  ? `Searching ${sourceName}…`
                  : `Search ${sourceName}`
            }
            disabled={source === 'library' ? localBusy : onlineBusy}
          >
            <Search size={20} aria-hidden="true" />
          </button>
        </form>
        {source !== 'library' && (
          <p className="recipe-search-hint">
            Choose Search to load recipes. Filters and sorting use the results already loaded.
          </p>
        )}
      </div>
      <div className="recipe-browse-toolbar">
        <button
          className={
            hasFilters
              ? 'button secondary recipe-filter-button active'
              : 'button secondary recipe-filter-button'
          }
          aria-label={hasFilters ? `Filters (${activeFilters.length})` : 'Filters'}
          aria-haspopup="dialog"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen(true)}
        >
          <SlidersHorizontal size={17} aria-hidden="true" /> Filters
          {hasFilters && (
            <span className="recipe-filter-count" aria-hidden="true">
              {activeFilters.length}
            </span>
          )}
        </button>
        <div className="recipe-sort-picker">
          <span>Sort by</span>
          <Choice
            label="Sort by"
            value={order}
            options={[
              { value: 'browse', label: 'Name' },
              { value: 'most-matches', label: 'Most matches' },
            ]}
            onChange={(value) => {
              setOrder(value as BrowseOrder);
              setVisibleCount(PAGE_SIZE);
            }}
          />
        </div>
      </div>
      {hasFilters && (
        <div className="recipe-active-filters" role="group" aria-label="Active recipe filters">
          {activeFilters.map((item) => (
            <button
              key={item.id}
              className="recipe-filter-chip"
              aria-label={`Remove ${item.label} filter`}
              onClick={() => {
                item.clear();
                setVisibleCount(PAGE_SIZE);
              }}
            >
              {item.label} <X size={13} aria-hidden="true" />
            </button>
          ))}
          <button className="text-button" onClick={clearFilters}>
            Clear all
          </button>
        </div>
      )}
      <Modal
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filter recipes"
        description="Choose what you want to see. Changes apply as you go."
        className="recipe-filter-drawer"
      >
        <div className="recipe-filter-fields">
          <section className="recipe-filter-group" aria-label="Collection filter">
            <h3>Collection</h3>
            <Choice
              label="Recipe collection"
              value={collection}
              options={(['saved', 'all', 'imported', 'manual', 'ai'] as const).map((value) => ({
                value,
                label: recipeCollectionLabel(value),
              }))}
              onChange={(value) => changeCollection(value as RecipeCollection)}
            />
            <p>All recipes includes the community cookbook.</p>
          </section>
          <section className="recipe-filter-group" aria-label="Recipe details filters">
            <h3>Category &amp; cuisine</h3>
            <p>From recipe details. Edit a recipe to change its category or cuisine.</p>
            <label className="recipe-filter-field">
              <span>Category</span>
              <Choice
                label="Recipe category"
                value={category}
                options={[
                  { value: '', label: 'Every category' },
                  ...[...new Set([...facets.categories, ...(category ? [category] : [])])].map(
                    (name) => ({ value: name, label: name }),
                  ),
                ]}
                onChange={(value) => {
                  setCategory(value);
                  setVisibleCount(PAGE_SIZE);
                }}
              />
            </label>
            <label className="recipe-filter-field">
              <span>Cuisine</span>
              <Choice
                label="Recipe cuisine"
                value={cuisine}
                options={[
                  { value: '', label: 'Every cuisine' },
                  ...[...new Set([...facets.cuisines, ...(cuisine ? [cuisine] : [])])].map(
                    (name) => ({ value: name, label: name }),
                  ),
                ]}
                onChange={(value) => {
                  setCuisine(value);
                  setVisibleCount(PAGE_SIZE);
                }}
              />
            </label>
          </section>
          <section
            className="recipe-filter-group recipe-kitchen-filters"
            aria-label="Ingredient preferences"
          >
            <label>
              <input
                type="checkbox"
                checked={prioritize}
                onChange={(event) => {
                  setPrioritize(event.target.checked);
                  setVisibleCount(PAGE_SIZE);
                }}
              />
              <span>Prioritize expiring ingredients</span>
            </label>
            <p>Favors recipes using ingredients with a recorded date in the next 3 days.</p>
          </section>
          <section className="recipe-filter-group" aria-label="Recipe source filter">
            <h3>Recipe source</h3>
            <Choice
              label="Recipe source"
              value={source}
              options={[
                { value: 'library', label: 'Your collection & community cookbook' },
                { value: 'themealdb', label: 'TheMealDB' },
              ]}
              onChange={(value) => changeSource(value as BrowseSource)}
            />
            <p>
              {source === 'library'
                ? 'Browse your collection or choose All recipes for the built-in cookbook.'
                : 'Search this source, then save recipes to your collection.'}
            </p>
          </section>
        </div>
        <div className="recipe-filter-footer">
          <button className="text-button" disabled={!hasFilters} onClick={clearFilters}>
            Clear all
          </button>
          <button className="button primary" onClick={() => setFiltersOpen(false)}>
            Show recipes
          </button>
        </div>
      </Modal>
      <section className="recipe-result-section" aria-label={`${sourceName} search results`}>
        {source === 'library' && localBusy && (
          <p className="settings-note" role="status">
            Opening your cookbook…
          </p>
        )}
        {source === 'library' && localError && (
          <p className="library-error" role="alert">
            {localError}{' '}
            <button className="text-button" onClick={() => void openCookbook()}>
              Retry cookbook
            </button>
          </p>
        )}
        {source !== 'library' && onlineBusy && (
          <p className="settings-note" role="status">
            Searching {sourceName}…
          </p>
        )}
        {source !== 'library' && onlineError && (
          <p className="library-error recipe-source-feedback" role="alert">
            {onlineError}
          </p>
        )}
        <div className="library-results" role="status" aria-live="polite">
          <span>
            {source !== 'library' && !results
              ? `${onlineError ? 'Search failed' : 'No recipes loaded'} · ${sourceName}`
              : `Showing ${showing.toLocaleString()} of ${matches.length.toLocaleString()} recipes · ${sourceName}`}
            {collection !== 'all' ? ` · ${recipeCollectionLabel(collection)}` : ''}
            {query.trim() && (source === 'library' || results) ? ` for “${query.trim()}”` : ''}
          </span>
        </div>
        {order === 'most-matches' && (
          <p className="recipe-order-note">
            Matches count ingredients you have, even if you need more. Amounts are checked
            separately against the original recipe.
          </p>
        )}
        {source !== 'library' && results && (
          <p className="recipe-loaded-note">
            {results.recipes.length} recipes loaded · {matches.length} match your filters.
          </p>
        )}
        <div className="recipe-grid">
          {matches.slice(0, visibleCount).map((match) => (
            <RecipeCard
              key={match.recipe.id}
              match={match}
              showMatches={order === 'most-matches'}
              saved={saved.some((recipe) => recipe.id === match.recipe.id)}
              onOpen={() => onOpen(match.recipe)}
              onSave={() => onSave(match.recipe)}
              onDiscuss={() => onDiscuss(match.recipe)}
              attached={attachedIds.includes(match.recipe.id)}
              onRemoveSaved={
                saved.some((recipe) => recipe.id === match.recipe.id)
                  ? () => onRemoveSaved(match.recipe)
                  : undefined
              }
            />
          ))}
        </div>
        {visibleCount < matches.length && (
          <div className="library-more">
            <button
              className="button primary"
              onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
            >
              {source === 'library' ? 'Load more recipes' : 'Show more loaded recipes'}
            </button>
            <small>{matches.length - visibleCount} more matching recipes</small>
          </div>
        )}
        {!matches.length && !(source === 'library' ? localBusy : onlineBusy) && (
          <div className="empty-state compact">
            <BookOpen size={36} />
            <h2>{emptyHeading}</h2>
            <p>{emptyDescription}</p>
            {source === 'library' && collection === 'saved' && saved.length === 0 ? (
              <button className="button secondary" onClick={showLoadedRecipes}>
                Browse all recipes
              </button>
            ) : source !== 'library' && results && results.recipes.length > 0 ? (
              <button className="button secondary" onClick={showLoadedRecipes}>
                Show all loaded recipes
              </button>
            ) : hasFilters ? (
              <button className="button secondary" onClick={clearFilters}>
                Clear recipe filters
              </button>
            ) : source === 'library' && query.trim() ? (
              <button className="button secondary" onClick={() => changeQuery('')}>
                Clear recipe search
              </button>
            ) : null}
          </div>
        )}
        {source === 'library' &&
          matches.some((match) => match.recipe.source.type === 'wikibooks') && (
            <p className="recipe-attribution">
              Community recipes by{' '}
              <a
                href="https://en.wikibooks.org/wiki/Cookbook:Table_of_Contents"
                target="_blank"
                rel="noreferrer"
              >
                Wikibooks contributors
              </a>{' '}
              ·{' '}
              <a
                href="https://creativecommons.org/licenses/by-sa/4.0/"
                target="_blank"
                rel="noreferrer"
              >
                CC BY-SA 4.0
              </a>
              . Original sources and ingredient measures stay with each recipe.
            </p>
          )}
      </section>
    </section>
  );
}
