import { useLayoutEffect, useState } from 'react';
import { type Layout, useLayout } from '../layout';
import { move, timeOf } from '../motion';

// The drawing and what stands on it when a panel opens, folds or moves. The layout itself changes at
// once, and only once: the map is not laid out again at every step. What the user sees glides from
// where it was to its new place, with transforms only, which cost the map nothing.
// Meanwhile the map is drawn as large as its old and new place together, so no empty strip shows
// beside a panel that is still on its way. The place in the middle of the map stays the same place.

/** What makes the workspace change shape. Dragging an edge is followed directly instead. */
const shape = (s: Layout) => (['left', 'right', 'top', 'bottom'] as const).map((p) => `${s.places[p].open && s.places[p].tabs.length > 0}${s.places[p].tabs.length > 0}`).join() + s.max + s.preset;

/** Everything that keeps its size but may stand elsewhere afterwards. */
const RIDERS = '.vtabs-list, .vtabs-max, .vtabs-with, .stage > .navw, .stage .maplibregl-ctrl-bottom-left, .stage .maplibregl-ctrl-bottom-right, .centre > .dock.full, .centre > .dock:not(.full)';

let before: { covered: boolean; map: DOMRect; riders: Map<Element, DOMRect> } | null = null;
let gliding: (() => void) | null = null;
/** Panels sliding away. */
const leaving = new Map<Element, Animation>();

useLayout.subscribe((s, p) => {
  if (before || s.narrow || p.narrow || shape(s) === shape(p)) return;
  const map = document.querySelector('.stage > .map');
  if (!map || !timeOf('--t3')) return;
  before = { covered: !!map.closest('.covered'), map: map.getBoundingClientRect(), riders: new Map([...document.querySelectorAll(RIDERS)].map((el) => [el, el.getBoundingClientRect()])) };
});

const mid = (r: { left: number; top: number; width: number; height: number }) => [r.left + r.width / 2, r.top + r.height / 2];
const shift = (x: number, y: number): Keyframe => ({ transform: `translate(${x}px, ${y}px)` });

/** A folded panel is in its place, or called back: its slide is over. */
export function letGo(el: Element | null) {
  if (!el) return;
  leaving.get(el)?.cancel();
  leaving.delete(el);
}

/** Runs after every change of shape, when the new layout stands. */
export function useGlide() {
  const key = useLayout(shape);
  useLayoutEffect(() => {
    const was = before;
    before = null;
    gliding?.();
    for (const el of [...leaving.keys()]) if (!el.isConnected) letGo(el);
    const map = document.querySelector<HTMLElement>('.stage > .map');
    const stage = map?.parentElement;
    const work = document.querySelector<HTMLElement>('.work');
    if (!was || !map || !stage || !work) return;
    // the map comes back from under another view: the new layout is simply there when it shows
    if (was.covered && !useLayout.getState().full) return;
    const max = useLayout.getState().max;
    // a panel on its way out gives up its room at once, and slides over what comes in its place
    const going = [...work.querySelectorAll<HTMLElement>('.centre > .dock.going')].map((el) => {
      const tabs = el.querySelector<HTMLElement>('.dock-tabs');
      const gone = el.offsetHeight - (max || !tabs || el.dataset.whole ? 0 : tabs.offsetHeight + el.offsetHeight - el.clientHeight);
      el.style.setProperty('--gone', `${gone}px`);
      return { el, gone };
    });
    const ms = timeOf('--t3');
    const runs: Animation[] = [];
    const [ox, oy] = mid(was.map);
    const to = stage.getBoundingClientRect();
    let [sx, sy, ex, ey] = [0, 0, 0, 0];
    if (!was.covered && (Math.abs(was.map.width - to.width) > 1 || Math.abs(was.map.height - to.height) > 1 || Math.abs(was.map.left - to.left) > 1 || Math.abs(was.map.top - to.top) > 1)) {
      // the old place counts as far as it could be seen
      const w = work.getBoundingClientRect();
      const l = Math.min(to.left, Math.max(w.left, was.map.left));
      const t = Math.min(to.top, Math.max(w.top, was.map.top));
      const r = Math.max(to.right, Math.min(w.right, was.map.right));
      const b = Math.max(to.bottom, Math.min(w.bottom, was.map.bottom));
      map.style.inset = `${t - to.top}px ${to.right - r}px ${to.bottom - b}px ${l - to.left}px`;
      const [ux, uy] = [(l + r) / 2, (t + b) / 2];
      const [nx, ny] = mid(to);
      [sx, sy, ex, ey] = [ox - ux, oy - uy, nx - ux, ny - uy];
      runs.push(move(map, shift(sx, sy), shift(ex, ey), ms, true));
    }
    work.classList.add('gliding');
    for (const [el, a] of was.riders) {
      if (!el.isConnected || el.classList.contains('going')) continue;
      const inMap = map.contains(el);
      const b = el.getBoundingClientRect(); // the map's corners were just carried off with it
      const corner = el.classList.contains('maplibregl-ctrl-bottom-right');
      if (inMap) {
        if (!runs.length) continue;
        // it is laid out against the enlarged map: bring it to the corner of the drawing, old and then new
        const box = { left: to.left + (parseFloat(map.style.left) || 0), right: to.right - (parseFloat(map.style.right) || 0), bottom: to.bottom - (parseFloat(map.style.bottom) || 0) };
        const x = corner ? to.right - box.right : to.left - box.left;
        const y = to.bottom - box.bottom;
        const [px, py] = [corner ? a.right - (b.right - sx + x) : a.left - (b.left - sx + x), a.bottom - (b.bottom - sy + y)];
        runs.push(move(el, shift(x + px - sx, y + py - sy), shift(x - ex, y - ey), ms, true));
        continue;
      }
      const dock = el.classList.contains('dock') && !el.classList.contains('full');
      // a panel below the map moves by its upper edge, one above it by its lower edge
      const dy = dock ? (el.classList.contains('top-dock') ? a.bottom - b.bottom : a.top - b.top) : a.top - b.top;
      const dx = el.classList.contains('navw') ? a.right - b.right : a.left - b.left;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) runs.push(move(el, shift(dx, el.matches('.vtabs > *') ? 0 : dy), shift(0, 0), ms));
    }
    const side = (el: Element) => (el.classList.contains('top-dock') ? -1 : 1);
    // held at the end: it is taken away a moment later (useLeaving)
    for (const { el, gone } of going) leaving.set(el, move(el, shift(0, 0), shift(0, gone * side(el)), ms, true));
    // back after the drawing had everything to itself
    for (const el of work.querySelectorAll<HTMLElement>('.centre > .dock:not(.full, .going)')) if (!was.riders.has(el)) runs.push(move(el, shift(0, el.offsetHeight * side(el)), shift(0, 0), ms));
    const end = () => {
      if (gliding !== end) return;
      gliding = null;
      runs.forEach((a) => a.cancel());
      map.style.inset = '';
      work.classList.remove('gliding');
    };
    gliding = end;
    if (!runs.length && !going.length) return end();
    void Promise.all([...runs, ...going.map(({ el }) => leaving.get(el)!)].map((a) => a.finished)).then(end, () => {});
    window.setTimeout(end, ms * 2 + 400);
  }, [key]);
}

/** Whether something still shows, and whether it is on its way out: it stays drawn while it slides away. */
export function useLeaving(open: boolean): [boolean, boolean] {
  const [there, setThere] = useState(open);
  useLayoutEffect(() => {
    if (open === there) return;
    const ms = timeOf('--t3');
    if (open || !ms || useLayout.getState().narrow) return setThere(open);
    const t = window.setTimeout(() => setThere(false), ms + 20);
    return () => window.clearTimeout(t);
  }, [open, there]);
  return [open || there, !open && there];
}
