import { useEffect, useRef } from 'react';

/** A window over the app: Esc or a click outside closes it, and Tab stays inside. */
export function Modal({ label, className = '', onClose, children }: { label: string; className?: string; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  /** Read before a field inside takes the focus. */
  const opener = useRef(document.activeElement as HTMLElement | null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = opener.current;
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('.imp-bg')) return; // the import window is on top
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        close.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const all = [...box.current!.querySelectorAll<HTMLElement>('button, input, select, a[href]')].filter((el) => !el.hasAttribute('disabled') && !el.hidden);
      if (!all.length) return;
      const on = document.activeElement;
      const inside = box.current!.contains(on) && on !== box.current;
      if (e.shiftKey && (!inside || on === all[0])) { e.preventDefault(); all[all.length - 1].focus(); }
      else if (!e.shiftKey && (!box.current!.contains(on) || on === all[all.length - 1])) { e.preventDefault(); all[0].focus(); }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      before?.focus?.();
    };
  }, []);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className={`modal panel ${className}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>{children}</div>
    </div>
  );
}
