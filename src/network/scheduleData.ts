import { angleText, spanOwners, stationsOf, structureLines, tensionStrings } from '../core/structureList';
import { DEF_BY_ID } from '../catalog/structures';
import { projectSt } from '../core/crs';
import { LineMeta, lineMeta } from '../core/explorer';
import type { LineDesign } from '../core/lineDesign';
import type { TakeoffRow } from '../core/takeoff';
import { hasElev } from '../core/terrain';
import type { Span, Structure } from '../core/types';
import { spansAt } from './connectivity';
import { lineTakeoff, spansOf } from './lineTakeoff';
import { checkLimits, LoadSpan, loadSpans, towerTypeOf, withoutWeights } from './loadSpans';

// The calculated part of the tower schedule. Nothing is worked out here that the Structure
// List and the quantities do not already use: this only puts their results per structure.
// A line is worked out again only when something on it changed.

export { angleText };

type Structures = Record<string, Structure>;
type Spans = Record<string, Span>;

export interface ScheduleLine {
  /** Its first span: stays the same while structures are added at the end. */
  key: string;
  route: string[];
  spans: string[];
  length: number;
}

/** What a structure has on one line. */
export interface OnLine {
  station: number;
  back: number | null;
  ahead: number | null;
  load: LoadSpan;
  /** The ground is known here and beside it, so the weight spans can be trusted. */
  level: boolean;
  /** Hardware and type by the quantity rules; null while the project has no rules. */
  take: TakeoffRow | null;
  /** Its counts for the span after it belong to its next span here: see `spanOwners`. */
  owns: boolean;
  /** Tension strings, as the Structure List counts them where nothing is typed. */
  tension: number | null;
  /** Where it goes past the limits of its tower type. */
  issues: string[];
}

export interface ScheduleData {
  lines: ScheduleLine[];
  /** Per structure, its values on each line it is on, by line number. */
  on: Map<string, Map<number, OnLine>>;
}

interface Kept { refs: unknown[]; length: number; rows: [string, OnLine][] }
export type LineCache = Map<string, Kept>;

export function scheduleData(structures: Structures, spans: Spans, design: LineDesign, meta: Record<string, LineMeta>, crs: string, cache: LineCache): ScheduleData {
  const beside = spansAt(spans);
  const routes = structureLines(structures, spans);
  const owners = spanOwners(routes, structures);
  const tension = (id: string) => tensionStrings(structures[id], structures, spans, beside.get(id) ?? []);
  const on: ScheduleData['on'] = new Map();
  const used = new Set<string>();
  const lines = routes.map((route, k): ScheduleLine => {
    const own = spansOf(route, spans, beside);
    const key = own[0] ?? route.join();
    used.add(key);
    const typed = own.length ? lineMeta(own, own[0], meta) : undefined;
    const last = route.length - 1;
    // a ring with no end: the line goes straight on at the structure it is counted from
    const ring = last > 2 && route[0] === route[last] && beside.get(route[0])!.length === 2 && DEF_BY_ID[structures[route[0]].defId].role === 'line';
    // Only where something of this line, or the rules, changed. Other lines count in three ways: the zone
    // is that of all connected lines, and its ends can carry strings and counts of a line that goes on there.
    const refs: unknown[] = [
      design, crs, projectSt(structures[route[0]]).crs.id, ring, tension(route[0]), tension(route[last]), owners.get(route[0]) === k,
      typed?.length, typed?.insulators, ...own.map((id) => spans[id]), ...route.map((id) => structures[id]),
    ];
    let kept = cache.get(key);
    if (!kept || kept.refs.length !== refs.length || kept.refs.some((r, i) => r !== refs[i])) {
      const some = Object.fromEntries(own.map((id) => [id, spans[id]]));
      const loads = loadSpans(route, structures, some);
      if (ring) loads[0] = loadSpans([route[last - 1], route[0], route[1]], structures, some)[1];
      const at = stationsOf(route, structures);
      const take = lineTakeoff(routes, k, structures, spans, design, typed, beside, owners);
      const rows: Kept['rows'] = [];
      route.forEach((id, i) => {
        // a ring comes back to its first structure, which has one row
        if (route.indexOf(id) < i) return;
        const before = i ? i - 1 : ring ? last - 1 : null;
        const level = [before == null ? null : route[before], id, route[i + 1]].every((q) => !q || hasElev(structures[q]));
        const load = level ? loads[i] : withoutWeights(loads[i]);
        const issues = checkLimits(load, towerTypeOf(structures[id].typeCode, design.towers, structures[id]), design.weightAt).map((q) => q.text);
        rows.push([id, {
          station: at[i], back: before == null ? null : loads[before].ahead, ahead: load.ahead, load, level, take: take?.rows[i] ?? null,
          owns: i < last && owners.get(id) === k, tension: tension(id), issues,
        }]);
      });
      kept = { refs, length: at[at.length - 1] ?? 0, rows };
      cache.set(key, kept);
    }
    for (const [id, row] of kept.rows) {
      let m = on.get(id);
      if (!m) on.set(id, (m = new Map()));
      m.set(k, row);
    }
    return { key, route, spans: own, length: kept.length };
  });
  for (const key of cache.keys()) if (!used.has(key)) cache.delete(key);
  return { lines, on };
}
