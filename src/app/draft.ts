import { useSyncExternalStore } from 'react';
import type { IncomingItem } from '../domain/foods';
import { STORAGE_LOCATIONS } from '../domain/types';

const DRAFT_KEY = 'mise.adding.v1';
const listeners = new Set<() => void>();
let draft: readonly IncomingItem[] = read();

/** Food waiting to be put away survives a reload, a phone call, or a folded screen. */
function read(): IncomingItem[] {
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

/** One list, whichever screen adds to it: typing, scanning, a photo, or the shopping list. */
export function changeDraft(change: (items: readonly IncomingItem[]) => IncomingItem[]): void {
  draft = change(draft);
  try {
    if (draft.length) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* Still works until the page closes. */
  }
  listeners.forEach((listener) => listener());
}

export function useDraft(): readonly IncomingItem[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => draft,
  );
}
