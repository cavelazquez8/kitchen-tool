import { isRecipe, type Recipe } from '../recipes/types';
import {
  isNutritionTargets,
  isRecipeNutritionMapping,
  type NutritionTargets,
  type RecipeNutritionMapping,
} from '../nutrition/types';
import { isBodyScanCollection, type BodyScan } from '../profile/types';
export type StorageLocation = 'fridge' | 'freezer' | 'pantry';
export type BatchLevel = 'some' | 'low';
export type StapleStatus = 'stocked' | 'low' | 'empty';

export interface Product {
  id: string;
  name: string;
  barcode?: string;
  brand?: string;
  isStaple: boolean;
  ingredientName?: string;
  /** Reviewed original package contents, independent of a batch's remaining stock. */
  packageQuantity?: { quantity: number; unit: string };
}

export interface Batch {
  id: string;
  productId: string;
  location: StorageLocation;
  quantity: number | null;
  unit: string;
  purchasedOn: string;
  expiresOn: string | null;
  stapleStatus?: StapleStatus;
  /** Opened or nearly gone, for what is never measured. Missing means full. */
  level?: BatchLevel;
  /** The last day someone confirmed it was still here. */
  checkedOn?: string;
}

export interface Tool {
  id: string;
  name: string;
}

export interface ShoppingItem {
  id: string;
  name: string;
  quantity: number | null;
  unit: string;
  checked: boolean;
  status: 'missing' | 'check';
  note?: string;
  addedBatchId?: string;
}
export interface MealPlanItem {
  recipeId: string;
  servings: number | null;
}
export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** A recipe written for this kitchen, already checked against it by code. */
  recipe?: Recipe;
  /** How many photos were sent. The pictures themselves are never saved. */
  photos?: number;
  /** When it was said, so that a new day can start with a clean page. */
  at?: string;
  /** Carried out by code. Never sent to the AI, and never counted again as something used. */
  direct?: true;
  /** A direct change that was taken back. */
  undone?: true;
}
/** What is being cooked now. It stays until the kitchen is updated or the user discards it. */
export interface CookingSession {
  id: string;
  title: string;
  startedOn: string;
  recipe?: Recipe;
  servings?: number;
  /** The last chat message from before cooking began. */
  afterMessageId?: string;
  step?: number;
}
/** One purchase changed by a cooking session, in that purchase's own unit. */
export interface StockChange {
  batchId: string;
  name: string;
  /** Taken away, or null when the amount was never known and the food was finished. */
  amount: number | null;
  unit: string;
  left: number | null;
  about?: boolean;
  /** A staple that was marked empty, with what it was before. */
  staple?: StapleStatus;
  /** Opened rather than measured, with what it was before. */
  opened?: BatchLevel | 'full';
}
/** Kept until the next session, so the update can be read and undone after a reload. */
export interface CookingReceipt {
  sessionId: string;
  title: string;
  date: string;
  changes: StockChange[];
  notes: string[];
  undone?: boolean;
  /** What was finished, so an undone update can be entered by hand. */
  session?: CookingSession;
}
/** A recipe the shopping list was made for. */
export interface ShoppingRecipe {
  recipe: Recipe;
  servings?: number;
}
/** Controls only the inventory shared with the assistant, never the kitchen itself. */
export interface AssistantInventoryContext {
  mode: 'all' | 'selected' | 'none';
  productIds: string[];
  /** A soft preference, scoped to shared inventory; never a required-ingredient filter. */
  preferredProductIds?: string[];
}
export const MAX_ASSISTANT_INVENTORY_PRODUCTS = 1000;
export const MAX_ASSISTANT_PRODUCT_ID_LENGTH = 100;
/** Conversation cards and chosen context travel with the user's kitchen backup. */
export interface AssistantSession {
  recipes: Recipe[];
  attachedRecipes: Recipe[];
  draft: string;
  mode: 'discover' | 'create' | 'library';
  /** Source that produced these cards; absent on legacy cards with unproven provenance. */
  recipesMode?: 'discover' | 'create' | 'library';
  bodyScanIds?: string[];
  inventoryContext?: AssistantInventoryContext;
}
export interface InventoryState {
  products: Product[];
  batches: Batch[];
  tools: Tool[];
  recipes?: Recipe[];
  mealPlan?: MealPlanItem[];
  shoppingList?: ShoppingItem[];
  shopFor?: ShoppingRecipe[];
  chatHistory?: ChatMessage[];
  cooking?: CookingSession;
  /**
   * The last chat message already dealt with, by finishing or cancelling. Only words after it
   * can change the kitchen. Missing means none can: the chat is from before this was recorded.
   */
  countedThrough?: string;
  lastCook?: CookingReceipt;
  assistantSession?: AssistantSession;
  nutritionTargets?: NutritionTargets;
  recipeNutrition?: (RecipeNutritionMapping & { recipeId: string })[];
  bodyScans?: BodyScan[];
}

export interface InventoryGroup {
  id: string;
  product: Product;
  location: StorageLocation;
  batches: Batch[];
  quantity: number | null;
  unit: string;
  hasUnknownQuantity: boolean;
  hasMixedUnits: boolean;
}

export const STORAGE_LOCATIONS: readonly StorageLocation[] = ['fridge', 'freezer', 'pantry'];
export const LOCATION_LABELS: Record<StorageLocation, string> = {
  fridge: 'Fridge',
  freezer: 'Freezer',
  pantry: 'Pantry',
};

export function createEmptyInventory(): InventoryState {
  return { products: [], batches: [], tools: [] };
}

export function isAssistantInventoryContext(value: unknown): value is AssistantInventoryContext {
  return (
    isRecord(value) &&
    ['all', 'selected', 'none'].includes(value.mode as string) &&
    Array.isArray(value.productIds) &&
    value.productIds.length <= MAX_ASSISTANT_INVENTORY_PRODUCTS &&
    value.productIds.every(
      (id) =>
        typeof id === 'string' &&
        id.trim().length > 0 &&
        id.length <= MAX_ASSISTANT_PRODUCT_ID_LENGTH,
    ) &&
    new Set(value.productIds).size === value.productIds.length &&
    (value.preferredProductIds === undefined ||
      (Array.isArray(value.preferredProductIds) &&
        value.preferredProductIds.length <= MAX_ASSISTANT_INVENTORY_PRODUCTS &&
        value.preferredProductIds.every(
          (id) =>
            typeof id === 'string' &&
            id.trim().length > 0 &&
            id.length <= MAX_ASSISTANT_PRODUCT_ID_LENGTH &&
            (value.mode !== 'selected' || (value.productIds as string[]).includes(id)),
        ) &&
        new Set(value.preferredProductIds).size === value.preferredProductIds.length))
  );
}

export function isAssistantSession(value: unknown): value is AssistantSession {
  if (!isRecord(value)) return false;
  const recipes = (items: unknown) =>
    Array.isArray(items) &&
    items.length <= 12 &&
    items.every(isRecipe) &&
    new Set(items.map((recipe) => recipe.id)).size === items.length;
  return (
    recipes(value.recipes) &&
    recipes(value.attachedRecipes) &&
    typeof value.draft === 'string' &&
    value.draft.length <= 6000 &&
    (value.recipesMode === undefined ||
      ['discover', 'create', 'library'].includes(value.recipesMode as string)) &&
    (value.inventoryContext === undefined || isAssistantInventoryContext(value.inventoryContext)) &&
    (value.bodyScanIds === undefined ||
      (Array.isArray(value.bodyScanIds) &&
        value.bodyScanIds.length <= 20 &&
        value.bodyScanIds.every(
          (id) => typeof id === 'string' && id.trim().length > 0 && id.length <= 100,
        ) &&
        new Set(value.bodyScanIds).size === value.bodyScanIds.length)) &&
    ['discover', 'create', 'library'].includes(value.mode as string)
  );
}

/** A local calendar date, not a UTC timestamp. */
export function isDateOnly(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonemptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isOptionalText(value: unknown): boolean {
  return value === undefined || isNonemptyText(value);
}

function isOptionalAmount(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value) && value > 0);
}

function isKnownOrNull(value: unknown): boolean {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

export function isCookingSession(value: unknown): value is CookingSession {
  return (
    isRecord(value) &&
    isNonemptyText(value.id) &&
    isNonemptyText(value.title) &&
    isDateOnly(value.startedOn) &&
    (value.recipe === undefined || isRecipe(value.recipe)) &&
    isOptionalAmount(value.servings) &&
    isOptionalText(value.afterMessageId) &&
    (value.step === undefined || (Number.isInteger(value.step) && (value.step as number) >= 0))
  );
}

export function isCookingReceipt(value: unknown): value is CookingReceipt {
  return (
    isRecord(value) &&
    isNonemptyText(value.sessionId) &&
    isNonemptyText(value.title) &&
    isDateOnly(value.date) &&
    Array.isArray(value.changes) &&
    value.changes.every(
      (change) =>
        isRecord(change) &&
        isNonemptyText(change.batchId) &&
        isNonemptyText(change.name) &&
        typeof change.unit === 'string' &&
        isKnownOrNull(change.amount) &&
        isKnownOrNull(change.left) &&
        (change.opened === undefined ||
          ['full', 'some', 'low'].includes(change.opened as string)) &&
        (change.about === undefined || typeof change.about === 'boolean') &&
        (change.staple === undefined ||
          ['stocked', 'low', 'empty'].includes(change.staple as string)),
    ) &&
    Array.isArray(value.notes) &&
    value.notes.every((note) => typeof note === 'string') &&
    (value.undone === undefined || typeof value.undone === 'boolean') &&
    (value.session === undefined || isCookingSession(value.session))
  );
}

/** Reject corrupted remote or imported data instead of silently coercing it. */
export function isInventoryState(value: unknown): value is InventoryState {
  if (
    !isRecord(value) ||
    !Array.isArray(value.products) ||
    !Array.isArray(value.batches) ||
    !Array.isArray(value.tools)
  )
    return false;
  const productIds = new Set<string>();
  for (const product of value.products) {
    if (
      !isRecord(product) ||
      !isNonemptyText(product.id) ||
      !isNonemptyText(product.name) ||
      typeof product.isStaple !== 'boolean' ||
      !isOptionalText(product.barcode) ||
      !isOptionalText(product.brand) ||
      !isOptionalText(product.ingredientName) ||
      !(
        product.packageQuantity === undefined ||
        (isRecord(product.packageQuantity) &&
          typeof product.packageQuantity.quantity === 'number' &&
          Number.isFinite(product.packageQuantity.quantity) &&
          product.packageQuantity.quantity > 0 &&
          isNonemptyText(product.packageQuantity.unit))
      ) ||
      productIds.has(product.id)
    )
      return false;
    productIds.add(product.id);
  }
  const batchIds = new Set<string>();
  for (const batch of value.batches) {
    if (
      !isRecord(batch) ||
      !isNonemptyText(batch.id) ||
      batchIds.has(batch.id) ||
      !isNonemptyText(batch.productId) ||
      !productIds.has(batch.productId) ||
      !STORAGE_LOCATIONS.includes(batch.location as StorageLocation) ||
      !(
        batch.quantity === null ||
        (typeof batch.quantity === 'number' &&
          Number.isFinite(batch.quantity) &&
          batch.quantity >= 0)
      ) ||
      typeof batch.unit !== 'string' ||
      !isDateOnly(batch.purchasedOn) ||
      !(batch.expiresOn === null || isDateOnly(batch.expiresOn)) ||
      !(
        batch.stapleStatus === undefined ||
        ['stocked', 'low', 'empty'].includes(batch.stapleStatus as string)
      ) ||
      !(batch.level === undefined || ['some', 'low'].includes(batch.level as string)) ||
      !(batch.checkedOn === undefined || isDateOnly(batch.checkedOn))
    )
      return false;
    batchIds.add(batch.id);
  }
  const toolIds = new Set<string>();
  for (const tool of value.tools) {
    if (
      !isRecord(tool) ||
      !isNonemptyText(tool.id) ||
      toolIds.has(tool.id) ||
      !isNonemptyText(tool.name)
    )
      return false;
    toolIds.add(tool.id);
  }
  if (
    value.recipes !== undefined &&
    (!Array.isArray(value.recipes) ||
      !value.recipes.every(isRecipe) ||
      new Set(value.recipes.map((recipe) => recipe.id)).size !== value.recipes.length)
  )
    return false;
  if (
    value.mealPlan !== undefined &&
    (!Array.isArray(value.mealPlan) ||
      !value.mealPlan.every(
        (item) =>
          isRecord(item) &&
          isNonemptyText(item.recipeId) &&
          (item.servings === null ||
            (typeof item.servings === 'number' &&
              Number.isFinite(item.servings) &&
              item.servings > 0)),
      ))
  )
    return false;
  if (
    value.shoppingList !== undefined &&
    (!Array.isArray(value.shoppingList) ||
      !value.shoppingList.every(
        (item) =>
          isRecord(item) &&
          isNonemptyText(item.id) &&
          isNonemptyText(item.name) &&
          typeof item.unit === 'string' &&
          typeof item.checked === 'boolean' &&
          ['missing', 'check'].includes(item.status as string) &&
          (item.quantity === null ||
            (typeof item.quantity === 'number' &&
              Number.isFinite(item.quantity) &&
              item.quantity >= 0)) &&
          isOptionalText(item.note) &&
          isOptionalText(item.addedBatchId),
      ))
  )
    return false;
  if (
    value.chatHistory !== undefined &&
    (!Array.isArray(value.chatHistory) ||
      !value.chatHistory.every(
        (item) =>
          isRecord(item) &&
          isNonemptyText(item.id) &&
          ['user', 'assistant'].includes(item.role as string) &&
          isNonemptyText(item.text) &&
          (item.recipe === undefined || isRecipe(item.recipe)) &&
          isOptionalAmount(item.photos) &&
          isOptionalText(item.at) &&
          (item.direct === undefined || item.direct === true) &&
          (item.undone === undefined || item.undone === true),
      ))
  )
    return false;
  if (value.countedThrough !== undefined && typeof value.countedThrough !== 'string') return false;
  if (
    value.shopFor !== undefined &&
    (!Array.isArray(value.shopFor) ||
      !value.shopFor.every(
        (item) => isRecord(item) && isRecipe(item.recipe) && isOptionalAmount(item.servings),
      ))
  )
    return false;
  if (value.cooking !== undefined && !isCookingSession(value.cooking)) return false;
  if (value.lastCook !== undefined && !isCookingReceipt(value.lastCook)) return false;
  if (value.nutritionTargets !== undefined && !isNutritionTargets(value.nutritionTargets))
    return false;
  if (value.assistantSession !== undefined && !isAssistantSession(value.assistantSession))
    return false;
  if (value.bodyScans !== undefined && !isBodyScanCollection(value.bodyScans)) return false;
  if (
    value.recipeNutrition !== undefined &&
    (!Array.isArray(value.recipeNutrition) ||
      value.recipeNutrition.length > 1000 ||
      !value.recipeNutrition.every(
        (item) =>
          isRecord(item) &&
          isNonemptyText(item.recipeId) &&
          isRecipeNutritionMapping({ recipeKey: item.recipeKey, ingredients: item.ingredients }),
      ) ||
      new Set(value.recipeNutrition.map((item) => item.recipeId)).size !==
        value.recipeNutrition.length)
  )
    return false;
  return true;
}
