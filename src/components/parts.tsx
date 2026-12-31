import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { buzz, calm, useLitWhenChanged, useSlide } from '../app/motion';
import { back } from '../app/router';

/** Nine bowls, everything in its place. They stir while something is being worked out. */
export function Mark({ busy = false }: { busy?: boolean }) {
  return (
    <span className="mark" data-busy={busy || undefined} aria-hidden="true">
      {Array.from({ length: 9 }, (_, index) => (
        <i key={index} />
      ))}
    </span>
  );
}

export function PageHeader({
  title,
  parent,
  children,
}: {
  title: string;
  /** Where Back goes when there is nothing to go back to. */
  parent?: string[];
  children?: ReactNode;
}) {
  return (
    <header className="page-header">
      {parent && (
        <button className="icon-button" aria-label="Back" onClick={() => back(...parent)}>
          <ArrowLeft size={20} />
        </button>
      )}
      <h1>{title}</h1>
      {children && <div className="page-actions">{children}</div>}
    </header>
  );
}

/** A few choices, one of them lit. */
export function Segments({ label, children }: { label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useSlide(box);
  return (
    <div ref={box} className="segments" role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** A section name with a rule running to its count, like a listing in a terminal. */
export function Heading({ children, count }: { children: string; count?: number }) {
  return (
    <h2>
      {children}
      {count !== undefined && <small aria-hidden="true">{count}</small>}
    </h2>
  );
}

export function Row({
  href,
  title,
  note,
  noteTone,
  value,
}: {
  href: string;
  title: string;
  note?: string;
  noteTone?: 'warn';
  value?: string;
}) {
  const lit = useLitWhenChanged<HTMLSpanElement>(value ?? '');
  return (
    <a className="row" href={href} draggable={false}>
      <span className="row-main">
        <span className="row-title">{title}</span>
        {note && <span className={`row-note ${noteTone ?? ''}`}>{note}</span>}
      </span>
      {value && (
        <>
          <span className="leader" aria-hidden="true" />
          <span className="row-value" ref={lit}>
            {value}
          </span>
        </>
      )}
    </a>
  );
}

const COMMIT = 88;

/** Swipe a row to act on it. The same actions are on the food's own page, and in the chat. */
export function Swipe({
  id,
  left,
  right,
  children,
}: {
  id: string;
  /** Swiped to the left, and to the right. */
  left: { label: string; act: () => void };
  right: { label: string; act: () => void };
  children: ReactNode;
}) {
  const face = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; dragging: boolean; by: number } | null>(null);
  const swiped = useRef(false);
  const move = (event: PointerEvent) => {
    const from = start.current;
    if (!from) return;
    const x = event.clientX - from.x;
    const y = event.clientY - from.y;
    if (!from.dragging) {
      if (Math.abs(x) < 10 && Math.abs(y) < 10) return;
      // Mostly downward: that's a scroll, and none of our business.
      if (Math.abs(y) >= Math.abs(x)) {
        start.current = null;
        return;
      }
      from.dragging = true;
      face.current!.setPointerCapture(event.pointerId);
    }
    const crossed = Math.abs(from.by) < COMMIT && Math.abs(x) >= COMMIT;
    from.by = x;
    if (crossed) buzz();
    // Past the point of no return the row resists, so letting go feels deliberate.
    const shown =
      Math.sign(x) * (Math.min(Math.abs(x), COMMIT) + Math.max(0, Math.abs(x) - COMMIT) / 4);
    face.current!.style.transform = `translateX(${shown}px)`;
    face.current!.parentElement!.dataset.swipe =
      Math.abs(x) < COMMIT ? 'pull' : x < 0 ? 'left' : 'right';
  };
  const end = (cancelled: boolean) => {
    const from = start.current;
    start.current = null;
    const row = face.current;
    if (!from?.dragging || !row) return;
    swiped.current = true;
    setTimeout(() => (swiped.current = false));
    const at = row.style.transform;
    row.style.transform = '';
    delete row.parentElement!.dataset.swipe;
    if (!calm())
      row.animate?.([{ transform: at }, {}], {
        duration: 320,
        easing: 'cubic-bezier(0.2, 0.9, 0.2, 1)',
      });
    if (cancelled || Math.abs(from.by) < COMMIT) return;
    (from.by < 0 ? left : right).act();
  };
  return (
    <div className="swipe" data-flip={id}>
      <span className="swipe-hint" aria-hidden="true">
        <span>{right.label}</span>
        <span>{left.label}</span>
      </span>
      <div
        ref={face}
        className="swipe-face"
        onPointerDown={(event) => {
          if (event.pointerType === 'mouse' || !event.isPrimary) return;
          start.current = { x: event.clientX, y: event.clientY, dragging: false, by: 0 };
        }}
        onPointerMove={move}
        onPointerUp={() => end(false)}
        onPointerCancel={() => end(true)}
        onClickCapture={(event) => {
          if (swiped.current) event.preventDefault();
        }}
      >
        {children}
      </div>
    </div>
  );
}

/** For the few actions that cannot be undone. */
export function Confirm({
  title,
  text,
  action,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  text: string;
  action: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal?.();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="confirm-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <h2 id="confirm-title">{title}</h2>
      <p>{text}</p>
      <div className="buttons">
        <button className="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button className="button danger" disabled={busy} onClick={onConfirm}>
          {action}
        </button>
      </div>
    </dialog>
  );
}
