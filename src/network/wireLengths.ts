import { makeCatenary, wireLength } from '../conductors/catenary';
import { layoutSpan } from '../conductors/spanWires';
import type { LineDesign } from '../core/lineDesign';
import { hasElev } from '../core/terrain';
import type { Span, Structure } from '../core/types';

// Length of the wires of a line along the curve they hang in, at everyday sag. Only to compare with
// the approved rule of the quantities (length on the ground and a percentage): nothing is ordered by it.

/** Wires drawn in a span, the fewest and the most along the line. */
export interface Positions { min: number; max: number }
export interface WireLengths {
  /** All conductors (m): every phase position times the wires in it. Null while an elevation is missing. */
  conductor: number | null;
  opgw: number | null;
  phases: Positions;
  gw: Positions;
  /** Structures without a ground elevation. */
  missing: string[];
  /** Spans drawn at the usual sag of the voltage class: no everyday value is entered for them. */
  usualC: number;
  usualGw: number;
}

/** `own` = the spans of the line; `bundle` = wires in each phase, as the quantities count them. */
export function wireLengths(own: string[], structures: Record<string, Structure>, spans: Record<string, Span>, design: Pick<LineDesign, 'wires'>, bundle: number): WireLengths {
  const list = own.map((id) => spans[id]).filter((s) => s && structures[s.a] && structures[s.b]);
  const missing = [...new Set(list.flatMap((s) => [s.a, s.b]))].filter((id) => !hasElev(structures[id]));
  let conductor = 0;
  let opgw = 0;
  const [nc, ng]: number[][] = [[], []];
  for (const sp of list) {
    const seen = new Set<string>();
    let phases = 0;
    // the drawing has every wire of a bundle: they are as long as each other, so one stands for the phase
    for (const w of layoutSpan(sp, structures[sp.a], structures[sp.b]).wires) {
      if (seen.has(w.setA)) continue;
      seen.add(w.setA);
      const len = wireLength(makeCatenary(w.len, w.a.z, w.b.z, w.C));
      if (w.kind) opgw += len; else { conductor += len * bundle; phases++; }
    }
    nc.push(phases);
    ng.push(seen.size - phases);
  }
  const range = (n: number[]): Positions => ({ min: n.length ? Math.min(...n) : 0, max: n.length ? Math.max(...n) : 0 });
  return {
    conductor: missing.length ? null : conductor, opgw: missing.length ? null : opgw, phases: range(nc), gw: range(ng), missing,
    usualC: list.filter((s) => (s.C ?? design.wires[s.voltage]?.C) == null).length, usualGw: list.filter((s) => (s.gwC ?? design.wires[s.voltage]?.gwC) == null).length,
  };
}
