import { VOLTAGES } from '../catalog/voltages';
import { LL, trueOffset } from '../core/geo';
import { hasElev } from '../core/terrain';
import type { Structure } from '../core/types';
import { nearestOnSpan, SNAP_M } from './crossings';
import type { Profile } from './profile';

// Things along a line that the drawing should show: trees, buildings, roads and rivers
// under or beside it, and a part of the circuit that continues underground.

export const NOTE_KINDS = ['tree', 'building', 'road', 'river', 'underground', 'other'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];
export const NOTE_LABEL: Record<NoteKind, string> = { tree: 'Tree', building: 'Building', road: 'Road', river: 'River', underground: 'Underground part', other: 'Other' };
/** Kinds that stand up from the ground, so they have a height and a gap to the wires. */
export const STANDING: readonly NoteKind[] = ['tree', 'building', 'other'];

export interface LineNote {
  id: string;
  kind: NoteKind;
  /** Where it is, or where it starts. Not used underground. */
  a?: LL;
  /** Where it ends, when it covers a stretch. */
  b?: LL;
  /** Height above ground (m). */
  height?: number;
  /** Underground: the end structure of a line it goes on from, and how far (m). */
  st?: string;
  length?: number;
  text?: string;
}

export function readNotes(d: any): Record<string, LineNote> {
  const out: Record<string, LineNote> = {};
  const at = (p: any): LL | undefined => (p && [p.lng, p.lat].every((v) => typeof v === 'number' && isFinite(v)) ? { lng: p.lng, lat: p.lat } : undefined);
  const num = (v: unknown, max: number) => (typeof v === 'number' && isFinite(v) && v > 0 && v <= max ? v : undefined);
  for (const n of Object.values<any>(d ?? {})) {
    if (!n || typeof n.id !== 'string' || !NOTE_KINDS.includes(n.kind)) continue;
    const text = typeof n.text === 'string' && n.text.trim() ? { text: n.text.trim().slice(0, 60) } : {};
    if (n.kind === 'underground') {
      const length = num(n.length, 100000);
      if (typeof n.st === 'string' && length) out[n.id] = { id: n.id, kind: n.kind, st: n.st, length, ...text };
      continue;
    }
    const a = at(n.a);
    if (!a) continue;
    const b = at(n.b);
    const height = STANDING.includes(n.kind) ? num(n.height, 200) : undefined;
    out[n.id] = { id: n.id, kind: n.kind, a, ...(b ? { b } : {}), ...(height ? { height } : {}), ...text };
  }
  return out;
}

export const noteTitle = (n: LineNote) => n.text ?? NOTE_LABEL[n.kind];

export interface PlacedNote {
  note: LineNote;
  /** Stretch of the line it covers; both the same for a single place. */
  x0: number;
  x1: number;
  /** The nearest it comes to the line, seen from above (m); 0 when it passes under it. */
  off: number;
  /** Ground and top at `at`, the place with the smallest gap (or the middle, without a height). */
  at: number;
  ground: number;
  top?: number;
  /** From its top straight up to the lowest conductor; only for things inside the corridor, on ground that is read. */
  gap?: number;
  /** It stands outside the corridor, where the wires are not above it. */
  beside: boolean;
}

const between = (a: LL, b: LL, k: number): LL => ({ lng: a.lng + (b.lng - a.lng) * k, lat: a.lat + (b.lat - a.lat) * k });

/** The part of a note, 0 to 1 from `a` to `b`, within SNAP_M of a span, and where it comes nearest to it. */
function reach(A: LL, B: LL, n: LineNote): { from: number; to: number; near: number; d: number } | null {
  if (!n.a) return null;
  const { a, b = n.a } = n;
  const far = (k: number) => nearestOnSpan(A, B, between(a, b, k)).d;
  const [bx, by] = trueOffset(A, B);
  const [px, py] = trueOffset(A, a);
  const [qx, qy] = trueOffset(A, b);
  const [ux, uy] = [qx - px, qy - py];
  const cross = bx * uy - by * ux;
  let near = 0;
  let d = far(0);
  // passing under the span, else nearest at an end of the note or beside an end of the span
  const k = (by * px - bx * py) / (cross || 1);
  const t = (px * uy - py * ux) / (cross || 1);
  if (cross && k >= 0 && k <= 1 && t >= 0 && t <= 1) { near = k; d = 0; }
  else {
    const uu = ux * ux + uy * uy || 1;
    for (const c of [1, -(px * ux + py * uy) / uu, ((bx - px) * ux + (by - py) * uy) / uu]) {
      const v = Math.max(0, Math.min(1, c));
      if (far(v) < d) { near = v; d = far(v); }
    }
  }
  if (d > SNAP_M) return null;
  // the distance only grows on either side of there
  const edge = (end: number) => {
    if (far(end) <= SNAP_M) return end;
    let [inside, outside] = [near, end];
    for (let i = 0; i < 40; i++) { const m = (inside + outside) / 2; if (far(m) <= SNAP_M) inside = m; else outside = m; }
    return inside;
  };
  return { from: edge(0), to: edge(1), near, d };
}

/** Whether any part of a note is near enough to the span from A to B to be drawn with it. */
export const noteOnSpan = (A: LL, B: LL, n: LineNote): boolean => reach(A, B, n) != null;

/** Where a place is on a drawn line; null when it is too far from it. */
function onLine(p: Profile, structures: Record<string, Structure>, q: LL): { x: number; d: number } | null {
  let best: { x: number; d: number } | null = null;
  for (const s of p.spans) {
    const A = structures[s.from];
    const B = structures[s.to];
    if (!A || !B) continue;
    const n = nearestOnSpan(A, B, q);
    if (n.d <= SNAP_M && (!best || n.d < best.d)) best = { x: s.x0 + n.t * s.length, d: n.d };
  }
  return best;
}

/** The notes of one line (not the underground ones), in order. `p` must be the line at its most sag. */
export function placeNotes(p: Profile, structures: Record<string, Structure>, notes: Record<string, LineNote>): PlacedNote[] {
  const out: PlacedNote[] = [];
  for (const note of Object.values(notes)) {
    if (!note.a) continue;
    // only the part of it that is near the line counts, whichever end that is at
    const parts = p.spans.flatMap((s) => reach(structures[s.from], structures[s.to], note) ?? []);
    if (!parts.length) continue;
    const nearest = parts.reduce((q, r) => (r.d < q.d ? r : q));
    const xs = [Math.min(...parts.map((q) => q.from)), nearest.near, Math.max(...parts.map((q) => q.to))]
      .flatMap((k) => onLine(p, structures, between(note.a!, note.b ?? note.a!, k))?.x ?? []);
    if (!xs.length) continue;
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const off = nearest.d;
    // the profile between its samples, at both ends and at every sample inside
    let worst: { x: number; ground: number; clear: number } | null = null;
    let near = 0; // checked this far to the side: further than the right-of-way
    let known = true;
    const middle = (x0 + x1) / 2;
    for (const s of p.spans) {
      if (s.x0 > x1 || s.x0 + s.length < x0) continue;
      near = Math.max(near, VOLTAGES[s.voltage].objectReachM);
      known &&= hasElev(structures[s.from]) && hasElev(structures[s.to]);
      const read = (x: number) => {
        const i = Math.max(1, s.pts.findIndex((q) => q.x >= x));
        const [u, v] = [s.pts[i - 1], s.pts[i]];
        const t = Math.max(0, Math.min(1, (x - u.x) / (v.x - u.x || 1)));
        return { x, ground: u.ground + (v.ground - u.ground) * t, clear: u.clear + (v.clear - u.clear) * t };
      };
      const lo = Math.max(x0, s.x0);
      const hi = Math.min(x1, s.x0 + s.length);
      const pts = note.height ? [read(lo), read(hi), ...s.pts.filter((q) => q.x > lo && q.x < hi)] : middle >= lo && middle <= hi ? [read(middle)] : [];
      for (const q of pts) if (!worst || (note.height && q.clear < worst.clear)) worst = { x: q.x, ground: q.ground, clear: q.clear };
    }
    if (!worst) continue;
    out.push({
      note, x0, x1, off, at: worst.x, ground: worst.ground, beside: off > near,
      ...(note.height ? { top: worst.ground + note.height, ...(off <= near && known ? { gap: worst.clear - note.height } : {}) } : {}),
    });
  }
  return out.sort((q, r) => q.x0 - r.x0);
}

/** The underground parts that go on from the first or last structure of a line. */
export function undergroundOf(route: string[], notes: Record<string, LineNote>): { note: LineNote; end: 'start' | 'end' }[] {
  return Object.values(notes).flatMap((note): { note: LineNote; end: 'start' | 'end' }[] => {
    if (note.kind !== 'underground') return [];
    if (note.st === route[route.length - 1]) return [{ note, end: 'end' }];
    return note.st === route[0] ? [{ note, end: 'start' }] : [];
  });
}

export interface LineNotes { placed: PlacedNote[]; ends: { note: LineNote; end: 'start' | 'end' }[] }
/** A profile that carries the notes of its line, so everything drawn from it shows the same ones. */
export interface NotedProfile extends Profile { notes?: LineNotes }

/** `p` must be the line at its most sag. Without notes on this line it is returned as it is. */
export function withNotes(p: Profile, structures: Record<string, Structure>, notes: Record<string, LineNote>): NotedProfile {
  const placed = placeNotes(p, structures, notes);
  const ends = undergroundOf(p.stations.map((s) => s.id), notes);
  return placed.length || ends.length ? { ...p, notes: { placed, ends } } : p;
}

/** Whether something comes closer to the conductors than the project allows. */
export const tooClose = (q: PlacedNote, min: number | undefined) => min != null && q.gap != null && q.gap < min;
