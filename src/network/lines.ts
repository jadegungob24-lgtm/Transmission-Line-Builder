import { DEF_BY_ID } from '../catalog/structures';
import type { Span, Structure } from '../core/types';

export interface Line { route: string[]; spans: string[]; /** Its oldest span: stays the same when the line is extended. */ first: string }

/**
 * The lines: runs of spans between line ends, stations and tees, each in order from its lower number.
 * The same runs as `lineRoute`, found in one pass so large projects stay quick.
 */
export function traceLines(structures: Record<string, Structure>, spans: Record<string, Span>): Line[] {
  const at = new Map<string, { span: string; other: string }[]>();
  const add = (id: string, span: string, other: string) => { const l = at.get(id); if (l) l.push({ span, other }); else at.set(id, [{ span, other }]); };
  for (const s of Object.values(spans)) {
    if (!structures[s.a] || !structures[s.b]) continue;
    add(s.a, s.id, s.b);
    add(s.b, s.id, s.a);
  }
  const through = (id: string) => DEF_BY_ID[structures[id].defId].role === 'line' && at.get(id)!.length === 2;
  const done = new Set<string>();
  const out: Line[] = [];
  const age = new Map(Object.keys(spans).map((id, i) => [id, i]));
  const walk = (from: string, first: { span: string; other: string }) => {
    const route = [from];
    const own: string[] = [];
    for (let e: { span: string; other: string } | undefined = first; e && !done.has(e.span);) {
      done.add(e.span);
      own.push(e.span);
      route.push(e.other);
      if (!through(e.other)) break;
      e = at.get(e.other)!.find((n) => !done.has(n.span));
    }
    if ((structures[route[0]].no ?? 0) > (structures[route[route.length - 1]].no ?? 0)) { route.reverse(); own.reverse(); }
    out.push({ route, spans: own, first: own.reduce((a, b) => (age.get(b)! < age.get(a)! ? b : a)) });
  };
  const byNo = [...at.keys()].sort((a, b) => (structures[a].no ?? 0) - (structures[b].no ?? 0));
  for (const id of byNo) if (!through(id)) for (const e of at.get(id)!) if (!done.has(e.span)) walk(id, e);
  // what is left are rings with no end
  for (const id of byNo) for (const e of at.get(id)!) if (!done.has(e.span)) walk(id, e);
  return out;
}
