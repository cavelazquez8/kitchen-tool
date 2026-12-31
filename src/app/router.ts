import { useSyncExternalStore } from 'react';

/** Every screen has an address, so Back works and a reload keeps your place. */
export interface Route {
  page: string;
  id: string;
  part: string;
}

let current: Route = read();
/** How many of Mise's own screens are behind this one, kept with each history entry. */
let depth = depthHere() ?? 0;
window.history.replaceState({ mise: depth }, '');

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
  return { page: page || 'kitchen', id, part };
}

export function path(...pieces: string[]): string {
  return `#/${pieces.map(encodeURIComponent).join('/')}`;
}

export function go(...pieces: string[]): void {
  window.location.hash = path(...pieces);
}

/** Go somewhere without leaving the current screen in the history. */
export function replace(...pieces: string[]): void {
  window.history.replaceState(window.history.state, '', path(...pieces));
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** Back to the previous screen, or to `parent` when the app was opened right here. */
export function back(...parent: string[]): void {
  if (depth > 0) window.history.back();
  else replace(...parent);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, () => current);
}

function subscribe(listener: () => void) {
  const change = () => {
    const known = depthHere();
    if (known === null) {
      depth += 1;
      window.history.replaceState({ mise: depth }, '');
    } else depth = known;
    const next = read();
    if (next.page === current.page && next.id === current.id && next.part === current.part) return;
    current = next;
    listener();
  };
  window.addEventListener('hashchange', change);
  return () => window.removeEventListener('hashchange', change);
}
