import type { InventoryState } from '../domain/types';
import { loadLocalRecipes } from './localLibrary';
import type { Recipe } from './types';

/** Recipes kept with the kitchen: saved ones, then any that only a conversation holds. */
export function keptRecipe(state: InventoryState, id: string): Recipe | undefined {
  return [
    ...(state.recipes ?? []),
    ...(state.cooking?.recipe ? [state.cooking.recipe] : []),
    ...(state.chatHistory ?? []).flatMap((message) => message.recipe ?? []),
    ...(state.shopFor ?? []).map((item) => item.recipe),
    ...(state.assistantSession?.recipes ?? []),
  ].find((recipe) => recipe.id === id);
}

export async function findRecipe(state: InventoryState, id: string): Promise<Recipe | undefined> {
  return keptRecipe(state, id) ?? (await loadLocalRecipes()).find((recipe) => recipe.id === id);
}
