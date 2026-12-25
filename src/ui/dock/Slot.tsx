import { useLayoutEffect, useRef } from 'react';
import { move, timeOf } from '../motion';
import { PANEL_NAME, PanelId } from './model';

// Each panel is drawn once, into an element of its own (Panels.tsx), and that element is what moves
// between the places. So a panel is never made anew: what is typed in it and what it has loaded stay.
// A browser forgets how far something was scrolled when it is moved, so that is noted and put back.

const hosts = new Map<PanelId, HTMLElement>();
const scrolled = new WeakMap<Element, { top: number; left: number }>();

export function hostOf(id: PanelId): HTMLElement {
  let h = hosts.get(id);
  if (!h) {
    h = document.createElement('div');
    h.className = `${id === 'explorer' || id === 'properties' ? 'side-body' : 'dock-body'} p-${id}`;
    h.id = `panel-${id}`;
    h.addEventListener('scroll', (e) => { const el = e.target as Element; scrolled.set(el, { top: el.scrollTop, left: el.scrollLeft }); }, true);
    hosts.set(id, h);
  }
  return h;
}

function scrollBack(h: HTMLElement) {
  for (const el of [h, ...h.querySelectorAll('*')]) {
    const at = scrolled.get(el);
    if (at && el.scrollTop !== at.top) el.scrollTop = at.top;
    if (at && el.scrollLeft !== at.left) el.scrollLeft = at.left;
  }
}

/** Where the panels of a group show; the one in front is visible. `slim` = in a side panel or window. */
export function Slot({ tabs, on, slim, tabbed }: { tabs: PanelId[]; on: PanelId | null; slim?: boolean; tabbed?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const key = tabs.join();
  useLayoutEffect(() => {
    const mine = tabs.map(hostOf);
    for (const c of [...box.current!.children]) if (!mine.includes(c as HTMLElement)) c.remove();
    tabs.forEach((id, i) => {
      const h = mine[i];
      const moved = h.parentNode !== box.current;
      const was = h.hidden;
      if (moved) box.current!.append(h);
      h.hidden = id !== on;
      h.classList.toggle('slim', !!slim);
      h.setAttribute('role', tabbed ? 'tabpanel' : 'group');
      h.setAttribute('aria-label', PANEL_NAME[id]);
      if (id === on && (moved || was)) scrollBack(h);
      if (id === on && was && !moved && timeOf('--t1')) move(h, { opacity: 0 }, { opacity: 1 }, timeOf('--t1'));
    });
  }, [key, on, slim, tabbed]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={box} className="slot" />;
}
