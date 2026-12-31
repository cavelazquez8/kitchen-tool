import { isInventoryState, type CookingSession, type InventoryState } from '../domain/types';
import { copyRecipeMetadata, type Recipe } from '../recipes/types';
import { copyNutritionValues, copyRecipeNutritionMapping } from '../nutrition/types';
import { copyBodyScan } from '../profile/types';

export interface InventoryBackup {
  version: 2;
  inventory: InventoryState;
}

function copyRecipe(recipe: Recipe): Recipe {
  return {
    id: recipe.id,
    title: recipe.title,
    servings: recipe.servings,
    ingredients: recipe.ingredients.map((ingredient) => ({
      name: ingredient.name,
      quantity: ingredient.quantity,
      unit: ingredient.unit,
      ...(ingredient.original === undefined ? {} : { original: ingredient.original }),
      ...(ingredient.optional === undefined ? {} : { optional: ingredient.optional }),
    })),
    steps: [...recipe.steps],
    source: {
      type: recipe.source.type,
      ...(recipe.source.url === undefined ? {} : { url: recipe.source.url }),
      ...(recipe.source.name === undefined ? {} : { name: recipe.source.name }),
      ...(recipe.source.attribution === undefined
        ? {}
        : { attribution: recipe.source.attribution }),
      ...(recipe.source.license === undefined ? {} : { license: recipe.source.license }),
      ...(recipe.source.licenseUrl === undefined ? {} : { licenseUrl: recipe.source.licenseUrl }),
    },
    ...copyRecipeMetadata(recipe),
  };
}

/**
 * Export kitchen data only. Explicit nested allowlists prevent future connection
 * settings or unknown fields from leaking credentials into transferable backups.
 * User-authored recipe/conversation text remains part of the user's kitchen data.
 */
function copySession(session: CookingSession): CookingSession {
  return {
    id: session.id,
    title: session.title,
    startedOn: session.startedOn,
    ...(session.recipe === undefined ? {} : { recipe: copyRecipe(session.recipe) }),
    ...(session.servings === undefined ? {} : { servings: session.servings }),
    ...(session.afterMessageId === undefined ? {} : { afterMessageId: session.afterMessageId }),
    ...(session.step === undefined ? {} : { step: session.step }),
  };
}

export function buildInventoryBackup(state: InventoryState): InventoryBackup {
  if (!isInventoryState(state))
    throw new Error(
      'Your kitchen data could not be exported. Please check it before downloading a backup.',
    );
  const inventory: InventoryState = {
    products: state.products.map((product) => ({
      id: product.id,
      name: product.name,
      isStaple: product.isStaple,
      ...(product.barcode === undefined ? {} : { barcode: product.barcode }),
      ...(product.brand === undefined ? {} : { brand: product.brand }),
      ...(product.ingredientName === undefined ? {} : { ingredientName: product.ingredientName }),
      ...(product.packageQuantity === undefined
        ? {}
        : {
            packageQuantity: {
              quantity: product.packageQuantity.quantity,
              unit: product.packageQuantity.unit,
            },
          }),
    })),
    batches: state.batches.map((batch) => ({
      id: batch.id,
      productId: batch.productId,
      location: batch.location,
      quantity: batch.quantity,
      unit: batch.unit,
      purchasedOn: batch.purchasedOn,
      expiresOn: batch.expiresOn,
      ...(batch.stapleStatus === undefined ? {} : { stapleStatus: batch.stapleStatus }),
      ...(batch.level === undefined ? {} : { level: batch.level }),
      ...(batch.checkedOn === undefined ? {} : { checkedOn: batch.checkedOn }),
    })),
    tools: state.tools.map((tool) => ({ id: tool.id, name: tool.name })),
    ...(state.recipes === undefined ? {} : { recipes: state.recipes.map(copyRecipe) }),
    ...(state.mealPlan === undefined
      ? {}
      : {
          mealPlan: state.mealPlan.map((item) => ({
            recipeId: item.recipeId,
            servings: item.servings,
          })),
        }),
    ...(state.shoppingList === undefined
      ? {}
      : {
          shoppingList: state.shoppingList.map((item) => ({
            id: item.id,
            name: item.name,
            quantity: item.quantity,
            unit: item.unit,
            checked: item.checked,
            status: item.status,
            ...(item.note === undefined ? {} : { note: item.note }),
            ...(item.addedBatchId === undefined ? {} : { addedBatchId: item.addedBatchId }),
          })),
        }),
    ...(state.chatHistory === undefined
      ? {}
      : {
          chatHistory: state.chatHistory.map((message) => ({
            id: message.id,
            role: message.role,
            text: message.text,
            ...(message.recipe === undefined ? {} : { recipe: copyRecipe(message.recipe) }),
            ...(message.photos === undefined ? {} : { photos: message.photos }),
            ...(message.at === undefined ? {} : { at: message.at }),
            ...(message.direct === undefined ? {} : { direct: message.direct }),
            ...(message.undone === undefined ? {} : { undone: message.undone }),
          })),
        }),
    ...(state.shopFor === undefined
      ? {}
      : {
          shopFor: state.shopFor.map((item) => ({
            recipe: copyRecipe(item.recipe),
            ...(item.servings === undefined ? {} : { servings: item.servings }),
          })),
        }),
    ...(state.cooking === undefined
      ? {}
      : {
          cooking: copySession(state.cooking),
        }),
    ...(state.countedThrough === undefined ? {} : { countedThrough: state.countedThrough }),
    ...(state.lastCook === undefined
      ? {}
      : {
          lastCook: {
            sessionId: state.lastCook.sessionId,
            title: state.lastCook.title,
            date: state.lastCook.date,
            changes: state.lastCook.changes.map((change) => ({
              batchId: change.batchId,
              name: change.name,
              amount: change.amount,
              unit: change.unit,
              left: change.left,
              ...(change.about === undefined ? {} : { about: change.about }),
              ...(change.opened === undefined ? {} : { opened: change.opened }),
              ...(change.staple === undefined ? {} : { staple: change.staple }),
            })),
            notes: [...state.lastCook.notes],
            ...(state.lastCook.undone === undefined ? {} : { undone: state.lastCook.undone }),
            ...(state.lastCook.session === undefined
              ? {}
              : { session: copySession(state.lastCook.session) }),
          },
        }),
    ...(state.assistantSession === undefined
      ? {}
      : {
          assistantSession: {
            recipes: state.assistantSession.recipes.map(copyRecipe),
            attachedRecipes: state.assistantSession.attachedRecipes.map(copyRecipe),
            draft: state.assistantSession.draft,
            mode: state.assistantSession.mode,
            ...(state.assistantSession.recipesMode === undefined
              ? {}
              : { recipesMode: state.assistantSession.recipesMode }),
            ...(state.assistantSession.bodyScanIds
              ? { bodyScanIds: [...state.assistantSession.bodyScanIds] }
              : {}),
            ...(state.assistantSession.inventoryContext === undefined
              ? {}
              : {
                  inventoryContext: {
                    mode: state.assistantSession.inventoryContext.mode,
                    productIds: [...state.assistantSession.inventoryContext.productIds],
                    ...(state.assistantSession.inventoryContext.preferredProductIds === undefined
                      ? {}
                      : {
                          preferredProductIds: [
                            ...state.assistantSession.inventoryContext.preferredProductIds,
                          ],
                        }),
                  },
                }),
          },
        }),
    ...(state.nutritionTargets === undefined
      ? {}
      : { nutritionTargets: copyNutritionValues(state.nutritionTargets) }),
    ...(state.bodyScans === undefined ? {} : { bodyScans: state.bodyScans.map(copyBodyScan) }),
    ...(state.recipeNutrition === undefined
      ? {}
      : {
          recipeNutrition: state.recipeNutrition.map((item) => ({
            recipeId: item.recipeId,
            ...copyRecipeNutritionMapping(item),
          })),
        }),
  };
  return { version: 2, inventory };
}
