import { DEF_BY_ID, modelOf } from '../catalog/structures';
import { makeCatenary } from '../conductors/catenary';
import { layoutSpan, Wire } from '../conductors/spanWires';
import { gridLine } from '../core/crs';
import { hasCondition, LineDesign, LoadCase, TowerType } from '../core/lineDesign';
import type { Span, Structure } from '../core/types';

// Wind and weight spans of the structures of a line, and the check against the limits of
// their tower type. Wind span = half of the spans on both sides. Weight span = the
// distance between the low points of the wires on both sides; negative means uplift.

export interface WeightSpan { cond: number | null; gw: number | null }
/** The conditions weight spans are worked out for ("wind" is the wind span). */
export type WeightCase = 'hot' | 'cold' | 'windy';
export const WEIGHT_CASES: WeightCase[] = ['hot', 'cold', 'windy'];
export const WEIGHT_CASE_TEXT: Record<WeightCase, string> = { hot: 'hot', cold: 'cold', windy: 'with wind' };
const LOAD_CASE: Record<WeightCase, LoadCase> = { hot: 'hot', cold: 'cold', windy: 'wind' };
/** The part of each side of a structure; null where the line ends. */
export interface Sides { back: WeightSpan | null; ahead: WeightSpan | null }
export interface LoadSpan {
  id: string;
  /** Span to the next structure (m); null at the last. */
  ahead: number | null;
  wind: number;
  /** Line deflection (°, + = right); null at the ends. */
  angle: number | null;
  /** Null values where the constants of that condition were not entered. */
  hot: WeightSpan;
  cold: WeightSpan;
  windy: WeightSpan;
  sides: Record<WeightCase, Sides>;
  /** The wires end on the structure, so each side pulls on it by itself. */
  strain: boolean;
  /** The wires hang from suspension strings, which cannot hold them down. */
  suspension: boolean;
}

const NONE: WeightSpan = { cond: null, gw: null };

/** Distance from each end of a wire to its low point, which can lie outside the span (m). */
function lowPoint(w: Wire): [fromA: number, fromB: number] {
  const c = makeCatenary(w.len, w.a.z, w.b.z, w.C);
  return [c.x0, w.len - c.x0];
}

/** `route` = structure ids along the line (see lineRoute). */
export function loadSpans(route: string[], structures: Record<string, Structure>, spans: Record<string, Span>): LoadSpan[] {
  const sts = route.map((id) => structures[id]);
  const list = Object.values(spans);
  const sections = sts.slice(1).map((Q, i) => {
    const P = sts[i];
    const sp = list.find((s) => (s.a === P.id && s.b === Q.id) || (s.a === Q.id && s.b === P.id));
    const part = (when: WeightCase): [WeightSpan, WeightSpan] => {
      const cond = LOAD_CASE[when];
      const has = sp && { cond: hasCondition(sp, cond), gw: hasCondition(sp, cond, 'gw') };
      if (!sp || !has || (!has.cond && !has.gw)) return [NONE, NONE];
      const lay = layoutSpan(sp, structures[sp.a], structures[sp.b], cond);
      const gw = lay.wires.filter((w) => w.kind === 1).sort((p, q) => q.a.z + q.b.z - (p.a.z + p.b.z))[0];
      const c = lay.lowest && has.cond ? lowPoint(lay.lowest) : null;
      const g = gw && has.gw ? lowPoint(gw) : null;
      const at = (end: 0 | 1): WeightSpan => ({ cond: c ? c[end] : null, gw: g ? g[end] : null });
      return sp.a === P.id ? [at(0), at(1)] : [at(1), at(0)];
    };
    return { ...gridLine(P, Q), hot: part('hot'), cold: part('cold'), windy: part('windy') };
  });
  const add = (a: WeightSpan | null, b: WeightSpan | null): WeightSpan => {
    const one = (k: keyof WeightSpan) => {
      const v = [a, b].filter((s): s is WeightSpan => !!s).map((s) => s[k]);
      return v.length && v.every((n) => n != null) ? v.reduce((p: number, q) => p + q!, 0) : null;
    };
    return { cond: one('cond'), gw: one('gw') };
  };
  return sts.map((st, i) => {
    const back = sections[i - 1] ?? null;
    const next = sections[i] ?? null;
    const side = (when: WeightCase): Sides => ({ back: back && back[when][1], ahead: next && next[when][0] });
    const sides = { hot: side('hot'), cold: side('cold'), windy: side('windy') };
    const total = (when: WeightCase) => add(sides[when].back, sides[when].ahead);
    const { strain } = modelOf(st);
    return {
      id: st.id,
      ahead: next ? next.length : null,
      wind: ((back?.length ?? 0) + (next?.length ?? 0)) / 2,
      angle: back && next ? ((next.bearing - back.bearing + 540) % 360) - 180 : null,
      hot: total('hot'), cold: total('cold'), windy: total('windy'), sides,
      strain, suspension: DEF_BY_ID[st.defId].category === 'tower' && !strain,
    };
  });
}

/** The same without weight spans, for where the ground levels they depend on are not known. */
export const withoutWeights = (l: LoadSpan): LoadSpan => {
  const none: Sides = { back: null, ahead: null };
  return { ...l, hot: NONE, cold: NONE, windy: NONE, sides: { hot: none, cold: none, windy: none } };
};
/** Whether to look at the two sides apart: a tension structure in the line. */
export const bySide = (l: LoadSpan) => l.strain && l.ahead != null && l.angle != null;

/** A type code without case and punctuation, as they are compared. */
export const plain = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The tower type a structure's type code belongs to: the longest one the code starts with ("SC-C-BT" is an SC-C). */
export function towerTypeOf(code: string | undefined, towers: TowerType[]): TowerType | null {
  const c = plain(code ?? '');
  if (!c) return null;
  return towers.filter((t) => plain(t.code) && c.startsWith(plain(t.code))).sort((a, b) => plain(b.code).length - plain(a.code).length)[0] ?? null;
}

/** `keys` = the values it is about: "wind", "angle", or condition, wire and side as in "cold-gw-back". */
export interface LimitIssue { keys: string[]; text: string }

const LIMITS_IN: Record<LineDesign['weightAt'], WeightCase[]> = { both: ['hot', 'cold'], all: WEIGHT_CASES, hot: ['hot'], cold: ['cold'] };

/**
 * Where a structure goes past the limits of its tower type, and any uplift. Uplift is
 * looked for in every condition, with or without a tower type, and on a tension structure
 * also on each side: the weight on one side does not hold down the wires of the other.
 */
export function checkLimits(load: LoadSpan, type: TowerType | null, weightAt: LineDesign['weightAt']): LimitIssue[] {
  const out: LimitIssue[] = [];
  const m = (v: number) => `${v.toFixed(0)} m`;
  const over = (v: number, max: number) => v > max + 0.5;
  if (type?.wind != null && over(load.wind, type.wind)) out.push({ keys: ['wind'], text: `Wind span ${m(load.wind)}, limit ${m(type.wind)}` });
  if (type && load.angle != null) {
    const a = Math.abs(load.angle);
    if (type.angleMax != null && a > type.angleMax + 0.05) out.push({ keys: ['angle'], text: `Line angle ${a.toFixed(1)}°, limit ${type.angleMax}°` });
    else if (type.angleMin != null && a < type.angleMin - 0.05) out.push({ keys: ['angle'], text: `Line angle ${a.toFixed(1)}°, meant for ${type.angleMin}° or more` });
  }
  for (const when of LIMITS_IN[weightAt]) {
    for (const [k, wire, max] of [['cond', 'Conductor', type?.weight], ['gw', 'OPGW', type?.weightGw]] as const) {
      const v = load[when][k];
      if (v != null && max != null && over(v, max)) out.push({ keys: [`${when}-${k}`], text: `${wire} weight span ${m(v)} ${WEIGHT_CASE_TEXT[when]}, limit ${m(max)}` });
    }
  }
  let lifted = false;
  for (const [k, wire, up] of [['cond', 'Conductor', type?.uplift], ['gw', 'OPGW', type?.upliftGw]] as const) {
    for (const side of bySide(load) ? (['', 'back', 'ahead'] as const) : ([''] as const)) {
      const found = WEIGHT_CASES.flatMap((when) => {
        const both = load[when][k];
        const v = side ? load.sides[when][side]?.[k] : both;
        if (v == null || v >= -0.5 || (up != null && !over(-v, up))) return [];
        // a side says more only when it is worse than the two together
        return side && v >= Math.min(both ?? 0, 0) - 0.5 ? [] : [{ when, v }];
      });
      if (!found.length) continue;
      lifted = true;
      out.push({
        keys: found.map(({ when }) => `${when}-${k}${side && `-${side}`}`),
        text: `${wire} uplift${side && ` on the ${side} side`}: ${found.map(({ when, v }) => `${m(-v)} ${WEIGHT_CASE_TEXT[when]}`).join(', ')} (${up == null ? 'no uplift limit set' : `limit ${m(up)}`})`,
      });
    }
  }
  if (lifted && load.suspension) out.push({ keys: ['suspension'], text: 'Suspension strings cannot hold the wires down' });
  return out;
}
