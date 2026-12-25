import { caseFor } from '../core/criteria';
import type { LineDesign, LoadCase } from '../core/lineDesign';
import { validCore, InvarCore, CASE_FIELDS, RefBy, refTension, SagDesign, SagWire, WIRE_FIELDS, WireData } from '../core/sagTension';
import { readNum } from './readNum';

// What is typed in the "sag from tension" window, and how it is read.

export type WireKey = (typeof WIRE_FIELDS)[number]['key'];
export type CaseKey = (typeof CASE_FIELDS)[number]['key'];
export type WireId = 'cond' | 'gw';
export type WireDraft = Record<WireKey | 'name' | 'ref', string> & { refBy: RefBy; core?: Record<keyof InvarCore, string> };
export interface SagDraft {
  cond: WireDraft;
  gw: WireDraft;
  /** Work out the OPGW too. Its fields keep their text while this is off. */
  withGw: boolean;
  cases: Record<CaseKey, string>;
}

/** The numbers of a wire as they are typed. */
export const wireTexts = (w?: WireData) =>
  Object.fromEntries(WIRE_FIELDS.map(({ key }) => [key, w ? (key === 'expansion' ? w[key].toExponential() : String(w[key])) : ''])) as Record<WireKey, string>;
const wireDraft = (w?: SagWire): WireDraft => ({
  ...wireTexts(w),
  core: w?.core && { area: String(w.core.area), modulus: String(w.core.modulus), expansion: String(w.core.expansion), coreN: String(w.core.coreN) },
  name: w?.name ?? '', ref: String(w?.ref ?? ''), refBy: w?.refBy ?? 'kg',
});
export const sagDraft = (d?: SagDesign): SagDraft => ({
  cond: wireDraft(d?.cond), gw: wireDraft(d?.gw), withGw: !!d?.gw,
  cases: Object.fromEntries(CASE_FIELDS.map(({ key }) => [key, String(d?.[key] ?? (key === 'creep' ? 0 : ''))])) as Record<CaseKey, string>,
});

/** 1.2e-5 and 12 (× 10⁻⁶) are both accepted: the two ways of writing it can not be mistaken for each other. */
export function readExpansion(s: string): number | null | undefined {
  const n = readNum(s, 1e-6, 100);
  return n == null ? n : n >= 1 ? Number(`${n}e-6`) : n <= 1e-4 ? n : null;
}

/** The numbers of a wire that are filled in correctly so far. */
export const typedNumbers = (w: WireDraft): Partial<WireData> => Object.fromEntries(WIRE_FIELDS.flatMap(({ key, min, max }) => {
  const n = key === 'expansion' ? readExpansion(w[key]) : readNum(w[key], min, max);
  return n == null ? [] : [[key, n]];
}));

/** The draft with the data of another wire. The known tension, and core data if any, stay as typed. */
export const takeWire = (w: WireDraft, from: WireData): WireDraft => ({ ...w, ...wireTexts(from), name: from.name ?? '' });

const FROM_CASES: { key: CaseKey; use: LoadCase; of: 'temp' | 'wind'; label: string }[] = [
  { key: 'hotT', use: 'hot', of: 'temp', label: 'hot temperature' }, { key: 'everydayT', use: 'everyday', of: 'temp', label: 'everyday temperature' },
  { key: 'coldT', use: 'cold', of: 'temp', label: 'cold temperature' }, { key: 'windT', use: 'wind', of: 'temp', label: 'wind temperature' },
  { key: 'wind', use: 'wind', of: 'wind', label: 'wind pressure' },
];
/** The conditions filled in from the project's weather cases. What the cases do not have stays as typed, and is named in `missing`. */
export function takeCases(cases: SagDraft['cases'], design: Pick<LineDesign, 'cases'>): { cases: SagDraft['cases']; filled: number; missing: string[] } {
  const next = { ...cases };
  const missing: string[] = [];
  for (const { key, use, of, label } of FROM_CASES) {
    const n = caseFor(design, use)?.[of];
    if (n == null) missing.push(label); else next[key] = String(n);
  }
  return { cases: next, filled: FROM_CASES.length - missing.length, missing };
}

const REF_RANGE: Record<RefBy, [number, number]> = { N: [0.1, 200000], kg: [0.1, 200000], pct: [0.1, 100], C: [0.1, 200000] };
const EMPTY = 'Enter a value';

export interface SagRead {
  /** The whole design; null until every field is filled in correctly. */
  design: SagDesign | null;
  /** The design with one wire only, so each table shows as soon as its own fields are complete. */
  alone: Record<WireId, SagDesign | null>;
  /** By field: "cond.area", "gw.ref", "hotT". */
  errors: Record<string, string>;
}

export function readSag(d: SagDraft): SagRead {
  const errors: Record<string, string> = {};
  const take = (id: string, n: number | null | undefined, range: string) => {
    if (n == null) errors[id] = n === null ? range : EMPTY;
    return n ?? NaN;
  };
  const wire = (id: WireId): SagWire | null => {
    const w = d[id];
    const out: any = { refBy: w.refBy };
    for (const { key, min, max } of WIRE_FIELDS) {
      out[key] = key === 'expansion'
        ? take(`${id}.${key}`, readExpansion(w[key]), 'Enter 1 to 100 (× 10⁻⁶), or 1e-6 to 1e-4')
        : take(`${id}.${key}`, readNum(w[key], min, max), `Enter ${min} to ${max}`);
    }
    const [min, max] = REF_RANGE[w.refBy];
    out.ref = take(`${id}.ref`, readNum(w.ref, min, max), `Enter ${min} to ${max}`);
    if (w.core) {
      out.core = {
        area: take('cond.core.area', readNum(w.core.area, 1, 5000), 'Check core area'),
        modulus: take('cond.core.modulus', readNum(w.core.modulus, 1000, 30000), 'Enter 1000 to 30000'),
        expansion: take('cond.core.expansion', readExpansion(w.core.expansion), 'Check core expansion'),
        coreN: take('cond.core.coreN', readNum(w.core.coreN, 0.001, 2000000), 'Check core tension'),
      };
      if (!validCore(out)) errors['cond.core.coreN'] = 'Core area, stiffness (EA), expansion and force must each be below the corresponding whole-wire value.';
    }
    if (w.name.trim()) out.name = w.name.trim();
    return Object.keys(errors).some((k) => k.startsWith(`${id}.`)) ? null : out;
  };
  const cond = wire('cond');
  const gw = d.withGw ? wire('gw') : null;

  const cases = {} as Record<CaseKey, number>;
  for (const { key, min, max } of CASE_FIELDS) cases[key] = take(key, readNum(d.cases[key], min, max), `Enter ${min} to ${max}`);
  if (cases.hotT < cases.everydayT) errors.hotT = 'Must not be below the everyday temperature';
  if (cases.coldT > cases.everydayT) errors.coldT = 'Must not be above the everyday temperature';
  if (d.cond.core) {
    if (cases.creep !== 0) errors.creep = 'Use 0 with a state-specific reference';
    for (const key of ['refT','hotT','everydayT','coldT','windT'] as const)
      if (cases[key] < 15 || cases[key] > 230) errors[key] = 'Enter 15 to 230 for STACIR';
  }
  const casesOk = !CASE_FIELDS.some(({ key }) => errors[key]);
  return {
    errors,
    design: casesOk && cond && (gw || !d.withGw) ? { ...cases, cond, ...(gw ? { gw } : {}) } : null,
    alone: { cond: casesOk && cond ? { ...cases, cond } : null, gw: casesOk && gw ? { ...cases, cond: gw } : null },
  };
}

/** Why a wire can not hang as typed. */
export function whyImpossible(w: SagWire, S: number): string {
  const H = refTension(w);
  const kg = Math.round(H).toLocaleString('en-US');
  if (H > w.strength) return `Not possible: the known tension (${kg} kg) is more than the rated strength.`;
  if (H / w.weight < S / 4) return `Not possible: the known tension (${kg} kg) is too small to hold this wire in a span of ${+S.toFixed(1)} m.`;
  if (w.core) return 'Check the core load split, ruling span and case loads. No usable two-layer solution.';
  return 'Not possible: the constants come out below 50 m or above 20000 m. Check the wire data and the known tension.';
}
