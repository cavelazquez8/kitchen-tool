import { useSyncExternalStore } from 'react';
import type { Kitchen } from '../ai/conversation';
import { getInventoryRepository, type InventoryReducer } from '../lib/repository';

const repository = getInventoryRepository();

/** The saved kitchen, for work that outlives a screen. */
export const kitchen: Kitchen = {
  read: () => repository.getSnapshot().state,
  update: (reducer) => repository.update(reducer),
};

export function useSnapshot() {
  return useSyncExternalStore(repository.subscribe, repository.getSnapshot);
}

export interface Toast {
  text: string;
  undo?: InventoryReducer;
}
let toast: Toast | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

export function showToast(next: Toast | null): void {
  toast = next;
  clearTimeout(timer);
  // Long enough to notice a mistake and reach for Undo.
  if (next) timer = setTimeout(() => showToast(null), next.undo ? 10_000 : 5_000);
  listeners.forEach((listener) => listener());
}

export function useToast(): Toast | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => toast,
  );
}

/** Save a change and say so. Resolves to whether it was saved. */
export async function act(
  reducer: InventoryReducer,
  done?: string,
  undo?: InventoryReducer,
): Promise<boolean> {
  try {
    await repository.update(reducer);
    if (done) showToast({ text: done, undo });
    return true;
  } catch (error) {
    showToast({ text: error instanceof Error ? error.message : 'Could not save. Try again.' });
    return false;
  }
}

/** For work that saves by itself. Resolves to whether it did, and says so when it didn't. */
export async function attempt(work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work();
    return true;
  } catch (error) {
    showToast({ text: error instanceof Error ? error.message : 'Could not save. Try again.' });
    return false;
  }
}
