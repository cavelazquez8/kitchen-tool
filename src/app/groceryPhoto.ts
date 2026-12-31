import { useSyncExternalStore } from 'react';
import { readGroceries } from '../ai/groceries';
import { readAiAddress } from '../ai/localAi';
import { incomingItem } from '../domain/foods';
import { changeDraft } from './draft';
import { lastPlace } from './place';
import { kitchen } from './store';

interface Reading {
  busy: boolean;
  error: string;
  /** Exactly what was sent, for the user to read. */
  sent: string;
}
let reading: Reading = { busy: false, error: '', sent: '' };
const listeners = new Set<() => void>();

function publish(next: Partial<Reading>): void {
  reading = { ...reading, ...next };
  listeners.forEach((listener) => listener());
}

export function useGroceryPhoto(): Reading {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => reading,
  );
}

/** Reads a photo into the list waiting to be put away. It carries on if you look elsewhere. */
export async function putAwayFromPhoto(photo: Promise<string> | string): Promise<void> {
  if (reading.busy) return;
  const address = readAiAddress();
  if (!address) {
    publish({ error: 'Connect your AI in Settings to read food from a photo.' });
    return;
  }
  publish({ busy: true, error: '' });
  try {
    const { text, found } = await readGroceries(address, await photo, new AbortController().signal);
    publish({ sent: text, error: found.length ? '' : 'No food was found in that photo.' });
    changeDraft((items) => [
      ...items,
      ...found.map((item) => incomingItem(kitchen.read(), item, lastPlace())),
    ]);
  } catch (error) {
    publish({ error: error instanceof Error ? error.message : 'That photo couldn’t be read.' });
  } finally {
    publish({ busy: false });
  }
}
