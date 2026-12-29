import { GAP_FROM, STANDARDS } from '../catalog/clearances';
import { DEF_BY_ID, modelOf } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { layoutSpan } from '../conductors/spanWires';
import { basisState, bundleOf, caseFor, chosenWire, CriterionId, fingerprint, WIRE_LIMITS } from '../core/criteria';
import { LineMeta, lineMeta } from '../core/explorer';
import type { LL } from '../core/geo';
import {
  byStandard, coldKnown, Condition, CONDITION_LABEL, conditionSet, Crossing, crossingName, DUTY_LABEL, gapSource, hasCondition, hotKnown, LAND_USE_LABEL, LineDesign, spanConstants, TowerType, Zone,
} from '../core/lineDesign';
import type { SagWire, WireData } from '../core/sagTension';
import { structureTag } from '../core/store';
import { hasElev } from '../core/terrain';
import type { Span, Structure } from '../core/types';
import { areaChecks } from './areas';
import { angleRemark, lineAngle, SpansAt, spansAt } from './connectivity';
import { corridorOn } from './corridor';
import { alongSpan, CrossPoint, findCrossings, nearestOnSpan, SNAP_M, spare } from './crossings';
import { LineNote, noteOnSpan, noteTitle, placeNotes, STANDING } from './lineNotes';
import { Line, traceLines } from './lines';
import { AttachmentSpan, attachmentTotal, checkLimits, LoadSpan, loadSpans, negativeSpan, spanText, towerMatches, towerTypeOf, WEIGHT_CASE_TEXT, WEIGHT_CASES, WeightCase } from './loadSpans';
import { computeProfile, Profile, ProfileSpan } from './profile';
import { findTowersInRow, minCenterDist } from './rowOverlap';
import { LineCache, OnLine, scheduleData } from './scheduleData';
import { clearanceAt, ZoneMap, zonesOnSpans } from './zones';

// The design checks. Each one is a record, whatever it found: what was held against what, where the
// limit comes from, and how it was worked out. A check that misses something it needs says so
// ("none") and never passes; a real shortfall fails, whatever else is missing.
// Nothing here reads the screen: ui/Checks.tsx runs these and shows them.

export type CheckStatus = 'fail' | 'warn' | 'none' | 'pass';
export const STATUSES: CheckStatus[] = ['fail', 'warn', 'none', 'pass'];
export type CheckType = 'ground' | 'objects' | 'crossing' | 'limits' | 'angle' | 'uplift' | 'row' | 'area' | 'agree' | 'elev' | 'place' | 'basis';
export const CHECK_TYPES: Record<CheckType, string> = {
  ground: 'Ground clearance', objects: 'Trees and buildings', crossing: 'Line crossings', limits: 'Tower limits', angle: 'Line angle', uplift: 'Uplift',
  row: 'Right-of-way', area: 'Restricted areas', agree: 'Tower type agreement', elev: 'Ground elevations', place: 'Not on a line', basis: 'Design basis',
};

/** The exact place a record is about (as `Mark` in ui/mark.ts). */
export interface CheckPlace {
  key: string;
  lng: number;
  lat: number;
  span?: string;
  t?: number;
  structure?: string;
  z?: [number, number];
  label: string;
  bad: boolean;
}
export type CheckAction =
  | { do: 'terrain'; text: string }
  | { do: 'dialog'; text: string; dialog: 'criteria' | 'wires' | 'corridor' }
  | { do: 'removeNote' | 'removeCrossing' | 'removeZone'; text: string; id: string; ask: string };

export interface CheckRecord {
  key: string;
  type: CheckType;
  status: CheckStatus;
  what: string;
  detail: string;
  /** The same for every record with the same cause, so they can be shown as one; omitted = `detail`. */
  reason?: string;
  /** The object by itself, for a list of those with the same cause. */
  name?: string;
  actual?: string;
  allowed?: string;
  margin?: string;
  /** What is left over the limit, for sorting; below 0 = short. */
  spare?: number;
  /** Largest share of a limit that is used (1 = all), where the check compares several values with several limits. */
  used?: number;
  /** Condition, wire and side that govern. */
  governs?: string;
  /** Where the allowed value comes from. */
  source?: string;
  sel?: { kind: 'structure' | 'span'; id: string };
  /** The span of the project's other line, for a crossing of two of them. */
  other?: string;
  /** What else was found or used, where the texts do not say all of it: an acceptance holds only while this stays the same. */
  basis?: string;
  line?: string;
  place?: CheckPlace;
  steps: string[];
  action?: CheckAction;
}

export interface CheckInput {
  structures: Record<string, Structure>;
  spans: Record<string, Span>;
  design: LineDesign;
  crossings: Record<string, Crossing>;
  zones: Record<string, Zone>;
  notes: Record<string, LineNote>;
  crs: string;
  /** What is kept for the lines (names). */
  meta: Record<string, LineMeta>;
  /** This browser's distance to other centrelines, used where the project has none of its own. */
  rowMinM: number;
  /** How reading the ground elevations is going. */
  terrain?: { busy: boolean; failed: boolean };
}
type Ground = (lng: number, lat: number) => number | null;

// ------------------------------------------------------------------ words

const num = (v: number, unit: string, digits: number) => {
  const least = 0.5 * 10 ** -digits;
  return Math.abs(v) < least && Math.abs(v) > 1e-9 ? `less than ${(10 ** -digits).toFixed(digits)}${unit}` : `${Math.abs(v) < least ? (0).toFixed(digits) : v.toFixed(digits)}${unit}`;
};
const len = (v: number) => num(v, ' m', 2);
const left = (v: number, unit = ' m', digits = 2) => `${num(Math.abs(v), unit, digits)} ${v < 0 ? 'short' : 'to spare'}`;
const signed = (v: number) => (v < 0 ? `(${v.toFixed(2)})` : v.toFixed(2));
const list = (a: string[]) => [...new Set(a)].join(', ');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The source written down for a criterion, else that it is the project's own value. */
export function basisSource(d: LineDesign, id: CriterionId): string {
  const b = d.basis?.[id];
  return b?.source ? [b.source, b.edition, b.clause].filter(Boolean).join(', ') : 'Own value';
}
const between = (A: LL, B: LL, t: number): LL => ({ lng: A.lng + (B.lng - A.lng) * t, lat: A.lat + (B.lat - A.lat) * t });
const spanName = (sp: Span, structures: Record<string, Structure>) => `${structureTag(structures[sp.a])} – ${structureTag(structures[sp.b])}`;

/** None, or one with less sag than everyday, which can not be right (see hotKnown). */
const NO_HOT = 'No usable hot value is entered.';
/** The value that is missing, and whether one was entered that can not be right. */
const missing = (sps: Span[], when: 'hot' | 'cold', wire: 'cond' | 'gw', d: LineDesign, of = '') => {
  const typed = sps.some((s) => (when === 'hot' ? !hotKnown(s, wire, d) && (s[wire === 'gw' ? 'hotGwC' : 'hotC'] ?? d.wires[s.voltage]?.[wire === 'gw' ? 'hotGwC' : 'hotC']) != null : !coldKnown(s, wire, d) && hasCondition(s, 'cold', wire)));
  return `the ${when} value of the ${of}${wire === 'gw' ? 'OPGW' : 'conductor'}${typed ? ` (the one entered cannot be used: a ${when} wire has ${when === 'hot' ? 'more' : 'less'} sag than everyday)` : ''}`;
};
/** The sag a clearance was worked out with: only a real hot value makes it a hot check. */
function sagOf(sp: Span, d: LineDesign): { hot: boolean; name: string; at: string } {
  if (hotKnown(sp, 'cond', d)) return { hot: true, name: 'Hot', at: 'hot' };
  return (sp.C ?? d.wires[sp.voltage]?.C) != null ? { hot: false, name: 'Everyday', at: 'everyday sag' } : { hot: false, name: 'Usual sag of the voltage class', at: 'the usual sag of the voltage class' };
}

// ------------------------------------------------------------------ lines

export interface CheckLine extends Line { key: string; name: string }
export interface LineIndex { lines: CheckLine[]; ofSpan: Map<string, CheckLine> }
const built = (p: Pick<CheckInput, 'structures' | 'spans'>) => Object.values(p.spans).filter((s) => p.structures[s.a] && p.structures[s.b]);

/** The lines as the Project Explorer names them. */
export function lineIndex({ structures, spans, meta }: Pick<CheckInput, 'structures' | 'spans' | 'meta'>): LineIndex {
  const ofSpan: LineIndex['ofSpan'] = new Map();
  const lines = traceLines(structures, spans).map((l): CheckLine => {
    const ends = `${structureTag(structures[l.route[0]])} – ${structureTag(structures[l.route[l.route.length - 1]])}`;
    const out = { ...l, key: l.first, name: lineMeta(l.spans, l.first, meta).name || ends };
    for (const id of l.spans) ofSpan.set(id, out);
    return out;
  });
  return { lines, ofSpan };
}

// ------------------------------------------------------------------ ground clearance

/** Ground clearance of one span at its most sag. `zones` = zonesOnSpans of the project. */
export function groundCheck(sp: Span, p: Pick<CheckInput, 'structures' | 'design'>, zones: ZoneMap, ground: Ground, line?: string): CheckRecord | null {
  const { structures, design } = p;
  const A = structures[sp.a];
  const B = structures[sp.b];
  if (!A || !B) return null;
  const name = spanName(sp, structures);
  const s = computeProfile([sp.a, sp.b], structures, { [sp.id]: sp }, ground, new Map(), { zones })?.spans[0];
  const pt = s?.minClear;
  const base = { key: `ground-${sp.id}`, type: 'ground' as const, sel: { kind: 'span' as const, id: sp.id }, line, name };
  const wired = !s || s.wires.some((w) => w.kind === 0);
  const missing = [A, B].filter((st) => !hasElev(st));
  const gap = missing.length ? `The ground elevation of ${missing.map(structureTag).join(' and ')} is missing.`
    : !wired ? 'No conductor is drawn on this span.' : 'The ground under part of the span is not loaded.';
  const reason = missing.length ? 'The ground elevation of a structure is missing.' : gap;
  const terrain: CheckAction = { do: 'terrain', text: 'Load terrain' };
  if (!s || !pt) {
    return { ...base, status: 'none', what: `${name}: ground clearance not worked out`, detail: gap, reason, steps: [gap], place: placeOn(base.key, sp, A, B, 0.5, 'Not evaluated', false), ...(wired ? { action: terrain } : {}) };
  }

  const sag = sagOf(sp, design);
  const t = s.length ? pt.x / s.length : 0;
  const spareM = pt.clear - pt.need;
  const { zone } = clearanceAt(sp.voltage, zones.on.get(sp.id), t);
  const use = zone && zone.use !== 'other' ? zone.use : null;
  const w = design.wires[sp.voltage];
  const by = byStandard(design, sp.voltage, use)?.by;
  const source = zone?.clearance != null ? 'Own value of the land use zone' : by ? STANDARDS[by].label
    : (use && w?.uses?.[use] != null) || w?.clearance != null ? basisSource(design, 'clearance') : 'Usual value of the voltage class';
  const slack = modelOf(A).exclusive || modelOf(B).exclusive ? 0.4 : 1;
  const { C } = spanConstants(sp, 'hot', slack);
  const inner = s.pts.slice(1, -1);
  const from = `${pt.x.toFixed(0)} m from ${structureTag(A)}`;
  const steps = [
    `Wire: ${sag.name.toLowerCase()}, H/w = ${C.toFixed(0)} m${slack < 1 ? ' (less tension where the span ends at a station)' : ''}. Largest sag ${s.sag.toFixed(2)} m in a span of ${s.length.toFixed(2)} m.`,
    `The clearance has the least to spare ${from}, out of ${inner.length} places${s.incomplete ? `, ${inner.filter((q) => !q.known).length} of them without ground or wire data` : ''}.`,
    `Lowest conductor there: ${pt.cond.toFixed(2)} m above sea level.`,
    `Ground there: ${pt.ground.toFixed(2)} m, ${pt.surveyed ? 'surveyed' : 'from the terrain model'}.`,
    `Clearance: ${pt.cond.toFixed(2)} − ${signed(pt.ground)} = ${len(pt.clear)}.`,
    `To keep${zone ? ` over ${LAND_USE_LABEL[zone.use].toLowerCase()}` : ''}: ${len(pt.need)} (${source}). ${cap(left(spareM))}.`,
  ];
  const place = placeOn(base.key, sp, A, B, t, `${len(pt.clear)} clearance, ${len(pt.need)} needed`, spareM < 0, [pt.cond, pt.ground]);
  const full = { ...base, what: `${name}: ${len(pt.clear)} ground clearance`, actual: len(pt.clear), allowed: len(pt.need), margin: left(spareM), spare: spareM, governs: `${sag.name}, lowest conductor`, source, steps, place };
  if (pt.clear < pt.need) {
    return {
      ...full, status: 'fail',
      detail: [pt.clear <= 0 ? `The conductor meets the ground, ${from}.` : `Below the ${len(pt.need)} to keep, ${from}.`, sag.hot ? '' : `${NO_HOT} A hot wire sags more, so the real shortfall is larger.`, s.incomplete ? `${gap} Other places can be worse.` : ''].filter(Boolean).join(' '),
      ...(s.incomplete ? { action: terrain } : {}),
    };
  }
  if (s.incomplete) {
    const { actual: _a, margin: _m, spare: _s, ...rest } = full;
    return { ...rest, status: 'none', what: `${name}: ground clearance incomplete`, detail: `${gap} No shortfall at the known places.`, reason, action: terrain };
  }
  if (!sag.hot) {
    const { margin: _m, spare: _s, ...rest } = full;
    return { ...rest, status: 'none', what: `${name}: not checked hot`, detail: `${NO_HOT} At ${sag.at} the clearance would be ${len(pt.clear)}, which is not a hot check.`, reason: NO_HOT };
  }
  if (!pt.surveyed) return { ...full, status: 'warn', detail: `Enough clearance, but the ground ${from} is not surveyed. Its level is from the terrain model.`, reason: 'The ground at the governing place is not surveyed.' };
  return { ...full, status: 'pass', detail: `Least to spare ${from}, on surveyed ground.` };
}

function placeOn(key: string, sp: Span, A: LL, B: LL, t: number, label: string, bad: boolean, z?: [number, number]): CheckPlace {
  return { key, ...between(A, B, t), span: sp.id, t, label, bad, ...(z ? { z } : {}) };
}

// ------------------------------------------------------------------ trees and buildings

let lastNear: { st: unknown; sp: unknown; n: unknown; out: Map<string, Span[]> } | null = null;
/** The spans each thing along a line is near to. */
function nearSpans({ structures, spans, notes }: Pick<CheckInput, 'structures' | 'spans' | 'notes'>): Map<string, Span[]> {
  if (lastNear && lastNear.st === structures && lastNear.sp === spans && lastNear.n === notes) return lastNear.out;
  const all = Object.values(notes).some((n) => n.a) ? built({ structures, spans }) : [];
  const out = new Map(Object.values(notes).filter((n) => n.a).map((n) => {
    const b = n.b ?? n.a!;
    // well over SNAP_M, so far spans are left out quickly
    const y = SNAP_M / 90000;
    const x = y / Math.max(0.05, Math.cos((n.a!.lat * Math.PI) / 180));
    const [w, e, s, q] = [Math.min(n.a!.lng, b.lng) - x, Math.max(n.a!.lng, b.lng) + x, Math.min(n.a!.lat, b.lat) - y, Math.max(n.a!.lat, b.lat) + y];
    return [n.id, all.filter((sp) => {
      const [A, B] = [structures[sp.a], structures[sp.b]];
      return !(A.lng < w && B.lng < w) && !(A.lng > e && B.lng > e) && !(A.lat < s && B.lat < s) && !(A.lat > q && B.lat > q) && noteOnSpan(A, B, n);
    })];
  }));
  lastNear = { st: structures, sp: spans, n: notes, out };
  return out;
}

const RANK: Record<CheckStatus, number> = { fail: 0, none: 1, warn: 2, pass: 3 };
const worse = (a: CheckRecord, b: CheckRecord) => RANK[a.status] - RANK[b.status] || (a.spare ?? 0) - (b.spare ?? 0);

/** Trees, buildings and other things with a height, against the smallest gap to the conductors above them. */
export function objectChecks(p: CheckInput, idx: LineIndex, ground: Ground): CheckRecord[] {
  const { structures, spans, notes, design } = p;
  const near = nearSpans(p);
  const drawn = new Map<string, Profile | null>();
  const out: CheckRecord[] = [];
  for (const n of Object.values(notes)) {
    if (!n.height || !STANDING.includes(n.kind)) continue;
    // the stretches of line it is near to: spans that follow each other are one drawing
    const by = new Map<CheckLine, number[]>();
    for (const sp of near.get(n.id) ?? []) { const l = idx.ofSpan.get(sp.id); if (l) by.set(l, [...(by.get(l) ?? []), l.spans.indexOf(sp.id)]); }
    const found: CheckRecord[] = [];
    for (const [l, at] of by) {
      at.sort((a, b) => a - b);
      for (let i = 0; i < at.length;) {
        let j = i;
        while (at[j + 1] === at[j] + 1) j++;
        const own = l.spans.slice(at[i], at[j] + 1);
        const route = l.route.slice(at[i], at[j] + 2);
        i = j + 1;
        const key = own.join();
        if (!drawn.has(key)) drawn.set(key, computeProfile(route, structures, Object.fromEntries(own.map((id) => [id, spans[id]])), ground, new Map()));
        const prof = drawn.get(key);
        const q = prof && placeNotes(prof, structures, { [n.id]: n })[0];
        if (q) found.push(objectCheck(n, prof, q, p, l.key));
      }
    }
    if (found.length) out.push(found.sort(worse)[0]);
  }
  return out;

  function objectCheck(n: LineNote, prof: Profile, q: ReturnType<typeof placeNotes>[number], { design: d }: CheckInput, line: string): CheckRecord {
    const title = noteTitle(n);
    const min = d.objectGap;
    const over = prof.spans.filter((s) => s.x0 <= q.x1 && s.x0 + s.length >= q.x0);
    const spanAt = (x: number) => over.find((s) => x <= s.x0 + s.length) ?? over[0] ?? prof.spans[0];
    let x = q.at;
    let gap = q.gap;
    let hole = false;
    if (gap != null) {
      // a gap counts only where the ground on both sides of it is read
      const known = (s: ProfileSpan, at: number) => { const i = Math.max(1, s.pts.findIndex((r) => r.x >= at)); return s.pts[i - 1].known && s.pts[i].known; };
      hole = over.some((s) => {
        const [lo, hi] = [Math.max(q.x0, s.x0), Math.min(q.x1, s.x0 + s.length)];
        return !known(s, lo) || !known(s, hi) || s.pts.some((r) => r.x > lo && r.x < hi && !r.known);
      });
      if (hole && !known(spanAt(x), x)) {
        const seen = over.flatMap((s) => s.pts.filter((r) => r.known && r.x >= q.x0 && r.x <= q.x1)).sort((a, b) => a.clear - b.clear)[0];
        x = seen?.x ?? x;
        gap = seen && seen.clear - n.height!;
      }
    }
    const s = spanAt(x);
    const sp = spans[s.id];
    const [A, B] = [structures[sp.a], structures[sp.b]];
    const along = s.length ? (x - s.x0) / s.length : 0;
    const t = s.from === sp.a ? along : 1 - along;
    const from = `${(t * s.length).toFixed(0)} m from ${structureTag(A)}`;
    const sag = sagOf(sp, d);
    const allHot = over.every((o) => hotKnown(spans[o.id], 'cond', d));
    const source = min == null ? undefined : basisSource(d, 'objectGap');
    const base = { key: `note-${n.id}`, type: 'objects' as const, sel: { kind: 'span' as const, id: sp.id }, line, name: title };
    const none = (detail: string, reason = detail, more: Partial<CheckRecord> = {}): CheckRecord => ({ ...base, status: 'none', what: `${title}: gap not checked`, detail, reason, steps: [detail], place: placeOn(base.key, sp, A, B, t, title, false), ...more });
    if (q.beside) return none(`It stands ${q.off.toFixed(0)} m to the side of the line. Only what is within ${Math.max(...over.map((o) => VOLTAGES[o.voltage].objectReachM))} m is checked.`, 'It stands too far to the side to be checked.');
    if (gap == null) return none('Ground elevations under the line are missing.', undefined, { action: { do: 'terrain', text: 'Load terrain' } });
    const cond = s.pts.reduce((a, r) => (Math.abs(r.x - x) < Math.abs(a.x - x) ? r : a));
    const top = cond.cond - gap;
    const steps = [
      `Wire: ${sag.name.toLowerCase()}, on the span ${spanName(sp, structures)}.`,
      `The gap is smallest ${from}.`,
      `Clearance of the lowest conductor above the ground there: ${len(gap + n.height!)}.`,
      `Height of the object: ${len(n.height!)}. Gap: ${(gap + n.height!).toFixed(2)} − ${n.height!.toFixed(2)} = ${len(gap)}.`,
      ...(min == null ? [] : [`Smallest gap to keep: ${len(min)} (${source}). ${cap(left(gap - min))}.`]),
    ];
    const z: [number, number] = [cond.cond, top];
    const what = gap <= 0 ? `${title}: reaches the conductor` : `${title}: ${len(gap)} below the conductor`;
    const measured = gap <= 0 ? `${gap < -0.05 ? `Its top is ${len(-gap)} above the lowest conductor` : 'Its top touches the lowest conductor'}, ${from}.` : '';
    if (min == null && gap <= 0) return { ...base, status: 'fail', what, detail: `${measured} No smallest gap is entered, but touching is always too close.`, actual: len(gap), margin: left(gap), spare: gap, governs: `${sag.name}, lowest conductor`, steps, place: placeOn(base.key, sp, A, B, t, `${title}, reaches the conductor`, true, z) };
    if (min == null) return none(`No smallest gap to trees and buildings is entered. ${measured || `The gap is ${len(gap)} at ${sag.at}.`}`, 'No smallest gap to trees and buildings is entered.', { what, actual: len(gap), governs: `${sag.name}, lowest conductor`, steps, place: placeOn(base.key, sp, A, B, t, `${title}, gap ${len(gap)}`, gap <= 0, z) });
    const full = { ...base, what, actual: len(gap), allowed: len(min), margin: left(gap - min), spare: gap - min, governs: `${sag.name}, lowest conductor`, source, steps, place: placeOn(base.key, sp, A, B, t, `${title}, gap ${len(gap)}, ${len(min)} needed`, gap < min, z) };
    if (gap < min) return { ...full, status: 'fail', detail: [measured || `Closer than the ${len(min)} to keep, ${from}.`, sag.hot ? '' : `${NO_HOT} A hot wire hangs lower.`].filter(Boolean).join(' ') };
    const { margin: _m, spare: _s, ...rest } = full;
    if (hole) return { ...rest, status: 'none', what: `${title}: gap not checked`, detail: 'The ground under part of it is not loaded.', action: { do: 'terrain', text: 'Load terrain' } };
    if (!allHot) return { ...rest, status: 'none', what: `${title}: not checked hot`, detail: `${NO_HOT} At ${sag.at} the gap would be ${len(gap)}, which is not a hot check.`, reason: NO_HOT };
    const after = Math.max(1, s.pts.findIndex((r) => r.x >= x - 1e-6));
    if (!s.pts[after - 1].surveyed || !s.pts[after].surveyed) return { ...full, status: 'warn', detail: `Enough, but the ground ${from} is not surveyed. Its level is from the terrain model.`, reason: 'The ground at the governing place is not surveyed.' };
    return { ...full, status: 'pass', detail: `Smallest gap ${from}.` };
  }
}

// ------------------------------------------------------------------ everything that needs no terrain

/** The checks that work with what the project holds already. `cache` keeps the lines that did not change. */
export function projectChecks(p: CheckInput, idx: LineIndex, cache: LineCache): CheckRecord[] {
  const { structures, spans } = p;
  const real = built(p);
  const some = real.length === Object.keys(spans).length ? spans : Object.fromEntries(real.map((s) => [s.id, s]));
  const q = { ...p, spans: some };
  const at = spansAt(some);
  const cross = crossingChecks(q, idx);
  return [
    ...elevationCheck(p), ...cross, ...structureChecks(q, idx, at, cache), ...rowChecks(q, idx, at), ...lostChecks({ ...p, structures, spans: some }, at),
    ...areaChecks(q, idx), ...basisChecks(q, cross.length > 0),
  ];
}

function elevationCheck({ structures, terrain }: CheckInput): CheckRecord[] {
  const flat = Object.values(structures).filter((s) => !hasElev(s));
  if (!flat.length || terrain?.busy) return [];
  const what = `${flat.length} structure${flat.length === 1 ? ' has' : 's have'} no ground elevation`;
  const first = flat[0];
  return [{
    key: 'elev', type: 'elev', status: 'none', what, detail: terrain?.failed ? 'The terrain could not be loaded. Check your connection.' : `Starting with ${structureTag(first)}.`,
    sel: { kind: 'structure', id: first.id }, place: { key: 'elev', lng: first.lng, lat: first.lat, structure: first.id, label: 'No ground elevation', bad: false },
    steps: [`Without an elevation: ${flat.slice(0, 20).map(structureTag).join(', ')}${flat.length > 20 ? ` and ${flat.length - 20} more` : ''}.`], action: { do: 'terrain', text: 'Load terrain' },
  }];
}

// ---- crossings

function crossingChecks({ structures, spans, crossings, design }: CheckInput, idx: LineIndex): CheckRecord[] {
  // a line above ours is nearest when our wires are cold and tight, one below when they are hot
  const cold = Object.values(spans).some((sp) => sp.coldC != null || conditionSet(sp.voltage, 'cold'));
  const worst = new Map<string, CrossPoint & { when: Condition }>();
  // everyday lies between them, and is all there is where one of them was not entered
  for (const when of cold ? (['hot', 'cold', 'everyday'] as const) : (['hot', 'everyday'] as const)) {
    for (const c of findCrossings(structures, spans, crossings, when)) {
      const had = worst.get(c.key);
      if (!had || spare(c) < spare(had)) worst.set(c.key, { ...c, when });
    }
  }
  // the smallest gap with one line hot and the other cold, which is no condition of its own but may be asked for
  const mixed = new Map<string, CrossPoint & { ours: Condition }>();
  if (cold) for (const [ours, theirs] of [['hot', 'cold'], ['cold', 'hot']] as const) {
    for (const c of findCrossings(structures, spans, {}, ours, theirs)) {
      const had = mixed.get(c.key);
      if (!had || spare(c) < spare(had)) mixed.set(c.key, { ...c, ours });
    }
  }
  // two lines of the project are found once from each side: one record, the low one first
  const pairs = new Set<string>();
  const out: CheckRecord[] = [];
  for (const c of [...worst.values()].sort((a, b) => Number(b.low) - Number(a.low))) {
    if (c.manual === null) {
      const pair = c.key.split('×').sort().join('×');
      if (pairs.has(pair)) continue;
      pairs.add(pair);
    }
    out.push(one(c));
  }
  return out;

  function one(c: CrossPoint & { when: Condition }): CheckRecord {
    const sp = spans[c.span];
    const [A, B] = [structures[sp.a], structures[sp.b]];
    const name = spanName(sp, structures);
    const other = c.comm ? 'communication line' : crossingName(c);
    const gw = c.gw?.gap === c.gap;
    const mine = (gw ? c.gw : c.cond)!;
    const wire = gw ? 'OPGW' : 'conductor';
    const usedHot = hotKnown(sp, gw ? 'gw' : 'cond', design);
    const usedCold = hasCondition(sp, 'cold', gw ? 'gw' : 'cond');
    const when = c.when === 'hot' && usedHot ? 'Hot' : c.when === 'cold' && usedCold ? CONDITION_LABEL.cold : 'Everyday';
    const away = `${alongSpan(c, sp, structures, sp.a).toFixed(0)} m from ${structureTag(A)}`;
    // the same whichever of the two lines it is seen from, so that an acceptance stays with it
    const key = `cross-${c.key.split('×').sort().join('×')}`;
    const source = c.min == null ? undefined : !c.minBy || c.minBy === 'own' ? (c.manual && crossings[c.manual]?.min ? 'Own value of this crossing' : basisSource(design, 'crossings')) : c.minBy === 'calc' ? GAP_FROM.calc : STANDARDS[c.minBy].label;
    const bad = c.low;
    const base = {
      key, type: 'crossing' as const, sel: { kind: 'span' as const, id: c.span }, ...(c.manual === null && { other: c.key.slice(c.span.length + 1) }), line: idx.ofSpan.get(c.span)?.key, name: `${name} and the ${c.manual ? c.label : other}`,
      place: placeOn(key, sp, A, B, c.t, `${c.known ? `Gap ${len(c.gap)}` : 'Gap not known'}${c.min == null ? '' : `, ${len(c.min)} needed`}`, bad, c.known ? [mine.z, c.z] as [number, number] : undefined),
    };
    const what = `${name}: ${len(c.gap)} from the ${other}`;
    const steps = [
      `The lines cross ${away}. Wires taken ${when.toLowerCase()}${cold ? ', the worst of the conditions entered' : ''}.`,
      `Our ${wire}: ${mine.z.toFixed(2)} m above sea level.`,
      `Nearest wire of the other line${c.toGw ? ', its OPGW' : ''}: ${c.z.toFixed(2)} m${c.manual ? ', as entered' : ''}.`,
      `Gap: ${c.z.toFixed(2)} − ${signed(mine.z)}, taken without its sign = ${len(c.gap)}.`,
      ...(c.min == null ? [] : [`Smallest gap: ${len(c.min)} (${source}). ${cap(left(c.gap - c.min))}.`]),
    ];
    const governs = `${when}, ${wire}${c.toGw ? ' to the OPGW of the other line' : ''}`;
    const full = { ...base, what, actual: len(c.gap), governs, source, steps, ...(c.min == null ? {} : { allowed: len(c.min), margin: left(c.gap - c.min), spare: c.gap - c.min }) };
    const mix = mixed.get(c.key);
    if (c.low) {
      // an even smaller gap in the condition that may be asked for belongs to the finding, but does not replace its number
      const worse = mix?.low && mix.gap < c.gap - 0.005 ? `With our line ${mix.ours} and the other line ${mix.ours === 'hot' ? 'cold' : 'hot'}, the gap would be only ${len(mix.gap)}.` : '';
      return { ...full, ...(worse && { steps: [...steps, worse], basis: worse }), status: 'fail', detail: `Below the ${len(c.min!)} minimum${gapSource(c.minBy)}, ${away}. Measured to the ${wire}${c.toGw ? ' from the OPGW of the other line' : ''}, ${when.toLowerCase()}.${worse && ` ${worse}`}` };
    }
    if (!c.known) return { ...base, status: 'none', what: `${name}: gap to the ${other} not known`, detail: 'The ground elevation of a structure at this crossing is missing.', steps: ['The heights of the wires cannot be worked out without the ground elevations.'], action: { do: 'terrain', text: 'Load terrain' } };
    if (c.min == null) return { ...full, status: 'none', detail: `No smallest gap is entered for this crossing. The gap is ${len(c.gap)}.`, reason: 'No smallest gap is entered for this crossing.' };
    const lacks = neededAt(c, sp, mine.z);
    const { margin: _m, spare: _s, ...rest } = full;
    if (lacks.length) {
      const reason = `Not entered: ${list(lacks)}.`;
      return { ...rest, status: 'none', what: `${name}: ${other} not checked at its worst`, detail: `${reason} With the values there are, the gap would be ${len(c.gap)}.`, reason };
    }
    if (mix?.low) {
      const [ours, theirs] = mix.ours === 'hot' ? ['hot', 'cold'] : ['cold', 'hot'];
      const text = `With our line ${ours} and the other line ${theirs}, the gap is ${len(mix.gap)}`;
      return {
        ...full, status: 'warn', what: `${name}: ${len(mix.gap)} from the ${other} with one line hot and the other cold`, actual: len(mix.gap), governs: `Our line ${ours}, the other ${theirs}`,
        margin: left(mix.gap - mix.min!), spare: mix.gap - mix.min!, detail: `Enough with both lines in the same condition (${len(c.gap)}), but not with one hot and the other cold. An engineer has to decide which combination applies.`,
        steps: [...steps, `${text}, which is ${left(mix.gap - mix.min!)} of the ${len(mix.min!)} to keep.`],
      };
    }
    return { ...full, status: 'pass', detail: `Smallest gap ${away}.` };
  }

  /** The conditions the smallest gap can come from, where they are not entered: the upper line hot, the lower one cold. */
  function neededAt(c: CrossPoint, sp: Span, z: number): string[] {
    const kv = (s: Span) => VOLTAGES[s.voltage].label;
    const hot = (s: Span, w: 'cond' | 'gw') => (hotKnown(s, w, design) ? [] : [missing([s], 'hot', w, design, `${kv(s)} `)]);
    const tight = (s: Span, w: 'cond' | 'gw') => (coldKnown(s, w, design) ? [] : [missing([s], 'cold', w, design, `${kv(s)} `)]);
    const under = (s: Span) => [...tight(s, 'cond'), ...(layoutSpan(s, structures[s.a], structures[s.b]).wires.some((w) => w.kind === 1) ? tight(s, 'gw') : [])];
    if (c.manual === null) {
      const o = spans[c.key.slice(c.span.length + 1)];
      const [upper, lower] = c.z > z ? [o, sp] : [sp, o];
      return [...hot(upper, 'cond'), ...under(lower)];
    }
    // a wire entered at a fixed height can also pass between our conductors and our OPGW
    const above = c.cond ? c.z > c.cond.z : false;
    return [
      ...(c.cond ? (above ? tight(sp, 'cond') : hot(sp, 'cond')) : []),
      ...(c.gw ? (c.z > c.gw.z ? tight(sp, 'gw') : above || !c.cond ? hot(sp, 'gw') : []) : []),
    ];
  }
}

// ---- structures

/** The conditions the weight span limits apply to (as in checkLimits). */
const LIMITS_AT: Record<LineDesign['weightAt'], WeightCase[]> = { both: ['hot', 'cold'], all: WEIGHT_CASES, hot: ['hot'], cold: ['cold'] };
/** A value held against a limit. */
const wiresOf = (l: LoadSpan, key: 'cond' | 'gw'): AttachmentSpan[] => l.attachments.filter((r) => r.name.startsWith('OPGW') === (key === 'gw'));
interface Item { text: string; v: number; max: number; spare: number; governs: string }
const least = (a: Item[]) => a.reduce<Item | null>((b, i) => (!b || i.spare < b.spare ? i : b), null);
const joined = (texts: string[]) => `${texts.slice(0, 4).join('. ')}${texts.length > 4 ? `. And ${texts.length - 4} more` : ''}.`;

function structureChecks(p: CheckInput, idx: LineIndex, at: SpansAt, cache: LineCache): CheckRecord[] {
  const { structures, spans, design } = p;
  const data = scheduleData(structures, spans, design, p.meta, p.crs, cache);
  const out: CheckRecord[] = [];
  const done = new Set<string>();
  const angled = new Set<string>();
  data.lines.forEach((l, k) => {
    const line = idx.ofSpan.get(l.spans[0])?.key;
    const own = new Set(l.spans);
    // where a cold value is missing, everyday still counts: it can show a fault, never that there is none
    let daily: Map<string, LoadSpan> | null = null;
    const everyday = (id: string) => (daily ??= new Map(loadSpans(l.route, structures, Object.fromEntries(l.spans.map((s) => {
      const { C, gwC } = spanConstants(spans[s], 'everyday');
      return [s, { ...spans[s], coldC: C, coldGwC: gwC }];
    }))).map((r) => [r.id, r]))).get(id) ?? null;
    for (const id of new Set(l.route)) {
      const row = data.on.get(id)?.get(k);
      if (!row) continue;
      const st = structures[id];
      const beside = (at.get(id) ?? []).map((q) => q.span).filter((s) => own.has(s.id));
      const type = towerTypeOf(st.typeCode, design.towers, st);
      // several rows fit and none is chosen
      const fits = type ? [] : towerMatches(st.typeCode, design.towers, st);
      const judged = type ?? (fits.length ? mostUplift(fits) : null);
      const sfx = done.has(id) ? `${id}-${line}` : id;
      done.add(id);
      const mk: Make = (kind, status, more) => {
        const key = `${kind}-${sfx}`;
        const tag = structureTag(st);
        return {
          key, type: kind, status, sel: { kind: 'structure', id }, line, name: tag, steps: [], ...more, what: `${tag}: ${more.what}`,
          place: { key, lng: st.lng, lat: st.lat, structure: id, label: more.actual ? `${CHECK_TYPES[kind]}: ${more.actual}${more.allowed ? `, ${more.allowed} allowed` : ''}` : CHECK_TYPES[kind], bad: status === 'fail' },
        };
      };
      const issues = checkLimits(row.load, judged, design.weightAt);
      const day = row.level && beside.some((s) => !coldKnown(s, 'cond', design) || !coldKnown(s, 'gw', design)) ? everyday(id) : null;
      const isLift = (i: { keys: string[]; text: string }) => i.keys.includes('suspension') || / uplift /.test(i.text);
      const lifts = issues.filter(isLift);
      if (day) {
        const more = checkLimits(day, judged, design.weightAt).filter((i) => i.keys.some((q) => q.startsWith('cold') || q === 'suspension')).map((i) => ({ ...i, text: i.text.replace(/ cold /, ' everyday ') }));
        const had = issues.length ? new Set(issues.flatMap((i) => i.keys.map((q) => q.replace(/^hot/, 'cold')))) : null;
        for (const i of more) {
          if (i.keys.some((q) => had?.has(q))) continue;
          if (isLift(i)) lifts.push(i);
          else if (design.weightAt === 'both' || design.weightAt === 'all') issues.push(i);
        }
      }
      const turns = issues.filter((i) => i.keys.includes('angle'));
      const loads = issues.filter((i) => !lifts.includes(i) && !turns.includes(i));
      const tower = DEF_BY_ID[st.defId].role === 'line';
      if (tower || st.typeCode) out.push(limitCheck(mk, st, type, fits, row, day, beside, design, loads.map((i) => i.text)));
      if (!angled.has(id)) {
        const a = angleCheck(mk, st, type, fits, row, structures, spans, at, design, turns.map((i) => i.text));
        if (a) { out.push(a); angled.add(id); }
      }
      out.push(upliftCheck(mk, st, judged, fits, row, day, beside, design, lifts.map((i) => i.text), lifts.some((i) => i.keys.includes('suspension'))));
      if (design.takeoff && tower && row.take?.angle != null) out.push(agreeCheck(mk, st, type, fits, row, design));
    }
  });
  if (!design.takeoff && data.lines.length && (design.towers.length || Object.values(structures).some((s) => s.typeCode))) {
    const text = 'No quantity rules are entered, so there is no type chosen by line angle to compare with.';
    out.push({ key: 'agree', type: 'agree', status: 'none', what: 'Tower types not compared', detail: text, steps: [text] });
  }
  return out;
}
/** What a row of the tower types is for: "North, 69 kV, tension". Empty where it does not say. */
const towerDetails = (t: TowerType) => [t.project, t.kv && VOLTAGES[t.kv].label, t.duty && DUTY_LABEL[t.duty].toLowerCase()].filter(Boolean).join(', ');
/** A tower type by its code, with what tells it apart from others of that code. */
export const towerName = (t: TowerType) => { const d = towerDetails(t); return d ? `${t.code} (${d})` : t.code; };
/** Why a structure with a type code has no type to go by. `fits` = the rows to choose from. */
function noType(st: Structure, fits: TowerType[], design: LineDesign): string {
  if (fits.length) return `Type code ${st.typeCode} fits ${fits.length} entries of the tower type table: ${fits.map((t) => towerDetails(t) || 'no voltage, project or duty').join('; ')}. Choose one in Properties.`;
  return `Type ${st.typeCode} is ${towerMatches(st.typeCode, design.towers).length ? `in the tower type table, but not for ${VOLTAGES[st.voltage].label}` : 'not in the tower type table'}.`;
}
/** The most uplift any of these rows allows: beyond it is a fault whichever is chosen. */
function mostUplift(fits: TowerType[]): TowerType {
  const most = (k: 'uplift' | 'upliftGw') => { const v = fits.flatMap((t) => t[k] ?? []); return v.length ? { [k]: Math.max(...v) } : {}; };
  return { code: fits[0].code, ...most('uplift'), ...most('upliftGw') };
}
type Make = (kind: 'limits' | 'angle' | 'uplift' | 'agree', status: CheckStatus, more: Pick<CheckRecord, 'what' | 'detail'> & Partial<CheckRecord>) => CheckRecord;

function limitCheck(mk: Make, st: Structure, type: TowerType | null, fits: TowerType[], row: OnLine, day: LoadSpan | null, beside: Span[], design: LineDesign, over: string[]): CheckRecord {
  const none = (detail: string, steps = [detail]) => mk('limits', 'none', { what: 'tower limits not evaluated', detail, steps });
  if (!type) return none(st.typeCode ? noType(st, fits, design) : 'No type code is entered.');
  const { load } = row;
  const items: Item[] = [];
  const lacks: string[] = [];
  const steps = [`Type ${towerName(type)}, by its code ${st.typeCode}${towerMatches(st.typeCode, design.towers, st).length > 1 ? ' and chosen in Properties' : ''}.`];
  const half = [row.back, row.ahead].filter((v): v is number => v != null).map((v) => `half of ${v.toFixed(2)} m`);
  if (type.wind == null) lacks.push(`the wind span limit of type ${towerName(type)}`);
  else {
    const all = [{ name: 'Wind span', v: load.wind }, ...load.attachments.map((r) => ({ name: `${r.name} wind span`, v: attachmentTotal(r, 'wind')! }))];
    const w = all.reduce((a, b) => (b.v > a.v + 0.5 ? b : a));
    items.push({ text: `${w.name}: ${w === all[0] && half.length ? `${half.join(' + ')} = ` : ''}${w.v.toFixed(2)} m, limit ${type.wind} m`, v: w.v, max: type.wind, spare: type.wind - w.v, governs: w.name });
  }
  for (const key of ['cond', 'gw'] as const) {
    const rows = load.attachments.filter((r) => r.name.startsWith('OPGW') === (key === 'gw'));
    if (!rows.length) continue;
    const wire = key === 'gw' ? 'OPGW' : 'conductor';
    const max = key === 'gw' ? type.weightGw : type.weight;
    if (max == null) { lacks.push(`the ${wire} weight span limit of type ${towerName(type)}`); continue; }
    if (!row.level) { lacks.push('a ground elevation here or beside it'); continue; }
    for (const when of LIMITS_AT[design.weightAt]) {
      const got = rows.flatMap((r) => { const v = attachmentTotal(r, when); return v == null ? [] : [{ name: r.name, v }]; }).sort((a, b) => b.v - a.v)[0];
      const real = when === 'hot' ? beside.every((s) => hotKnown(s, key, design)) : when === 'cold' ? beside.every((s) => coldKnown(s, key, design)) : rows.every((r) => attachmentTotal(r, when) != null);
      if (!real) lacks.push(when === 'windy' ? `the wind value of the ${wire}` : missing(beside, when, key, design));
      if (got) items.push({ text: `${got.name} weight span ${WEIGHT_CASE_TEXT[when]}${real ? '' : ' (at everyday sag)'}: ${got.v.toFixed(2)} m, limit ${max} m`, v: got.v, max, spare: max - got.v, governs: `${cap(WEIGHT_CASE_TEXT[when])}${real ? '' : ' (at everyday sag)'}, ${got.name}, both sides` });
    }
    const most = day && (design.weightAt === 'both' || design.weightAt === 'all') ? wiresOf(day, key).map((r) => ({ name: r.name, v: attachmentTotal(r, 'cold') ?? -Infinity })).sort((a, b) => b.v - a.v)[0] : null;
    if (most && isFinite(most.v)) items.push({ text: `${most.name} weight span everyday: ${most.v.toFixed(2)} m, limit ${max} m`, v: most.v, max, spare: max - most.v, governs: `Everyday, ${most.name}, both sides` });
  }
  steps.push(...items.map((i) => `${i.text}.`), 'Up to 0.5 m over a limit counts as rounding.');
  if (lacks.length) steps.push(`Not entered: ${list(lacks)}.`);
  const g = least(items);
  const nums = g ? { actual: num(g.v, ' m', 1), allowed: `${g.max} m`, margin: left(g.spare, ' m', 1), spare: g.spare, used: Math.max(...items.map((i) => (i.v <= 0 ? 0 : i.max > 0 ? i.v / i.max : Infinity))), governs: g.governs, source: `Type ${towerName(type)}, ${basisSource(design, 'towers')}` } : {};
  if (over.length) return mk('limits', 'fail', { what: `past the limits of type ${towerName(type)}`, detail: joined(over), basis: over.join('|'), ...nums, steps });
  if (lacks.length) return none(`Not entered: ${list(lacks)}.`, steps);
  return mk('limits', 'pass', { what: `within the limits of type ${towerName(type)}`, detail: `Nearest to its limit: ${g!.governs}.`, ...nums, steps });
}

function angleCheck(mk: Make, st: Structure, type: TowerType | null, fits: TowerType[], row: OnLine, structures: CheckInput['structures'], spans: CheckInput['spans'], at: SpansAt, design: LineDesign, over: string[]): CheckRecord | null {
  if (type) {
    if (row.load.angle == null) return null;
    const a = Math.abs(row.load.angle);
    const source = `Type ${towerName(type)}, ${basisSource(design, 'towers')}`;
    const under = type.angleMin != null && a < type.angleMin - 0.05;
    const max = under ? type.angleMin! : type.angleMax;
    const steps = [`The line turns ${a.toFixed(2)}° here.`, `Type ${towerName(type)}: ${type.angleMin != null ? `from ${type.angleMin}°` : 'no smallest angle'}, ${type.angleMax != null ? `up to ${type.angleMax}°` : 'no largest angle entered'}.`];
    const sp = max == null ? undefined : under ? a - max : max - a;
    const nums = sp == null ? { actual: `${a.toFixed(1)}°` } : { actual: `${a.toFixed(1)}°`, allowed: under ? `${max}° or more` : `${max}°`, margin: left(sp, '°', 1), spare: sp, source };
    if (over.length) return mk('angle', 'fail', { what: `line angle ${a.toFixed(1)}°`, detail: joined(over), basis: over.join('|'), ...nums, steps });
    if (type.angleMax == null) { const text = `Not entered: the largest line angle of type ${towerName(type)}.`; return mk('angle', 'none', { what: 'line angle not evaluated', detail: text, ...nums, steps }); }
    return mk('angle', 'pass', { what: `line angle ${a.toFixed(1)}°`, detail: `Within type ${towerName(type)}.`, ...nums, steps });
  }
  if (fits.length) {
    if (row.load.angle == null) return null;
    const a = Math.abs(row.load.angle);
    const text = noType(st, fits, design);
    return mk('angle', 'none', { what: 'line angle not evaluated', detail: text, actual: `${a.toFixed(1)}°`, steps: [`The line turns ${a.toFixed(2)}° here.`, text] });
  }
  // without a type of the project it is judged by what is drawn
  const def = DEF_BY_ID[st.defId];
  if (def.role !== 'line' || def.maxAngle == null) return null;
  const a = lineAngle(st, structures, spans, at.get(st.id) ?? []);
  if (a == null) return null;
  const remark = angleRemark(st, a);
  const nums = { actual: `${a.toFixed(1)}°`, allowed: `${def.maxAngle}°`, margin: left(def.maxAngle - a, '°', 1), spare: def.maxAngle - a, source: `Drawn structure, ${def.short}` };
  const steps = [`The line turns ${a.toFixed(2)}° here.`, `No tower type of the project applies, so the drawn structure counts: ${def.short}, up to ${def.maxAngle}°. Up to 0.5° over counts as rounding.`];
  return mk('angle', remark ? 'fail' : 'pass', { what: `line angle ${a.toFixed(1)}°`, detail: remark ? `${def.short}. ${remark.replace(' — ', ', ')}.` : `Within what the ${def.short} is drawn for.`, ...nums, steps });
}

function upliftCheck(mk: Make, st: Structure, type: TowerType | null, fits: TowerType[], row: OnLine, day: LoadSpan | null, beside: Span[], design: LineDesign, over: string[], hung: boolean): CheckRecord {
  const { load, level } = row;
  const items: Item[] = [];
  const lacks: string[] = [];
  for (const key of ['cond', 'gw'] as const) {
    const rows = load.attachments.filter((r) => r.name.startsWith('OPGW') === (key === 'gw'));
    const wire = key === 'gw' ? 'OPGW' : 'conductor';
    const up = (load.suspension ? null : key === 'gw' ? type?.upliftGw : type?.uplift) ?? 0;
    if (rows.length && beside.some((s) => !coldKnown(s, key, design))) lacks.push(missing(beside, 'cold', key, design));
    for (const [when, label, set] of [...WEIGHT_CASES.map((w) => [w, cap(WEIGHT_CASE_TEXT[w]), rows] as const), ...(day ? [['cold', 'Everyday', wiresOf(day, key)] as const] : [])]) {
      const got = set.flatMap((r) => (['total', 'back', 'ahead'] as const).flatMap((side) => {
        if (side !== 'total' && !(load.strain && r.back && r.ahead)) return [];
        const v = side === 'total' ? attachmentTotal(r, when) : r[side]?.[when];
        return v == null ? [] : [{ v, name: `${r.name}, ${side === 'total' ? (r.back && r.ahead ? 'both sides' : 'one side') : `${side} side`}` }];
      })).sort((a, b) => a.v - b.v)[0];
      if (got) items.push({ text: `${label}, ${got.name}: weight span ${spanText(got.v)} m${negativeSpan(got.v) ? ', which is uplift' : ''}`, v: got.v, max: up, spare: got.v + up, governs: `${label}, ${got.name}` });
    }
  }
  const g = least(items);
  // held by some of the rows that fit, not by all
  const open = fits.length > 0 && !load.suspension && items.some((i) => negativeSpan(i.v));
  const steps = [
    'The weight span is the distance between the low points of the wire on both sides. Below 0 the wire pulls up.',
    ...items.map((i) => `${i.text}.`),
    load.suspension ? 'Suspension strings cannot hold any uplift.' : type?.uplift != null || type?.upliftGw != null ? `${fits.length ? `The entries of type ${type.code} hold at most` : `Type ${towerName(type)} holds`} ${type.uplift ?? 0} m of conductor and ${type.upliftGw ?? 0} m of OPGW uplift.` : 'No uplift limit is entered, so any uplift counts.',
    ...(lacks.length && level ? [`Not entered: ${list(lacks)}.`] : []),
    ...(level && load.windy.cond == null ? ['With wind it is not looked at: no wind value is entered.'] : []),
  ];
  const nums = g ? { actual: `${spanText(g.v)} m weight span`, allowed: g.max ? `${g.max} m uplift` : 'No uplift', margin: left(g.spare), spare: g.spare, governs: g.governs, source: g.max ? `Type ${towerName(type!)}, ${basisSource(design, 'towers')}` : load.suspension ? 'Suspension strings' : 'No uplift limit entered' } : {};
  if (over.length) return mk('uplift', 'fail', { what: hung ? 'uplift on a suspension tower' : 'uplift', detail: joined(over), basis: over.join('|'), ...nums, steps });
  const none = (detail: string, more: Partial<CheckRecord> = {}) => mk('uplift', 'none', { what: 'uplift not evaluated', detail, steps, ...more });
  if (open) return none(noType(st, fits, design));
  if (!level) return none('A ground elevation here or beside it is missing.', { action: { do: 'terrain', text: 'Load terrain' } });
  if (!load.attachments.length) return none('No wires are drawn here.');
  if (lacks.length) return none(`Not entered: ${list(lacks)}. Uplift is worst when the wires are cold.`);
  return mk('uplift', 'pass', { what: g!.v < 0 ? 'uplift within its limit' : 'no uplift', detail: `Smallest weight span: ${spanText(g!.v)} m.`, ...nums, steps });
}

/** The drawn structure, the typed code and the type the quantity rules choose: nothing is changed, only compared. */
function agreeCheck(mk: Make, st: Structure, type: TowerType | null, fits: TowerType[], row: OnLine, design: LineDesign): CheckRecord {
  const { take } = row;
  const def = DEF_BY_ID[st.defId];
  // a pole does not say how it holds the wires
  const drawn = def.category !== 'tower' ? null : modelOf(st).strain ? 'tension' : 'suspension';
  const rule = take!.byAngle;
  const set = rule == null ? undefined : design.takeoff!.sets[rule];
  const holds = (set?.tension ?? 0) > 0 ? 'tension' : (set?.suspension ?? 0) > 0 ? 'suspension' : null;
  const drawnText = `drawn as ${def.short}${drawn ? ` (${drawn})` : ''}`;
  const typedText = st.typeCode ? `type code ${st.typeCode}` : 'no type code';
  const ruleText = rule ? `type by line angle ${rule}${holds ? ` (${holds})` : ''}` : 'no type by line angle';
  const all = `${cap(drawnText)}, ${typedText}, ${ruleText}.`;
  const steps = [
    `Drawn structure: ${def.short}${drawn ? `, with ${drawn} strings` : ', which does not say how it holds the wires'}.`,
    `Typed: ${st.typeCode ? `${st.typeCode}${type ? `, which is type ${towerName(type)}` : fits.length ? `, which fits ${fits.length} entries of type ${fits[0].code}` : ', not in the tower type table'}` : 'no type code'}.`,
    `Line angle ${take!.angle!.toFixed(2)}°: ${rule ? `the quantity rules choose type ${rule}${holds ? `, counted with ${holds} strings` : ', with no string counts entered'}` : 'no type is entered for this angle'}.`,
  ];
  const codes = take!.typeNote === 'differs';
  const strings = drawn != null && holds != null && drawn !== holds;
  const nums = { actual: st.typeCode ?? def.short, allowed: rule ?? undefined, source: 'Quantity rules', steps };
  if (codes || strings) return mk('agree', 'warn', { what: codes ? `type ${st.typeCode} is not the one for its angle` : `drawn with ${drawn} strings, counted with ${holds}`, detail: `${all} Nothing was changed.`, ...nums });
  const none = (detail: string) => mk('agree', 'none', { what: 'tower type not compared', detail, ...nums });
  if (!rule) return none('No tower type is entered for this line angle.');
  if (st.typeCode && !type) return none(noType(st, fits, design));
  if (!st.typeCode && !(drawn && holds)) return none(`No type code is entered, and the drawing cannot be compared with type ${rule}.`);
  return mk('agree', 'pass', { what: 'tower type agrees', detail: all, ...nums });
}

// ---- right-of-way

function rowChecks({ structures, spans, design, rowMinM }: CheckInput, idx: LineIndex, at: SpansAt): CheckRecord[] {
  const minM = design.rowGap ?? rowMinM;
  const source = (v: VoltageId) => (minM > 0 ? (design.rowGap != null ? basisSource(design, 'rowGap') : 'Setting of this browser') : `Half the ${VOLTAGES[v].label} right-of-way`);
  const found = findTowersInRow(spans, structures, minM, Infinity);
  if (!found.length) {
    if (idx.lines.length < 2) return [];
    return [{
      key: 'row', type: 'row', status: 'pass', what: 'No structure is too close to another line', detail: minM > 0 ? `Every tower centre is at least ${minM} m from the other lines.` : 'No tower centre is inside the right-of-way of another line.',
      source: minM > 0 ? source('v230') : 'Half the right-of-way of each line', steps: [`${Object.keys(structures).length} structures were held against ${Object.keys(spans).length} spans. The spans a structure is part of do not count.`],
    }];
  }
  return found.map((h): CheckRecord => {
    const st = structures[h.structure];
    const v = spans[h.span].voltage;
    const need = minCenterDist(v, minM);
    const d = Number(/([\d.]+) m from the centerline of/.exec(h.text)?.[1]);
    const key = `row-${h.structure}`;
    const beside = at.get(h.structure)?.[0]?.span.id;
    return {
      key, type: 'row', status: 'fail', what: h.text, detail: minM > 0 ? `Tower centres must be at least ${minM} m from another line.` : "The tower stands inside the other line's right-of-way.",
      actual: num(d, ' m', 1), allowed: `${need} m`, margin: left(Math.min(-1e-6, d - need), ' m', 1), spare: d - need, source: source(v), name: structureTag(st),
      sel: { kind: 'structure', id: h.structure }, line: beside && idx.ofSpan.get(beside)?.key, place: { key, lng: st.lng, lat: st.lat, structure: st.id, label: `${num(d, ' m', 1)} from another line, ${need} m needed`, bad: true },
      steps: [`Distance from the tower centre to the centreline of ${spanName(spans[h.span], structures)}: ${d.toFixed(1)} m.`, `Smallest distance: ${need} m (${source(v)}).`],
    };
  });
}

// ---- no longer on a line

function lostChecks(p: CheckInput, at: SpansAt): CheckRecord[] {
  const { structures, spans, notes, crossings, zones } = p;
  const out: CheckRecord[] = [];
  const near = nearSpans(p);
  const lost = (key: string, what: string, detail: string, where: LL | undefined, action: CheckAction) => out.push({ key, type: 'place', status: 'warn', what, name: what, detail, steps: [detail], ...(where ? { place: { key, lng: where.lng, lat: where.lat, label: what, bad: false } } : {}), action });
  for (const n of Object.values(notes)) {
    const under = n.kind === 'underground';
    if (under ? structures[n.st!] && at.get(n.st!)?.length === 1 : near.get(n.id)?.length) continue;
    const title = noteTitle(n);
    lost(`notelost-${n.id}`, `${title} is not on any line`, under ? 'It has to go on from the first or last structure of a line.' : `It is more than ${SNAP_M} m from every span, so it is not drawn.`,
      under ? structures[n.st!] : n.a, { do: 'removeNote', text: 'Remove', id: n.id, ask: `Remove "${title}"?` });
  }
  const real = Object.values(spans);
  for (const c of Object.values(crossings)) {
    if (real.some((sp) => nearestOnSpan(structures[sp.a], structures[sp.b], c).d <= SNAP_M)) continue;
    lost(`off-${c.id}`, `${crossingName(c)} crossing is not on any line`, `${c.note ? `${c.note}. ` : ''}It is more than ${SNAP_M} m from every span, so its gap is not checked.`, c,
      { do: 'removeCrossing', text: 'Remove', id: c.id, ask: `Remove the ${c.comm ? 'communication line' : crossingName(c)} crossing${c.note ? ` "${c.note}"` : ''}?` });
  }
  for (const id of zonesOnSpans(structures, spans, zones).lost) {
    const z = zones[id];
    lost(`zone-${id}`, `${LAND_USE_LABEL[z.use]} zone is not on any line`, `${z.note ? `${z.note}. ` : ''}The line has moved away from it, so its clearance is not checked.`, z.a, { do: 'removeZone', text: 'Remove', id, ask: 'Remove this land use zone?' });
  }
  const { corridor } = p.design;
  for (const id of corridor?.length ? corridorOn(structures, spans, corridor).lost : []) {
    const c = corridor!.find((q) => q.id === id)!;
    lost(`corridorlost-${id}`, `Corridor stretch${c.note ? ` "${c.note}"` : ''} is not on any line`, `The line has moved away from it or was split there. Its own widths (left ${c.left} m, right ${c.right} m) are not used: the usual width of the voltage is drawn and exported there.`, c.mid ?? c.a,
      { do: 'dialog', dialog: 'corridor', text: 'Open corridor widths' });
  }
  return out;
}

// ---- design basis

const WIRE_KEYS = Object.keys(WIRE_LIMITS) as (keyof typeof WIRE_LIMITS)[];
const WIRE_TEXT: Record<keyof typeof WIRE_LIMITS, string> = { area: 'area (mm²)', dia: 'diameter (mm)', weight: 'weight (kg/m)', modulus: 'modulus (kg/mm²)', expansion: 'expansion (per °C)', strength: 'strength (kg)' };
const differs = (a: number, b: number) => Math.abs(a - b) > 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) && Math.abs(a - b) > 1e-6 * Math.abs(a || b);
const wireDiff = (used: SagWire, data: WireData) => WIRE_KEYS.filter((k) => differs(used[k], data[k])).map((k) => `${WIRE_TEXT[k]} ${used[k]}, library ${data[k]}`);

const OWN_KEYS = ['C', 'gwC', 'hotC', 'hotGwC', 'coldC', 'coldGwC', 'windC', 'windGwC'] as const;
function basisChecks({ spans, design, structures }: CheckInput, crossed: boolean): CheckRecord[] {
  const out: CheckRecord[] = [];
  const inUse = [...new Set(Object.values(spans).map((s) => s.voltage))].sort((a, b) => VOLTAGES[a].kv - VOLTAGES[b].kv);
  const criteria: CheckAction = { do: 'dialog', dialog: 'criteria', text: 'Open design criteria' };
  const wires: CheckAction = { do: 'dialog', dialog: 'wires', text: 'Open wires' };
  const add = (key: string, status: CheckStatus, what: string, detail: string, steps: string[], more: Partial<CheckRecord> = {}) => void out.push({ key: `basis-${key}`, type: 'basis', status, what, name: what, detail, steps, ...more });

  const used: [CriterionId, string][] = [
    ...(inUse.length ? [['clearance', 'Ground clearances'] as [CriterionId, string]] : []),
    ...(crossed ? [['crossings', 'Gaps to crossing lines'] as [CriterionId, string]] : []),
    ...(design.towers.length && Object.keys(structures).length ? [['towers', 'Tower type limits'] as [CriterionId, string]] : []),
    ...inUse.map((v): [CriterionId, string] => [`wires:${v}`, `${VOLTAGES[v].label} sag values`]),
  ];
  for (const [id, name] of used) {
    const state = basisState(design, id);
    const b = design.basis?.[id];
    const own = id.startsWith('wires:') ? Object.values(spans).flatMap((s) => (id === `wires:${s.voltage}` && OWN_KEYS.some((k) => s[k] != null) ? [[s.id, ...OWN_KEYS.map((k) => s[k] ?? null)]] : [])) : [];
    const basis = JSON.stringify([fingerprint(design, id), own]);
    const steps = [`Source: ${b?.source ? basisSource(design, id) : 'not entered'}.`, b?.ok ? `Confirmed${b.by ? ` by ${b.by}` : ''}${state === 'changed' ? ', before the values were changed' : ''}.` : 'Not confirmed.'];
    const bare = id === 'clearance' && !design.standard ? inUse.filter((v) => design.wires[v]?.clearance == null).map((v) => VOLTAGES[v].label) : [];
    const apart = own.length;
    if (state === 'confirmed' && bare.length) add(id, 'warn', `${name}: none entered for ${bare.join(', ')}`, 'The usual value of the voltage class is used there, which nobody has confirmed.', steps, { basis, action: criteria });
    else if (state === 'confirmed' && apart) add(id, 'warn', `${name}: ${apart} span${apart > 1 ? 's have' : ' has'} constants of ${apart > 1 ? 'their' : 'its'} own`, 'What was confirmed are the values of the voltage, not those of the spans.', steps, { basis, action: criteria });
    else if (state === 'confirmed') add(id, 'pass', `${name}: confirmed`, b?.by ? `Confirmed by ${b.by}.` : 'Confirmed.', steps, { source: basisSource(design, id) });
    else add(id, 'warn', `${name}: ${state === 'changed' ? 'changed since they were confirmed' : 'only assumed'}`, state === 'changed' ? 'The checks use values that were changed after they were confirmed.' : 'The checks use values that nobody has confirmed.', steps, { basis, action: criteria });
  }

  for (const v of inUse) {
    const label = VOLTAGES[v].label;
    const sag = design.sag[v];
    if (sag) {
      const held: { text: string; same: boolean }[] = [];
      const hold = (what: string, a: number, b: number | undefined, unit: string) => { if (b != null) held.push({ text: `${what}: ${a} ${unit} in the sag calculation, ${b} ${unit} in the weather case`, same: !differs(a, b) }); };
      hold('Hot', sag.hotT, caseFor(design, 'hot')?.temp, '°C');
      hold('Everyday', sag.everydayT, caseFor(design, 'everyday')?.temp, '°C');
      hold('Cold', sag.coldT, caseFor(design, 'cold')?.temp, '°C');
      hold('Wind, temperature', sag.windT, caseFor(design, 'wind')?.temp, '°C');
      hold('Wind', sag.wind, caseFor(design, 'wind')?.wind, 'kg/m²');
      const off = held.filter((h) => !h.same).map((h) => h.text);
      if (held.length) add(`cases-${v}`, off.length ? 'warn' : 'pass', `${label}: weather cases ${off.length ? 'differ from' : 'agree with'} the sag calculation`, off.length ? `${off.join('. ')}.` : `${held.length} values compared.`, held.map((h) => `${h.text}.`), off.length ? { action: criteria } : {});
    }
    const cond = chosenWire(design, v, 'cond');
    const gw = chosenWire(design, v, 'gw');
    if (!cond) add(`wire-${v}`, 'none', `${label}: wire data not chosen`, 'No conductor is chosen from the wire library.', [`The usual conductor of the class is shown: ${VOLTAGES[v].conductor}.`], { action: wires });
    else {
      const open = [cond, ...(gw ? [gw] : [])].filter((w) => !w.checkedBy).map((w) => w.name);
      add(`wire-${v}`, open.length ? 'warn' : 'pass', `${label}: wire data ${open.length ? 'not checked' : 'checked'}`, open.length ? `Nobody has compared ${open.join(' and ')} with the data sheet.` : `${[cond, gw].flatMap((w) => (w ? [`${w.name} by ${w.checkedBy}`] : [])).join(', ')}.`,
        [cond, gw].flatMap((w) => (w ? [`${w.kind === 'gw' ? 'OPGW' : 'Conductor'}: ${w.name}, ${w.source ? `source ${[w.source, w.rev].filter(Boolean).join(', ')}` : 'no source entered'}.`] : [])), open.length ? { basis: JSON.stringify([cond, gw ?? null]), action: wires } : {});
    }
    const pairs = sag ? ([['Conductor', sag.cond, cond], ['OPGW', sag.gw, gw]] as const).flatMap(([n, a, b]) => (a && b ? [{ n, name: b.name, off: wireDiff(a, b) }] : [])) : [];
    if (pairs.length) {
      const off = pairs.filter((q) => q.off.length);
      add(`sagwire-${v}`, off.length ? 'warn' : 'pass', `${label}: sag calculation ${off.length ? 'uses other wire data' : 'uses the chosen wire data'}`, off.length ? `${off.map((q) => `${q.n}: ${q.off.join('; ')}`).join('. ')}.` : 'Every value is the same as in the library.',
        pairs.map((q) => `${q.n} against ${q.name}: ${q.off.length ? q.off.join('; ') : 'the same'}.`), off.length ? { action: wires } : {});
    }
    if (design.takeoff) {
      const [a, b] = [bundleOf(design, v), design.takeoff.bundle];
      add(`bundle-${v}`, a === b ? 'pass' : 'warn', `${label}: ${a === b ? 'same number of wires in each phase' : 'number of wires in each phase differs'}`, `${a} for the line, ${b} in the quantity rules.`,
        [`Line: ${a}${design.wireOf?.[v]?.bundle == null ? ', from the usual conductor of the class' : ''}.`, `Quantity rules: ${b}.`], a === b ? {} : { action: wires });
    }
  }
  return out;
}

export const countOf = (records: CheckRecord[]): Record<CheckStatus, number> => {
  const out = { fail: 0, warn: 0, none: 0, pass: 0 };
  for (const r of records) out[r.status]++;
  return out;
};

export interface CheckRow { key: string; records: CheckRecord[] }
export interface CheckGroup { type: CheckType; count: Record<CheckStatus, number>; rows: CheckRow[] }
/** Grouped by type, worst first; the ones not evaluated or warned about for the same reason are one row. */
export function groupChecks(records: CheckRecord[]): CheckGroup[] {
  const by = new Map<CheckType, CheckRecord[]>();
  for (const r of records) { const l = by.get(r.type); if (l) l.push(r); else by.set(r.type, [r]); }
  return (Object.keys(CHECK_TYPES) as CheckType[]).flatMap((type) => {
    const all = by.get(type);
    if (!all) return [];
    const sorted = [...all].sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || (a.spare ?? Infinity) - (b.spare ?? Infinity) || 0);
    const rows = new Map<string, CheckRow>();
    for (const r of sorted) {
      const key = r.status === 'none' || r.status === 'warn' ? `${type}|${r.status}|${r.reason ?? r.detail}` : r.key;
      const had = rows.get(key);
      if (had) had.records.push(r); else rows.set(key, { key, records: [r] });
    }
    return [{ type, count: countOf(all), rows: [...rows.values()] }];
  });
}
