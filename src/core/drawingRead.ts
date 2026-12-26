import { CrsId, enProblem, projectLL, unprojectEN } from './crs';
import { distanceM, LL, trueOffset } from './geo';
import type { OverlayItem } from './kmlImport';
import type { Crossing } from './lineDesign';
import { GroundRead, readGroundRows } from './surveyImport';
import type { TableRow } from './tableRead';
import type { Span, Structure } from './types';

// What a DXF drawing or a shapefile holds once it is read (dxfRead.ts, shpRead.ts), and what
// it becomes in the project: shapes of a drawing, surveyed ground levels or line crossings.
// The coordinates stay as they are in the file until the user has said what they mean.

export type DrawnKind = 'point' | 'text' | 'line' | 'area';
export const KIND_NAME: Record<DrawnKind, [one: string, many: string]> = { point: ['point', 'points'], text: ['text', 'texts'], line: ['line', 'lines'], area: ['area', 'areas'] };

export interface Drawn {
  kind: DrawnKind;
  layer: string;
  color: string;
  /** The words of a text; '' for anything else. */
  text: string;
  /** Corners as x, y, z, x, y, z …; z is NaN where the file has none. An area has its outer ring first, then its holes. */
  parts: number[][];
  /** Record of the shapefile it came from, counted from 0. */
  rec?: number;
}
export interface DrawnLayer { name: string; color: string; /** Switched off or frozen in the file. */ off?: boolean }
export interface DrawnFile {
  objects: Drawn[];
  layers: DrawnLayer[];
  /** The unit the file states; null = it states none. */
  unit: Unit | null;
  /** What is in the file but not read, by name. */
  left: { what: string; n: number }[];
  /** What the user has to know about the reading. */
  notes: string[];
}

export const MAX_DRAWING_MB = 50;
/** Corners in one drawing: more would fill the memory of the page. */
export const MAX_CORNERS = 1_000_000;
/** Every point and text is a pin of its own on the map. */
export const MAX_PINS = 5000;
export const MAX_SHAPES = 20000;

export type Unit = 'm' | 'mm' | 'cm' | 'km' | 'ft' | 'usft' | 'in';
export const UNITS: { id: Unit; label: string; m: number }[] = [
  { id: 'm', label: 'Metres', m: 1 }, { id: 'mm', label: 'Millimetres', m: 0.001 }, { id: 'cm', label: 'Centimetres', m: 0.01 }, { id: 'km', label: 'Kilometres', m: 1000 },
  { id: 'ft', label: 'Feet', m: 0.3048 }, { id: 'usft', label: 'US survey feet', m: 1200 / 3937 }, { id: 'in', label: 'Inches', m: 0.0254 },
];
const metres = (u: Unit) => UNITS.find((q) => q.id === u)!.m;

/** What the numbers of the file mean. */
export interface Frame {
  /** 'll' = WGS 84 longitude (x) and latitude (y) in degrees; levels are then in metres. */
  crs: CrsId | 'll';
  unit: Unit;
  /** x is the northing (or latitude) and y the easting (or longitude). */
  swap: boolean;
}

export class Stopped extends Error {}
/** Gives the page a turn when work has held it up for a while. Throws `Stopped` once the work is no longer wanted. */
export function pacer(stopped: () => boolean = () => false): () => Promise<void> {
  let last = performance.now();
  return async () => {
    if (performance.now() - last < 30) return;
    await new Promise((r) => setTimeout(r, 0));
    if (stopped()) throw new Stopped();
    last = performance.now();
  };
}

// ---------------------------------------------------------------- places

/** Easting, northing (or longitude, latitude) and level in metres of a corner. */
function meant(x: number, y: number, z: number, f: Frame): [number, number, number] {
  const k = f.crs === 'll' ? 1 : metres(f.unit);
  return f.swap ? [y * k, x * k, z * k] : [x * k, y * k, z * k];
}
// a millimetre: longer numbers only fill the browser's storage
const round8 = (v: number) => Math.round(v * 1e8) / 1e8;

/** Longitude and latitude, or null outside the Philippines and its waters (the limits of the survey import). */
export function placeOf(x: number, y: number, f: Frame): [number, number] | null {
  const [a, b] = meant(x, y, 0, f);
  if (!isFinite(a) || !isFinite(b) || (f.crs !== 'll' && enProblem(a, b))) return null;
  const p = f.crs === 'll' ? { lng: a, lat: b } : unprojectEN(f.crs, a, b);
  return p.lng >= 114 && p.lng <= 127.5 && p.lat >= 3.5 && p.lat <= 22 ? [round8(p.lng), round8(p.lat)] : null;
}

/** Places of the corners of an object, ring by ring, in the order of its parts. */
export type Placed = [number, number][][];

/** Every object on the map; null for one that is not wholly in the Philippines. */
export async function placeAll(objects: Drawn[], f: Frame, pace = pacer()): Promise<(Placed | null)[]> {
  const out: (Placed | null)[] = [];
  let n = 0;
  for (const o of objects) {
    let placed: Placed | null = [];
    for (const part of o.parts) {
      const ring: [number, number][] = [];
      for (let i = 0; i < part.length; i += 3) {
        const p = placeOf(part[i], part[i + 1], f);
        if (++n % 500 === 0) await pace();
        if (!p) { placed = null; break; }
        ring.push(p);
      }
      if (!placed) break;
      placed.push(ring);
    }
    out.push(placed);
    if (++n % 500 === 0) await pace();
  }
  return out;
}

/** Share (0 to 1) of the objects that would lie in the Philippines, from a sample. */
export function share(objects: Drawn[], f: Frame): number {
  const step = Math.max(1, Math.floor(objects.length / 200));
  let n = 0;
  let good = 0;
  for (let i = 0; i < objects.length; i += step) { n++; if (placeOf(objects[i].parts[0][0], objects[i].parts[0][1], f)) good++; }
  return n ? good / n : 0;
}

/** Another reading of the numbers that fits when this one does not. Only offered, never taken by itself. */
export function betterFrame(objects: Drawn[], f: Frame): Frame | null {
  if (share(objects, f) >= 0.5) return null;
  const tries: Frame[] = [{ ...f, swap: !f.swap }, ...(f.crs === 'll' ? [] : UNITS.filter((u) => u.id !== f.unit).map((u) => ({ ...f, unit: u.id })))];
  return tries.find((t) => share(objects, t) >= 0.5) ?? null;
}

/** Objects that lie outside the area the system is meant for. */
export function outsideSystem(placed: (Placed | null)[], crs: Frame['crs']): number {
  return crs === 'll' ? 0 : placed.filter((p) => p && projectLL(p[0][0][0], p[0][0][1], crs).outside).length;
}

/** Smallest and largest x and y as they are in the file. */
export function extent(objects: Drawn[]): [number, number, number, number] | null {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const o of objects) for (const p of o.parts) for (let i = 0; i < p.length; i += 3) {
    b[0] = Math.min(b[0], p[i]); b[1] = Math.min(b[1], p[i + 1]); b[2] = Math.max(b[2], p[i]); b[3] = Math.max(b[3], p[i + 1]);
  }
  return isFinite(b[0]) ? b : null;
}

// ---------------------------------------------------------------- a drawing on the map

export function toItem(o: Drawn, at: Placed, name: string, folder: string): OverlayItem {
  return {
    kind: o.kind === 'line' || o.kind === 'area' ? o.kind : 'pin', name: name.slice(0, 200), folder,
    coords: o.kind === 'area' ? at : o.kind === 'line' ? at[0] : at[0][0],
    color: o.color, opacity: 1, width: 2, fillColor: o.color, fillOpacity: 0.25, fill: o.kind === 'area', outline: true, pinColor: o.color, pinScale: 0.7,
  };
}

// ---------------------------------------------------------------- levels

/**
 * The layers whose points (or lines) have levels. Drawings made flat have 0 everywhere, so 0 for
 * everything in a layer means that no level was given, not that the ground is at the sea.
 */
export function layersWithLevel(objects: Drawn[], kind: 'point' | 'line'): Set<string> {
  const out = new Set<string>();
  for (const o of objects) {
    if (o.kind !== kind || out.has(o.layer)) continue;
    for (let i = 2; i < o.parts[0].length; i += 3) if (isFinite(o.parts[0][i]) && o.parts[0][i] !== 0) { out.add(o.layer); break; }
  }
  return out;
}

export interface DrawnGround extends GroundRead {
  /** Points without any level: they are not taken. */
  flat: number;
  /** Points at exactly 0 in a layer where others have a level. */
  zero: number;
}
/**
 * Points of the drawing as surveyed ground, read by the same rules as a survey table. `levelOf` = the
 * level from a field of the shapefile (m), in place of the one of the point itself.
 */
export function groundOf(objects: Drawn[], f: Frame, levelOf?: (o: Drawn) => number | string): DrawnGround {
  const with_ = layersWithLevel(objects, 'point');
  const rows: TableRow[] = [];
  let flat = 0;
  let zero = 0;
  for (const o of objects) {
    if (o.kind !== 'point') continue;
    if (!levelOf && !with_.has(o.layer)) { flat++; continue; }
    const [x, y, z] = meant(o.parts[0][0], o.parts[0][1], o.parts[0][2], f);
    const level = levelOf ? levelOf(o) : isFinite(z) ? z : '';
    if (level === 0) zero++;
    rows.push({ n: rows.length + 1, cells: [x, y, level, o.layer] });
  }
  const columns = f.crs === 'll' ? { lng: 0, lat: 1, z: 2, desc: 3 } : { e: 0, n: 1, z: 2, desc: 3 };
  return { ...readGroundRows(rows, { columns, form: f.crs === 'll' ? 'll' : 'en', crs: f.crs === 'll' ? 'utm-51' : f.crs, mark: '.' }), flat, zero };
}

// ---------------------------------------------------------------- the project's lines

interface Leg { id: string; A: Structure; B: Structure; w: number; e: number; s: number; n: number }
const legsOf = (structures: Record<string, Structure>, spans: Record<string, Span>): Leg[] =>
  Object.values(spans).filter((s) => structures[s.a] && structures[s.b]).map((s) => {
    const [A, B] = [structures[s.a], structures[s.b]];
    return { id: s.id, A, B, w: Math.min(A.lng, B.lng), e: Math.max(A.lng, B.lng), s: Math.min(A.lat, B.lat), n: Math.max(A.lat, B.lat) };
  });

const CELL = 0.01;
/** The spans near a box, without going through all of them for every piece of a big drawing. */
function nearLegs(legs: Leg[]) {
  const cells = new Map<string, Leg[]>();
  const wide: Leg[] = [];
  const range = (w: number, s: number, e: number, n: number) => [Math.floor(w / CELL), Math.floor(s / CELL), Math.floor(e / CELL), Math.floor(n / CELL)];
  for (const l of legs) {
    const [x0, y0, x1, y1] = range(l.w, l.s, l.e, l.n);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 100) { wide.push(l); continue; }
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = `${x},${y}`; const had = cells.get(k); if (had) had.push(l); else cells.set(k, [l]); }
  }
  return (w: number, s: number, e: number, n: number): Iterable<Leg> => {
    const [x0, y0, x1, y1] = range(w, s, e, n);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 100) return legs;
    if (x0 === x1 && y0 === y1 && !wide.length) return cells.get(`${x0},${y0}`) ?? [];
    const out = new Set(wide);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (const l of cells.get(`${x},${y}`) ?? []) out.add(l);
    return out;
  };
}

export interface DrawnCrossing extends LL {
  /** Stays the same while the layers and the coordinate system do. */
  key: string;
  /** Index of the line among the objects. */
  at: number;
  span: string;
  /** Level of the drawn line there (m); null = the file has none. */
  z: number | null;
}

/** A crossing entered this close (m) is the same one. */
const SAME_M = 2;

/** Where the lines of the drawing pass the project's lines in plan. `pick` = the objects that count. */
export function crossingsOf(objects: Drawn[], placed: (Placed | null)[], pick: (i: number) => boolean, f: Frame, structures: Record<string, Structure>, spans: Record<string, Span>, have: Record<string, Crossing> = {}): { list: DrawnCrossing[]; had: number } {
  const legs = legsOf(structures, spans);
  const near = nearLegs(legs);
  const levels = layersWithLevel(objects, 'line');
  const known = Object.values(have);
  const list: DrawnCrossing[] = [];
  let had = 0;
  objects.forEach((o, i) => {
    const line = placed[i]?.[0];
    if (o.kind !== 'line' || !line || !pick(i)) return;
    const flat = o.parts[0];
    // a flat line among others with levels has no level of its own either
    const level = levels.has(o.layer) && line.some((_, k) => isFinite(flat[k * 3 + 2]) && flat[k * 3 + 2] !== 0);
    const times = new Map<string, number>();
    const mine: LL[] = [];
    for (let k = 1; k < line.length; k++) {
      const [p, q] = [line[k - 1], line[k]];
      const [w, s, e, n] = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
      for (const l of near(w, s, e, n)) {
        if (l.w > e || l.e < w || l.s > n || l.n < s) continue;
        const [bx, by] = trueOffset(l.A, l.B);
        const [px, py] = trueOffset(l.A, { lng: p[0], lat: p[1] });
        const [qx, qy] = trueOffset(l.A, { lng: q[0], lat: q[1] });
        const [dx, dy] = [qx - px, qy - py];
        const det = bx * dy - by * dx;
        if (Math.abs(det) < 1e-9) continue; // side by side
        const t = (px * dy - py * dx) / det; // along the span
        const u = (px * by - py * bx) / det; // along the piece
        if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) continue;
        const at = { lng: p[0] + (q[0] - p[0]) * u, lat: p[1] + (q[1] - p[1]) * u };
        // at a structure, or at a corner of the drawn line, two pieces meet: that is one crossing
        if (mine.some((c) => distanceM(c, at) < 0.1)) continue;
        mine.push(at);
        if (known.some((c) => distanceM(c, at) <= SAME_M)) { had++; continue; }
        const [z0, z1] = [flat[(k - 1) * 3 + 2], flat[k * 3 + 2]];
        const z = level && isFinite(z0) && isFinite(z1) ? meant(0, 0, z0 + (z1 - z0) * u, f)[2] : null;
        const no = times.get(l.id) ?? 0;
        times.set(l.id, no + 1);
        list.push({ key: `${i}|${l.id}|${no}`, at: i, span: l.id, ...at, z });
      }
    }
  });
  return { list, had };
}

/** Metres in a degree of longitude and of latitude around a place: near enough for "about 1.2 km", and quick. */
const perDegree = (a: LL): [number, number] => trueOffset({ lng: a.lng - 0.5, lat: a.lat }, { lng: a.lng + 0.5, lat: a.lat }).slice(0, 1).concat(trueOffset({ lng: a.lng, lat: a.lat - 0.5 }, { lng: a.lng, lat: a.lat + 0.5 })[1]) as [number, number];

/** Distance (m) from the nearest corner of the drawing to the project's lines, or its structures while there are none. Big drawings are sampled. */
export function distanceToLines(placed: (Placed | null)[], structures: Record<string, Structure>, spans: Record<string, Span>): { m: number; to: 'line' | 'structure' } | null {
  const legs = legsOf(structures, spans).map((l) => ({ A: l.A, b: trueOffset(l.A, l.B), k: perDegree(l.A) }));
  const to = legs.length ? 'line' : 'structure';
  if (!legs.length) for (const s of Object.values(structures)) legs.push({ A: s, b: [0, 0], k: perDegree(s) });
  const all = placed.reduce((n, p) => n + (p?.reduce((k, r) => k + r.length, 0) ?? 0), 0);
  if (!legs.length || !all) return null;
  const step = Math.max(1, Math.ceil((all * legs.length) / 2e6));
  let best = Infinity;
  let i = 0;
  for (const p of placed) for (const ring of p ?? []) for (const [lng, lat] of ring) {
    if (i++ % step) continue;
    for (const { A, b, k } of legs) {
      const x = (lng - A.lng) * k[0];
      const y = (lat - A.lat) * k[1];
      const t = Math.max(0, Math.min(1, (x * b[0] + y * b[1]) / (b[0] ** 2 + b[1] ** 2 || 1)));
      best = Math.min(best, Math.hypot(x - b[0] * t, y - b[1] * t));
    }
  }
  return { m: best, to };
}
