import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { enuOffset, LL } from '../core/geo';
import { structureTag } from '../core/store';
import type { Span, Structure } from '../core/types';

// Right-of-way (ROW) overlap checks. Each span's ROW is the strip within its voltage's
// half-width (NGCP) either side of the centerline between its two structures. Two
// spans' ROWs overlap when their centerlines come closer than the sum of their half
// widths. Spans that share a structure (the same line continuing, or lines meeting
// at a substation) are not counted: that is how lines are meant to join.

export interface RowSeg {
  a: LL;
  b: LL;
  half: number;
  /** Structures at the ends (to skip spans that share one). */
  ends: string[];
  voltage: VoltageId;
}

export const rowHalf = (v: VoltageId) => VOLTAGES[v]?.rowHalfWidthM ?? 0;

function segOf(sp: Span, structures: Record<string, Structure>): RowSeg | null {
  const A = structures[sp.a];
  const B = structures[sp.b];
  return A && B ? { a: A, b: B, half: rowHalf(sp.voltage), ends: [sp.a, sp.b], voltage: sp.voltage } : null;
}

/** Shortest distance (m) between segments p1-p2 and q1-q2, in a local plane. */
export function segSegDist(p1: LL, p2: LL, q1: LL, q2: LL): number {
  const o = p1;
  const P1 = [0, 0];
  const P2 = enuOffset(o, p2);
  const Q1 = enuOffset(o, q1);
  const Q2 = enuOffset(o, q2);
  const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;
  const d1 = [P2[0] - P1[0], P2[1] - P1[1]];
  const d2 = [Q2[0] - Q1[0], Q2[1] - Q1[1]];
  // proper intersection → 0
  const den = cross(d1[0], d1[1], d2[0], d2[1]);
  if (Math.abs(den) > 1e-9) {
    const t = cross(Q1[0] - P1[0], Q1[1] - P1[1], d2[0], d2[1]) / den;
    const u = cross(Q1[0] - P1[0], Q1[1] - P1[1], d1[0], d1[1]) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
  }
  const ptSeg = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
  };
  return Math.min(
    ptSeg(P1[0], P1[1], Q1[0], Q1[1], Q2[0], Q2[1]),
    ptSeg(P2[0], P2[1], Q1[0], Q1[1], Q2[0], Q2[1]),
    ptSeg(Q1[0], Q1[1], P1[0], P1[1], P2[0], P2[1]),
    ptSeg(Q2[0], Q2[1], P1[0], P1[1], P2[0], P2[1]),
  );
}

const bboxFar = (a: RowSeg, b: RowSeg) => {
  // quick reject in degrees (≈ 111 km per degree; pad by the corridor widths)
  const pad = (a.half + b.half) / 100000 + 0.0005;
  return Math.max(a.a.lng, a.b.lng) + pad < Math.min(b.a.lng, b.b.lng) || Math.max(b.a.lng, b.b.lng) + pad < Math.min(a.a.lng, a.b.lng)
    || Math.max(a.a.lat, a.b.lat) + pad < Math.min(b.a.lat, b.b.lat) || Math.max(b.a.lat, b.b.lat) + pad < Math.min(a.a.lat, a.b.lat);
};

function describe(sp: Span, structures: Record<string, Structure>) {
  const A = structures[sp.a];
  const B = structures[sp.b];
  return `${structureTag(A)} – ${structureTag(B)} (${VOLTAGES[sp.voltage].label}, ±${rowHalf(sp.voltage)} m ROW)`;
}

/**
 * Would a new span between `a` and `b` (voltage `v`) overlap the ROW of an existing
 * span? `skip` lists structure ids whose spans don't count (the span's own ends and,
 * when moving, the structure being moved). Returns a warning or null.
 */
export function spanRowProblem(
  a: LL, b: LL, v: VoltageId, skip: Set<string>, spans: Record<string, Span>, structures: Record<string, Structure>,
): string | null {
  const mine: RowSeg = { a, b, half: rowHalf(v), ends: [], voltage: v };
  for (const sp of Object.values(spans)) {
    if (skip.has(sp.a) || skip.has(sp.b)) continue;
    const o = segOf(sp, structures);
    if (!o || bboxFar(mine, o)) continue;
    if (segSegDist(a, b, o.a, o.b) < mine.half + o.half) return `ROW overlap with ${describe(sp, structures)}`;
  }
  return null;
}

/** Is a structure at `p` inside the ROW of a span not connected to `skip`? */
export function pointRowProblem(p: LL, skip: Set<string>, spans: Record<string, Span>, structures: Record<string, Structure>): string | null {
  const me: RowSeg = { a: p, b: p, half: 0, ends: [], voltage: 'v230' };
  for (const sp of Object.values(spans)) {
    if (skip.has(sp.a) || skip.has(sp.b)) continue;
    const o = segOf(sp, structures);
    if (!o || bboxFar(me, o)) continue;
    if (segSegDist(p, p, o.a, o.b) < o.half) return `Inside the ROW of ${describe(sp, structures)}`;
  }
  return null;
}

export interface RowOverlap {
  a: string;
  b: string;
  text: string;
}

/** Every pair of existing spans whose ROWs overlap (spans sharing a structure excluded). */
export function findRowOverlaps(spans: Record<string, Span>, structures: Record<string, Structure>, limit = 50): RowOverlap[] {
  const list = Object.values(spans).map((sp) => ({ sp, seg: segOf(sp, structures) })).filter((x) => x.seg) as { sp: Span; seg: RowSeg }[];
  const out: RowOverlap[] = [];
  for (let i = 0; i < list.length && out.length < limit; i++) {
    for (let j = i + 1; j < list.length && out.length < limit; j++) {
      const x = list[i];
      const y = list[j];
      if (x.seg.ends.some((e) => y.seg.ends.includes(e)) || bboxFar(x.seg, y.seg)) continue;
      if (segSegDist(x.seg.a, x.seg.b, y.seg.a, y.seg.b) < x.seg.half + y.seg.half) {
        const t = (sp: Span) => `${structureTag(structures[sp.a])}–${structureTag(structures[sp.b])}`;
        out.push({ a: x.sp.id, b: y.sp.id, text: `${t(x.sp)} (${VOLTAGES[x.sp.voltage].label}) × ${t(y.sp)} (${VOLTAGES[y.sp.voltage].label})` });
      }
    }
  }
  return out;
}
