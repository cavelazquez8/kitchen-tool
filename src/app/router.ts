import { useSyncExternalStore } from 'react';
import { transition } from './motion';

/** Every screen has an address, so Back works and a reload keeps your place. */
export interface Route {
  page: string;
  id: string;
  part: string;
}

/** Where the app is heading. `current` follows once the old screen has been let go. */
let target: Route = read();
let current = target;
/** How many of Mise's own screens are behind this one, kept with each history entry. */
let depth = depthHere() ?? 0;
let backwards = false;
window.history.replaceState({ mise: depth }, '');
const listeners = new Set<() => void>();
window.addEventListener('hashchange', changed);

function depthHere(): number | null {
  const state: unknown = window.history.state;
  const saved = state && typeof state === 'object' && 'mise' in state ? state.mise : null;
  return typeof saved === 'number' ? saved : null;
}

function read(): Route {
  const [page = '', id = '', part = ''] = window.location.hash
    .replace(/^#\/?/, '')
    .split('/')
    .map((piece) => {
      try {
        return decodeURIComponent(piece);
      } catch {
        return '';
      }
    });
  // “Cook” was a tab of its own before the chat became the home of everything.
  return { page: !page || page === 'cook' ? 'chat' : page, id, part };
}

export function path(...pieces: string[]): string {
  return `#/${pieces.map(encodeURIComponent).join('/')}`;
}

/** The address of a route, for telling screens apart. */
export function addressOf({ page, id, part }: Route): string {
  return path(...[page, id, part].filter(Boolean));
}

/** The new history entry is marked at once, so a quick Back always knows where it is. */
export function go(...pieces: string[]): void {
  const to = path(...pieces);
  if (to === window.location.hash) return;
  window.history.pushState({ mise: depth + 1 }, '', to);
  changed();
}

/** Go somewhere without leaving the current screen in the history. */
export function replace(...pieces: string[]): void {
  window.history.replaceState({ mise: depth }, '', path(...pieces));
  changed();
}

/** Back to the previous screen, or to `parent` when the app was opened right here. */
export function back(...parent: string[]): void {
  if (depth > 0) window.history.back();
  else replace(...parent);
}

/** Whether the last move went back, to a screen that was already scrolled somewhere. */
export function wentBack(): boolean {
  return backwards;
}

export function useRoute(): Route {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

function changed(): void {
  const known = depthHere();
  const before = depth;
  if (known === null) {
    depth += 1;
    window.history.replaceState({ mise: depth }, '');
  } else depth = known;
  const next = read();
  const from = addressOf(target);
  if (addressOf(next) === from) return;
  target = next;
  backwards = depth < before;
  transition(
    () => {
      current = target;
      listeners.forEach((listener) => listener());
    },
    { from, to: addressOf(next), backwards },
  );
}
