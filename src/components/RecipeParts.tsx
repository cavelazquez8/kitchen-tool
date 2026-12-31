import { checkRecipe } from '../ai/recipe';
import { shortAmount } from '../domain/foods';
import type { InventoryState } from '../domain/types';
import { canStandIn, canonicalIngredientName } from '../recipes/identity';
import { matchRecipe } from '../recipes/matching';
import type { Recipe } from '../recipes/types';

function list(names: readonly string[]): string {
  const unique = [...new Set(names)];
  return unique.length > 4
    ? `${unique.slice(0, 3).join(', ')} and ${unique.length - 3} more`
    : unique.join(', ');
}

/** What code found when it compared the recipe with the kitchen, wording included. */
export function RecipeStatus({
  recipe,
  inventory,
  servings,
}: {
  recipe: Recipe;
  inventory: InventoryState;
  servings?: number;
}) {
  const { missing, short, unsure } = checkRecipe(recipe, inventory, servings);
  if (!missing.length && !short.length)
    return unsure.length ? (
      <p className="hint">Check you have enough: {list(unsure)}</p>
    ) : (
      <p className="good">You have everything</p>
    );
  return (
    <p className="warn">
      {missing.length > 0 && <>Not in your kitchen: {list(missing)}. </>}
      {short.length > 0 && <>Not enough: {list(short)}.</>}
    </p>
  );
}

function isSwap(wanted: string, food: string): boolean {
  const name = canonicalIngredientName(wanted);
  return name !== food && canStandIn(name, food);
}

export function IngredientList({
  recipe,
  inventory,
  servings,
}: {
  recipe: Recipe;
  inventory: InventoryState;
  servings?: number;
}) {
  const { ingredients } = matchRecipe(
    recipe,
    inventory,
    servings === undefined ? {} : { servings },
  );
  const scaled = servings !== undefined && servings !== recipe.servings;
  return (
    <ul className="group ingredients">
      {ingredients.map(({ ingredient, required, status, shortage, food }, index) => (
        <li key={index} className="row">
          <span className="row-main">
            <span className="row-title">{ingredient.name}</span>
            {food && isSwap(ingredient.name, food) && (
              <span className="row-note">Using {food}</span>
            )}
            {/* The author's own words stay visible next to anything worked out from them. */}
            {ingredient.original && (
              <span className="row-note">
                {scaled ? `Original: ${ingredient.original}` : ingredient.original}
              </span>
            )}
          </span>
          <span className="leader" aria-hidden="true" />
          <span className={`row-value ${status === 'missing' || status === 'short' ? 'warn' : ''}`}>
            {required !== null && shortAmount(required, ingredient.unit)}
            <small>
              {status === 'available'
                ? 'Have it'
                : status === 'check'
                  ? 'Check amount'
                  : status === 'short' && shortage
                    ? `${shortAmount(shortage, ingredient.unit)} short`
                    : 'Missing'}
            </small>
          </span>
        </li>
      ))}
    </ul>
  );
}
