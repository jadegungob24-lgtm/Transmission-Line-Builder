import { DEF_BY_ID, defSupports, getModel, STRUCTURE_DEFS, StructureDef } from '../catalog/structures';
import type { VoltageId } from '../catalog/voltages';
import { gridLine } from '../core/crs';
import { distanceM, inPhilippines, LL } from '../core/geo';
import { hotKnown, LineDesign, Zone } from '../core/lineDesign';
import { autoRotation, checkLink, newId, structureTag } from '../core/store';
import type { Span, Structure } from '../core/types';
import { areasAt } from './areas';
import { CheckRecord, lineIndex, projectChecks } from './checks';
import { neighbours } from './connectivity';
import { LoadSpan, loadSpans } from './loadSpans';
import { chainage, computeProfile, Profile } from './profile';
import { pointRowProblem } from './rowOverlap';
import { zonesOnSpans } from './zones';

// Placing structures on the profile: moving one along its line, putting new ones into a span, and
// what each place would mean. Everything is worked out on copies. Nothing here changes the project,
// and every number comes from the functions the profile and the checks use themselves.

export interface Net { structures: Record<string, Structure>; spans: Record<string, Span> }
type Ground = (lng: number, lat: number) => number | null;
export interface SpotOptions {
  design: LineDesign;
  crs: string;
  /** This browser's distance to other centrelines, used where the project has none of its own. */
  rowMinM: number;
  /** Turn the structures beside a change square to the line, as the store does. */
  orient: boolean;
  ground: Ground;
}

/** Up to this turn (°) a structure counts as standing on a straight part of its line. */
export const STRAIGHT_DEG = 0.5;
/** A structure never gets nearer to its neighbour than this while it is dragged (m). */
const KEEP = 1;
/** Most structures placed in one go. */
export const MAX_REPEAT = 200;

const mix = (a: LL, b: LL, t: number): LL => ({ lng: a.lng + (b.lng - a.lng) * t, lat: a.lat + (b.lat - a.lat) * t });
/** The place `d` metres from A on the straight line to B, measured as the stations are. */
export function placeAlong(A: Structure, B: Structure, d: number): LL {
  const len = gridLine(A, B).length || 1;
  let t = d / len;
  // equal parts in degrees are not quite equal in metres
  for (let i = 0; i < 3; i++) t += (d - gridLine(A, mix(A, B, t)).length) / len;
  return mix(A, B, Math.max(0, Math.min(1, t)));
}

/** How much the line turns at place `i` of a route (°, + = right); null at its ends. */
export function turnAt(route: string[], i: number, structures: Net['structures']): number | null {
  const [P, S, Q] = [route[i - 1], route[i], route[i + 1]].map((id) => structures[id]);
  if (!P || !S || !Q) return null;
  return ((gridLine(S, Q).bearing - gridLine(P, S).bearing + 540) % 360) - 180;
}

/** Why a structure can not be moved along its line, or null when it can. */
export function whyFixed(route: string[], id: string, structures: Net['structures']): string | null {
  const i = route.indexOf(id);
  if (i < 0) return 'This structure is not on the open line.';
  const turn = turnAt(route, i, structures);
  const tag = structureTag(structures[id]);
  if (turn == null) return `${tag} is at the end of the line. Moving it would change the route. Move it on the map instead.`;
  if (Math.abs(turn) > STRAIGHT_DEG) return `The line turns ${Math.abs(turn).toFixed(1)}° at ${tag}. Moving it would change the route. Move it on the map instead.`;
  return null;
}

// ------------------------------------------------------------------ the part of the project that is looked at

/** What is needed to work out the stretch of a line between two of its structures, and the zones on it. */
export interface Cut extends Net { zones: Record<string, Zone> }

const some = <T,>(all: Record<string, T>, keep: (v: T) => boolean): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([, v]) => keep(v)));

/** The zones of the whole project. zonesOnSpans keeps only its last answer, which working on a copy replaces. */
let whole: { net: Net['structures']; spans: Net['spans']; zones: unknown; on: ReturnType<typeof zonesOnSpans>['on'] } | null = null;
function allZones({ structures, spans }: Net, zones: Record<string, Zone>) {
  if (whole?.net !== structures || whole.spans !== spans || whole.zones !== zones) whole = { net: structures, spans, zones, on: zonesOnSpans(structures, spans, zones).on };
  return whole.on;
}

export function cutOut(net: Net, route: string[], i: number, j: number, zones: Record<string, Zone>): Cut {
  const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const place = new Map(route.slice(1).map((id, k) => [pair(route[k], id), k]));
  let window = new Set<number>();
  let own: Record<string, Zone> = {};
  if (Object.keys(zones).length) {
    const on = allZones(net, zones);
    const at = new Map<string, number[]>();
    for (const [id, l] of on) {
      const sp = net.spans[id];
      const k = place.get(pair(sp.a, sp.b));
      if (k != null) for (const z of l) at.set(z.id, [...(at.get(z.id) ?? []), k]);
    }
    // a zone can begin and end on other spans: those are needed to find it again
    const here = [...at].filter(([, l]) => l.some((k) => k >= i && k < j));
    own = Object.fromEntries(here.map(([id]) => [id, zones[id]]));
    const all = here.flatMap(([, l]) => l).concat(i, j - 1);
    const lo = all.reduce((a, b) => Math.min(a, b));
    const hi = all.reduce((a, b) => Math.max(a, b));
    window = new Set(Array.from({ length: hi - lo + 1 }, (_, k) => lo + k));
  }
  // and every span at these structures: how they are turned depends on them
  const ids = new Set(route.slice(i, j + 1));
  const spans = some(net.spans, (s) => !!net.structures[s.a] && !!net.structures[s.b] && (ids.has(s.a) || ids.has(s.b) || window.has(place.get(pair(s.a, s.b)) ?? -1)));
  const ends = new Set([...ids, ...Object.values(spans).flatMap((s) => [s.a, s.b])]);
  return { structures: some(net.structures, (s) => ends.has(s.id)), spans, zones: own };
}

/** A cutOut that keeps its last answer, for as long as the project, the line and the stretch are the same. */
export function cutKeeper() {
  let last: { key: unknown[]; cut: Cut } | null = null;
  return (net: Net, route: string[], i: number, j: number, zones: Record<string, Zone>): Cut => {
    const key = [net.structures, net.spans, zones, i, j, ...route.slice(i, j + 1)];
    if (!last || last.key.length !== key.length || last.key.some((v, k) => v !== key[k])) last = { key, cut: cutOut(net, route, i, j, zones) };
    return last.cut;
  };
}

// ------------------------------------------------------------------ changes, on copies

function turned(net: Net, ids: string[]): Net {
  const structures = { ...net.structures };
  for (const id of ids) {
    const r = structures[id] && autoRotation(structures[id], structures, net.spans);
    if (r != null && Math.abs(r - structures[id].rotation) > 0.01) structures[id] = { ...structures[id], rotation: r };
  }
  return { ...net, structures };
}

export function moveIn(net: Net, moved: Structure, orient: boolean): Net {
  const next = { spans: net.spans, structures: { ...net.structures, [moved.id]: moved } };
  return orient ? turned(next, [moved.id, ...neighbours(moved.id, net.spans).map((n) => n.other)]) : next;
}

/** The bays a station keeps for a span that now goes to `st`: as many as that has circuits, the ones the store would string. */
function baysFor(station: Structure, held: number[], st: Structure, sp: Span, spans: Net['spans']): number[] {
  const n = getModel(st.defId, st.voltage).circuits.length;
  if (held.length <= n) return held;
  const chk = checkLink(station, st, some(spans, (s) => s.id !== sp.id), sp.voltage);
  const own = chk.ok ? chk.slotsA.filter((i) => held.includes(i)) : [];
  return own.length === n ? own : held.slice(0, n);
}

/** New structures for one span, in order from its structure `from`. */
export interface Insert { span: string; from: string; items: Structure[]; /** Ids of the spans that are added. */ ids: string[] }

/**
 * Put structures into spans. Each part keeps the voltage and the constants of the span. The first part keeps
 * the span's id too, so the name, folder and notes of the line stay with it.
 */
export function insertIn(net: Net, plan: Insert[], orient: boolean): Net {
  const structures = { ...net.structures };
  const by = new Map(plan.map((p) => [p.span, p]));
  const fresh: string[] = [];
  const beside: string[] = [];
  const spans: Net['spans'] = {};
  for (const [id, sp] of Object.entries(net.spans)) {
    const p = by.get(id);
    if (!p?.items.length) { spans[id] = sp; continue; }
    const items = p.from === sp.a ? p.items : [...p.items].reverse();
    for (const s of items) { structures[s.id] = s; fresh.push(s.id); }
    beside.push(sp.a, sp.b);
    const chain = [sp.a, ...items.map((s) => s.id), sp.b];
    const slotsA = baysFor(structures[sp.a], sp.slotsA, items[0], sp, net.spans);
    const slotsB = baysFor(structures[sp.b], sp.slotsB, items[items.length - 1], sp, net.spans);
    // in the place of the span it came from: how a structure is turned depends on the order
    for (let k = 0; k < chain.length - 1; k++) {
      const own = k ? p.ids[k - 1] : id;
      spans[own] = {
        ...sp, id: own, a: chain[k], b: chain[k + 1], slotsA: k ? [] : slotsA, slotsB: k === chain.length - 2 ? slotsB : [],
        ...(k ? { builtAt: items[k - 1].builtAt } : {}),
      };
    }
  }
  return turned({ structures, spans }, orient ? [...fresh, ...new Set(beside)] : fresh);
}

/** The structures of a route after an insert. */
export function routeWith(route: string[], plan: Insert[], spans: Net['spans']): string[] {
  return route.flatMap((id, i) => {
    const next = route[i + 1];
    const p = plan.find((q) => q.from === id && (spans[q.span]?.a === next || spans[q.span]?.b === next));
    return [id, ...(p?.items.map((s) => s.id) ?? [])];
  });
}

// ------------------------------------------------------------------ what a new structure is like

/** What a new structure takes from another, or only its type. */
export type Like = Pick<Structure, 'defId' | 'voltage'> & Partial<Structure>;
/** Every field of a structure but those of its place, its number and what was typed for the lists. Extensions that count keep the words they are written with. */
export function copyOf(st: Structure): Like {
  const { id: _i, no: _n, name: _m, lng: _x, lat: _y, elev: _z, survey: _s, list: l, rotation: _r, manualRot: _h, builtAt: _b, ...rest } = st;
  return st.ext && (l?.body || l?.legs) ? { ...rest, list: { ...(l.body ? { body: l.body } : {}), ...(l.legs ? { legs: l.legs } : {}) } } : rest;
}
/** The line structures that can stand on a line of this voltage. */
export const typesFor = (v: VoltageId): StructureDef[] => STRUCTURE_DEFS.filter((d) => d.role === 'line' && !d.hidden && defSupports(d, v));
/** The type of the structure before a place; beside a station that of the next one. */
export function typeBefore(prev: Structure, next: Structure, v: VoltageId): Like {
  const own = [prev, next].find((s) => DEF_BY_ID[s.defId].role === 'line' && defSupports(DEF_BY_ID[s.defId], v));
  return { defId: own?.defId ?? typesFor(v)[0].id, voltage: v };
}

const between = (spans: Net['spans'], a: string, b: string) => Object.values(spans).find((s) => (s.a === a && s.b === b) || (s.a === b && s.b === a));

/** New structures at `d` metres from the structure `from`, for each span. `like` null = the type of the structure before. */
export function planInsert(full: Net, at: { span: string; from: string; d: number[] }[], like: Like | null, ground: Ground, builtAt = 0): Insert[] {
  let no = Object.values(full.structures).reduce((m, s) => Math.max(m, s.no ?? 0), 0);
  let before: Like | null = null;
  return at.map(({ span, from, d }) => {
    const sp = full.spans[span];
    const P = full.structures[from];
    const Q = full.structures[sp.a === from ? sp.b : sp.a];
    before ??= typeBefore(P, Q, sp.voltage);
    const kind = like ?? before;
    return {
      span, from, ids: d.map(() => newId('c')),
      items: d.map((m): Structure => {
        const p = placeAlong(P, Q, m);
        return { ...kind, id: newId('s'), no: ++no, lng: p.lng, lat: p.lat, elev: ground(p.lng, p.lat) ?? 0, rotation: 0, manualRot: false, builtAt };
      }),
    };
  });
}

// ------------------------------------------------------------------ what a place would mean

export interface SpanFact {
  id: string; from: string; to: string; length: number;
  /** Where the clearance has the least to spare; null when it is not known. */
  clear: number | null; need: number | null;
  /** The ground is not known along all of it. */
  incomplete: boolean;
  /** Whether the ground at the lowest clearance is surveyed. */
  surveyed: boolean;
  /** It is judged on a true hot value. */
  hot: boolean;
}
export interface Live {
  /** The part of the project that was looked at, after the change. */
  net: Net;
  /** The structures it was worked out for, in order. */
  stretch: string[];
  profile: Profile | null;
  spans: SpanFact[];
  loads: LoadSpan[];
  /** Tower limits, line angle and uplift of these structures, as the Checks panel says them. */
  checks: CheckRecord[];
  /** Areas where the moved or new structures cost more: they may still stand there. */
  cost: CostArea[];
  /** Why it can not be placed there, or null. */
  problem: string | null;
}
/** `n` = how many of the structures stand in it. */
export interface CostArea { name: string; reason?: string; n: number }
const costAreas = (sts: Structure[], areas: LineDesign['areas']): CostArea[] => {
  const on = sts.flatMap((s) => areasAt(s, areas).filter((a) => a.kind === 'cost'));
  return [...new Set(on)].map((a) => ({ name: a.name, reason: a.reason, n: on.filter((q) => q === a).length }));
};
/** "Extra cost in "Name" (reason)", or nothing. `of` = how many structures were looked at. */
export const costText = (cost: CostArea[], of = 1): string => (cost.length ? `Extra cost in ${cost.map((a) => `"${a.name}"${a.reason ? ` (${a.reason})` : ''}${of > 1 ? `, ${a.n} of ${of} structures` : ''}`).join('; ')}.` : '');

/** What the checks found on a stretch: what fails, and what could not be evaluated. */
export const foundIn = (checks: CheckRecord[]) => ({ fails: checks.filter((c) => c.status === 'fail'), open: checks.filter((c) => c.status === 'none') });

const LOOKED_AT = ['limits', 'angle', 'uplift'];
function measure(net: Net, stretch: string[], zones: Record<string, Zone>, o: SpotOptions): Omit<Live, 'problem' | 'cost'> {
  const on = Object.keys(zones).length ? zonesOnSpans(net.structures, net.spans, zones) : undefined;
  const profile = computeProfile(stretch, net.structures, net.spans, o.ground, new Map(), { zones: on });
  const own = new Set(stretch);
  // the spans that are only there for a long zone have no part in the checks
  const spans = some(net.spans, (s) => own.has(s.a) || own.has(s.b));
  const ends = new Set(Object.values(spans).flatMap((s) => [s.a, s.b]));
  const input = { structures: some(net.structures, (s) => ends.has(s.id)), spans, design: { ...o.design, takeoff: undefined, areas: undefined }, crossings: {}, zones: {}, notes: {}, crs: o.crs, meta: {}, rowMinM: o.rowMinM };
  return {
    net, stretch, profile, loads: loadSpans(stretch, net.structures, net.spans),
    spans: profile?.spans.map((s) => ({
      id: s.id, from: s.from, to: s.to, length: s.length, clear: s.minClear?.clear ?? null, need: s.minClear?.need ?? null,
      incomplete: s.incomplete, surveyed: !!s.minClear?.surveyed, hot: hotKnown(net.spans[s.id], 'cond', o.design),
    })) ?? [],
    checks: projectChecks(input, lineIndex(input), new Map()).filter((r) => LOOKED_AT.includes(r.type) && r.sel?.kind === 'structure' && own.has(r.sel.id)),
  };
}

/** Why a structure can not stand somewhere: the rules of the map, and the areas without structures. `skip` = the structures of its own spans. */
export function siteProblem(st: Structure, skip: string[], full: Net, o: Pick<SpotOptions, 'design' | 'rowMinM'>): string | null {
  if (!inPhilippines(st.lng, st.lat)) return 'Outside Philippine territory';
  if (st.elev === 0) return 'The ground elevation there is not loaded yet';
  if (st.elev < 0.5) return 'Cannot build on water';
  const no = areasAt(st, o.design.areas).find((a) => a.kind === 'no');
  if (no) return `No structures in "${no.name}"${no.reason ? `: ${no.reason}` : ''}`;
  const r = getModel(st.defId, st.voltage).radius;
  for (const q of Object.values(full.structures)) {
    if (q.id === st.id || Math.abs(q.lat - st.lat) > 0.01 || Math.abs(q.lng - st.lng) > 0.02) continue;
    if (distanceM(q, st) < (r + getModel(q.defId, q.voltage).radius) * 0.75) return `Too close to ${structureTag(q)}`;
  }
  return pointRowProblem(st, new Set([st.id, ...skip]), full.spans, full.structures, o.design.rowGap ?? o.rowMinM);
}

/** The first span of a stretch that is too long or too short, or can not be strung. */
function linkProblem(net: Net, stretch: string[]): string | null {
  for (let i = 1; i < stretch.length; i++) {
    const [A, B] = [net.structures[stretch[i - 1]], net.structures[stretch[i]]];
    const sp = between(net.spans, A.id, B.id);
    // the span is there already, so its own bays are not in its way
    const chk = sp ? checkLink(A, B, {}, sp.voltage) : null;
    if (!chk?.ok) return `${structureTag(A)} – ${structureTag(B)}: ${chk?.reason ?? 'no span'}`;
  }
  return null;
}

export interface MoveTry extends Live { to: LL; moved: Structure; /** Metres from the structure before it. */ d: number }

/** A structure `d` metres from the one before it. `cut` = cutOut for the stretch from the one before to the one after. */
export function tryMove(full: Net, cut: Cut, [prev, id, next]: string[], d: number, o: SpotOptions): MoveTry {
  const [P, S, Q] = [prev, id, next].map((q) => full.structures[q]);
  const at = Math.max(KEEP, Math.min(gridLine(P, Q).length - KEEP, d));
  const same = Math.abs(gridLine(P, S).length - at) < 1e-4;
  const to = same ? { lng: S.lng, lat: S.lat } : placeAlong(P, Q, at);
  const moved: Structure = same ? S : { ...S, ...to, elev: o.ground(to.lng, to.lat) ?? 0 };
  const m = measure(same ? cut : moveIn(cut, moved, o.orient), [prev, id, next], cut.zones, o);
  return { ...m, to, moved, d: at, cost: costAreas([moved], o.design.areas), problem: same ? null : siteProblem(moved, [prev, next], full, o) ?? linkProblem(m.net, m.stretch) };
}

export interface InsertTry extends Live { plan: Insert[] }

/** New structures in a stretch of a line. `cut` = cutOut for that stretch. */
export function tryInsert(full: Net, cut: Cut, stretch: string[], plan: Insert[], o: SpotOptions): InsertTry {
  const route = routeWith(stretch, plan, full.spans);
  const m = measure(insertIn(cut, plan, o.orient), route, cut.zones, o);
  let problem: string | null = null;
  for (const p of plan) {
    const { a, b } = full.spans[p.span];
    for (const s of p.items) {
      const why = siteProblem(s, [a, b], full, o);
      if (why) { problem = `${structureTag(s)}: ${why}`; break; }
    }
    if (problem) break;
  }
  return { ...m, plan, cost: costAreas(plan.flatMap((p) => p.items), o.design.areas), problem: problem ?? linkProblem(m.net, m.stretch) };
}

// ------------------------------------------------------------------ one after another

export interface Repeat {
  at: { span: string; from: string; d: number[] }[];
  /** The stretch it covers: from the chosen structure to the next angle or the end of the line. */
  stretch: string[];
  count: number;
  /** Places left out because they are too near to the structure after them. */
  left: number;
  problem: string | null;
}

/**
 * Structures every `step` metres from one structure to the next angle or the end of the line. Structures that
 * stand there already stay, and the count begins again at each of them.
 */
export function repeatFrom(full: Net, route: string[], from: string, step: number, like: Like | null): Repeat {
  const none = (problem: string): Repeat => ({ at: [], stretch: [], count: 0, left: 0, problem });
  const i = route.indexOf(from);
  if (i < 0 || i === route.length - 1) return none('Select a structure of this line that has a span after it.');
  if (!(step > 0)) return none('Enter a distance above 0 m.');
  let j = i + 1;
  while (j < route.length - 1 && Math.abs(turnAt(route, j, full.structures) ?? 180) <= STRAIGHT_DEG) j++;
  const stretch = route.slice(i, j + 1);
  const at: Repeat['at'] = [];
  let [count, left] = [0, 0];
  let before: Like | null = null;
  for (let k = 0; k < stretch.length - 1; k++) {
    const [P, Q] = [full.structures[stretch[k]], full.structures[stretch[k + 1]]];
    const sp = between(full.spans, P.id, Q.id);
    if (!sp) return none('The line changed. Try again.');
    before ??= typeBefore(P, Q, sp.voltage);
    const len = gridLine(P, Q).length;
    const n = Math.ceil(len / step - 1e-6) - 1;
    if (count + n > MAX_REPEAT) return none(`That makes more than ${MAX_REPEAT} structures. Enter a larger distance.`);
    const d = Array.from({ length: Math.max(0, n) }, (_, q) => (q + 1) * step);
    if (d.length) {
      const chk = checkLink({ ...P, ...(like ?? before), id: '__last', ...placeAlong(P, Q, d[d.length - 1]) }, Q, {}, sp.voltage);
      // only the rest at the end: a step that is too short itself is said to be so
      if (!chk.ok && chk.reason.startsWith('Span too short') && len - d[d.length - 1] < step - 1e-6) { d.pop(); left++; }
    }
    if (d.length) at.push({ span: sp.id, from: P.id, d });
    count += d.length;
  }
  return { at, stretch, count, left, problem: count ? null : 'No place at this distance before the next structure.' };
}

/** The stations of the new structures of an insert, on a line whose stations are `x`. */
export const stationsOfPlan = (plan: { from: string; d: number[] }[], x: Map<string, number>): number[] => plan.flatMap((p) => p.d.map((d) => (x.get(p.from) ?? 0) + d));
/** "0+250, 0+500 and 3 more" */
export const stationList = (xs: number[], most = 6) => `${xs.slice(0, most).map((x) => chainage(x)).join(', ')}${xs.length > most ? ` and ${xs.length - most} more` : ''}`;
