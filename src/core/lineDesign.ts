import { CrossWire, GAP_FROM, GapFrom, StandardId, standardClearance, standardGap } from '../catalog/clearances';
import { groundClearance, VOLTAGES, VoltageId } from '../catalog/voltages';
import { Basis, CriterionId, LibraryWire, ProjectRecord, readCriteria, WeatherCase, WireChoice } from './criteria';
import type { LL } from './geo';
import { Accepted, Area, CorridorPart, HeightRule, readPlanning } from './planning';
import { readSagDesign, SagDesign } from './sagTension';
import { DEFAULT_SURVEY_GAP } from './surveyGround';
import { readRules, TakeoffRules } from './takeoff';
import type { Span } from './types';

// Design values of the lines in a project, as entered from the sag-tension design:
// how the wires hang and the clearances they must keep. Anything left out falls back
// to the standard value of the voltage class.

/** Temperature the wires are drawn at. Hot has the most sag, cold the least. */
export type Condition = 'hot' | 'everyday' | 'cold';
export const CONDITION_LABEL: Record<Condition, string> = { hot: 'Hot', everyday: 'Everyday', cold: 'Cold' };
/** A condition the wires can be worked out for. Wires are not drawn with wind: it only counts for the weight spans. */
export type LoadCase = Condition | 'wind';

/** Catenary constants H/w (m) of the phase conductors and of the earth wire / OPGW. */
export interface WireConstants {
  C?: number;
  gwC?: number;
  /** At maximum temperature; omitted = the everyday values are used. */
  hotC?: number;
  hotGwC?: number;
  /** At minimum temperature; omitted = cold is not checked. */
  coldC?: number;
  coldGwC?: number;
  /** With wind: the horizontal tension with wind divided by the bare weight, not by weight and wind together. Omitted = wind is not checked. */
  windC?: number;
  windGwC?: number;
}
export const WIRE_KEYS = ['C', 'gwC', 'hotC', 'hotGwC', 'coldC', 'coldGwC', 'windC', 'windGwC'] as const;

export const LAND_USES = ['rail', 'road', 'rural', 'farm', 'mountain', 'pedestrian', 'water', 'sail', 'other'] as const;
/** Ground use under a line, which can set its own clearance. */
export type LandUse = (typeof LAND_USES)[number];
export const LAND_USE_LABEL: Record<LandUse, string> = {
  rail: 'Railway', road: 'Road or street', rural: 'Rural road', farm: 'Farm land', mountain: 'Mountain side', pedestrian: 'Pedestrians only', water: 'Water, no sailing', sail: 'Water with sailing', other: 'Other',
};

/** A stretch of a line over one land use, between two places on it. */
export interface Zone {
  id: string;
  use: LandUse;
  a: LL;
  b: LL;
  /** Its own clearance (m); omitted = the value set for the land use. */
  clearance?: number;
  note?: string;
}

export const TOWER_DUTIES = ['suspension', 'tension', 'dead-end'] as const;
export type TowerDuty = (typeof TOWER_DUTIES)[number];
export const DUTY_LABEL: Record<TowerDuty, string> = { suspension: 'Suspension', tension: 'Tension', 'dead-end': 'Dead-end' };

/** What a tower type may carry. Omitted = no limit set. */
export interface TowerType {
  /** Start of the type codes it covers, e.g. "SC-C". */
  code: string;
  /** Only for lines of this voltage; omitted = any. */
  kv?: VoltageId;
  /** The project the type was designed for, when types of several share a name. */
  project?: string;
  /** What these limits are for, when a tower has other ones in another use. */
  duty?: TowerDuty;
  config?: string;
  use?: string;
  /** Chosen by itself where the line angle is above this (°), unless a type with a higher one fits. */
  over?: number;
  angleMin?: number;
  angleMax?: number;
  wind?: number;
  weight?: number;
  weightGw?: number;
  uplift?: number;
  upliftGw?: number;
}
export const TOWER_LIMITS = ['over', 'angleMin', 'angleMax', 'wind', 'weight', 'weightGw', 'uplift', 'upliftGw'] as const;

export interface WireDesign extends WireConstants {
  /** Ground clearance to keep below the lowest conductor (m). */
  clearance?: number;
  /** Ground clearance by land use (m); a use left out keeps the line's clearance. */
  uses?: Partial<Record<LandUse, number>>;
  /** 1 = lines of this voltage have one circuit, for the NGCP heights. Omitted = two, which ask for more. */
  circuits?: 1;
}
export interface LineDesign {
  /** Where the clearances come from; omitted = the project's own values in `wires` and `crossMin`. */
  standard?: StandardId;
  wires: Partial<Record<VoltageId, WireDesign>>;
  towers: TowerType[];
  /** The conditions the weight span limits of the tower types apply to: hot and cold, those and wind, or one. Uplift is looked for in all. */
  weightAt: 'both' | 'all' | 'hot' | 'cold';
  /** Surveyed ground levels up to this far apart are joined by a straight line (m). */
  surveyGap: number;
  /** Wire data and known tension the constants can be worked out from. They only count once applied. */
  sag: Partial<Record<VoltageId, SagDesign>>;
  /** Smallest gap from the conductors down to trees and buildings (m); omitted = not checked. */
  objectGap?: number;
  /** The project's own minimum vertical gap to a crossing line, by its kV; 0 = no minimum set. Not used with a standard. */
  crossMin: Record<string, number>;
  /** Rules for the line quantities; omitted = they are not worked out. */
  takeoff?: TakeoffRules;
  /** Smallest distance from another line's centreline to a tower centre (m); 0 = that line's half right-of-way, omitted = the setting of this browser. */
  rowGap?: number;
  /** Where the values come from, and which are confirmed (core/criteria.ts). */
  basis?: Partial<Record<CriterionId, Basis>>;
  cases?: WeatherCase[];
  record?: ProjectRecord;
  library?: LibraryWire[];
  wireOf?: Partial<Record<VoltageId, WireChoice>>;
  /** Of this project only (core/planning.ts). */
  corridor?: CorridorPart[];
  areas?: Area[];
  /** Findings a reviewer accepted, by the key of the check. */
  accepted?: Record<string, Accepted>;
  heightRule?: HeightRule;
}

/** Another line that ours passes under or over, at a surveyed height. */
export interface Crossing extends LL {
  id: string;
  /** 0 for a communication line. */
  kv: number;
  comm?: true;
  /** Its own minimum gap (m); omitted = the project's. */
  min?: number;
  /** Elevation of the crossing wire above sea level (m). */
  z: number;
  note?: string;
  /** Who owns the line that is crossed. */
  owner?: string;
}

export const crossingName = (c: Pick<Crossing, 'kv' | 'comm'>) => (c.comm ? 'Communication line' : `${c.kv} kV line`);

export const DEFAULT_CROSS_MIN: Record<string, number> = { '34.5': 0.8, '138': 2.34 };
/** A new project keeps 8.5 m below a 69 kV line; projects saved before this setting existed keep the class standard. */
export const EMPTY_DESIGN = (): LineDesign => ({
  wires: { v69: { clearance: 8.5, uses: { rail: 8.3, road: 5.8, farm: 5.8, pedestrian: 4.6 } } }, crossMin: { ...DEFAULT_CROSS_MIN },
  towers: [], weightAt: 'both', surveyGap: DEFAULT_SURVEY_GAP, sag: {},
});

const pos = (v: unknown, max: number): number | undefined => (typeof v === 'number' && isFinite(v) && v > 0 && v <= max ? v : undefined);

export function readConstants(w: any): WireConstants {
  const out: WireConstants = {};
  for (const k of WIRE_KEYS) { const v = pos(w?.[k], 20000); if (v) out[k] = v; }
  return out;
}

function readTower(t: any): TowerType | null {
  if (!t || typeof t.code !== 'string' || !t.code.trim()) return null;
  const out: TowerType = { code: t.code.trim().slice(0, 20) };
  if (typeof t.kv === 'string' && Object.keys(VOLTAGES).includes(t.kv)) out.kv = t.kv as VoltageId;
  if (TOWER_DUTIES.includes(t.duty)) out.duty = t.duty;
  for (const k of ['project', 'config', 'use'] as const) if (typeof t[k] === 'string' && t[k].trim()) out[k] = t[k].trim().slice(0, 30);
  for (const k of TOWER_LIMITS) if (typeof t[k] === 'number' && isFinite(t[k]) && t[k] >= 0 && t[k] <= 10000) out[k] = t[k];
  return out;
}

export function readZones(d: any): Record<string, Zone> {
  const out: Record<string, Zone> = {};
  const at = (p: any) => !!p && [p.lng, p.lat].every((v) => typeof v === 'number' && isFinite(v));
  for (const z of Object.values<any>(d ?? {})) {
    if (!z || typeof z.id !== 'string' || !LAND_USES.includes(z.use) || !at(z.a) || !at(z.b)) continue;
    const c = pos(z.clearance, 50);
    out[z.id] = {
      id: z.id, use: z.use, a: { lng: z.a.lng, lat: z.a.lat }, b: { lng: z.b.lng, lat: z.b.lat },
      ...(c ? { clearance: c } : {}), ...(typeof z.note === 'string' && z.note.trim() ? { note: z.note.trim().slice(0, 60) } : {}),
    };
  }
  return out;
}

export function readDesign(d: any): LineDesign {
  const out: LineDesign = { ...EMPTY_DESIGN(), wires: {} };
  for (const id of Object.keys(VOLTAGES) as VoltageId[]) {
    const w = d?.wires?.[id];
    if (!w) continue;
    const v: WireDesign = { ...readConstants(w), clearance: pos(w.clearance, 50) };
    for (const u of LAND_USES) { const n = pos(w.uses?.[u], 50); if (n) v.uses = { ...v.uses, [u]: n }; }
    if (w.circuits === 1) v.circuits = 1;
    if (Object.values(v).some((q) => q != null)) out.wires[id] = v;
  }
  if (d?.standard === 'ngcp' || d?.standard === 'pec') out.standard = d.standard;
  if (Array.isArray(d?.towers)) out.towers = d.towers.slice(0, 40).flatMap((t: any) => readTower(t) ?? []);
  if (d?.weightAt === 'all' || d?.weightAt === 'hot' || d?.weightAt === 'cold') out.weightAt = d.weightAt;
  if (pos(d?.surveyGap, 1000)) out.surveyGap = d.surveyGap;
  if (pos(d?.objectGap, 50)) out.objectGap = d.objectGap;
  const rules = readRules(d?.takeoff);
  if (rules) out.takeoff = rules;
  for (const id of Object.keys(d?.sag ?? {}) as VoltageId[]) {
    const s = VOLTAGES[id] && readSagDesign(d.sag[id]);
    if (s) out.sag[id] = s;
  }
  if (d?.crossMin && typeof d.crossMin === 'object') {
    for (const [k, v] of Object.entries(d.crossMin)) if (Number(k) > 0 && typeof v === 'number' && isFinite(v) && v >= 0 && v <= 50) out.crossMin[k] = v;
  }
  return Object.assign(out, readCriteria(d), readPlanning(d));
}

export function readCrossings(d: any): Record<string, Crossing> {
  const out: Record<string, Crossing> = {};
  for (const c of Object.values<any>(d ?? {})) {
    if (!c || typeof c.id !== 'string' || ![c.lng, c.lat, c.z, c.kv].every((v) => typeof v === 'number' && isFinite(v))) continue;
    out[c.id] = { id: c.id, lng: c.lng, lat: c.lat, z: c.z, kv: c.comm === true ? 0 : c.kv, ...(c.comm === true && { comm: true as const }), ...(pos(c.min, 50) && { min: c.min }), ...(typeof c.note === 'string' && c.note.trim() ? { note: c.note.trim().slice(0, 60) } : {}), ...(typeof c.owner === 'string' && c.owner.trim() && { owner: c.owner.trim().slice(0, 80) }) };
  }
  return out;
}

// The current project's values (kept in step by the store), read by the wire calculations.
let active: LineDesign = EMPTY_DESIGN();
export const setActiveDesign = (d: LineDesign) => { active = d; };

export const conductorC = (v: VoltageId, at: LoadCase = 'everyday') => {
  const w = active.wires[v];
  return (at === 'hot' ? w?.hotC : at === 'cold' ? w?.coldC : at === 'wind' ? w?.windC : undefined) ?? w?.C ?? VOLTAGES[v].catenaryC;
};
export const earthWireC = (v: VoltageId, at: LoadCase = 'everyday') => {
  const w = active.wires[v];
  return (at === 'hot' ? w?.hotGwC : at === 'cold' ? w?.coldGwC : at === 'wind' ? w?.windGwC : undefined) ?? w?.gwC ?? VOLTAGES[v].catenaryC * 1.2;
};

/**
 * The constants of one span. A span with constants of its own keeps them in every
 * condition, unless its hot, cold or wind ones are entered too; the line's hot value still
 * counts when it gives more sag, so a clearance is never judged on the tighter wire.
 */
export function spanConstants(sp: Span, at: LoadCase, slack = 1): { C: number; gwC: number } {
  const line = { C: conductorC(sp.voltage, at) * slack, gwC: earthWireC(sp.voltage, at) * slack };
  if (at === 'everyday') return { C: sp.C ?? line.C, gwC: sp.gwC ?? line.gwC };
  if (at === 'cold') return { C: sp.coldC ?? sp.C ?? line.C, gwC: sp.coldGwC ?? sp.gwC ?? line.gwC };
  if (at === 'wind') return { C: sp.windC ?? sp.C ?? line.C, gwC: sp.windGwC ?? sp.gwC ?? line.gwC };
  const w = active.wires[sp.voltage];
  return {
    C: sp.hotC ?? (sp.C == null ? line.C : w?.hotC ? Math.min(sp.C, line.C) : sp.C),
    gwC: sp.hotGwC ?? (sp.gwC == null ? line.gwC : w?.hotGwC ? Math.min(sp.gwC, line.gwC) : sp.gwC),
  };
}
/** Whether a condition can be worked out for a span. Hot falls back to everyday; cold and wind need their own values. */
export const hasCondition = (sp: Span, at: LoadCase, wire: 'cond' | 'gw' = 'cond') => {
  const w = active.wires[sp.voltage];
  if (at === 'wind') return wire === 'gw' ? sp.windGwC != null || (sp.gwC == null && w?.windGwC != null) : sp.windC != null || (sp.C == null && w?.windC != null);
  if (at !== 'cold') return true;
  return wire === 'gw' ? sp.coldGwC != null || (sp.gwC == null && w?.coldGwC != null) : sp.coldC != null || (sp.C == null && w?.coldC != null);
};
/** Whether hot or cold constants were entered for lines of this voltage. */
export const conditionSet = (v: VoltageId, at: Condition) => at === 'everyday' || active.wires[v]?.[at === 'hot' ? 'hotC' : 'coldC'] != null;
/**
 * Whether a span has a true hot value. Without one the wires are still drawn at the everyday sag, but that says
 * nothing about the clearance at maximum temperature. A span with constants of its own takes the line's hot value
 * only where that gives more sag.
 */
export const hotKnown = (sp: Span, wire: 'cond' | 'gw' = 'cond', d: LineDesign = active): boolean => {
  const w = d.wires[sp.voltage];
  const [own, usual, line] = wire === 'gw' ? [sp.hotGwC, sp.gwC, w?.hotGwC] : [sp.hotC, sp.C, w?.hotC];
  // a hot wire sags more, so its constant can not be the larger one: such a value is a mistake, not a hot check
  const everyday = usual ?? everydayC(sp.voltage, wire, d);
  if (own != null) return own <= everyday;
  return line != null && line <= everyday;
};
/** What a line of this voltage is drawn with every day: its own value, else the usual one of the class. */
const everydayC = (v: VoltageId, wire: 'cond' | 'gw', d: LineDesign) =>
  (wire === 'gw' ? d.wires[v]?.gwC ?? VOLTAGES[v].catenaryC * 1.2 : d.wires[v]?.C ?? VOLTAGES[v].catenaryC);
/** Whether a span has a true cold value. A cold wire is tighter, so one with more sag than everyday is a mistake. */
export const coldKnown = (sp: Span, wire: 'cond' | 'gw' = 'cond', d: LineDesign = active): boolean => {
  const w = d.wires[sp.voltage];
  const [own, usual, line] = wire === 'gw' ? [sp.coldGwC, sp.gwC, w?.coldGwC] : [sp.coldC, sp.C, w?.coldC];
  const cold = own ?? (usual == null ? line : undefined);
  return cold != null && cold >= (usual ?? everydayC(sp.voltage, wire, d));
};
export const surveyGap = () => active.surveyGap;
/** The height a design's standard asks for under this voltage, and whose value it is; null when the project keeps its own values. */
export const byStandard = (d: LineDesign, v: VoltageId, use: LandUse | null) =>
  (d.standard ? standardClearance(d.standard, VOLTAGES[v].kv, use === 'other' ? null : use, d.wires[v]?.circuits ?? 2) : null);
/** Clearance for a land use under this voltage (m), or null if none is set. */
export const useClearance = (v: VoltageId, use: LandUse): number | null =>
  (active.standard ? (use === 'other' ? null : byStandard(active, v, use)!.m) : active.wires[v]?.uses?.[use] ?? null);
/** Clearance the lowest conductor must keep above the ground (m). */
export const clearanceTarget = (v: VoltageId) => byStandard(active, v, null)?.m ?? active.wires[v]?.clearance ?? groundClearance(VOLTAGES[v].kv);
/** Smallest allowed gap to a crossing line of this voltage (m) among the project's own values, or null if none is set. */
const crossingMin = (kv: number): number | null => active.crossMin[String(kv)] || null;
/** Smallest allowed gap between a wire of our line and a wire of a crossing one (m), and whose value it is; null if none is set. */
export function gapNeed(ours: { kv: number; gw: boolean }, other: { kv: number; gw: boolean; comm?: boolean }): { m: number; by: GapFrom | 'own' } | null {
  const wire = (w: { kv: number; gw: boolean; comm?: boolean }): CrossWire => (w.comm ? 'comm' : w.gw ? 'gw' : w.kv);
  if (active.standard) return standardGap(active.standard, wire(ours), wire(other));
  const m = Math.max(crossingMin(other.kv) ?? 0, crossingMin(ours.kv) ?? 0);
  return m ? { m, by: 'own' } : null;
}

/** ` (NGCP)` and so on, after a minimum gap; nothing for the project's own. */
export const gapSource = (by: GapFrom | 'own' | null) => (by && by !== 'own' ? ` (${GAP_FROM[by]})` : '');
