import { projectSt } from '../core/crs';
import { LineMeta, lineMeta } from '../core/explorer';
import type { LineDesign, TowerType } from '../core/lineDesign';
import { spanOwners, tensionStrings } from '../core/structureList';
import { commonType, Takeoff, takeoff, TakeoffPoint } from '../core/takeoff';
import type { Span, Structure } from '../core/types';
import { spansAt } from './connectivity';
import { towerMatches, towerTypeOf } from './loadSpans';

// The quantities of a line of the project: hands its structures to core/takeoff.ts.

type Structures = Record<string, Structure>;
type Spans = Record<string, Span>;

/** The type a structure counts as. While several rows fit and none is chosen the code is still certain, and the counts go by the code. */
function countedType(code: string | undefined, towers: TowerType[], { voltage, towerId }: Pick<TakeoffPoint, 'voltage' | 'towerId'>): TowerType | null {
  const of = voltage && { voltage, towerId };
  const fits = towerMatches(code, towers, of);
  return towerTypeOf(code, towers, of) ?? (fits.length ? commonType(fits) : null);
}

/** Quantities of line `k` of `lines` (structure ids in order), or null when no quantity rules are set. */
export function lineTakeoff(lines: string[][], k: number, structures: Structures, spans: Spans, design: LineDesign, own?: Pick<LineMeta, 'length' | 'insulators'>, at = spansAt(spans), owners = spanOwners(lines, structures)): Takeoff | null {
  const route = lines[k];
  if (!design.takeoff || !route || route.length < 2) return null;
  return takeoff(route.map((id, i) => {
    const st = structures[id];
    const { easting: e, northing: n } = projectSt(st);
    const strings = tensionStrings(st, structures, spans, at.get(id) ?? []);
    return {
      id, e, n, code: st.typeCode, voltage: st.voltage, towerId: st.towerId, typed: st.list?.hw ?? {}, ownsSpan: i < route.length - 1 && owners.get(id) === k,
      ...(strings == null ? {} : { known: { tension: strings } }), ...(i > 0 && route.indexOf(id) < i ? { again: true } : {}),
    };
  }), design.takeoff, design.towers, countedType, { used: own?.length, insulators: own?.insulators });
}

/** The spans of a route, in order. */
export function spansOf(route: string[], spans: Spans, at = spansAt(spans)): string[] {
  return route.slice(1).flatMap((id, i) => at.get(route[i])?.filter((q) => q.other === id).pop()?.span.id ?? []);
}

/** What was typed for a line itself: its wire length and insulators. */
export const typedFor = (own: string[], lines: Record<string, LineMeta>) => (own.length ? lineMeta(own, own[0], lines) : undefined);
