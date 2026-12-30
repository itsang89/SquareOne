import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Open dialogs, oldest first. Only the last (top) one handles keys, e.g. search opened over a form. */
const openTraps: symbol[] = [];

export interface UseFocusTrapOptions {
  /** When to focus the first focusable element on open.
   *  'immediate' (default) focuses inside the same effect tick — matches behavior
   *  of dialogs that mount synchronously (e.g. NeoModal).
   *  'raf' defers focus to the next animation frame — useful when the dialog
   *  enters via AnimatePresence and its focusable children settle a frame later
   *  (e.g. GlobalSearch).
   */
  initialFocusDelay?: 'immediate' | 'raf';
}

/**
 * Trap keyboard focus inside `dialogRef` while `open` is true.
 * - Focuses the first text field (else first focusable) on open (per `initialFocusDelay`).
 * - Wraps Tab / Shift+Tab around the first/last focusables.
 * - Closes on Escape (only the top dialog when several are open).
 * - Restores focus to whatever had it before opening on close.
 */
export function useFocusTrap(
  dialogRef: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
  { initialFocusDelay = 'immediate' }: UseFocusTrapOptions = {},
): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  // Callers pass inline arrows; a ref keeps the effect from re-running (and stealing focus) on every render.
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });

  useEffect(() => {
    if (!open) return;

    previousFocusRef.current = document.activeElement as HTMLElement;
    const dialog = dialogRef.current;
    if (dialog) {
      // Prefer the first text field so the user can type straight away; else the first focusable.
      const first = dialog.querySelector<HTMLElement>('input:not([disabled]),textarea:not([disabled])')
        ?? dialog.querySelector<HTMLElement>(FOCUSABLE);
      if (initialFocusDelay === 'raf') {
        requestAnimationFrame(() => first?.focus());
      } else {
        first?.focus();
      }
    }

    const trap = Symbol();
    openTraps.push(trap);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (openTraps[openTraps.length - 1] !== trap) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !dialog) return;

      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      openTraps.splice(openTraps.indexOf(trap), 1);
      previousFocusRef.current?.focus();
    };
  }, [open, dialogRef, initialFocusDelay]);
}
