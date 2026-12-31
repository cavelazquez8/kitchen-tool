import { parseIngredientLine, parseRecipeText } from './parse';
import { isRecipe, type Recipe, type RecipeIngredient } from './types';

function line(item: RecipeIngredient): string {
  return (
    item.original ??
    [item.quantity, item.unit === 'each' ? '' : item.unit, item.name]
      .filter((part) => part !== null && part !== '')
      .join(' ')
  );
}

/** A recipe as plain text that can be edited and read back. */
export function recipeToText(recipe: Recipe): string {
  return [
    recipe.title,
    ...(recipe.servings ? [`Serves ${recipe.servings}`] : []),
    '',
    'Ingredients',
    ...recipe.ingredients.map(line),
    '',
    'Steps',
    ...recipe.steps.map((step, index) => `${index + 1}. ${step}`),
  ].join('\n');
}

/** Lines that weren't touched keep their recorded amounts, source, and license. */
export function recipeFromEdit(text: string, id: string, original?: Recipe): Recipe | string {
  const parsed = parseRecipeText(text, id);
  if (!parsed.ingredients.length || !parsed.steps.length)
    return 'Start with a title, then the word Ingredients, the ingredients, the word Steps, and the steps.';
  const kept = new Map((original?.ingredients ?? []).map((item) => [line(item), item]));
  const recipe: Recipe = {
    ...original,
    ...parsed,
    ingredients: parsed.ingredients.map(
      (item) => kept.get(item.original ?? '') ?? parseIngredientLine(item.original ?? item.name),
    ),
    source: original?.source ?? { type: 'manual' },
  };
  return isRecipe(recipe) ? recipe : 'Give every ingredient a name and every step some words.';
}
