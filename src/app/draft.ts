import type { IncomingItem } from '../domain/foods';
import { STORAGE_LOCATIONS } from '../domain/types';

const DRAFT_KEY = 'mise.adding.v1';

/** Food waiting to be put away survives a reload, a phone call, or a folded screen. */
export function readDraft(): IncomingItem[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '[]');
    return Array.isArray(saved)
      ? saved.filter(
          (item) =>
            typeof item?.id === 'string' &&
            ['name', 'quantity', 'unit', 'expiresOn'].every(
              (key) => typeof item[key] === 'string',
            ) &&
            STORAGE_LOCATIONS.includes(item.location),
        )
      : [];
  } catch {
    return [];
  }
}
/** Food entered but not put away yet. */
export function waitingFoods(): number {
  return readDraft().length;
}
export function writeDraft(items: readonly IncomingItem[]): void {
  try {
    if (items.length) localStorage.setItem(DRAFT_KEY, JSON.stringify(items));
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* Still works until the page closes. */
  }
}
