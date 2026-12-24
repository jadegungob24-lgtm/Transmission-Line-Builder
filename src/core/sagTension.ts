import type { WireConstants } from './lineDesign';

// Sag from tension: how the horizontal tension of a wire changes with temperature and
// wind, and the catenary constants (H/w) that follow from it. The default model uses one
// elastic material (one modulus and one expansion coefficient) hanging in a level ruling
// span; its unstressed length is what stays the same from one state to the next.
// Forces are in kg (kilogram-force), as in the wire tables.

export interface WireData {
  name?: string;
  /** Metal section (mm²). */
  area: number;
  /** Overall diameter (mm), for the wind. */
  dia: number;
  /** Unit weight (kg/m). */
  weight: number;
  /** Modulus of elasticity (kg/mm²). */
  modulus: number;
  /** Linear expansion (per °C). */
  expansion: number;
  /** Rated tensile strength (kg). */
  strength: number;
}
/** How the known tension is given: horizontal kg, % of the rated strength, or the constant H/w (m). */
// Optional STACIR/AW model. Both reference forces must be for the same
// span, no-wind temperature and material state, with both layers taut.
export interface InvarCore {
  area: number;      // mm^2, core only
  modulus: number;   // kgf/mm^2
  expansion: number; // per degree C
  coreN: number;     // reference horizontal core force in newtons
}
export const GRAVITY = 9.80665;

export type RefBy = 'N' | 'kg' | 'pct' | 'C';
export interface SagWire extends WireData {
  core?: InvarCore;
  refBy: RefBy;
  ref: number;
}
export interface SagDesign {
  cond: SagWire;
  gw?: SagWire;
  /** Basic (ruling) span the known tension belongs to (m). */
  span: number;
  /** Temperature of the known tension, without wind (°C). */
  refT: number;
  hotT: number;
  everydayT: number;
  coldT: number;
  /** Wind on the wires, already reduced by any span factor (kg/m²), and its temperature. */
  wind: number;
  windT: number;
  /** Permanent stretch, given as extra degrees added to the hot and everyday cases (°C). */
  creep: number;
}

export const REF_BY: RefBy[] = ['kg', 'N', 'pct', 'C'];
export const WIRE_FIELDS: { key: keyof Omit<WireData, 'name'>; min: number; max: number }[] = [
  { key: 'area', min: 1, max: 5000 }, { key: 'dia', min: 1, max: 100 }, { key: 'weight', min: 0.01, max: 20 },
  { key: 'modulus', min: 1000, max: 30000 }, { key: 'expansion', min: 1e-6, max: 1e-4 }, { key: 'strength', min: 100, max: 200000 },
];
export const CASE_FIELDS: { key: 'span' | 'refT' | 'hotT' | 'everydayT' | 'coldT' | 'wind' | 'windT' | 'creep'; min: number; max: number }[] = [
  { key: 'span', min: 10, max: 2000 }, { key: 'refT', min: -40, max: 250 }, { key: 'hotT', min: -40, max: 250 }, { key: 'everydayT', min: -40, max: 250 },
  { key: 'coldT', min: -40, max: 250 }, { key: 'wind', min: 0, max: 1000 }, { key: 'windT', min: -40, max: 250 }, { key: 'creep', min: 0, max: 100 },
];

const inside = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && isFinite(v) && v >= min && v <= max;

function readWire(d: any): SagWire | null {
  if (!d || !REF_BY.includes(d.refBy) || !inside(d.ref, 0.1, 200000)) return null;
  const out: any = { refBy: d.refBy, ref: d.ref };
  for (const { key, min, max } of WIRE_FIELDS) { if (!inside(d[key], min, max)) return null; out[key] = d[key]; }
  if (typeof d.name === 'string' && d.name.trim()) out.name = d.name.trim().slice(0, 40);
  if (d.core !== undefined) {
    const c = d.core;
    if (!c) return null;
    out.core = { area: c.area, modulus: c.modulus, expansion: c.expansion, coreN: c.coreN };
    if (!validCore(out)) return null;
  }
  return out;
}
/** A saved sag design; null unless it is complete, as a half-filled one cannot be worked out. */
export function readSagDesign(d: any): SagDesign | null {
  const cond = readWire(d?.cond);
  if (!cond) return null;
  const out: any = { cond };
  for (const { key, min, max } of CASE_FIELDS) { if (!inside(d[key], min, max)) return null; out[key] = d[key]; }
  if (cond.core && !validInvarCases(out)) return null;
  const gw = readWire(d.gw);
  if (gw?.core) return null;
  if (gw) out.gw = gw;
  return out;
}

/** Length of the wire in a level span, and its average tension, for a horizontal tension H and load w. */
function hang(H: number, w: number, S: number): { length: number; mean: number } {
  const C = H / w;
  const length = 2 * C * Math.sinh(S / (2 * C));
  return { length, mean: (H * (S / 2 + (C / 2) * Math.sinh(S / C))) / length };
}
/** Length the wire would have with no load, at the temperature of this state. */
const slackLength = (wire: WireData, H: number, w: number, S: number) => {
  const { length, mean } = hang(H, w, S);
  return length / (1 + mean / (wire.modulus * wire.area));
};

/** Weight and wind on the wire together (kg/m). */
export const loadOf = (wire: WireData, wind: number) => Math.hypot(wire.weight, (wind * wire.dia) / 1000);

/** Horizontal tension after a change of temperature and load from a known state (no wind) of the same span. */
export function changeState(wire: WireData, S: number, H1: number, t1: number, t2: number, wind = 0): number {
  const w = loadOf(wire, wind);
  const target = slackLength(wire, H1, wire.weight, S) * (1 + wire.expansion * (t2 - t1));
  // more tension always means a shorter unstressed length, so the answer is found by halving
  let lo = (w * S) / 12;
  let hi = Math.max(H1, wire.strength) * 10;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (slackLength(wire, mid, w, S) > target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

export type SagCase = 'hot' | 'everyday' | 'cold' | 'wind';
export interface SagResult {
  at: SagCase;
  temp: number;
  /** Horizontal tension, and the largest one, at the supports of the level span (kg). */
  H: number;
  max: number;
  /** Largest tension as % of the rated strength. */
  pct: number;
  /** H / load (m); with wind it applies in the leaning plane of the wire. */
  C: number;
  /** Sag of the level span (m), in the plane of the wire. */
  sag: number;
  coreOnly?: boolean;
}

export const refTension = (w: SagWire) => (w.refBy === 'N' ? w.ref / GRAVITY : w.refBy === 'kg' ? w.ref : w.refBy === 'pct' ? (w.ref / 100) * w.strength : w.ref * w.weight);

export function validCore(w: SagWire): boolean {
  const c = w.core;
  return !!c && inside(c.area, 1, w.area) && c.area < w.area &&
    inside(c.modulus, 1000, 30000) && c.area * c.modulus < w.area * w.modulus &&
    inside(c.expansion, 1e-6, 1e-4) && c.expansion < w.expansion &&
    Number.isFinite(c.coreN) && c.coreN > 0 && c.coreN < (w.refBy === 'N' ? w.ref : refTension(w) * GRAVITY);
}

export function validInvarCases(d: SagDesign): boolean {
  return d.creep === 0 && [d.refT, d.hotT, d.everydayT, d.coldT, d.windT].every(t => inside(t, 15, 230));
}

/** Parallel elastic layers at common extension. The aluminium cannot carry
 * compression. The larger of the composite and core-only forces therefore
 * governs. The knee follows from equilibrium at each span and load.
 * Use changes in mean axial force, scaling the initial horizontal core
 * fraction by the reference mean tension. No stress-strain curve fitting.
 */
function invarState(wire: SagWire, S: number, H1: number, dt: number, w: number) {
  const c = wire.core!;
  const initial = hang(H1, wire.weight, S);
  const core0 = initial.mean * (c.coreN / GRAVITY / H1);
  const residual = (H: number) => {
    const now = hang(H, w, S);
    const strain = now.length / initial.length - 1;
    const composite = initial.mean + wire.modulus * wire.area * (strain - wire.expansion * dt);
    const core = core0 + c.modulus * c.area * (strain - c.expansion * dt);
    return { delta: now.mean - Math.max(composite, core), coreOnly: core >= composite, core };
  };
  // Stay on the shallow catenary branch used for line design.
  let lo = w * S / 4;
  let hi = wire.strength * 10;
  if (!(lo < hi && residual(lo).delta <= 0 && residual(hi).delta >= 0)) return null;
  for (let i = 0; i < 64; i++) {
    const mid = (lo + hi) / 2;
    if (residual(mid).delta < 0) lo = mid;
    else hi = mid;
  }
  const H = (lo + hi) / 2;
  const { coreOnly, core } = residual(H);
  return core > 0 ? { H, coreOnly } : null;
}

/** The four cases of one wire in a ruling span `S`; null if the numbers describe no real wire. */
export function sagTable(d: SagDesign, wire: SagWire, S = d.span): SagResult[] | null {
  const H1 = refTension(wire);
  if (!(H1 > 0) || H1 > wire.strength || H1 / wire.weight < S / 4) return null;
  const cases: [SagCase, number, number, number][] = [
    ['hot', d.hotT, d.creep, 0], ['everyday', d.everydayT, d.creep, 0], ['cold', d.coldT, 0, 0], ['wind', d.windT, 0, d.wind],
  ];
  if (wire.core && (!validCore(wire) || !validInvarCases(d))) return null;
  const results: SagResult[] = [];
  for (const [at, temp, extra, wind] of cases) {
    const w = loadOf(wire, wind);
    const state = wire.core && invarState(wire, S, H1, temp - d.refT, w);
    if (state === null) return null;
    const H = state?.H ?? changeState(wire, S, H1, d.refT, temp + extra, wind);
    const C = H / w;
    const sag = C * (Math.cosh(S / (2 * C)) - 1);
    const max = H + w * sag;
    results.push({ at, temp, H, max, pct: (max / wire.strength) * 100, C, sag, ...(state && { coreOnly: state.coreOnly }) });
  }
  return results;
}

/** The line's catenary constants from the tensions, for a ruling span `S`. */
export function sagConstants(d: SagDesign, S = d.span): WireConstants | null {
  const c = sagTable(d, d.cond, S);
  if (!c) return null;
  const g = d.gw ? sagTable(d, d.gw, S) : null;
  if (d.gw && !g) return null;
  const of = (t: SagResult[], at: SagCase) => +t.find((r) => r.at === at)!.C.toFixed(1);
  // a weight span is an upright length of bare wire, so the tension is divided by the bare weight:
  // the table's own C, by weight and wind together, would make uplift look smaller than it is
  const windy = (t: SagResult[], wire: SagWire) => +(t.find((r) => r.at === 'wind')!.H / wire.weight).toFixed(1);
  return {
    C: of(c, 'everyday'), hotC: of(c, 'hot'), coldC: of(c, 'cold'),
    ...(d.wind > 0 ? { windC: windy(c, d.cond) } : {}),
    ...(g ? { gwC: of(g, 'everyday'), hotGwC: of(g, 'hot'), coldGwC: of(g, 'cold') } : {}),
    ...(g && d.wind > 0 ? { windGwC: windy(g, d.gw!) } : {}),
  };
}

/** Ruling span of a stretch between two strain structures. */
export const rulingSpan = (lengths: number[]) => {
  const sum = lengths.reduce((a, l) => a + l, 0);
  return sum ? Math.sqrt(lengths.reduce((a, l) => a + l ** 3, 0) / sum) : 0;
};
