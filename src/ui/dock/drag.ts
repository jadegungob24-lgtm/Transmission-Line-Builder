import { create } from 'zustand';
import { movePanels, placeFloat, SIDE_W, SIDE_WIDE, useLayout } from '../layout';
import { floatSize, SIDE_WORDS } from './menu';
import { isDockTab, isSide, PANEL_NAME, PanelId, Rect, Side, Spot } from './model';

// Dragging a panel by its tab or heading. While it is dragged, DragLayer.tsx shows where it would
// land: a place beside the drawing, the tabs of another group, or a window of its own. A floating
// window follows the pointer, and docks at the edge of the drawing or on another heading. Esc puts it back.

interface Target {
  to: Spot; index?: number; label: string;
  /** Where it lands, and the line between two tabs, on the screen. */
  box: Rect; line?: Rect;
}
interface Drag { ids: PanelId[]; at: { x: number; y: number }; window: boolean; target: Target | null }
export const useDrag = create<{ drag: Drag | null; said: string }>()(() => ({ drag: null, said: '' }));

/** How near the edge of the drawing the pointer must be to dock there (px): a dragged tab, a moved window. */
const BAND = 90;
const BAND_WINDOW = 26;
/** The same where panels are docked already: it joins them. */
const BAND_TAKEN = 40;

const rectOf = (el: Element): Rect => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
const inside = (r: Rect, x: number, y: number) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
const zOf = (el: Element) => Number((el as HTMLElement).style.zIndex) || 0;

function targetAt(x: number, y: number, ids: PanelId[], win: string | null): Target | null {
  const s = useLayout.getState();
  const groups = [...document.querySelectorAll('[data-group]')].filter((el) => el.getClientRects().length && (el as HTMLElement).dataset.group !== win).sort((a, b) => zOf(b) - zOf(a));
  for (const el of groups) {
    const box = rectOf(el);
    if (!inside(box, x, y)) continue;
    const id = (el as HTMLElement).dataset.group!;
    const to: Spot = isSide(id) ? id : { float: id };
    const g = isSide(id) ? s.places[id] : s.floats.find((f) => f.id === id);
    if (!g) return null;
    const head = el.querySelector('[data-head]');
    const over = head && inside(rectOf(head), x, y);
    const own = ids.every((q) => g.tabs.includes(q));
    if (own && (!over || ids.length === g.tabs.length)) return null;
    if (win && !over) break; // a window may lie over a panel without joining it
    const label = own ? 'Move the tab here' : isSide(id) ? `Add to the tabs ${SIDE_WORDS[id]}` : 'Add to the tabs of this window';
    if (!over) return { to, label, box };
    const tabs = [...el.querySelectorAll<HTMLElement>('[data-tab]')].map((t) => ({ r: rectOf(t), at: g.tabs.indexOf(t.dataset.tab as PanelId) }));
    const next = tabs.find((t) => x < t.r.x + t.r.w / 2);
    const last = tabs[tabs.length - 1];
    const r = next?.r ?? last?.r;
    return {
      to, label, box, index: next ? next.at : g.tabs.length,
      line: r && { x: (next ? r.x : r.x + r.w) - 1, y: r.y, w: 3, h: r.h },
    };
  }
  const centre = document.querySelector('.centre');
  const c = centre && rectOf(centre);
  if (!c) return null;
  if (inside(c, x, y)) {
    const there = (p: Side) => groups.find((el) => (el as HTMLElement).dataset.group === p);
    const band = (p: Side) => (win ? (there(p) ? 0 : BAND_WINDOW) : there(p) ? BAND_TAKEN : BAND);
    const far: [Side, number, number][] = [['left', x - c.x, c.w], ['right', c.x + c.w - x, c.w], ['top', y - c.y, c.h], ['bottom', c.y + c.h - y, c.h]];
    const near = far.filter(([p, d, room]) => d < Math.min(band(p), room * 0.22)).sort((a, b) => a[1] - b[1])[0]?.[0];
    const taken = near && there(near);
    // from the group that is there: nothing to do
    if (taken && ids.every((q) => s.places[near].tabs.includes(q))) return null;
    if (taken) return { to: near, label: `Add to the tabs ${SIDE_WORDS[near]}`, box: rectOf(taken) };
    if (near) {
      const least = ids.some(isDockTab) ? SIDE_WIDE : ids.includes('explorer') ? SIDE_W.left : 0;
      const w = Math.min(window.innerWidth * 0.36, near === 'left' ? Math.max(s.leftW ?? SIDE_W.left, least) : Math.max(s.rightW ?? SIDE_W.right, least));
      const h = Math.min(c.h * 0.6, near === 'top' ? s.topH : s.dockH);
      const box = near === 'left' ? { ...c, w } : near === 'right' ? { ...c, x: c.x + c.w - w, w } : near === 'top' ? { ...c, h } : { ...c, y: c.y + c.h - h, h };
      return { to: near, label: `Dock ${SIDE_WORDS[near]}`, box };
    }
  }
  if (win) return null;
  // a window of its own, inside the work area
  const work = rectOf(document.querySelector('.work')!);
  if (!inside(work, x, y)) return null;
  const size = floatSize(ids[0]);
  const w = Math.min(size.w, work.w);
  const h = Math.min(size.h, work.h);
  const fx = Math.max(0, Math.min(work.w - w, x - work.x - 60));
  const fy = Math.max(0, Math.min(work.h - h, y - work.y - 14));
  return { to: { x: Math.round(fx), y: Math.round(fy), w, h }, label: 'Float here', box: { x: work.x + fx, y: work.y + fy, w, h } };
}

/** Start on a tab or heading; `win` = the floating window that is moved as a whole. */
export function startDrag(e: React.PointerEvent, ids: PanelId[], win: string | null = null) {
  if (e.button !== 0 || useLayout.getState().narrow || useDrag.getState().drag) return;
  const { clientX: x0, clientY: y0, pointerId } = e;
  let on = false;
  let from: Rect | null = null;
  if (win) {
    const el = (e.currentTarget as Element).closest<HTMLElement>('[data-group]')!;
    from = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
  }
  const moveTo = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    if (!on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
    on = true;
    if (win && from) {
      const room = document.querySelector<HTMLElement>('.work')!;
      placeFloat(win, { x: Math.min(room.clientWidth - from.w, from.x + ev.clientX - x0), y: Math.min(room.clientHeight - from.h, from.y + ev.clientY - y0) });
    }
    useDrag.setState({ drag: { ids, at: { x: ev.clientX, y: ev.clientY }, window: !!win, target: targetAt(ev.clientX, ev.clientY, ids, win) } });
  };
  const end = () => {
    window.removeEventListener('pointermove', moveTo);
    window.removeEventListener('pointerup', drop);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', key, true);
    if (on) useDrag.setState({ drag: null });
  };
  const drop = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const target = useDrag.getState().drag?.target;
    end();
    if (!on || !target) return;
    movePanels(ids, target.to, target.index);
    useDrag.setState({ said: `${ids.map((id) => PANEL_NAME[id]).join(', ')}: ${target.label.toLowerCase().replace(' here', '')}` });
  };
  const cancel = () => { if (on && win && from) placeFloat(win, { x: from.x, y: from.y }); end(); };
  const key = (ev: KeyboardEvent) => { if (on && ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); cancel(); } };
  window.addEventListener('pointermove', moveTo);
  window.addEventListener('pointerup', drop);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', cancel);
  window.addEventListener('keydown', key, true);
}
