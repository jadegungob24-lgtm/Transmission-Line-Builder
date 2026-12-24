import { projectSt } from '../core/crs';
import { LineMeta, lineMeta } from '../core/explorer';
import type { LineDesign } from '../core/lineDesign';
import { ownsNextSpan, tensionStrings } from '../core/structureList';
import { Takeoff, takeoff } from '../core/takeoff';
import type { Span, Structure } from '../core/types';
import { towerTypeOf } from './loadSpans';

// The quantities of a line of the project: hands its structures to core/takeoff.ts.

type Structures = Record<string, Structure>;
type Spans = Record<string, Span>;

/** Quantities of line `k` of `lines` (structure ids in order), or null when no quantity rules are set. */
export function lineTakeoff(lines: string[][], k: number, structures: Structures, spans: Spans, design: LineDesign, own?: Pick<LineMeta, 'length' | 'insulators'>): Takeoff | null {
  const route = lines[k];
  if (!design.takeoff || !route || route.length < 2) return null;
  return takeoff(route.map((id, i) => {
    const st = structures[id];
    const { easting: e, northing: n } = projectSt(st);
    const strings = tensionStrings(st, structures, spans);
    return {
      id, e, n, code: st.typeCode, typed: st.list?.hw ?? {}, ownsSpan: ownsNextSpan(lines, k, i),
      ...(strings == null ? {} : { known: { tension: strings } }), ...(i > 0 && route.indexOf(id) < i ? { again: true } : {}),
    };
  }), design.takeoff, design.towers, towerTypeOf, { used: own?.length, insulators: own?.insulators });
}

/** The spans of a route, in order. */
export function spansOf(route: string[], spans: Spans): string[] {
  const by = new Map<string, string>();
  for (const s of Object.values(spans)) { by.set(`${s.a}|${s.b}`, s.id); by.set(`${s.b}|${s.a}`, s.id); }
  return route.slice(1).flatMap((id, i) => by.get(`${route[i]}|${id}`) ?? []);
}

/** What was typed for a line itself: its wire length and insulators. */
export const typedFor = (own: string[], lines: Record<string, LineMeta>) => (own.length ? lineMeta(own, own[0], lines) : undefined);
