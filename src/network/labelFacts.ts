import { DEF_BY_ID, modelOf, structureHeight } from '../catalog/structures';
import { VOLTAGES } from '../catalog/voltages';
import { conductorName } from '../core/criteria';
import { CrsId, gridLine, projectSt } from '../core/crs';
import type { SpanFacts, StructureFacts, StructureField } from '../core/labels';
import type { LineDesign } from '../core/lineDesign';
import { structureTag, useStore } from '../core/store';
import { hasElev, surveyedElev } from '../core/terrain';
import type { Span, Structure } from '../core/types';
import { traceLines } from './lines';
import { windHalf } from './loadSpans';

// The values the labels show, from the same places as the tower schedule, so both agree.

/** What a structure has from its line. One that is on several lines has none: each gives other values. */
export type FromLine = Pick<StructureFacts, 'station' | 'angle' | 'wind'>;
const NONE: FromLine = { station: null, angle: null, wind: null };
/** Fields worked out along the line, so only when they are shown. */
export const needsLine = (fields: readonly StructureField[]) => fields.some((f) => f === 'station' || f === 'angle' || f === 'wind');

/**
 * The same values as the tower schedule has (a test compares them), without its wire calculations,
 * which take too long to repeat after every change of a large project.
 */
export function fromLines(structures: Record<string, Structure>, spans: Record<string, Span>): Map<string, FromLine> {
  const out = new Map<string, FromLine>();
  const several = new Set<string>();
  for (const { route } of traceLines(structures, spans)) {
    // a closed ring has no start to count from
    if (route[0] === route[route.length - 1]) continue;
    const legs = route.slice(1).map((id, i) => gridLine(structures[route[i]], structures[id]));
    let station = 0;
    route.forEach((id, i) => {
      const [back, next] = [legs[i - 1], legs[i]];
      station += back?.length ?? 0;
      if (out.has(id)) several.add(id);
      out.set(id, { station, angle: back && next ? ((next.bearing - back.bearing + 540) % 360) - 180 : null, wind: windHalf(back?.length ?? 0) + windHalf(next?.length ?? 0) });
    });
  }
  for (const id of several) out.delete(id);
  return out;
}

export function structureFacts(st: Structure, crs: CrsId, fields: readonly StructureField[], line: FromLine = NONE): StructureFacts {
  const def = DEF_BY_ID[st.defId];
  // the slower ones only when asked for
  const at = fields.includes('place') ? projectSt(st, crs) : null;
  return {
    name: structureTag(st), code: st.typeCode ?? def.short, type: def.short, ...line,
    elev: hasElev(st) ? surveyedElev(st) ?? st.elev : null, height: structureHeight(st),
    voltage: def.voltages === 'any' ? null : VOLTAGES[st.voltage].label,
    place: at && { e: at.easting, n: at.northing }, remarks: st.list?.remarks ?? null,
  };
}
/** The conductor is the one of the open project, unless another design is given. */
export const spanFacts = (sp: Pick<Span, 'voltage'>, length: number, design: Pick<LineDesign, 'library' | 'wireOf'> = useStore.getState().design): SpanFacts =>
  ({ length, voltage: VOLTAGES[sp.voltage].label, conductor: conductorName(design, sp.voltage) });
export const spanLength = (sp: Span, structures: Record<string, Structure>) => gridLine(structures[sp.a], structures[sp.b]).length;

/** Whether the wires end at a structure (a square on the plan strip) or hang from it (a circle), as the profile has it. */
export const wiresEnd = (st: Structure) => modelOf(st).strain || DEF_BY_ID[st.defId].role !== 'line';
