import { VOLTAGES } from '../catalog/voltages';
import { CrsId, getActiveCrs, projectLL, projectSt, unprojectEN } from '../core/crs';
import type { LL } from '../core/geo';
import type { CorridorPart } from '../core/planning';
import type { Span, Structure } from '../core/types';
import { nearestOnSpan, SNAP_M } from './crossings';
import { Line, traceLines } from './lines';

// The corridor of a line with its own widths to the left and right, by stretch. A stretch is kept as
// two places on the line, so it stays where it is when structures move. All lengths and areas are
// planar, in the project's coordinate system. The right-of-way check does not read any of this.

export interface Pt { x: number; y: number }

/** A line with the station of each structure, as on its profile. */
export interface Track extends Line {
  /** The system all of the line is in. */
  crs: CrsId;
  pts: Pt[];
  x: number[];
  length: number;
}
/** A stretch as it lies on its line now, seen going from the first to the last structure. */
export interface Stretch { id: string; x0: number; x1: number; left: number; right: number; note?: string }
/** A stretch on one span, from its structure `a` (0 to 1) and seen going from `a` to `b`. */
export interface SpanWidths { t0: number; t1: number; left: number; right: number }
export interface CorridorMap {
  tracks: Track[];
  /** Stretches of each line, by its `first` span, in order of station. */
  on: Map<string, Stretch[]>;
  spans: Map<string, SpanWidths[]>;
  /** Stretches that are not on any line any more. */
  lost: string[];
}

/** Shorter than this (m) is nothing. */
const NIL = 1e-6;
/** A place read back from the map gives its station again to well within this (m). */
const MM = 0.001;
/** Sharper than this at a bend, the outer corner is cut off (as in core/row.ts). */
const MAX_MITER = 3;
const usual = (sp: Span) => VOLTAGES[sp.voltage].rowHalfWidthM;

let lastTracks: { st: unknown; sp: unknown; crs: CrsId; out: Track[] } | null = null;
export function trackLines(structures: Record<string, Structure>, spans: Record<string, Span>): Track[] {
  const active = getActiveCrs();
  if (lastTracks && lastTracks.st === structures && lastTracks.sp === spans && lastTracks.crs === active) return lastTracks.out;
  const out = traceLines(structures, spans).map((l): Track => {
    const crs = projectSt(structures[l.route[0]]).crs.id;
    const pts = l.route.map((id) => { const c = projectLL(structures[id].lng, structures[id].lat, crs); return { x: c.easting, y: c.northing }; });
    const x = [0];
    for (let i = 1; i < pts.length; i++) x.push(x[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    return { ...l, crs, pts, x, length: x[x.length - 1] };
  });
  lastTracks = { st: structures, sp: spans, crs: active, out };
  return out;
}

/** The place at a station of a line. */
export function placeAt(t: Track, structures: Record<string, Structure>, x: number): LL {
  let i = t.x.findIndex((q) => q >= x);
  if (i < 0) i = t.x.length - 1;
  const b = structures[t.route[i]];
  // exactly the structure where it is one, so both follow the same numbers
  if (i === 0 || t.x[i] - x < NIL) return { lng: b.lng, lat: b.lat };
  const a = structures[t.route[i - 1]];
  const f = (x - t.x[i - 1]) / (t.x[i] - t.x[i - 1]);
  return { lng: a.lng + (b.lng - a.lng) * f, lat: a.lat + (b.lat - a.lat) * f };
}

const isRing = (t: Track) => t.route[0] === t.route[t.route.length - 1];
/** Where the place inside a stretch is saved: halfway, or on a whole ring a quarter on, which tells its direction. */
export const midOf = (t: Track, x0: number, x1: number) => (isRing(t) && x1 - x0 > t.length - MM ? x0 + (x1 - x0) / 4 : (x0 + x1) / 2);

type Near = Map<Track, { d: number; x: number[] }>;
/** The part of a line a stretch covers, or null when it is lost. Two runs where it goes over the start of a ring; `back` = against the line. */
function lay(p: CorridorPart, near: (q: LL, only?: Track) => Near): { t: Track; runs: [number, number][]; back: boolean } | null {
  const A = near(p.a);
  const B = near(p.b);
  const both = [...A.keys()].filter((t) => B.has(t));
  if (!both.length) return null;
  const M = p.mid && near(p.mid);
  // the middle may have been moved far off, so for the lines in question it is looked for at any distance
  const mid = new Map(both.map((t) => [t, p.mid ? M!.get(t) ?? near(p.mid, t).get(t)! : { d: 0, x: [] }]));
  const far = (t: Track) => A.get(t)!.d + B.get(t)!.d + mid.get(t)!.d;
  const t = both.sort((q, r) => far(q) - far(r))[0];
  const pairs = A.get(t)!.x.flatMap((a) => B.get(t)!.x.map((b) => [a, b])).filter(([a, b]) => Math.abs(a - b) > MM);
  // stretches are saved in the direction of the line; a renumbered line may run the other way now
  const plain = (e: number[] | undefined) => e && { t, runs: [[Math.min(...e), Math.max(...e)]] as [number, number][], back: e[1] < e[0] };
  if (!p.mid) return plain(pairs.find(([a, b]) => b > a) ?? pairs[0]) ?? null;
  const { d, x: [m] } = mid.get(t)!;
  if (isRing(t)) {
    const a = A.get(t)!.x[0];
    const L = t.length;
    const on = (x: number) => (((x - a) % L) + L) % L;
    // all the way round: the place inside is a quarter on
    const whole = A.get(t)!.x.some((q) => B.get(t)!.x.some((r) => Math.abs(q - r) <= MM));
    const [len, at] = [whole ? L : on(B.get(t)!.x[0]), on(m)];
    const back = whole ? at > L / 2 : at > len;
    const [from, size] = back ? [whole ? a : a + len, whole ? L : L - len] : [a, len];
    const to = from + size;
    const runs: [number, number][] = to > L + MM ? (from >= L - MM ? [[from - L, to - L]] : [[from, L], [0, to - L]]) : [[from, Math.min(L, to)]];
    return { t, runs: runs.filter(([x0, x1]) => x1 - x0 > MM), back };
  }
  // from end to end another line may lead there too: when the place inside is not on this one, that one is gone
  const e = pairs[0];
  const whole = e && Math.min(...e) <= MM && Math.max(...e) >= t.length - MM;
  if (whole && d > Math.min(SNAP_M, 1 + Math.min(d, ...[...M!.values()].map((q) => q.d)))) return null;
  return plain(e) ?? null;
}

let last: { tracks: Track[]; sp: unknown; parts: unknown; out: CorridorMap } | null = null;
/** Where each stretch lies on the lines as they are now. */
export function corridorOn(structures: Record<string, Structure>, spans: Record<string, Span>, parts: CorridorPart[] | undefined): CorridorMap {
  const tracks = trackLines(structures, spans);
  if (last && last.tracks === tracks && last.sp === spans && last.parts === parts) return last.out;
  const out: CorridorMap = { tracks, on: new Map(), spans: new Map(), lost: [] };
  const legs = !parts?.length ? [] : tracks.flatMap((t) => t.spans.map((_, i) => ({ t, i, A: structures[t.route[i]], B: structures[t.route[i + 1]] })));
  /** The stations nearest to a place on every line that passes close to it; a ring has two at its start. */
  const near = (p: LL, only?: Track): Near => {
    const y = SNAP_M / 90000;
    const x = y / Math.max(0.05, Math.cos((p.lat * Math.PI) / 180));
    const at: Near = new Map();
    for (const { t, i, A, B } of legs) {
      if (only ? t !== only : Math.min(A.lng, B.lng) - x > p.lng || Math.max(A.lng, B.lng) + x < p.lng || Math.min(A.lat, B.lat) - y > p.lat || Math.max(A.lat, B.lat) + y < p.lat) continue;
      const n = nearestOnSpan(A, B, p);
      if (n.d > SNAP_M && !only) continue;
      const s = t.x[i] + (t.x[i + 1] - t.x[i]) * n.t;
      const had = at.get(t);
      if (!had || n.d < had.d - NIL) at.set(t, { d: n.d, x: [s] });
      else if (n.d <= had.d + NIL && had.x.every((q) => Math.abs(q - s) > 0.001)) had.x.push(s);
    }
    return at;
  };
  for (const p of parts ?? []) {
    const on = lay(p, near);
    if (!on) { out.lost.push(p.id); continue; }
    const s = { left: on.back ? p.right : p.left, right: on.back ? p.left : p.right, ...(p.note ? { note: p.note } : {}) };
    for (const [x0, x1] of on.runs) {
      const l = out.on.get(on.t.first);
      const q: Stretch = { id: p.id, x0, x1, ...s };
      if (l) l.push(q); else out.on.set(on.t.first, [q]);
    }
  }
  for (const t of tracks) {
    const own = out.on.get(t.first)?.sort((a, b) => a.x0 - b.x0);
    if (!own) continue;
    t.spans.forEach((id, i) => {
      const [x0, x1] = [t.x[i], t.x[i + 1]];
      const back = spans[id].a !== t.route[i];
      const w = own.filter((s) => s.x0 < x1 - NIL && s.x1 > x0 + NIL).map((s): SpanWidths => {
        const [a, b] = [Math.max(0, (s.x0 - x0) / (x1 - x0)), Math.min(1, (s.x1 - x0) / (x1 - x0))];
        return back ? { t0: 1 - b, t1: 1 - a, left: s.right, right: s.left } : { t0: a, t1: b, left: s.left, right: s.right };
      });
      if (w.length) out.spans.set(id, w);
    });
  }
  last = { tracks, sp: spans, parts, out };
  return out;
}

/** The first two stretches that cover the same part of a line, or null. Sharing an end is fine. */
export function overlapping(list: Pick<Stretch, 'id' | 'x0' | 'x1'>[]): [string, string] | null {
  const s = [...list].sort((a, b) => a.x0 - b.x0);
  let far = s[0];
  for (const q of s.slice(1)) {
    if (q.x0 < far.x1 - 0.001) return [far.id, q.id];
    if (q.x1 > far.x1) far = q;
  }
  return null;
}

/** The widths at a station; where two stretches meet, those of the one that starts there. */
export function widthsAt(t: Track, spans: Record<string, Span>, list: Stretch[] | undefined, x: number): { left: number; right: number; stretch: string | null } {
  // the end of a stretch belongs to it only where the line ends too
  const s = (list ?? []).find((q) => x >= q.x0 - MM && (x < q.x1 - MM || (x <= q.x1 + MM && x >= t.length - MM)));
  if (s) return { left: s.left, right: s.right, stretch: s.id };
  let i = t.x.findIndex((q) => q > x + NIL) - 1;
  if (i < 0) i = t.spans.length - 1;
  const w = usual(spans[t.spans[i]]);
  return { left: w, right: w, stretch: null };
}

/** Smallest and largest width to each side along some spans, seen going along `route`; null when none has its own. */
export function widthsAlong(route: string[], ids: string[], spans: Record<string, Span>, own: CorridorMap['spans']): { left: [number, number]; right: [number, number] } | null {
  if (!ids.some((id) => own.has(id))) return null;
  const left: number[] = [];
  const right: number[] = [];
  ids.forEach((id, i) => {
    const sp = spans[id];
    if (!sp) return;
    const list = [...(own.get(id) ?? [])].sort((a, b) => a.t0 - b.t0);
    const ahead = sp.a === route[i];
    for (const w of list) { left.push(ahead ? w.left : w.right); right.push(ahead ? w.right : w.left); }
    let to = 0;
    let gap = false;
    for (const w of list) { gap ||= w.t0 > to + 1e-5; to = Math.max(to, w.t1); }
    if (gap || to < 1 - 1e-5) { left.push(usual(sp)); right.push(usual(sp)); }
  });
  const range = (v: number[]): [number, number] => [v.reduce((a, b) => Math.min(a, b)), v.reduce((a, b) => Math.max(a, b))];
  return { left: range(left), right: range(right) };
}

// ------------------------------------------------------------------ shape

/** A straight part of the corridor with one width to each side. */
export interface Piece { key: string; x0: number; x1: number; a: Pt; b: Pt; left: number; right: number }
/** An edge of the corridor at a station; two at one station where the width changes. */
export interface Edge { x: number; left: Pt; right: Pt; leftM: number; rightM: number }
export interface Shape {
  left: Pt[];
  right: Pt[];
  /** All the way round, without repeating the first. */
  ring: Pt[];
  edges: Edge[];
  /** Planar area (m²); ground that is covered twice counts once. */
  area: number;
  /** The same by key of the pieces: these add up to `area`. */
  by: Map<string, number>;
}

const mix = (a: Pt, b: Pt, f: number): Pt => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });

/** One span cut where its widths change. `list` = the stretches on it, `w` = the width elsewhere. */
function cut(a: Pt, b: Pt, x0: number, x1: number, list: (Pick<Stretch, 'x0' | 'x1' | 'left' | 'right'> & { id?: string })[], w: number): Piece[] {
  const xs = [x0, x1, ...list.flatMap((s) => [s.x0, s.x1])].filter((x) => x >= x0 && x <= x1).sort((p, q) => p - q);
  const out: Piece[] = [];
  for (let i = 1, from = x0; i < xs.length; i++) {
    const to = x1 - xs[i] < 0.001 ? x1 : xs[i];
    if (to - from < 0.001) continue;
    const mid = (from + to) / 2;
    const s = list.find((q) => q.x0 < mid && q.x1 > mid);
    const len = x1 - x0;
    out.push({ key: s?.id ?? '', x0: from, x1: to, a: mix(a, b, (from - x0) / len), b: mix(a, b, (to - x0) / len), left: s?.left ?? w, right: s?.right ?? w });
    from = to;
  }
  return out;
}

/** The pieces of a line, or of a part of it. */
export function piecesOf(t: Track, spans: Record<string, Span>, list: Stretch[] | undefined, x0 = 0, x1 = t.length): Piece[] {
  return t.spans.flatMap((id, i) => {
    const [a, b] = [t.x[i], t.x[i + 1]];
    if (b - a < NIL || b < x0 + NIL || a > x1 - NIL) return [];
    const near = (list ?? []).filter((s) => s.x0 < b && s.x1 > a);
    return cut(t.pts[i], t.pts[i + 1], a, b, near, usual(spans[id]));
  }).filter((p) => p.x1 > x0 + NIL && p.x0 < x1 - NIL);
}

/** The pieces along a run of structures of one voltage, with the widths of its spans; null when none has its own. */
export function piecesAlong(ids: string[], voltage: Span['voltage'], xy: (id: string) => Pt | undefined, spanOf: (a: string, b: string) => Span | undefined, own: CorridorMap['spans']): Piece[] | null {
  const run = ids.slice(1).map((id, i) => spanOf(ids[i], id));
  if (!run.some((s) => s && own.has(s.id))) return null;
  const out: Piece[] = [];
  let x = 0;
  run.forEach((sp, i) => {
    const [a, b] = [xy(ids[i]), xy(ids[i + 1])];
    if (!a || !b) return;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.001) return;
    const list = (sp ? own.get(sp.id) ?? [] : []).map((w) => (sp!.a === ids[i]
      ? { x0: x + len * w.t0, x1: x + len * w.t1, left: w.left, right: w.right } : { x0: x + len * (1 - w.t1), x1: x + len * (1 - w.t0), left: w.right, right: w.left }));
    out.push(...cut(a, b, x, x + len, list, VOLTAGES[voltage].rowHalfWidthM));
    x += len;
  });
  return out;
}

/**
 * The outline of the corridor and its area. At a bend both edges are mitred: they meet on the line that
 * halves the angle, so the pieces touch there without lying over each other. Where a piece is too short
 * for that at the inside of the bend, both run on square to the structure and the ring crosses itself
 * there; the area still counts that ground once.
 */
export function shapeOf(pieces: Piece[]): Shape {
  const n = pieces.length;
  const dir = pieces.map((p) => { const l = Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y); return { x: (p.b.x - p.a.x) / l, y: (p.b.y - p.a.y) / l }; });
  /** At the start of each piece: the turn (left is above 0), and the way its edges are moved along when mitred. */
  const bend = pieces.map((_, i) => {
    if (!i) return null;
    const [d, e] = [dir[i - 1], dir[i]];
    const ux = -d.y - e.y;
    const uy = d.x + e.x;
    const l = Math.hypot(ux, uy);
    const sharp = l / 2 <= 1 / MAX_MITER;
    return { turn: d.x * e.y - d.y * e.x, sharp, u: sharp ? { x: 0, y: 0 } : { x: (ux / l) * (2 / l), y: (uy / l) * (2 / l) } };
  });
  const mitred = { 1: bend.map((b) => !!b && !b.sharp), [-1]: bend.map((b) => !!b && !b.sharp) } as Record<1 | -1, boolean[]>;
  /** The edge of piece i at its start (end = 0) or end (end = 1). */
  const corner = (i: number, end: 0 | 1, side: 1 | -1): Pt => {
    const p = pieces[i];
    const w = side * (side === 1 ? p.left : p.right);
    const c = end ? p.b : p.a;
    const j = i + end;
    const v = j > 0 && j < n && mitred[side][j] ? bend[j]!.u : { x: -dir[i].y, y: dir[i].x };
    return { x: c.x + v.x * w, y: c.y + v.y * w };
  };
  pieces.forEach((p, i) => {
    for (const side of [1, -1] as const) {
      const along = (q: Pt) => (q.x - p.a.x) * dir[i].x + (q.y - p.a.y) * dir[i].y;
      const [s, e] = [along(corner(i, 0, side)), along(corner(i, 1, side))];
      if (e > s) continue;
      if (s > NIL) mitred[side][i] = false;
      if (e < p.x1 - p.x0 - NIL) mitred[side][i + 1] = false;
    }
  });

  const left: Pt[] = [];
  const right: Pt[] = [];
  const edges: Edge[] = [];
  const cells: { key: string; ring: Pt[] }[] = [];
  const add = (l: Pt[], q: Pt) => { const p = l[l.length - 1]; if (!p || Math.hypot(p.x - q.x, p.y - q.y) > NIL) l.push(q); };
  pieces.forEach((p, i) => {
    const [l0, l1, r0, r1] = [corner(i, 0, 1), corner(i, 1, 1), corner(i, 0, -1), corner(i, 1, -1)];
    const b = bend[i];
    if (b) {
      for (const side of [1, -1] as const) {
        if (mitred[side][i]) continue;
        const inner = b.turn * side > 0;
        if (inner) add(side === 1 ? left : right, p.a);
        else if (b.turn) cells.push({ key: pieces[i - 1].key, ring: [p.a, corner(i - 1, 1, side), corner(i, 0, side)] });
      }
    }
    add(left, l0); add(left, l1); add(right, r0); add(right, r1);
    const had = edges[edges.length - 1];
    if (!had || Math.hypot(had.left.x - l0.x, had.left.y - l0.y) > 0.0005 || Math.hypot(had.right.x - r0.x, had.right.y - r0.y) > 0.0005) edges.push({ x: p.x0, left: l0, right: r0, leftM: p.left, rightM: p.right });
    edges.push({ x: p.x1, left: l1, right: r1, leftM: p.left, rightM: p.right });
    cells.push({ key: p.key, ring: [p.a, l0, l1, p.b, r1, r0] });
  });
  const by = new Map<string, number>();
  let area = 0;
  ownAreas(cells.map((c) => c.ring)).forEach((a, i) => { area += a; by.set(cells[i].key, (by.get(cells[i].key) ?? 0) + a); });
  return { left, right, ring: [...left, ...[...right].reverse()], edges, area, by };
}

// ------------------------------------------------------------------ area

/** Exact area of the ground that a few polygons cover together: cut into level strips in which no edge begins, ends or crosses. */
export function unionArea(rings: Pt[][]): number {
  if (!rings.length) return 0;
  // from a place nearby, as eastings and northings are too large to keep the small digits
  const o = rings[0][0];
  const sides = rings.map((r) => r.map((p, i) => { const q = r[(i + 1) % r.length]; return { x0: p.x - o.x, y0: p.y - o.y, x1: q.x - o.x, y1: q.y - o.y }; }));
  const all = sides.flat();
  const ys = all.map((e) => e.y0);
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const [e, f] = [all[i], all[j]];
      const [ex, ey, fx, fy] = [e.x1 - e.x0, e.y1 - e.y0, f.x1 - f.x0, f.y1 - f.y0];
      const c = ex * fy - ey * fx;
      if (Math.abs(c) < 1e-12) continue;
      const t = ((f.x0 - e.x0) * fy - (f.y0 - e.y0) * fx) / c;
      const u = ((f.x0 - e.x0) * ey - (f.y0 - e.y0) * ex) / c;
      if (t > 0 && t < 1 && u > 0 && u < 1) ys.push(e.y0 + ey * t);
    }
  }
  ys.sort((a, b) => a - b);
  let sum = 0;
  for (let i = 1; i < ys.length; i++) {
    const h = ys[i] - ys[i - 1];
    if (h < 1e-9) continue;
    const y = (ys[i] + ys[i - 1]) / 2;
    const runs: [number, number][] = [];
    for (const r of sides) {
      const xs = r.filter((e) => e.y0 > y !== e.y1 > y).map((e) => e.x0 + ((y - e.y0) / (e.y1 - e.y0)) * (e.x1 - e.x0)).sort((a, b) => a - b);
      for (let k = 1; k < xs.length; k += 2) runs.push([xs[k - 1], xs[k]]);
    }
    runs.sort((a, b) => a[0] - b[0]);
    let end = -Infinity;
    for (const [a, b] of runs) { if (b > end) { sum += (b - Math.max(a, end)) * h; end = b; } }
  }
  return sum;
}

function ringArea(r: Pt[]): number {
  let s = 0;
  for (let i = 1; i < r.length - 1; i++) s += (r[i].x - r[0].x) * (r[i + 1].y - r[0].y) - (r[i + 1].x - r[0].x) * (r[i].y - r[0].y);
  return Math.abs(s) / 2;
}

/** Whether a side of one of them has the two on either hand, so that they do not lie over each other. */
function apart(a: Pt[], b: Pt[]): boolean {
  for (const [r, q] of [[a, b], [b, a]]) {
    for (let i = 0; i < r.length; i++) {
      const [p, e] = [r[i], r[(i + 1) % r.length]];
      const [dx, dy] = [e.x - p.x, e.y - p.y];
      const l = Math.hypot(dx, dy);
      if (l < NIL) continue;
      const off = (v: Pt) => (dx * (v.y - p.y) - dy * (v.x - p.x)) / l;
      const [m, o] = [r.map(off), q.map(off)];
      if ((Math.min(...m) > -NIL && Math.max(...o) < NIL) || (Math.max(...m) < NIL && Math.min(...o) > -NIL)) return true;
    }
  }
  return false;
}

/** What each polygon adds to the ground covered by those before it (m²). */
function ownAreas(rings: Pt[][]): number[] {
  const box = rings.map((r) => [Math.min(...r.map((p) => p.x)), Math.min(...r.map((p) => p.y)), Math.max(...r.map((p) => p.x)), Math.max(...r.map((p) => p.y))]);
  return rings.map((r, i) => {
    const [w, s, e, n] = box[i];
    const over: Pt[][] = [];
    for (let j = 0; j < i; j++) {
      const b = box[j];
      if (b[0] < e && b[2] > w && b[1] < n && b[3] > s && !apart(rings[j], r)) over.push(rings[j]);
    }
    return over.length ? Math.max(0, unionArea([...over, r]) - unionArea(over)) : ringArea(r);
  });
}

// ------------------------------------------------------------------ for windows and files

export const toLL = (t: Pick<Track, 'crs'>) => (p: Pt): LL => unprojectEN(t.crs, p.x, p.y);

/** The coordinates of both edges as a table for a spreadsheet: one row a station, two where the width changes. */
export function edgeCsv(t: Track, shape: Shape, tag: (id: string) => string, about: { crs: string; line: string }): string {
  const cell = (s: string) => { const v = /^[=+\-@]/.test(s) ? `'${s}` : s; return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const names = new Map(t.route.map((id, i) => [t.x[i].toFixed(3), tag(id)]));
  const rows = shape.edges.map((e) => [e.x.toFixed(3), names.get(e.x.toFixed(3)) ?? '', String(e.leftM), e.left.x.toFixed(3), e.left.y.toFixed(3), String(e.rightM), e.right.x.toFixed(3), e.right.y.toFixed(3)].map((v, i) => (i === 1 ? cell(v) : v)));
  return [
    [cell(`Corridor edges of ${about.line}`)], [cell(`Coordinate system: ${about.crs}`)],
    [cell(`Left and right are seen going from ${tag(t.route[0])} to ${tag(t.route[t.route.length - 1])}`)], [],
    ['Station (m)', 'Structure', 'Left width (m)', 'Left easting (m)', 'Left northing (m)', 'Right width (m)', 'Right easting (m)', 'Right northing (m)'],
    ...rows,
  ].map((r) => r.join(',')).join('\r\n');
}
