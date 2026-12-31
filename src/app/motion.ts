import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';

/** Everything still works, and nothing slides, for people who asked their device for that. */
export function calm(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
}

export function buzz(): void {
  navigator.vibrate?.(12);
}

const TABS = ['chat', 'kitchen', 'shop', 'recipes', 'settings'];
const tabOf = (address: string) => TABS.indexOf(address.replace(/^#\//, ''));

/**
 * Change screens as one movement. A tapped row's name travels to the heading of the screen
 * it opens, and back again. Without browser support the screen just changes.
 */
export function transition(
  change: () => void,
  { from, to, backwards }: { from: string; to: string; backwards: boolean },
): void {
  if (!document.startViewTransition || calm() || document.visibilityState !== 'visible') {
    change();
    return;
  }
  const row = (address: string) =>
    [...document.querySelectorAll<HTMLElement>('.pane a.row')]
      .find((link) => link.getAttribute('href') === address)
      ?.querySelector<HTMLElement>('.row-title');
  const heading = () => document.querySelector<HTMLElement>('.pane h1');
  const a = tabOf(from);
  const b = tabOf(to);
  document.documentElement.dataset.go =
    a >= 0 && b >= 0 ? (b > a ? 'right' : 'left') : backwards || b >= 0 ? 'back' : 'in';
  const old = backwards ? heading() : row(to);
  if (old) old.style.viewTransitionName = 'title';
  let fresh: HTMLElement | null | undefined;
  const moving = document.startViewTransition(() => {
    flushSync(change);
    if (!old) return;
    old.style.viewTransitionName = '';
    fresh = backwards ? row(from) : heading();
    if (fresh) fresh.style.viewTransitionName = 'title';
  });
  // A newer move cuts this one short, which is not an error.
  moving.ready.catch(() => {});
  void moving.finished.finally(() => {
    if (fresh) fresh.style.viewTransitionName = '';
  });
}

const GLIDE = 'cubic-bezier(0.2, 0.9, 0.2, 1)';

/** Rows marked `data-flip` glide to their new places instead of jumping there. */
export function useGlide(box: RefObject<HTMLElement | null>, when: unknown): void {
  const places = useRef<Map<string, number> | null>(null);
  useLayoutEffect(() => {
    const rows = [...(box.current?.querySelectorAll<HTMLElement>('[data-flip]') ?? [])];
    // Offsets, unlike rectangles, ignore a glide that is still under way.
    const next = new Map(rows.map((row) => [row.dataset.flip!, row.offsetTop]));
    const before = places.current;
    places.current = next;
    if (!before || calm()) return;
    for (const row of rows) {
      const was = before.get(row.dataset.flip!);
      const moved = was === undefined ? 0 : was - row.offsetTop;
      if (was === undefined)
        row.animate?.([{ opacity: 0, transform: 'translateY(-10px)' }, {}], {
          duration: 380,
          easing: GLIDE,
        });
      else if (moved)
        row.animate?.([{ transform: `translateY(${moved}px)` }, {}], {
          duration: 420,
          easing: GLIDE,
        });
    }
  }, [box, when]);
}

/** Light up a value for a moment when it changes, wherever the change came from. */
export function useLitWhenChanged<T extends HTMLElement>(value: string) {
  const element = useRef<T>(null);
  const last = useRef(value);
  useEffect(() => {
    if (last.current === value) return;
    last.current = value;
    if (!calm())
      element.current?.animate?.([{ background: '#fff', color: '#000' }, {}], {
        duration: 900,
        easing: 'ease-out',
      });
  }, [value]);
  return element;
}

/** The light behind the chosen item slides over from the one chosen before. */
export function useSlide(box: RefObject<HTMLElement | null>): void {
  const last = useRef<{ x: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const chosen = box.current?.querySelector<HTMLElement>(
      ':scope > :is([aria-current], [aria-pressed="true"])',
    );
    const before = last.current;
    last.current = chosen ? { x: chosen.offsetLeft, width: chosen.offsetWidth } : null;
    if (!chosen || !before || calm() || before.x === chosen.offsetLeft) return;
    chosen.animate?.(
      [
        {
          transformOrigin: 'left',
          transform: `translateX(${before.x - chosen.offsetLeft}px) scaleX(${before.width / (chosen.offsetWidth || 1)})`,
        },
        { transformOrigin: 'left', transform: 'none' },
      ],
      { duration: 360, easing: GLIDE, pseudoElement: '::before' },
    );
  });
}
