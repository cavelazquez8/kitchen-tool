import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/**
 * Room for the chat and the kitchen side by side: an unfolded phone, a tablet, a desktop.
 * A half-folded phone standing on the counter counts too, with one above the other. Where a
 * browser can't report the fold, that part of the question is simply never true.
 */
const WIDE = '(min-width: 640px), (vertical-viewport-segments: 2)';

const query = () => window.matchMedia?.(WIDE);

export function useWide(): boolean {
  return useSyncExternalStore(
    (listener) => {
      const media = query();
      media?.addEventListener('change', listener);
      return () => media?.removeEventListener('change', listener);
    },
    () => query()?.matches ?? false,
  );
}

/** True for a moment after the screen opens up or closes, for the animation. */
export function useFolding(wide: boolean): 'opening' | 'closing' | undefined {
  const [folding, setFolding] = useState<'opening' | 'closing'>();
  const before = useRef(wide);
  useEffect(() => {
    if (before.current === wide) return;
    before.current = wide;
    setFolding(wide ? 'opening' : 'closing');
    const timer = setTimeout(() => setFolding(undefined), 900);
    return () => clearTimeout(timer);
  }, [wide]);
  return folding;
}
