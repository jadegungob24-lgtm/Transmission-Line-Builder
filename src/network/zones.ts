import type { VoltageId } from '../catalog/voltages';
import { clearanceTarget, LandUse, useClearance, Zone } from '../core/lineDesign';
import type { Span, Structure } from '../core/types';
import { spansAt } from './connectivity';
import { nearestOnSpan, SNAP_M } from './crossings';
import { lineRoute } from './profile';

// Land use along the lines: each zone runs from one place on a line to another and
// sets the ground clearance the conductors must keep there.

export interface SpanZone {
  id: string;
  use: LandUse;
  /** Part of the span it covers, from the span's first structure (0–1). */
  t0: number;
  t1: number;
  clearance?: number;
}
export interface ZoneMap {
  /** Zones on each span. */
  on: Map<string, SpanZone[]>;
  /** Zones that are not on any line any more. */
  lost: string[];
}

let last: { st: unknown; sp: unknown; z: unknown; out: ZoneMap } | null = null;

export function zonesOnSpans(structures: Record<string, Structure>, spans: Record<string, Span>, zones: Record<string, Zone>): ZoneMap {
  if (last && last.st === structures && last.sp === spans && last.z === zones) return last.out;
  const on: ZoneMap['on'] = new Map();
  const lost: string[] = [];
  const list = Object.values(spans).filter((s) => structures[s.a] && structures[s.b]);
  const find = (p: { lng: number; lat: number }) => {
    const out: { sp: Span; t: number; d: number }[] = [];
    for (const sp of list) {
      const n = nearestOnSpan(structures[sp.a], structures[sp.b], p);
      if (n.d <= SNAP_M) out.push({ sp, ...n });
    }
    out.sort((a, b) => a.d - b.d);
    // only the nearest line, but both spans that meet at a tower
    return out.filter((o) => o.d <= out[0].d + 0.5);
  };
  const add = (sp: Span, z: Zone, a: number, b: number) => {
    const t0 = Math.min(a, b);
    const t1 = Math.max(a, b);
    if (t1 - t0 < 1e-9) return;
    on.set(sp.id, [...(on.get(sp.id) ?? []), { id: z.id, use: z.use, t0, t1, clearance: z.clearance }]);
  };
  const beside = spansAt(spans);
  const place = (z: Zone): boolean => {
    const A = find(z.a);
    const B = find(z.b);
    for (const a of A) {
      const same = B.find((b) => b.sp.id === a.sp.id);
      if (same) { add(a.sp, z, a.t, same.t); return true; }
      const route = lineRoute({ kind: 'span', id: a.sp.id }, structures, spans, beside);
      if (!route) continue;
      const at = (sp: Span) => route.findIndex((id, i) => i < route.length - 1 && ((id === sp.a && route[i + 1] === sp.b) || (id === sp.b && route[i + 1] === sp.a)));
      const i = at(a.sp);
      const other = B.find((b) => at(b.sp) >= 0);
      if (i < 0 || !other) continue;
      const j = at(other.sp);
      const [lo, hi] = i < j ? [{ ...a, k: i }, { ...other, k: j }] : [{ ...other, k: j }, { ...a, k: i }];
      for (let k = lo.k; k <= hi.k; k++) {
        const sp = list.find((s) => (s.a === route[k] && s.b === route[k + 1]) || (s.b === route[k] && s.a === route[k + 1]));
        if (!sp) continue;
        // positions along the route's direction, turned back to the span's own
        const own = (t: number) => (sp.a === route[k] ? t : 1 - t);
        add(sp, z, k === lo.k ? lo.t : own(0), k === hi.k ? hi.t : own(1));
      }
      return true;
    }
    return false;
  };
  for (const z of Object.values(zones)) if (!place(z)) lost.push(z.id);
  const out = { on, lost };
  last = { st: structures, sp: spans, z: zones, out };
  return out;
}

/** The ground clearance to keep at a place on a span: the strictest zone there, else the line's. */
export function clearanceAt(voltage: VoltageId, zones: SpanZone[] | undefined, t: number): { need: number; zone: SpanZone | null } {
  let best: { need: number; zone: SpanZone } | null = null;
  for (const z of zones ?? []) {
    if (t < z.t0 || t > z.t1) continue;
    const need = z.clearance ?? useClearance(voltage, z.use) ?? clearanceTarget(voltage);
    if ((!best || need > best.need)) best = { need, zone: z };
  }
  return best ?? { need: clearanceTarget(voltage), zone: null };
}
