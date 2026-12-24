import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { IconName } from './iconData';
import { Icon } from './Icons';

// The right-click menu, the same one everywhere. What it lists comes from objectMenu.ts (map,
// profile and schedule) or explorer/Menu.tsx. An action that cannot be used now says why.

export type MenuItem = {
  icon: IconName; label: string; key?: string; danger?: boolean;
  /** Why it cannot be used now. */
  off?: string;
  /** A setting that is on or off. */
  on?: boolean;
  run: () => void;
} | null;
export interface Spot { x: number; y: number }

interface Open { at: Spot; items: MenuItem[]; back: Element | null }
const useMenu = create<{ open: Open | null }>()(() => ({ open: null }));
/** Open the menu at a place on the screen. The keyboard goes back to where it was after. */
export const openMenu = (at: Spot, items: MenuItem[]) => useMenu.setState({ open: { at, items: tidyItems(items), back: document.activeElement } });

/** No line at the ends, or two in a row. */
export const tidyItems = (items: MenuItem[]) => {
  const out: MenuItem[] = [];
  for (const it of items) if (it || (out.length && out[out.length - 1])) out.push(it);
  while (out.length && !out[out.length - 1]) out.pop();
  return out;
};

export function MenuHost() {
  const open = useMenu((s) => s.open);
  if (!open) return null;
  return (
    <MenuBox
      key={`${open.at.x},${open.at.y}`} at={open.at} items={open.items}
      onClose={(refocus) => { useMenu.setState({ open: null }); if (refocus && open.back instanceof HTMLElement) open.back.focus({ preventScroll: true }); }}
    />
  );
}

export function MenuBox({ at, items, onClose }: { at: Spot; items: MenuItem[]; onClose: (refocus: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  useLayoutEffect(() => {
    // its full size: it is still growing as it opens
    const { offsetWidth: w, offsetHeight: h } = box.current!;
    setPos({ x: Math.max(4, Math.min(at.x, window.innerWidth - w - 4)), y: Math.max(4, Math.min(at.y, window.innerHeight - h - 4)) });
    box.current!.querySelector('button')?.focus();
  }, [at]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) close.current(false); };
    const gone = () => close.current(false);
    window.addEventListener('pointerdown', out, true);
    window.addEventListener('wheel', out, true);
    window.addEventListener('blur', gone);
    window.addEventListener('resize', gone);
    return () => {
      window.removeEventListener('pointerdown', out, true);
      window.removeEventListener('wheel', out, true);
      window.removeEventListener('blur', gone);
      window.removeEventListener('resize', gone);
    };
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    const all = [...box.current!.querySelectorAll('button')];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    const go = (j: number) => { e.preventDefault(); all[(j + all.length) % all.length].focus(); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); onClose(true); }
  };
  return (
    <div ref={box} className="xt-menu panel" role="menu" aria-label="Actions" style={{ left: pos.x, top: pos.y }} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) => (it ? (
        // one that is off stays reachable, so its reason can be read
        <button
          key={i} role={it.on == null ? 'menuitem' : 'menuitemcheckbox'} aria-checked={it.on} aria-disabled={!!it.off} title={it.off} tabIndex={-1} className={it.danger ? 'danger' : ''}
          onClick={() => { if (it.off) return; onClose(true); it.run(); }}
        >
          <Icon name={it.on ? 'check' : it.icon} /><span>{it.label}{it.off && <small>{it.off}</small>}</span>{it.key && <kbd>{it.key}</kbd>}
        </button>
      ) : <hr key={i} />))}
    </div>
  );
}
