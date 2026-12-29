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
type End = { wind: number; hot: number | null; cold: number | null; windy: number | null };
export interface AttachmentSpan {
  name: string;
  back?: End;
  ahead?: End;
}
export function attachmentTotal(row: AttachmentSpan, key: WeightCase | 'wind'): number | null {
  if ((row.back && row.back[key] == null) || (row.ahead && row.ahead[key] == null)) return null;
  return (row.back?.[key] ?? 0) + (row.ahead?.[key] ?? 0);
}
export const windHalf = (length: number) => length / 2;
export const negativeSpan = (v?: number | null): v is number => v != null && v < -1e-8;
export const spanText = (v: number) => Math.abs(v) < 0.005 && Math.abs(v) > 1e-8 ? v.toExponential(1) : v.toFixed(2);

export interface LoadSpan {
  attachments: AttachmentSpan[];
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
  const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const between = new Map<string, Span>();
  for (const s of Object.values(spans)) { const k = pair(s.a, s.b); if (!between.has(k)) between.set(k, s); }
  const sets = sts.map(() => new Map<string, AttachmentSpan>());
  const heights = sts.map(() => new Map<string, number>());
  const sections = sts.slice(1).map((Q, i) => {
    const P = sts[i];
    const sp = between.get(pair(P.id, Q.id));
    const part = (when: WeightCase) => {
      const cond = LOAD_CASE[when];
      const has = sp && { cond: hasCondition(sp, cond), gw: hasCondition(sp, cond, 'gw') };
      if (!sp || !has || (!has.cond && !has.gw)) return;
      const lay = layoutSpan(sp, structures[sp.a], structures[sp.b], cond);
      // Subconductors share the same end offsets and catenary. Keep one entry per set.
      for (const w of lay.wires) {
        const weights = has[w.kind ? 'gw' : 'cond'] ? lowPoint(w) : null;
        for (const end of [0, 1] as const) {
          const left = (sp.a === P.id) === (end === 0);
          const map = sets[left ? i : i + 1];
          const name = end ? w.setB : w.setA;
          const z = end ? w.b.z - lay.dz : w.a.z;
          const levels = heights[left ? i : i + 1];
          levels.set(name, Math.min(z, levels.get(name) ?? Infinity));
          const row: AttachmentSpan = map.get(name) ?? { name };
          const side = left ? 'ahead' : 'back';
          const part = row[side] ??= { wind: windHalf(w.len), hot: null, cold: null, windy: null };
          part[when] = weights?.[end] ?? null;
          map.set(name, row);
        }
      }
    };
    WEIGHT_CASES.forEach(part);
    return gridLine(P, Q);
  });
  return sts.map((st, i) => {
    const back = sections[i - 1] ?? null;
    const next = sections[i] ?? null;
    // Select one local attachment per summary column. Never combine different
    // phases just because each happens to be lowest on its own span.
    const attachments = [...sets[i].values()].sort((a,b) =>
      heights[i].get(a.name)! - heights[i].get(b.name)! || a.name.localeCompare(b.name));
    const phase = attachments.find(r => r.name.startsWith('C'));
    const ground = [...attachments].reverse().find(r => r.name.startsWith('OPGW'));
    const side = (when: WeightCase): Sides => {
      const at = (dir: 'back' | 'ahead') => ({
        cond: phase?.[dir]?.[when] ?? null, gw: ground?.[dir]?.[when] ?? null,
      });
      return { back: back && at('back'), ahead: next && at('ahead') };
    };
    const sides = { hot: side('hot'), cold: side('cold'), windy: side('windy') };
    const total = (when: WeightCase) => ({
      cond: phase ? attachmentTotal(phase, when) : null,
      gw: ground ? attachmentTotal(ground, when) : null,
    });
    const { strain } = modelOf(st);
    return {
      id: st.id,
      attachments,
      ahead: next ? next.length : null,
      wind: windHalf(back?.length ?? 0) + windHalf(next?.length ?? 0),
      angle: back && next ? ((next.bearing - back.bearing + 540) % 360) - 180 : null,
      hot: total('hot'), cold: total('cold'), windy: total('windy'), sides,
      strain, suspension: DEF_BY_ID[st.defId].category === 'tower' && !strain,
    };
  });
}

/** The same without weight spans, for where the ground levels they depend on are not known. */
export const withoutWeights = (l: LoadSpan): LoadSpan => {
  const none: Sides = { back: null, ahead: null };
  const mask = (end?: End) => end && { wind: end.wind, hot: null, cold: null, windy: null };
  const attachments = l.attachments.map(r => ({ name: r.name, back: mask(r.back), ahead: mask(r.ahead) }));
  return { ...l, attachments, hot: NONE, cold: NONE, windy: NONE, sides: { hot: none, cold: none, windy: none } };
};
/** Whether to look at the two sides apart: a tension structure in the line. */
export const bySide = (l: LoadSpan) => l.strain && l.ahead != null && l.angle != null;

/** A type code without case and punctuation, as they are compared. */
export const plain = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** What tells the entries of the table apart: project, voltage, code and duty. Worked out, not saved, so older projects need no change. */
export const towerKey = (t: TowerType) => [plain(t.project ?? ''), t.kv ?? '', plain(t.code), t.duty ?? ''].join('|');
/** What decides which entry counts for a structure, besides its type code. */
export type TowerPick = Pick<Structure, 'voltage' | 'towerId'>;

/**
 * The entries a type code may belong to: those with the longest code it starts with ("SC-C-BT" is an SC-C),
 * of its own voltage before those of any voltage. More than one = it has to be chosen for the structure.
 */
export function towerMatches(code: string | undefined, towers: TowerType[], of?: TowerPick): TowerType[] {
  const c = plain(code ?? '');
  if (!c) return [];
  const fits = towers.filter((t) => plain(t.code) && c.startsWith(plain(t.code)) && (!of || !t.kv || t.kv === of.voltage));
  const len = Math.max(0, ...fits.map((t) => plain(t.code).length));
  const best = fits.filter((t) => plain(t.code).length === len);
  const own = best.filter((t) => t.kv);
  const seen = new Set<string>();
  return (of && own.length ? own : best).filter((t) => { const k = towerKey(t); return !seen.has(k) && !!seen.add(k); });
}

/** The tower type of a structure: the one chosen for it, else the only one its type code fits. Null = none, or several to choose from. */
export function towerTypeOf(code: string | undefined, towers: TowerType[], of?: TowerPick): TowerType | null {
  const fits = towerMatches(code, towers, of);
  return (of?.towerId && fits.find((t) => towerKey(t) === of.towerId)) || (fits.length === 1 ? fits[0] : null);
}

/** `keys` = the values it is about: "wind", "angle", or condition, wire and side as in "cold-gw-back". */
export interface LimitIssue { keys: string[]; text: string }

const LIMITS_IN: Record<LineDesign['weightAt'], WeightCase[]> = { both: ['hot', 'cold'], all: WEIGHT_CASES, hot: ['hot'], cold: ['cold'] };

const over = (v: number, max: number) => v > max + 0.5;
/** Is this weight span above the limit of the tower type, in a condition the limit applies to? */
export function overWeight(v: number | null | undefined, when: WeightCase, wire: 'cond' | 'gw', type: TowerType | null, weightAt: LineDesign['weightAt']): boolean {
  const max = wire === 'gw' ? type?.weightGw : type?.weight;
  return v != null && max != null && LIMITS_IN[weightAt].includes(when) && over(v, max);
}

/**
 * Where a structure goes past the limits of its tower type, and any uplift. Uplift is
 * looked for in every condition, with or without a tower type, and on a tension structure
 * also on each side: the weight on one side does not hold down the wires of the other.
 */
export function checkLimits(load: LoadSpan, type: TowerType | null, weightAt: LineDesign['weightAt']): LimitIssue[] {
  const out: LimitIssue[] = [];
  const m = (v: number) => `${v.toFixed(0)} m`;
  if (type?.wind != null && over(load.wind, type.wind)) out.push({ keys: ['wind'], text: `Wind span ${m(load.wind)}, limit ${m(type.wind)}` });
  if (type && load.angle != null) {
    const a = Math.abs(load.angle);
    if (type.angleMax != null && a > type.angleMax + 0.05) out.push({ keys: ['angle'], text: `Line angle ${a.toFixed(1)}°, limit ${type.angleMax}°` });
    else if (type.angleMin != null && a < type.angleMin - 0.05) out.push({ keys: ['angle'], text: `Line angle ${a.toFixed(1)}°, meant for ${type.angleMin}° or more` });
  }
  let lifted = false;
  for (const row of load.attachments) {
    const gw = row.name.startsWith('OPGW');
    const key = gw ? 'gw' : 'cond';
    const max = gw ? type?.weightGw : type?.weight;
    const up = gw ? type?.upliftGw : type?.uplift;
    const wind = attachmentTotal(row, 'wind')!;
    if (type?.wind != null && over(wind, type.wind) && !over(load.wind, type.wind))
      out.push({ keys: ['wind'], text: `${row.name} wind span ${m(wind)}, limit ${m(type.wind)}` });
    for (const when of WEIGHT_CASES) {
      const total = attachmentTotal(row, when);
      const label = `${row.name} ${WEIGHT_CASE_TEXT[when]}`;
      const field = `${when}-${key}`;
      if (overWeight(total, when, key, type, weightAt))
        out.push({ keys: [field], text: `${label} weight span ${m(total!)}, limit ${m(max!)}` });
      for (const side of ['total', 'back', 'ahead'] as const) {
        if (side !== 'total' && !(row.back && row.ahead)) continue;
        const v = side === 'total' ? total : row[side]?.[when];
        if (!negativeSpan(v)) continue;
        if (up != null && -v <= up && !load.suspension) continue;
        if (side !== 'total' && negativeSpan(total) && v >= total) continue;
        if (side !== 'total' && !load.strain) continue; // signed contributions shown in the panel
        lifted = true;
        const limit = up == null ? 'no uplift limit set' : `limit ${up} m`;
        out.push({ keys: [side === 'total' ? field : `${field}-${side}`],
          text: `${label} ${side} uplift ${spanText(-v)} m (${limit})` });
      }
    }
  }
  if (lifted && load.suspension) out.push({ keys: ['suspension'], text: 'Suspension strings cannot hold the wires down' });
  return out;
}
