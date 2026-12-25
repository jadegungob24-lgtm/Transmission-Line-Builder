import { VOLTAGES } from '../catalog/voltages';
import { layoutSpan, wireHeightAt } from '../conductors/spanWires';
import { gridLine } from '../core/crs';
import { LL, trueOffset } from '../core/geo';
import { GapFrom } from '../catalog/clearances';
import { Condition, Crossing, crossingName, gapNeed } from '../core/lineDesign';
import { hasElev } from '../core/terrain';
import type { Span, Structure } from '../core/types';

// Where the project's lines pass other lines: the ones entered by hand at a surveyed
// height, and the project's own lines that cross each other in plan. The gap is the
// vertical distance between the wires at that place.

export interface CrossPoint extends LL {
  key: string;
  /** Id of the hand-entered crossing; null = found between two lines of the project. */
  manual: string | null;
  kv: number;
  comm?: true;
  label: string;
  /** Elevation of the crossing wire nearest to ours (m). */
  z: number;
  span: string;
  /** Position along the span, 0 at its first structure. */
  t: number;
  /** Our nearest conductor and earth wire there: elevation and vertical gap (m). */
  cond: { z: number; gap: number } | null;
  gw: { z: number; gap: number } | null;
  /** The gap that is judged: the one nearest to its minimum, or furthest below it. */
  gap: number;
  min: number | null;
  minBy: GapFrom | 'own' | null;
  /** Whether it is measured to the shield wire or OPGW of the other line. */
  toGw: boolean;
  low: boolean;
  /** False while a structure's ground elevation is not read yet. */
  known: boolean;
}

/** A hand-entered crossing belongs to the nearest span within this distance (m). */
export const SNAP_M = 40;

/** What is left of a gap over its minimum (m); the worst of several has the least. */
export const spare = (c: { gap: number; min: number | null }) => c.gap - (c.min ?? 0);

interface Wire { kind: 0 | 1; z: number }
type Need = ReturnType<typeof gapNeed>;

function wiresAt(sp: Span, structures: Record<string, Structure>, t: number, at: Condition) {
  const A = structures[sp.a];
  return layoutSpan(sp, A, structures[sp.b], at).wires.map((w) => ({ kind: w.kind, z: A.elev + wireHeightAt(w, t) }));
}

/** The pair of our wires of one kind and the crossing wires that has the least to spare. */
function nearest(ours: Wire[], kind: 0 | 1, theirs: Wire[], need: (ours: 0 | 1, other: 0 | 1) => Need) {
  let best: { z: number; gap: number; min: number | null; other: Wire; need: Need } | null = null;
  for (const w of ours) {
    if (w.kind !== kind) continue;
    for (const o of theirs) {
      const n = need(kind, o.kind);
      const pair = { z: w.z, gap: Math.abs(o.z - w.z), min: n?.m ?? null, other: o, need: n };
      if (!best || spare(pair) < spare(best)) best = pair;
    }
  }
  return best;
}

function make(base: Pick<CrossPoint, 'key' | 'manual' | 'kv' | 'comm' | 'label' | 'lng' | 'lat' | 't'>, sp: Span, structures: Record<string, Structure>, theirs: Wire[], known: boolean, at: Condition, own?: number): CrossPoint | null {
  const ours = wiresAt(sp, structures, base.t, at);
  const kv = VOLTAGES[sp.voltage].kv;
  const need = (me: 0 | 1, other: 0 | 1): Need => (own ? { m: own, by: 'own' } : gapNeed({ kv, gw: me === 1 }, { kv: base.kv, comm: base.comm, gw: other === 1 }));
  const cond = nearest(ours, 0, theirs, need);
  const gw = nearest(ours, 1, theirs, need);
  const close = cond && gw ? (spare(gw) < spare(cond) ? gw : cond) : cond ?? gw;
  if (!close) return null;
  const { min } = close;
  const ok = known && hasElev(structures[sp.a]) && hasElev(structures[sp.b]);
  return {
    ...base, span: sp.id, z: close.other.z, gap: close.gap, min, minBy: close.need?.by ?? null, toGw: close.other.kind === 1, known: ok, low: ok && min != null && close.gap < min - 0.005,
    cond: cond && { z: cond.z, gap: cond.gap }, gw: gw && { z: gw.z, gap: gw.gap },
  };
}

/** The place on the span nearest to a point: 0–1 along it, and how far away it is (m). */
export function nearestOnSpan(A: LL, B: LL, p: LL): { t: number; d: number } {
  const [bx, by] = trueOffset(A, B);
  const [px, py] = trueOffset(A, p);
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / (bx * bx + by * by || 1)));
  return { t, d: Math.hypot(px - bx * t, py - by * t) };
}

/** `cond` = the condition both lines are taken at (one entered by hand stays at its height); `theirs` = another one for the line that is crossed. */
export function findCrossings(structures: Record<string, Structure>, spans: Record<string, Span>, manual: Record<string, Crossing>, cond: Condition = 'hot', theirs: Condition = cond): CrossPoint[] {
  const out: CrossPoint[] = [];
  const list = Object.values(spans).filter((s) => structures[s.a] && structures[s.b]);

  for (const c of Object.values(manual)) {
    let best: { sp: Span; t: number; d: number } | null = null;
    for (const sp of list) {
      const n = nearestOnSpan(structures[sp.a], structures[sp.b], c);
      if (n.d <= SNAP_M && (!best || n.d < best.d)) best = { sp, ...n };
    }
    if (!best) continue;
    const p = make({ key: c.id, manual: c.id, kv: c.kv, comm: c.comm, label: c.note || crossingName(c), lng: c.lng, lat: c.lat, t: best.t }, best.sp, structures, [{ kind: 0, z: c.z }], true, cond, c.min);
    if (p) out.push(p);
  }

  // the project's own lines: spans that meet in plan without sharing a structure
  const box = list.map((sp) => {
    const a = structures[sp.a];
    const b = structures[sp.b];
    return { sp, a, b, w: Math.min(a.lng, b.lng), e: Math.max(a.lng, b.lng), s: Math.min(a.lat, b.lat), n: Math.max(a.lat, b.lat) };
  }).sort((p, q) => p.w - q.w);
  for (let i = 0; i < box.length; i++) {
    const P = box[i];
    for (let j = i + 1; j < box.length && box[j].w <= P.e; j++) {
      const Q = box[j];
      if (Q.s > P.n || Q.n < P.s) continue;
      if (P.sp.a === Q.sp.a || P.sp.a === Q.sp.b || P.sp.b === Q.sp.a || P.sp.b === Q.sp.b) continue;
      const rx = P.b.lng - P.a.lng, ry = P.b.lat - P.a.lat;
      const qx = Q.b.lng - Q.a.lng, qy = Q.b.lat - Q.a.lat;
      const det = rx * qy - ry * qx;
      if (Math.abs(det) < 1e-18) continue;
      const dx = Q.a.lng - P.a.lng, dy = Q.a.lat - P.a.lat;
      const t = (dx * qy - dy * qx) / det;
      const u = (dx * ry - dy * rx) / det;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const at = { lng: P.a.lng + rx * t, lat: P.a.lat + ry * t };
      for (const [me, tt, other, ot] of [[P.sp, t, Q.sp, u], [Q.sp, u, P.sp, t]] as const) {
        const kv = VOLTAGES[other.voltage].kv;
        const known = hasElev(structures[other.a]) && hasElev(structures[other.b]);
        const p = make({ key: `${me.id}×${other.id}`, manual: null, kv, label: crossingName({ kv }), ...at, t: tt }, me, structures, wiresAt(other, structures, ot, theirs), known, cond);
        if (p) out.push(p);
      }
    }
  }
  return out;
}

/** Distance along the span to a crossing, from the end it is measured from (m). */
export const alongSpan = (c: CrossPoint, sp: Span, structures: Record<string, Structure>, from: string) =>
  gridLine(structures[sp.a], structures[sp.b]).length * (sp.a === from ? c.t : 1 - c.t);
