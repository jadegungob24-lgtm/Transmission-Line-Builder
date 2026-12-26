import type { Map as MLMap, MapMouseEvent } from 'maplibre-gl';
import { create } from 'zustand';
import { useStore } from '../core/store';
import type { SceneLayer } from './sceneLayer';

// The live marker on the map that follows the cursor along the plan and profile: a
// bead at the height of the lowest conductor, a stem down to the ground below it, and
// the chainage and clearance there. Off screen, the label waits at the edge of the map.
// The other way round, the pointer over that line on the map is handed to the profile.

export interface Probe {
  /** Structures at the ends of the span, in profile order. */
  from: string;
  to: string;
  /** Fraction of the way from `from` to `to`. */
  t: number;
  label: string;
  clearance: string;
  below: boolean;
  /** No hot value: what is said about the clearance is not a verdict. */
  unsure?: boolean;
}

const EDGE = 14;

// ------------------------------------------------------------------ from the map to the profile

type At = { from: string; to: string; t: number };
interface Px { x: number; y: number }
/** The place on the open line the pointer is over on the map; null = not over it. */
export const useMapStation = create<{ at: At | null }>()(() => ({ at: null }));
const put = (at: At | null) => { if (at || useMapStation.getState().at) useMapStation.setState({ at }); };

let line: { id: string; lng: number; lat: number }[] = [];
let forget: (() => void) | null = null;
/** The structures of the line in the profile, in order; none while the profile can not be seen. */
export function setProbeLine(l: typeof line) {
  line = l;
  forget?.();
  if (!l.length) put(null);
}

/** The pointer has to be this near to the line (px). */
const NEAR = 14;
/** The wires can be drawn this far from the ground below them (px), so spans up to there are looked at closely. */
const REACH = 170;
const STEPS = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];

/** The nearest place on a path to a point, and how far that is (px). `t` is read between the corners. */
export function nearestOnPath(p: Px, path: (Px & { t: number })[]): { d: number; t: number } {
  let best = { d: Infinity, t: 0 };
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const l2 = dx * dx + dy * dy;
    const f = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    const d = Math.hypot(a.x + dx * f - p.x, a.y + dy * f - p.y);
    if (d < best.d) best = { d, t: a.t + (b.t - a.t) * f };
  }
  return best;
}

function attachMapStation(map: MLMap, layer: SceneLayer): () => void {
  let raf = 0;
  let over: Px | null = null;
  /** The structures on screen, until the camera or the line moves. */
  let feet: Px[] | null = null;
  const clear = () => { feet = null; };
  const find = (p: Px): At | null => {
    const s = useStore.getState();
    if (line.length < 2 || s.tool !== 'select' || s.movingId || map.isMoving()) return null;
    feet ??= line.map((q) => map.project([q.lng, q.lat]));
    const close: { i: number; d: number; t: number }[] = [];
    for (let i = 1; i < feet.length; i++) {
      const n = nearestOnPath(p, [{ ...feet[i - 1], t: 0 }, { ...feet[i], t: 1 }]);
      if (n.d < REACH) close.push({ i, ...n });
    }
    let best: (At & { d: number }) | null = null;
    for (const c of close.sort((a, b) => a.d - b.d).slice(0, 5)) {
      const [from, to] = [line[c.i - 1].id, line[c.i].id];
      // at the wires as well as on the ground below them; what lies behind the camera has no place
      const drawn = STEPS.flatMap((t) => { const q = layer.probeAt(from, to, t); return q ? [{ t, ...q }] : []; });
      const ways = [drawn.map((q) => ({ ...q.top, t: q.t })), drawn.map((q) => ({ ...q.foot, t: q.t }))];
      for (const n of drawn.length > 1 ? ways.map((w) => nearestOnPath(p, w)) : map.getPitch() < 5 ? [c] : []) if (n.d <= NEAR && (!best || n.d < best.d)) best = { from, to, t: n.t, d: n.d };
    }
    return best && { from: best.from, to: best.to, t: best.t };
  };
  const look = () => { raf = 0; put(over && find(over)); };
  const move = (e: MapMouseEvent) => {
    if (!line.length) return;
    over = e.point;
    raf ||= requestAnimationFrame(look);
  };
  const out = () => { over = null; put(null); };
  forget = clear;
  map.on('mousemove', move);
  map.on('mouseout', out);
  map.on('move', clear);
  map.on('resize', clear);
  return () => {
    cancelAnimationFrame(raf);
    map.off('mousemove', move);
    map.off('mouseout', out);
    map.off('move', clear);
    map.off('resize', clear);
    if (forget === clear) forget = null;
  };
}

// ------------------------------------------------------------------ from the profile to the map

let probe: Probe | null = null;
let redraw: (() => void) | null = null;

export function setProbe(p: Probe | null) {
  if (p === probe) return;
  probe = p;
  redraw?.();
}

export function attachProfileProbe(map: MLMap, layer: SceneLayer): () => void {
  const box = document.createElement('div');
  box.className = 'probe';
  box.hidden = true;
  const add = (cls: string) => {
    const el = document.createElement('div');
    el.className = cls;
    box.appendChild(el);
    return el;
  };
  const stem = add('probe-stem');
  const foot = add('probe-foot');
  const bead = add('probe-bead');
  const tag = add('probe-tag');
  const title = document.createElement('b');
  const clear = document.createElement('span');
  tag.append(title, clear);
  map.getContainer().appendChild(box);

  const at = (el: HTMLElement, x: number, y: number, rest = '') => {
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) ${rest}`;
  };

  const update = () => {
    const p = probe && layer.probeAt(probe.from, probe.to, probe.t);
    box.hidden = !p;
    if (!p || !probe) return;
    const c = map.getCanvas();
    const W = c.clientWidth;
    const H = c.clientHeight;
    const off = p.top.x < 0 || p.top.y < 0 || p.top.x > W || p.top.y > H;
    stem.hidden = foot.hidden = bead.hidden = off;
    if (!off) {
      const dx = p.foot.x - p.top.x;
      const dy = p.foot.y - p.top.y;
      stem.style.height = `${Math.hypot(dx, dy).toFixed(1)}px`;
      at(stem, p.top.x, p.top.y, `rotate(${Math.atan2(-dx, dy).toFixed(4)}rad)`);
      at(foot, p.foot.x, p.foot.y);
      at(bead, p.top.x, p.top.y);
    }
    title.textContent = probe.label;
    clear.textContent = off ? 'Off screen: click the profile to go there' : probe.clearance;
    clear.className = off ? '' : probe.below ? 'bad' : probe.unsure ? '' : 'ok';
    // beside the bead, on whichever side has room, and always inside the map
    const w = tag.offsetWidth;
    const h = tag.offsetHeight;
    const x = p.top.x + EDGE + w > W - EDGE ? p.top.x - EDGE - w : p.top.x + EDGE;
    at(tag, Math.max(EDGE, Math.min(W - w - EDGE, x)), Math.max(EDGE, Math.min(H - h - EDGE, p.top.y - h / 2)));
  };

  redraw = update;
  map.on('render', update);
  const detach = attachMapStation(map, layer);
  return () => {
    detach();
    map.off('render', update);
    if (redraw === update) redraw = null;
    box.remove();
  };
}
