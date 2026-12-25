import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { enuOffset, LL } from '../core/geo';
import { structureTag } from '../core/store';
import type { Span, Structure } from '../core/types';

// Right-of-way (ROW) checks. Each span's ROW is the strip within its voltage's
// half-width (NGCP) either side of the centerline between its two structures.
// The rule: a structure's CENTRE must keep a minimum distance from the centerline
// of another transmission line. Two lines' ROW corridors may overlap or cross;
// only the tower centre counts. The spans a structure is part of (its own line,
// or lines meeting at it) never count against it.
// The minimum distance is the "Min. distance to other centerline" setting
// (design.rowGap, else env.rowMinCenterM); 0 means "use the other line's ROW half-width", i.e. the
// tower centre may not enter that line's ROW.

export const rowHalf = (v: VoltageId) => VOLTAGES[v]?.rowHalfWidthM ?? 0;

/** Required centerline-to-tower-centre distance (m) from a span of voltage `v`. */
export const minCenterDist = (v: VoltageId, minM = 0) => (minM > 0 ? minM : rowHalf(v));

/** Shortest distance (m) from point p to segment a-b, in a local plane. */
function pointSegDist(p: LL, a: LL, b: LL): number {
  const [ax, ay] = enuOffset(p, a);
  const [bx, by] = enuOffset(p, b);
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return Math.hypot(ax + dx * t, ay + dy * t);
}

const far = (p: LL, A: LL, B: LL, reach: number) => {
  const pad = reach / 100000 + 0.0005; // degrees, generous
  return p.lng < Math.min(A.lng, B.lng) - pad || p.lng > Math.max(A.lng, B.lng) + pad
    || p.lat < Math.min(A.lat, B.lat) - pad || p.lat > Math.max(A.lat, B.lat) + pad;
};

const why = (d: number) =>
  `${d.toFixed(1)} m from the centerline of`;

/**
 * Is a structure centred at `p` too close to the centerline of another line?
 * Spans touching a structure in `skip` (the structure itself and those it
 * connects to) don't count. `minM` = required distance (0 = that line's ROW
 * half-width). Returns a warning or null.
 */
export function pointRowProblem(p: LL, skip: Set<string>, spans: Record<string, Span>, structures: Record<string, Structure>, minM = 0): string | null {
  for (const sp of Object.values(spans)) {
    if (skip.has(sp.a) || skip.has(sp.b)) continue;
    const A = structures[sp.a];
    const B = structures[sp.b];
    if (!A || !B) continue;
    const need = minCenterDist(sp.voltage, minM);
    if (far(p, A, B, need)) continue;
    const d = pointSegDist(p, A, B);
    if (d < need) {
      return `Tower centre ${why(d)} ${structureTag(A)} – ${structureTag(B)} (${VOLTAGES[sp.voltage].label}); `
        + (minM > 0 ? `minimum is ${minM} m` : `inside its ±${rowHalf(sp.voltage)} m ROW`);
    }
  }
  return null;
}

export interface TowerInRow {
  structure: string;
  span: string;
  text: string;
}

/** Existing structures whose centre is too close to another line's centerline. */
export function findTowersInRow(spans: Record<string, Span>, structures: Record<string, Structure>, minM = 0, limit = 50): TowerInRow[] {
  const out: TowerInRow[] = [];
  // the box round each span is worked out once: every structure is held against every span
  const list = Object.values(spans).flatMap((sp) => {
    const A = structures[sp.a];
    const B = structures[sp.b];
    if (!A || !B) return [];
    const need = minCenterDist(sp.voltage, minM);
    const pad = need / 100000 + 0.0005; // degrees, as in far()
    return [{ sp, A, B, need, w: Math.min(A.lng, B.lng) - pad, e: Math.max(A.lng, B.lng) + pad, s: Math.min(A.lat, B.lat) - pad, n: Math.max(A.lat, B.lat) + pad }];
  });
  for (const st of Object.values(structures)) {
    if (out.length >= limit) break;
    const { lng, lat } = st;
    for (const { sp, A, B, need, w, e, s, n } of list) {
      if (lng < w || lng > e || lat < s || lat > n) continue;
      if (sp.a === st.id || sp.b === st.id) continue;
      const d = pointSegDist(st, A, B);
      if (d >= need) continue;
      out.push({
        structure: st.id, span: sp.id,
        text: `${structureTag(st)} ${why(d)} ${structureTag(A)}–${structureTag(B)} (${VOLTAGES[sp.voltage].label})`,
      });
      break;
    }
  }
  return out;
}
