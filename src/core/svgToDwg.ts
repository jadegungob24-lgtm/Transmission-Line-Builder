import {
  ACadVersion,
  BlockRecord,
  CadDocument,
  Circle,
  Color,
  DwgWriter,
  type Entity,
  Hatch,
  HatchBoundaryPath,
  HatchBoundaryPathPolyline,
  HatchPattern,
  Insert,
  Layer,
  Line,
  LineType,
  LineTypeSegment,
  LineWeightType,
  LwPolyline,
  LwPolylineFlags,
  LwPolylineVertex,
  MeasurementUnits,
  TextEntity,
  TextHorizontalAlignment,
  TextStyle,
  UnitsType,
  XY,
  XYZ,
} from '@node-projects/acad-ts';
import { ISO_CAPS, ISO_FONT } from './isocpeur';
import type { Art } from './trace';

// A drawing made as SVG in millimetres, turned into CAD entities: what is printed is what
// the DWG holds. Every part goes on the layer named by the nearest data-layer, its text on
// "<layer> Text". Nothing here needs a browser, so it can be checked in node.

/** One SVG element, read from the page or from markup. */
export interface SvgTree { tag: string; attrs: Record<string, string>; kids: (SvgTree | string)[] }

type P = [x: number, y: number];
type Matrix = [number, number, number, number, number, number];
interface Box { x0: number; y0: number; x1: number; y1: number }

/** A colour as 0xRRGGBB, or CAD colour 7: black on paper and white on a dark screen. */
type Ink = number | 'fore';
interface Pen { layer: string; ink: Ink }
interface Stroke extends Pen { width: number; dash: number[] }
/** A drawn part, in millimetres on the sheet with y running down. */
export type Prim =
  | ({ k: 'line'; pts: P[]; closed: boolean } & Stroke)
  | ({ k: 'circle'; c: P; r: number } & Stroke)
  | ({ k: 'fill'; rings: P[][]; rect: boolean } & Pen)
  | ({ k: 'text'; at: P; s: string; size: number; width: number; angle: number; anchor: string; bold: boolean; iso?: boolean } & Pen)
  /** A logo: its top left corner and its width. */
  | { k: 'art'; art: Art; at: P; width: number; layer: string };

export interface SheetOptions {
  /** Layer of parts that name none. */
  layer: string;
  /** Width of a text, in the units of its size. */
  measure: (s: string, size: number, bold: boolean, iso: boolean) => number;
}

/** How far a curve may be off once it is made of straight pieces (mm). */
const TOL = 0.005;

// ------------------------------------------------------------------ geometry

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const at = (m: Matrix, [x, y]: P): P => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const scaleOf = (m: Matrix) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

const numbers = (s = '') => (s.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);

function transformOf(s = ''): Matrix {
  let m: Matrix = [1, 0, 0, 1, 0, 0];
  for (const [, name, args] of s.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const a = numbers(args);
    if (name === 'translate') m = mul(m, [1, 0, 0, 1, a[0], a[1] ?? 0]);
    else if (name === 'scale') m = mul(m, [a[0], 0, 0, a[1] ?? a[0], 0, 0]);
    else if (name === 'matrix') m = mul(m, a as Matrix);
    else if (name === 'rotate') {
      const r = (a[0] * Math.PI) / 180;
      const [x, y] = [a[1] ?? 0, a[2] ?? 0];
      m = mul(mul(mul(m, [1, 0, 0, 1, x, y]), [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]), [1, 0, 0, 1, -x, -y]);
    }
  }
  return m;
}

const boxOf = (pts: P[]): Box => pts.reduce((b, [x, y]) => ({ x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
const cornersOf = (b: Box): P[] => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];
const both = (a: Box | null, b: Box): Box => (a ? { x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) } : b);
const holds = (b: Box, [x, y]: P, e = 1e-6) => x >= b.x0 - e && x <= b.x1 + e && y >= b.y0 - e && y <= b.y1 + e;
const isRect = (r: P[]) => r.length === 4 && r.every((p, i) => { const q = r[(i + 1) % 4]; return Math.abs(p[i % 2 ? 0 : 1] - q[i % 2 ? 0 : 1]) < 1e-6; });

/** The part of a segment inside a box, as fractions of its length. */
function within([ax, ay]: P, [bx, by]: P, b: Box): [number, number] | null {
  let lo = 0;
  let hi = 1;
  for (const [p, d, min, max] of [[ax, bx - ax, b.x0, b.x1], [ay, by - ay, b.y0, b.y1]]) {
    if (Math.abs(d) < 1e-12) { if (p < min - 1e-9 || p > max + 1e-9) return null; continue; }
    const [t0, t1] = [(min - p) / d, (max - p) / d];
    lo = Math.max(lo, Math.min(t0, t1));
    hi = Math.min(hi, Math.max(t0, t1));
  }
  return hi - lo > 1e-9 ? [lo, hi] : null;
}

/** The runs of a line inside a box, or the ones outside it. */
function cut(pts: P[], b: Box, inside: boolean): P[][] {
  const out: P[][] = [];
  const add = (p: P, q: P) => {
    const run = out[out.length - 1];
    const end = run?.[run.length - 1];
    if (end && Math.hypot(end[0] - p[0], end[1] - p[1]) < 1e-9) run.push(q); else out.push([p, q]);
  };
  for (let i = 1; i < pts.length; i++) {
    const [p, q] = [pts[i - 1], pts[i]];
    const mix = (t: number): P => (t === 0 ? p : t === 1 ? q : [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    const t = within(p, q, b);
    if (inside) { if (t) add(mix(t[0]), mix(t[1])); continue; }
    if (!t) { add(p, q); continue; }
    if (t[0] > 1e-9) add(p, mix(t[0]));
    if (t[1] < 1 - 1e-9) add(mix(t[1]), q);
  }
  return out;
}

/** A closed shape cut to a box. */
function cutRing(ring: P[], b: Box): P[] {
  for (const [axis, lim, sign] of [[0, b.x0, 1], [0, b.x1, -1], [1, b.y0, 1], [1, b.y1, -1]] as const) {
    const dist = (p: P) => (p[axis] - lim) * sign;
    ring = ring.flatMap((p, i) => {
      const q = ring[(i + 1) % ring.length];
      const [d, e] = [dist(p), dist(q)];
      const cross: P[] = d * e < 0 ? [[p[0] + ((q[0] - p[0]) * d) / (d - e), p[1] + ((q[1] - p[1]) * d) / (d - e)]] : [];
      return d >= 0 ? [p, ...cross] : cross;
    });
  }
  return ring;
}

interface Sub { pts: P[]; closed: boolean }

/** Points along an elliptical arc given as SVG does, without its start. */
function arc(a: P, [rx, ry, turn, large, sweep]: number[], b: P, k: number): P[] {
  [rx, ry] = [Math.abs(rx), Math.abs(ry)];
  if (!rx || !ry || (a[0] === b[0] && a[1] === b[1])) return [b];
  const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  const [hx, hy] = [(a[0] - b[0]) / 2, (a[1] - b[1]) / 2];
  const [x, y] = [cos * hx + sin * hy, -sin * hx + cos * hy];
  const grow = Math.sqrt(Math.max(1, (x / rx) ** 2 + (y / ry) ** 2)); // too small to reach: enlarged
  [rx, ry] = [rx * grow, ry * grow];
  const d = (rx * y) ** 2 + (ry * x) ** 2;
  const s = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, ((rx * ry) ** 2 - d) / d));
  const [cx, cy] = [(s * rx * y) / ry, (-s * ry * x) / rx];
  const from = Math.atan2((y - cy) / ry, (x - cx) / rx);
  let by = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - from;
  if (sweep && by < 0) by += 2 * Math.PI;
  if (!sweep && by > 0) by -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(by) / stepOf(Math.max(rx, ry) * k)));
  return Array.from({ length: n }, (_, i): P => {
    if (i === n - 1) return b;
    const t = from + (by * (i + 1)) / n;
    const [u, v] = [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
    return [cos * u - sin * v + (a[0] + b[0]) / 2, sin * u + cos * v + (a[1] + b[1]) / 2];
  });
}
/** Angle between the points of a circle of radius `r` (mm) that still looks round. */
const stepOf = (r: number) => Math.min(Math.PI / 6, 2 * Math.acos(Math.max(0, 1 - TOL / Math.max(r, TOL))));

/** An SVG path (all commands but S and T) as straight pieces; `k` is its scale on paper. */
function pathSubs(d: string, k: number): Sub[] {
  const subs: Sub[] = [];
  let pts: P[] = [];
  let p: P = [0, 0];
  let start: P = [0, 0];
  const open = () => { if (!pts.length) { pts = [p]; subs.push({ pts, closed: false }); } };
  for (const [, cmd, rest] of d.matchAll(/([a-df-z])([^a-df-z]*)/gi)) {
    const c = cmd.toUpperCase();
    const rel = cmd !== c;
    if (c === 'Z') { if (subs.length) subs[subs.length - 1].closed = true; p = start; pts = []; continue; }
    const size = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, A: 7 }[c];
    if (!size) break; // as a browser does, the path ends where it cannot be read
    const a = numbers(rest);
    for (let i = 0; i + size <= a.length; i += size) {
      const v = a.slice(i, i + size);
      const pt = (j: number): P => (rel ? [p[0] + v[j], p[1] + v[j + 1]] : [v[j], v[j + 1]]);
      if (c === 'M' && i === 0) { p = pt(0); start = p; pts = []; continue; }
      open();
      if (c === 'M' || c === 'L') p = pt(0);
      else if (c === 'H') p = [rel ? p[0] + v[0] : v[0], p[1]];
      else if (c === 'V') p = [p[0], rel ? p[1] + v[0] : v[0]];
      else if (c === 'A') { const end = pt(5); pts.push(...arc(p, v, end, k)); p = end; continue; }
      else {
        const q = c === 'Q' ? [p, pt(0), pt(2)] : [p, pt(0), pt(2), pt(4)];
        const bend = Math.max(...q.slice(2).map((r, j) => Math.hypot(q[j][0] - 2 * q[j + 1][0] + r[0], q[j][1] - 2 * q[j + 1][1] + r[1])));
        const n = Math.max(1, Math.ceil(Math.sqrt((bend * k * (c === 'Q' ? 0.25 : 0.75)) / TOL)));
        for (let j = 1; j <= n; j++) {
          let r = q;
          while (r.length > 1) r = r.slice(1).map((e, i2): P => [r[i2][0] + ((e[0] - r[i2][0]) * j) / n, r[i2][1] + ((e[1] - r[i2][1]) * j) / n]);
          pts.push(r[0]);
        }
        p = q[q.length - 1];
        continue;
      }
      pts.push(p);
    }
  }
  return subs;
}

// ------------------------------------------------------------------ colours

function rgbOf(s: string): number | null {
  const h = /^#([0-9a-f]{3,8})$/i.exec(s)?.[1];
  if (h) return parseInt(h.length < 6 ? [...h.slice(0, 3)].map((c) => c + c).join('') : h.slice(0, 6), 16);
  if (/^rgb/.test(s)) { const [r, g, b] = numbers(s); return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b); }
  return s === 'white' ? 0xffffff : s === 'black' ? 0 : null;
}
const channels = (c: number) => [c >> 16, (c >> 8) & 255, c & 255];
const isWhite = (c: number | null) => c != null && Math.min(...channels(c)) >= 0xe8;
/** Black, dark grey and white ink all read best as colour 7, on paper and on a dark screen. */
const inkOf = (c: number | null): Ink => (c == null || isWhite(c) || Math.max(...channels(c)) <= 0x40 ? 'fore' : c);
/** A see-through fill as it looks on white paper. */
const onPaper = (c: number, opacity: number) => channels(c).reduce((n, v) => (n << 8) | Math.round(255 - (255 - v) * opacity), 0);

// ------------------------------------------------------------------ reading the drawing

const INHERITED = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'fill-opacity', 'stroke-opacity', 'font-size', 'font-weight', 'font-family', 'text-anchor', 'paint-order', 'visibility'];
interface State { m: Matrix; css: Record<string, string>; opacity: number; layer: string; clip: Box | null }

const urlOf = (s = '') => /url\(\s*["']?#([^"')]+)/.exec(s)?.[1];

/** The drawn parts of one sheet, in the order they are drawn. */
export function sheetPrims(root: SvgTree, o: SheetOptions): Prim[] {
  const ids = new Map<string, SvgTree>();
  const index = (t: SvgTree) => { if (t.attrs.id) ids.set(t.attrs.id, t); for (const k of t.kids) if (typeof k !== 'string') index(k); };
  index(root);
  let out: Prim[] = [];

  const line = (pts: P[], closed: boolean, clip: Box | null, pen: Stroke) => {
    pts = pts.filter((p, i) => !i || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 1e-9);
    if (closed && pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-9) pts.pop();
    if (pts.length < 2) return;
    if (!clip || pts.every((p) => holds(clip, p))) out.push({ k: 'line', pts, closed: closed && pts.length > 2, ...pen });
    else for (const run of cut(closed ? [...pts, pts[0]] : pts, clip, true)) out.push({ k: 'line', pts: run, closed: false, ...pen });
  };

  /** White paper under a label hides what was drawn before it, so that is cut away here. */
  const erase = (b: Box) => {
    out = out.flatMap((q): Prim[] => {
      if (q.k === 'text' || q.k === 'art') return [q];
      if (q.k === 'circle') return holds(b, q.c) ? [] : [q];
      const own = boxOf(q.k === 'line' ? q.pts : q.rings[0]);
      if (own.x0 >= b.x1 || own.x1 <= b.x0 || own.y0 >= b.y1 || own.y1 <= b.y0) return [q];
      if (q.k === 'line') {
        const runs = cut(q.closed ? [...q.pts, q.pts[0]] : q.pts, b, false);
        const whole = runs.length === 1 && runs[0].length === q.pts.length + (q.closed ? 1 : 0);
        return whole ? [q] : runs.map((pts) => ({ ...q, pts, closed: false }));
      }
      if (cornersOf(own).every((p) => holds(b, p))) return [];
      return q.rect ? [{ ...q, rings: [...q.rings, cornersOf(both(own, b))] }] : [q];
    });
  };

  /** A repeated pattern in an upright box: its lines, joined from tile to tile. */
  const pattern = (tile: SvgTree, local: Box, s: State) => {
    const [w, h] = [Number(tile.attrs.width), Number(tile.attrs.height)];
    const area = boxOf(cornersOf(local).map((p) => at(s.m, p)));
    const clip = both(s.clip, area);
    if (!(w > 0 && h > 0) || clip.x1 <= clip.x0 || clip.y1 <= clip.y0) return;
    const css = read(tile, { ...s, css: {} });
    const kids = tile.kids.filter((k): k is SvgTree => typeof k !== 'string');
    // a tile that is one even tone fills the whole box
    const tone = kids.length === 1 && kids[0].tag === 'rect' && Number(kids[0].attrs.width) >= w && Number(kids[0].attrs.height) >= h;
    if (tone) { walk({ ...kids[0], attrs: { ...kids[0].attrs, x: `${local.x0}`, y: `${local.y0}`, width: `${local.x1 - local.x0}`, height: `${local.y1 - local.y0}` } }, css); return; }
    const before = out;
    out = [];
    for (let i = Math.floor(local.x0 / w); i * w < local.x1; i++) {
      for (let j = Math.floor(local.y0 / h); j * h < local.y1; j++) {
        const m = mul(s.m, [1, 0, 0, 1, i * w, j * h]);
        const cell = both(clip, boxOf(cornersOf({ x0: 0, y0: 0, x1: w, y1: h }).map((p) => at(m, p))));
        if (cell.x1 - cell.x0 > 1e-6 && cell.y1 - cell.y0 > 1e-6) for (const k of kids) walk(k, { ...css, m, clip: cell });
      }
    }
    out = [...before, ...joined(out)];
  };

  const read = (t: SvgTree, s: State): State => {
    const css = { ...s.css };
    const own: Record<string, string> = { ...t.attrs };
    for (const part of (t.attrs.style ?? '').split(';')) { const i = part.indexOf(':'); if (i > 0) own[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
    for (const k of INHERITED) if (own[k] != null && own[k] !== 'inherit') css[k] = own[k];
    const m = own.transform ? mul(s.m, transformOf(own.transform)) : s.m;
    let clip = s.clip;
    const by = ids.get(urlOf(own['clip-path']) ?? '')?.kids.find((k): k is SvgTree => typeof k !== 'string' && k.tag === 'rect');
    if (by) {
      const a = rectOf(by);
      clip = both(clip, boxOf(cornersOf(a).map((p) => at(m, p))));
    }
    if (own.display === 'none') css.visibility = 'hidden';
    return { m, css, opacity: s.opacity * Number(own.opacity ?? 1), layer: own['data-layer'] ?? s.layer, clip };
  };
  const rectOf = (t: SvgTree): Box => {
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((k) => parseFloat(t.attrs[k] ?? '0'));
    return { x0: x, y0: y, x1: x + w, y1: y + h };
  };

  const shape = (subs: Sub[], s: State, round?: { c: P; r: number }) => {
    const { css, m, clip, layer } = s;
    const rings = subs.map((q) => ({ pts: q.pts.map((p) => at(m, p)), closed: q.closed }));
    const fill = css.fill ?? '#000';
    const seen = s.opacity * Number(css['fill-opacity'] ?? 1);
    const strokeSeen = s.opacity * Number(css['stroke-opacity'] ?? 1);
    const drawn = css.stroke && css.stroke !== 'none' && css.stroke !== 'transparent' && strokeSeen > 0.02;
    // a stroke painted first is a halo, for reading white on the dark picture
    const halo = drawn && /^\s*stroke/.test(css['paint-order'] ?? '');
    if (fill !== 'none' && fill !== 'transparent' && seen > 0.02) {
      const areas = rings.map((q) => (clip && !q.pts.every((p) => holds(clip, p)) ? cutRing(q.pts, clip) : q.pts)).filter((q) => q.length > 2);
      const tile = ids.get(urlOf(fill) ?? '');
      const c = rgbOf(fill);
      if (tile) { if (subs.length === 1 && isRect(subs[0].pts) && isRect(rings[0].pts)) pattern(tile, boxOf(subs[0].pts), s); }
      else if (isWhite(c) && !halo) { if (seen > 0.5 && areas.length === 1 && isRect(areas[0])) erase(boxOf(areas[0])); }
      else if (areas.length) {
        const area = { k: 'fill' as const, rings: areas, rect: areas.length === 1 && isRect(areas[0]), layer };
        // what is seen through a pale fill has to lie on top of it
        if (c != null && !isWhite(c) && seen < 0.98) out.unshift({ ...area, ink: onPaper(c, seen) });
        else out.push({ ...area, ink: inkOf(c) });
      }
    }
    if (!drawn || halo) return;
    const k = scaleOf(m);
    const dash = numbers(css['stroke-dasharray']).map((n) => n * k);
    const pen: Stroke = { layer, ink: inkOf(rgbOf(css.stroke)), width: parseFloat(css['stroke-width'] ?? '1') * k, dash: dash.length % 2 ? [...dash, ...dash] : dash };
    if (!(pen.width > 0)) return;
    if (round) {
      const c = at(m, round.c);
      const r = round.r * k;
      if (!clip || (holds(clip, [c[0] - r, c[1] - r]) && holds(clip, [c[0] + r, c[1] + r]))) { out.push({ k: 'circle', c, r, ...pen }); return; }
    }
    for (const q of rings) line(q.pts, q.closed, clip, pen);
  };

  const text = (t: SvgTree, s: State) => {
    const chunks: { x: number; y: number; s: string; st: State }[] = [];
    let [x, y] = [0, 0];
    const collect = (e: SvgTree, st: State) => {
      const size = parseFloat(st.css['font-size'] ?? '16');
      const len = (k: string) => { const v = e.attrs[k]; return v == null ? null : /em$/.test(v) ? parseFloat(v) * size : parseFloat(v); };
      const [nx, ny] = [len('x'), len('y')];
      const [dx, dy] = [len('dx') ?? 0, len('dy') ?? 0];
      if (e === t || nx != null || ny != null || dx || dy) { x = (nx ?? x) + dx; y = (ny ?? y) + dy; chunks.push({ x, y, s: '', st }); }
      for (const k of e.kids) {
        if (typeof k === 'string') chunks[chunks.length - 1].s += k;
        else if (k.tag === 'tspan') collect(k, read(k, st));
      }
    };
    collect(t, s);
    for (const c of chunks) {
      const { css, m, clip } = c.st;
      const fill = css.fill ?? '#000';
      // an em space is not in every CAD font; and %% starts a code in CAD text
      const str = c.s.replace(/[ \t\r\n]+/g, ' ').trim().replace(/\u2003/g, '    ').replace(/%%/g, '%%%%%%');
      const p = at(m, [c.x, c.y]);
      if (!str || fill === 'none' || fill === 'transparent' || css.visibility === 'hidden' || (clip && !holds(clip, p))) continue;
      const size = parseFloat(css['font-size'] ?? '16') * scaleOf(m);
      const bold = css['font-weight'] === 'bold' || Number(css['font-weight']) >= 600;
      const iso = (css['font-family'] ?? '').includes(ISO_FONT);
      out.push({ k: 'text', at: p, s: str, size, iso, width: o.measure(str, size, bold, iso), angle: Math.atan2(m[1], m[0]), anchor: css['text-anchor'] ?? 'start', bold, layer: `${c.st.layer} Text`, ink: inkOf(rgbOf(fill)) });
    }
  };

  const walk = (t: SvgTree, from: State) => {
    if (t.attrs['data-cad'] === 'skip') return;
    const s = read(t, from);
    if (s.css.visibility === 'hidden') return;
    const n = (k: string) => parseFloat(t.attrs[k] ?? '0');
    const k = scaleOf(s.m);
    if (t.tag === 'svg' || t.tag === 'g') { for (const e of t.kids) if (typeof e !== 'string') walk(e, s); }
    else if (t.tag === 'text') text(t, s);
    else if (t.tag === 'line') shape([{ pts: [[n('x1'), n('y1')], [n('x2'), n('y2')]], closed: false }], s);
    else if (t.tag === 'polyline' || t.tag === 'polygon') {
      const a = numbers(t.attrs.points);
      shape([{ pts: Array.from({ length: a.length >> 1 }, (_, i): P => [a[2 * i], a[2 * i + 1]]), closed: t.tag === 'polygon' }], s);
    } else if (t.tag === 'path') shape(pathSubs(t.attrs.d ?? '', k), s);
    else if (t.tag === 'rect') {
      const b = rectOf(t);
      if (b.x1 <= b.x0 || b.y1 <= b.y0) return;
      const r = Math.min(n(t.attrs.rx != null ? 'rx' : 'ry'), (b.x1 - b.x0) / 2, (b.y1 - b.y0) / 2);
      shape(r > 0
        ? pathSubs(`M${b.x0 + r} ${b.y0} H${b.x1 - r} A${r} ${r} 0 0 1 ${b.x1} ${b.y0 + r} V${b.y1 - r} A${r} ${r} 0 0 1 ${b.x1 - r} ${b.y1} H${b.x0 + r} A${r} ${r} 0 0 1 ${b.x0} ${b.y1 - r} V${b.y0 + r} A${r} ${r} 0 0 1 ${b.x0 + r} ${b.y0} Z`, k)
        : [{ pts: cornersOf(b), closed: true }], s);
    } else if (t.tag === 'circle' || t.tag === 'ellipse') {
      const [rx, ry] = t.tag === 'circle' ? [n('r'), n('r')] : [n('rx'), n('ry')];
      if (!(rx > 0 && ry > 0)) return;
      const c: P = [n('cx'), n('cy')];
      const count = Math.max(8, Math.ceil((2 * Math.PI) / stepOf(Math.max(rx, ry) * k)));
      const even = Math.abs(Math.hypot(s.m[0], s.m[1]) - Math.hypot(s.m[2], s.m[3])) < 1e-9;
      shape([{ pts: Array.from({ length: count }, (_, i): P => { const a = (2 * Math.PI * i) / count; return [c[0] + rx * Math.cos(a), c[1] + ry * Math.sin(a)]; }), closed: true }], s, rx === ry && even ? { c, r: rx } : undefined);
    }
    // anything else (pictures, titles, definitions) has no place in a DWG
  };
  walk(root, { m: [1, 0, 0, 1, 0, 0], css: {}, opacity: 1, layer: o.layer, clip: null });
  return out;
}

/** Straight pieces that continue each other, as one line. */
function joined(prims: Prim[]): Prim[] {
  const out: Prim[] = [];
  const ends = new Map<string, Prim & { k: 'line' }>();
  const key = (p: P, a: number) => `${a.toFixed(3)} ${p[0].toFixed(4)} ${p[1].toFixed(4)}`;
  const segs = prims.flatMap((q) => {
    if (q.k !== 'line' || q.pts.length !== 2) { out.push(q); return []; }
    const [p, e] = q.pts;
    return [{ ...q, pts: p[0] - e[0] > 1e-6 || (Math.abs(p[0] - e[0]) <= 1e-6 && p[1] > e[1]) ? [e, p] : [p, e] }];
  }).sort((a, b) => a.pts[0][0] - b.pts[0][0] || a.pts[0][1] - b.pts[0][1]);
  for (const s of segs) {
    const [p, e] = s.pts;
    const a = Math.atan2(e[1] - p[1], Math.abs(e[0] - p[0]) < 1e-6 ? 0 : e[0] - p[0]);
    const had = ends.get(key(p, a));
    if (had) had.pts = [had.pts[0], e]; else out.push(s);
    ends.set(key(e, a), had ?? s);
  }
  return out;
}

// ------------------------------------------------------------------ the drawing file

/** Capitals of Arial are this much of the font size; CAD text is measured by its capitals. */
const CAPS = 0.716;
const WEIGHTS = Object.values(LineWeightType).filter((v): v is number => typeof v === 'number' && v > 0);
const weightOf = (mm: number): LineWeightType => WEIGHTS.reduce((a, b) => (Math.abs(b - mm * 100) < Math.abs(a - mm * 100) ? b : a));

/** Everything inside an odd number of the rings, filled. */
function solid(rings: XYZ[][]): Hatch {
  const h = new Hatch();
  h.isSolid = true;
  h.pattern = HatchPattern.solid;
  h.paths = rings.map((ring) => {
    const edge = new HatchBoundaryPathPolyline();
    edge.isClosed = true;
    edge.vertices = ring;
    return new HatchBoundaryPath([edge]);
  });
  h.seedPoints = [new XY(rings[0][0].x, rings[0][0].y)];
  return h;
}

/** The sheets as one DWG: side by side in model space, one unit to the millimetre on paper. */
export function buildSheetsDwg(sheets: Prim[][], paper: { w: number; h: number; gap: number }): Uint8Array {
  const doc = new CadDocument(ACadVersion.AC1027);
  const ms = doc.modelSpace;
  if (!ms || !doc.header) throw new Error('CAD model space unavailable');
  const right = sheets.length * (paper.w + paper.gap) - paper.gap;
  doc.header.insUnits = UnitsType.Millimeters;
  doc.header.measurementUnits = MeasurementUnits.Metric;
  doc.header.modelSpaceExtMin = new XYZ(0, 0, 0);
  doc.header.modelSpaceExtMax = new XYZ(right, paper.h, 0);
  // AutoCAD reads the limits of the drawing from the model layout, and refuses the library's spline type 0
  doc.header.splineType = 6;
  for (const l of doc.layouts ?? []) if (!l.isPaperSpace) { l.minExtents = new XYZ(0, 0, 0); l.maxExtents = new XYZ(right, paper.h, 0); }
  // open on the first sheet
  for (const v of doc.vPorts ?? []) { v.center = new XY(paper.w / 2, paper.h / 2); v.viewHeight = paper.h * 1.1; }

  const layers = new Map<string, Layer>();
  const layerOf = (name: string) => {
    let l = layers.get(name);
    if (!l) { l = new Layer(name); l.color = new Color(7); doc.layers?.add(l); layers.set(name, l); }
    return l;
  };
  const styles = [['ARIAL', 'arial.ttf'], ['ARIAL BOLD', 'arialbd.ttf'], [ISO_FONT, 'isocpeur.ttf']].map(([name, file]) => {
    const s = new TextStyle(name);
    s.filename = file;
    doc.textStyles?.add(s);
    return s;
  });
  const dashes = new Map<string, LineType>();
  const dashOf = (d: number[]) => {
    const name = `DASH ${d.map((n) => Math.round(n * 100)).join('-')}`;
    let l = dashes.get(name);
    if (!l) {
      l = new LineType(name);
      l.description = `Dashes for the sheets, in 0.01 mm: ${d.map((n) => Math.round(n * 100)).join(', ')}`;
      for (const [i, n] of d.entries()) { const s = new LineTypeSegment(); s.length = i % 2 ? -n : n; l.addSegment(s); }
      doc.lineTypes?.add(l);
      dashes.set(name, l);
    }
    return l;
  };

  // a logo is drawn once, as a block one unit wide, and placed on every sheet
  const logos = new Map<Art, BlockRecord>();
  const logoOf = (art: Art) => {
    let b = logos.get(art);
    if (!b) {
      b = new BlockRecord(`LOGO ${logos.size + 1}`);
      doc.blockRecords?.add(b);
      for (const f of art.fills) {
        const h = solid(f.rings.map((r) => r.map(([x, y]) => new XYZ(x, -y, 0))));
        h.color = new Color(f.color >> 16, (f.color >> 8) & 255, f.color & 255);
        b.entities.add(h);
      }
      logos.set(art, b);
    }
    return b;
  };

  sheets.forEach((prims, i) => {
    const left = i * (paper.w + paper.gap);
    const xy = ([x, y]: P) => new XY(left + x, paper.h - y);
    const xyz = ([x, y]: P) => new XYZ(left + x, paper.h - y, 0);
    for (const q of prims) {
      if (q.k === 'art') {
        const e = new Insert(logoOf(q.art));
        e.insertPoint = xyz(q.at);
        e.xScale = e.yScale = e.zScale = q.width;
        e.layer = layerOf(q.layer);
        ms.entities.add(e);
        continue;
      }
      let e: Entity;
      if (q.k === 'text') {
        const t = new TextEntity(q.s);
        t.height = q.size * (q.iso ? ISO_CAPS : CAPS);
        t.rotation = q.angle ? -q.angle : 0;
        t.style = styles[q.iso ? 2 : q.bold ? 1 : 0];
        const back = q.anchor === 'middle' ? q.width / 2 : q.anchor === 'end' ? q.width : 0;
        // the insertion point is always the left end; centred and right-hand text hangs on the other one
        t.insertPoint = xyz([q.at[0] - back * Math.cos(q.angle), q.at[1] - back * Math.sin(q.angle)]);
        if (back) {
          t.alignmentPoint = xyz(q.at);
          t.horizontalAlignment = q.anchor === 'middle' ? TextHorizontalAlignment.Center : TextHorizontalAlignment.Right;
        }
        e = t;
      } else if (q.k === 'fill') {
        e = solid(q.rings.map((ring) => ring.map(xyz)));
      } else {
        if (q.k === 'circle') e = new Circle(xyz(q.c), q.r);
        else if (q.pts.length === 2) e = new Line(xyz(q.pts[0]), xyz(q.pts[1]));
        else {
          const l = new LwPolyline(q.pts.map((p) => new LwPolylineVertex(xy(p))));
          l.isClosed = q.closed;
          // dashes run on past the corners, which are closer together than one dash
          if (q.dash.length) l.flags |= LwPolylineFlags.Plinegen;
          e = l;
        }
        e.lineWeight = weightOf(q.width);
        if (q.dash.length) e.lineType = dashOf(q.dash);
      }
      e.layer = layerOf(q.layer);
      e.color = q.ink === 'fore' ? new Color(7) : new Color(q.ink >> 16, (q.ink >> 8) & 255, q.ink & 255);
      ms.entities.add(e);
    }
  });
  return DwgWriter.writeToBuffer(doc);
}

// Writing a long line takes many seconds, so the page starts this file again as a worker.
if ('importScripts' in globalThis) {
  self.onmessage = (e: MessageEvent<Parameters<typeof buildSheetsDwg>>) => {
    const bytes = buildSheetsDwg(...e.data);
    (self as unknown as Worker).postMessage(bytes);
  };
}
