import { VOLTAGES, VoltageId } from '../catalog/voltages';
import type { LineDesign, LoadCase } from './lineDesign';
import type { WireData } from './sagTension';

// What a project's design is based on: where each value comes from and whether it was confirmed,
// the weather cases, the project record and the wires. All of it is part of the line design, so
// it is saved, undone and backed up with it. Everything here is optional: older projects have none.

/** Where a design value comes from. It counts as confirmed only while the value is still the one that was confirmed. */
export interface Basis {
  source?: string;
  edition?: string;
  clause?: string;
  /** Who set or confirmed it. */
  by?: string;
  /** The value as it was when it was confirmed (see `fingerprint`); omitted = assumed. */
  ok?: string;
  /** The source of the project's own values, kept while a standard is used instead. */
  own?: SourceText;
}
export type SourceText = Pick<Basis, 'source' | 'edition' | 'clause'>;
export type BasisState = 'confirmed' | 'changed' | 'assumed';

/** The groups of values with a basis of their own; `wires:v230` is for the sag constants of one voltage. */
export type CriterionId = 'clearance' | 'crossings' | 'objectGap' | 'surveyGap' | 'rowGap' | 'towers' | 'cases' | 'quantities' | `wires:${VoltageId}`;
export const CRITERIA = ['clearance', 'crossings', 'objectGap', 'surveyGap', 'rowGap', 'towers', 'cases', 'quantities'] as const;
export const isCriterion = (k: string): k is CriterionId => (CRITERIA as readonly string[]).includes(k) || (k.startsWith('wires:') && k.slice(6) in VOLTAGES);

export interface WeatherCase {
  id: string;
  name: string;
  /** Wire temperature (°C); omitted = not entered yet. */
  temp?: number;
  /** Wind on the wire (kg/m², as in the sag calculation); omitted = no wind. */
  wind?: number;
  /** Wire before or after its permanent stretch. */
  state: 'initial' | 'final';
  /** What the app uses it for; omitted = only listed. At most one case for each use. */
  use?: LoadCase;
}
/** kg/m² to pascal. */
export const PA_PER_KG = 9.80665;
/** The four conditions the app works with, without temperatures: those have to come from the project's own criteria. */
export const STARTING_CASES = (): WeatherCase[] => [
  { id: 'hot', name: 'Maximum temperature', state: 'final', use: 'hot' },
  { id: 'everyday', name: 'Everyday', state: 'final', use: 'everyday' },
  { id: 'cold', name: 'Minimum temperature', state: 'initial', use: 'cold' },
  { id: 'wind', name: 'Maximum wind', state: 'final', use: 'wind' },
];
export const caseFor = (d: Pick<LineDesign, 'cases'>, use: LoadCase): WeatherCase | undefined => d.cases?.find((c) => c.use === use);

/** What the project is. Client, title, location and number are in the sheet information, which the title block uses. */
export interface ProjectRecord {
  line?: string;
  stage?: string;
  /** Vertical datum of the elevations. */
  levels?: string;
  surveyDate?: string;
  surveyBy?: string;
  notes?: string;
}
export const RECORD_KEYS = ['line', 'stage', 'levels', 'surveyDate', 'surveyBy', 'notes'] as const;

/** A wire with the data sheet it was taken from. */
export interface LibraryWire extends WireData {
  id: string;
  name: string;
  kind: 'cond' | 'gw';
  source?: string;
  rev?: string;
  /** Who compared it with the data sheet; dropped when a number changes. */
  checkedBy?: string;
}
/** The wires of one voltage, by library id, and the wires in each phase. */
export interface WireChoice { cond?: string; gw?: string; bundle?: number }

// ------------------------------------------------------------------ reading saved values

const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const num = (v: unknown, min: number, max: number): number | undefined => (typeof v === 'number' && isFinite(v) && v >= min && v <= max ? v : undefined);
/** Leaves out what is undefined, so a saved project has no empty entries. */
const tidy = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const MAX_ROWS = 60;

export const WIRE_LIMITS: Record<keyof Omit<WireData, 'name'>, [number, number]> = {
  area: [1, 5000], dia: [1, 100], weight: [0.01, 20], modulus: [1000, 30000], expansion: [1e-6, 1e-4], strength: [100, 200000],
};

function readBasis(d: any): Partial<Record<CriterionId, Basis>> | undefined {
  const out: Partial<Record<CriterionId, Basis>> = {};
  for (const [k, b] of Object.entries<any>(d && typeof d === 'object' ? d : {})) {
    if (!isCriterion(k) || !b) continue;
    const from = (q: any) => tidy<SourceText>({ source: text(q?.source, 120), edition: text(q?.edition, 60), clause: text(q?.clause, 60) });
    const own = from(b.own);
    const one = tidy<Basis>({ ...from(b), own: Object.keys(own).length ? own : undefined, by: text(b.by, 60), ok: text(b.ok, 20) });
    if (Object.keys(one).length) out[k] = one;
  }
  return Object.keys(out).length ? out : undefined;
}

const USES: readonly LoadCase[] = ['hot', 'everyday', 'cold', 'wind'];
function readCases(d: any): WeatherCase[] | undefined {
  if (!Array.isArray(d)) return undefined;
  const ids = new Set<string>();
  const used = new Set<LoadCase>();
  const out = d.slice(0, MAX_ROWS).flatMap((c: any): WeatherCase[] => {
    const id = text(c?.id, 40);
    const name = text(c?.name, 60);
    if (!id || !name || ids.has(id)) return [];
    ids.add(id);
    const use = USES.includes(c.use) && !used.has(c.use) ? (c.use as LoadCase) : undefined;
    if (use) used.add(use);
    return [tidy<WeatherCase>({ id, name, temp: num(c.temp, -40, 250), wind: num(c.wind, 0, 1000), state: c.state === 'initial' ? 'initial' : 'final', use })];
  });
  return out.length ? out : undefined;
}

export function readLibrary(d: any): LibraryWire[] | undefined {
  if (!Array.isArray(d)) return undefined;
  const ids = new Set<string>();
  const out = d.slice(0, MAX_ROWS).flatMap((w: any): LibraryWire[] => {
    const id = text(w?.id, 40);
    const name = text(w?.name, 40);
    if (!id || !name || ids.has(id)) return [];
    const data: any = {};
    for (const [k, [min, max]] of Object.entries(WIRE_LIMITS)) { const v = num(w[k], min, max); if (v === undefined) return []; data[k] = v; }
    ids.add(id);
    return [tidy<LibraryWire>({ id, name, kind: w.kind === 'gw' ? 'gw' : 'cond', ...data, source: text(w.source, 120), rev: text(w.rev, 40), checkedBy: text(w.checkedBy, 60) })];
  });
  return out.length ? out : undefined;
}

/** The parts of a saved design that are described here; what is damaged is left out. */
export function readCriteria(d: any): Pick<LineDesign, 'rowGap' | 'basis' | 'cases' | 'record' | 'library' | 'wireOf'> {
  const library = readLibrary(d?.library);
  const has = (id: unknown, kind: 'cond' | 'gw') => (library?.some((w) => w.id === id && w.kind === kind) ? (id as string) : undefined);
  const wireOf: Partial<Record<VoltageId, WireChoice>> = {};
  for (const [v, c] of Object.entries<any>(d?.wireOf && typeof d.wireOf === 'object' ? d.wireOf : {})) {
    if (!(v in VOLTAGES)) continue;
    const bundle = num(c?.bundle, 1, 12);
    const one = tidy<WireChoice>({ cond: has(c?.cond, 'cond'), gw: has(c?.gw, 'gw'), bundle: Number.isInteger(bundle) ? bundle : undefined });
    if (Object.keys(one).length) wireOf[v as VoltageId] = one;
  }
  const record = tidy<ProjectRecord>(Object.fromEntries(RECORD_KEYS.map((k) => [k, text(d?.record?.[k], k === 'notes' ? 4000 : 120)])));
  return tidy({
    rowGap: num(d?.rowGap, 0, 1000), basis: readBasis(d?.basis), cases: readCases(d?.cases), library,
    record: Object.keys(record).length ? record : undefined, wireOf: Object.keys(wireOf).length ? wireOf : undefined,
  });
}

// ------------------------------------------------------------------ confirmed or assumed

/** The values a criterion stands for. */
function valueOf(d: LineDesign, id: CriterionId): unknown {
  switch (id) {
    // by voltage, not in the order they were entered, and only where a clearance is set
    case 'clearance': return d.standard
      ? [d.standard, Object.fromEntries(Object.entries(d.wires).filter(([, w]) => w?.circuits === 1).map(([v]) => [v, 1]))]
      : Object.fromEntries(Object.entries(d.wires).filter(([, w]) => w?.clearance != null || w?.uses).map(([v, w]) => [v, [w?.clearance ?? null, w?.uses ?? null]]));
    case 'crossings': return d.standard ?? d.crossMin;
    case 'objectGap': return d.objectGap ?? null;
    case 'surveyGap': return d.surveyGap;
    case 'rowGap': return d.rowGap ?? null;
    case 'towers': return [d.towers, d.weightAt];
    case 'cases': return d.cases ?? null;
    case 'quantities': return d.takeoff ?? null;
    default: {
      const { clearance: _c, uses: _u, circuits: _n, ...constants } = d.wires[id.slice(6) as VoltageId] ?? {};
      return constants;
    }
  }
}
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, q]) => q !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, q]) => [k, sorted(q)])) : v);
/** A short code that changes when any value of the criterion does. */
export function fingerprint(d: LineDesign, id: CriterionId): string {
  const s = JSON.stringify(sorted(valueOf(d, id))) ?? '';
  let a = 0x811c9dc5;
  let b = 5381;
  for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 0x01000193) >>> 0; b = (Math.imul(b, 33) + s.charCodeAt(i)) >>> 0; }
  return `${a.toString(36)}${b.toString(36)}`;
}
export function basisState(d: LineDesign, id: CriterionId): BasisState {
  const ok = d.basis?.[id]?.ok;
  return !ok ? 'assumed' : ok === fingerprint(d, id) ? 'confirmed' : 'changed';
}
/** The same design with a criterion marked as confirmed by someone, or as assumed again. */
export function confirmCriterion(d: LineDesign, id: CriterionId, on: boolean, by?: string): LineDesign {
  const { ok: _ok, ...rest } = d.basis?.[id] ?? {};
  const one: Basis = on ? { ...rest, ...(by?.trim() ? { by: by.trim() } : {}), ok: fingerprint(d, id) } : rest;
  const basis = { ...d.basis, [id]: one };
  if (!Object.keys(one).length) delete basis[id];
  return { ...d, basis };
}

// ------------------------------------------------------------------ wires

export const libraryWire = (d: Pick<LineDesign, 'library'>, id: string | undefined): LibraryWire | undefined => (id ? d.library?.find((w) => w.id === id) : undefined);
export const chosenWire = (d: Pick<LineDesign, 'library' | 'wireOf'>, v: VoltageId, kind: 'cond' | 'gw') => libraryWire(d, d.wireOf?.[v]?.[kind]);
/** The conductor of a voltage as every view names it: the one chosen from the library, else the usual one of the class. */
export function conductorName(d: Pick<LineDesign, 'library' | 'wireOf'>, v: VoltageId): string {
  const w = chosenWire(d, v, 'cond');
  return w ? `${bundleOf(d, v)} × ${w.name}` : VOLTAGES[v].conductor.replace(/^\d+/, String(bundleOf(d, v)));
}
/** Wires in each phase: the project's own number, else the one in the usual conductor of the class. */
export const bundleOf = (d: Pick<LineDesign, 'wireOf'>, v: VoltageId): number => d.wireOf?.[v]?.bundle ?? (Number(/^\d+/.exec(VOLTAGES[v].conductor)?.[0]) || 1);
