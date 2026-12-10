import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { enuOffset, LL } from '../core/geo';
import { structureTag } from '../core/store';
import type { Span, Structure } from '../core/types';

// Right-of-way (ROW) checks. Each span's ROW is the strip within its voltage's
// half-width (NGCP) either side of the centerline between its two structures.
// The rule: a structure's CENTRE must not stand inside the ROW of another
// transmission line. Two lines' ROW corridors may overlap or cross; only a tower
// centre inside another line's corridor counts. The spans a structure is part of
// (its own line, or lines meeting at it) never count against it.
// "ROW sharing allowed" (env.rowTriggerM) lets a tower centre stand up to that many
// metres inside another line's ROW, measured in from the ROW edge, before it counts.

export const rowHalf = (v: VoltageId) => VOLTAGES[v]?.rowHalfWidthM ?? 0;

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

const far = (p: LL, A: LL, B: LL, half: number) => {
  const pad = half / 100000 + 0.0005; // degrees, generous
  return p.lng < Math.min(A.lng, B.lng) - pad || p.lng > Math.max(A.lng, B.lng) + pad
    || p.lat < Math.min(A.lat, B.lat) - pad || p.lat > Math.max(A.lat, B.lat) + pad;
};

function describe(sp: Span, structures: Record<string, Structure>) {
  return `${structureTag(structures[sp.a])} – ${structureTag(structures[sp.b])} (${VOLTAGES[sp.voltage].label}, ±${rowHalf(sp.voltage)} m ROW)`;
}

/**
 * Is a structure centred at `p` inside the ROW of another line? Spans touching a
 * structure in `skip` (the structure itself and those it connects to) don't count.
 * Returns a warning or null.
 */
export function pointRowProblem(p: LL, skip: Set<string>, spans: Record<string, Span>, structures: Record<string, Structure>, allowM = 0): string | null {
  for (const sp of Object.values(spans)) {
    if (skip.has(sp.a) || skip.has(sp.b)) continue;
    const A = structures[sp.a];
    const B = structures[sp.b];
    if (!A || !B) continue;
    const half = rowHalf(sp.voltage);
    if (far(p, A, B, half)) continue;
    const depth = half - pointSegDist(p, A, B);
    if (triggers(depth, allowM)) return `Tower centre ${depth.toFixed(1)} m inside the ROW of ${describe(sp, structures)}${allowM > 0 ? ` – more than the ${allowM} m allowed` : ''}`;
  }
  return null;
}

/**
 * How far in from the ROW edge a tower centre may stand before it counts (the
 * "ROW sharing allowed" setting). 0 = any entry counts.
 */
const triggers = (depth: number, allowM: number) => depth > 0 && depth > allowM;

export interface TowerInRow {
  structure: string;
  span: string;
  text: string;
}

/** Existing structures whose centre stands inside another line's ROW. */
export function findTowersInRow(spans: Record<string, Span>, structures: Record<string, Structure>, allowM = 0, limit = 50): TowerInRow[] {
  const out: TowerInRow[] = [];
  const list = Object.values(spans);
  for (const st of Object.values(structures)) {
    if (out.length >= limit) break;
    for (const sp of list) {
      if (sp.a === st.id || sp.b === st.id) continue;
      const A = structures[sp.a];
      const B = structures[sp.b];
      if (!A || !B) continue;
      const half = rowHalf(sp.voltage);
      if (far(st, A, B, half)) continue;
      const depth = half - pointSegDist(st, A, B);
      if (!triggers(depth, allowM)) continue;
      out.push({
        structure: st.id, span: sp.id,
        text: `${structureTag(st)} ${depth.toFixed(1)} m inside the ROW of ${structureTag(A)}–${structureTag(B)} (${VOLTAGES[sp.voltage].label})`,
      });
      break;
    }
  }
  return out;
}
