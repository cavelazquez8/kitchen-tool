import { useEffect, useRef, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { back } from '../app/router';

/** The heading of a screen that was opened from another one. */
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
          <ChevronLeft size={26} />
        </button>
      )}
      <h1>{title}</h1>
      {children && <div className="page-actions">{children}</div>}
    </header>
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
  return (
    <a className="row" href={href}>
      <span className="row-main">
        <span className="row-title">{title}</span>
        {note && <span className={`row-note ${noteTone ?? ''}`}>{note}</span>}
      </span>
      {value && <span className="row-value">{value}</span>}
      <ChevronRight size={18} className="row-arrow" aria-hidden="true" />
    </a>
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
