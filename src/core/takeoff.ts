import type { VoltageId } from '../catalog/voltages';
import type { TowerType } from './lineDesign';

// Quantities of one line, worked out from the coordinates of its structures and the counts
// entered for them: stations, spans, line angles, the tower type for each angle, hardware
// totals, insulators and wire lengths. Only numbers in and out: nothing here reads the
// project or the screen (see network/lineTakeoff.ts for that).

/** Hardware counted for the quantities. The keys are those of `Structure.list.hw`. */
export interface QtyColumn {
  key: string;
  label: string;
  head: string;
  group?: string;
  /** Counted for the span after the structure. */
  span?: boolean;
  /** Worked out by the rules while nothing is typed. */
  auto?: boolean;
}
export const QTY_COLUMNS: QtyColumn[] = [
  { key: 'suspension', label: 'Conductor suspension string', group: 'Conductor', head: 'Suspension string' },
  { key: 'tension', label: 'Conductor tension string', group: 'Conductor', head: 'Tension string' },
  { key: 'jumperString', label: 'Conductor jumper string', group: 'Conductor', head: 'Jumper string' },
  { key: 'jumperSpacer', label: 'Conductor jumper spacer', group: 'Conductor', head: 'Jumper spacer', auto: true },
  { key: 'spacerDamper', label: 'Conductor spacer damper', group: 'Conductor', head: 'Spacer damper', span: true, auto: true },
  { key: 'gwSuspension', label: 'OPGW suspension assembly', group: 'OPGW', head: 'Suspension assembly' },
  { key: 'gwTension', label: 'OPGW tension assembly', group: 'OPGW', head: 'Tension assembly' },
  { key: 'jointBox', label: 'OPGW joint box', group: 'OPGW', head: 'Joint box' },
  { key: 'gwDamper', label: 'OPGW vibration damper', group: 'OPGW', head: 'Vibration damper', span: true },
  { key: 'g1', label: 'Grounding type G1', group: 'Grounding', head: 'Type G1' },
  { key: 'g2', label: 'Grounding type G2', group: 'Grounding', head: 'Type G2' },
  { key: 'danger', label: 'Danger sign', head: 'Danger sign' },
  { key: 'groundPatrol', label: 'Ground patrol number', head: 'Ground patrol number' },
];
/** The counts that go with a tower type, for filling them in. */
export const SET_KEYS = ['suspension', 'tension', 'jumperString', 'gwSuspension', 'gwTension'] as const;
/** The counts that are the same at every tower, for filling them in. */
export const EVERY_KEYS = ['g1', 'danger', 'groundPatrol'] as const;

export type Counts = Record<string, number>;

/** The string sets that carry insulators: the count they go by, and their number in the rules. */
export const INSULATORS = [
  { key: 'suspension', label: 'Suspension', sets: 'suspension', rule: 'insSuspension' },
  { key: 'tension', label: 'Tension', sets: 'tension', rule: 'insTension' },
  { key: 'jumper', label: 'Jumper', sets: 'jumperString', rule: 'insJumper' },
] as const;
export type InsulatorKey = (typeof INSULATORS)[number]['key'];
/** Insulators of one line that differ from the rules: pieces in a set, and pieces added to the total. */
export type LineInsulators = Partial<Record<InsulatorKey, { per?: number; plus?: number }>>;
export const MAX_PER_SET = 999;
export const MAX_PLUS = 99999;

export function readInsulators(d: any): LineInsulators | undefined {
  const out: LineInsulators = {};
  const ok = (v: unknown, max: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
  for (const { key } of INSULATORS) {
    const { per, plus } = d?.[key] ?? {};
    const one = { ...(ok(per, MAX_PER_SET) ? { per } : {}), ...(ok(plus, MAX_PLUS) && plus ? { plus } : {}) };
    if (Object.keys(one).length) out[key] = one;
  }
  return Object.keys(out).length ? out : undefined;
}

export interface TakeoffRules {
  /** Spacer dampers: this many for every stretch of `damperEvery` m, rounded up. */
  damperSet: number;
  damperEvery: number;
  /** Jumper spacers at each tower. The first and last structure take half of the tower beside them. */
  jumperSpacer: number;
  /** Count jumper spacers at suspension towers too. */
  spacerAtSuspension: boolean;
  /** Insulator units in one string set. */
  insSuspension: number;
  insTension: number;
  insJumper: number;
  /** Conductors: phase positions, and wires in each. */
  phases: number;
  bundle: number;
  /** OPGW or ground wires. */
  gwWires: number;
  /** Length added for sag (%). */
  extraPct: number;
  gwExtraPct: number;
  /** Most suspension towers in a row before one with tension strings. */
  maxSuspension: number;
  /** Conductor on one reel (m): one joint each, before the added length. */
  jointEvery: number;
  /** Joint boxes further apart than this are pointed out (m). */
  boxEvery: number;
  /** Repair sleeves for each joint. */
  sleevesPerJoint: number;
  /** Counts that go with each tower type, by its code. */
  sets: Record<string, Counts>;
  /** Counts that are the same at every tower. */
  every: Counts;
}

const STRAIN: Counts = { suspension: 0, tension: 12, jumperString: 6, gwSuspension: 0, gwTension: 4 };
/** 230 kV, two circuits, four wires per phase. */
export const DOUBLE_CIRCUIT_230 = (): { rules: TakeoffRules; towers: TowerType[] } => ({
  rules: {
    damperSet: 6, damperEvery: 30, jumperSpacer: 78, spacerAtSuspension: true,
    maxSuspension: 3, insSuspension: 42, insTension: 88, insJumper: 21, phases: 6, bundle: 4, gwWires: 2,
    extraPct: 5, gwExtraPct: 5, jointEvery: 2000, boxEvery: 2500, sleevesPerJoint: 0.5,
    sets: {
      DQ4: { suspension: 6, tension: 0, jumperString: 0, gwSuspension: 2, gwTension: 0 },
      DR4: { ...STRAIN }, DS4: { ...STRAIN }, DT4: { ...STRAIN }, DU4: { ...STRAIN },
    },
    every: { g1: 2, danger: 2, groundPatrol: 2 },
  },
  towers: [
    { code: 'DQ4', config: 'Triangle', use: 'SUSP / TEN', over: 0, angleMin: 0, angleMax: 1 },
    { code: 'DR4', config: 'Triangle', use: 'SUSP / TEN', over: 1, angleMin: 0, angleMax: 5 },
    { code: 'DS4', config: 'Triangle', use: 'SUSP / TEN', over: 5, angleMin: 0, angleMax: 10 },
    { code: 'DT4', config: 'Square', use: 'TEN / DE', over: 10, angleMin: 0, angleMax: 30 },
    { code: 'DU4', config: 'Square', use: 'TEN', over: 30, angleMin: 0, angleMax: 60 },
    { code: 'DV4', config: 'Square', use: 'TEN', over: 60, angleMin: 61, angleMax: 90 },
  ],
});

/** The numbers of the rules, with what they may be. `whole` = no decimals. */
export const RULE_FIELDS: { key: Exclude<keyof TakeoffRules, 'sets' | 'every' | 'spacerAtSuspension'>; min: number; max: number; whole?: boolean; /** Used when the saved rules do not have it. */ fallback?: number }[] = [
  { key: 'damperSet', min: 0, max: 100, whole: true }, { key: 'damperEvery', min: 1, max: 1000 },
  { key: 'jumperSpacer', min: 0, max: 999, whole: true },
  { key: 'maxSuspension', min: 1, max: 50, whole: true, fallback: 3 },
  { key: 'insSuspension', min: 0, max: 999, whole: true }, { key: 'insTension', min: 0, max: 999, whole: true }, { key: 'insJumper', min: 0, max: 999, whole: true },
  { key: 'phases', min: 1, max: 24, whole: true }, { key: 'bundle', min: 1, max: 12, whole: true }, { key: 'gwWires', min: 0, max: 6, whole: true },
  { key: 'extraPct', min: 0, max: 100 }, { key: 'gwExtraPct', min: 0, max: 100 },
  { key: 'jointEvery', min: 100, max: 100000 }, { key: 'boxEvery', min: 100, max: 100000, fallback: 2500 }, { key: 'sleevesPerJoint', min: 0, max: 10 },
];

function readCounts(d: any, keys: readonly string[]): Counts {
  const out: Counts = {};
  for (const k of keys) { const v = d?.[k]; if (Number.isInteger(v) && v >= 0 && v < 1000) out[k] = v; }
  return out;
}
/** Read saved rules. Null when a number is missing or not usable: no quantities is better than wrong ones. */
export function readRules(d: any): TakeoffRules | null {
  if (!d || typeof d !== 'object') return null;
  const out = { spacerAtSuspension: d.spacerAtSuspension !== false, sets: {}, every: readCounts(d.every, EVERY_KEYS) } as TakeoffRules;
  for (const f of RULE_FIELDS) {
    const v = d[f.key] ?? f.fallback;
    if (typeof v !== 'number' || !isFinite(v) || v < f.min || v > f.max || (f.whole && !Number.isInteger(v))) return null;
    out[f.key] = v;
  }
  for (const [code, s] of Object.entries(d.sets ?? {}).slice(0, 40)) if (code.trim()) out.sets[code.slice(0, 20)] = readCounts(s, SET_KEYS);
  return out;
}

// ------------------------------------------------------------------ geometry

export interface Place { e: number; n: number }

/** Horizontal distance (m). */
export const spanOf = (a: Place, b: Place) => Math.hypot(b.e - a.e, b.n - a.n);

/**
 * Change of direction at `b` (°, 0 = straight on), from the three sides of the triangle.
 * Null where two structures stand at the same place. `pi` is only for comparing with a
 * spreadsheet that uses a rounded value.
 */
export function deviation(a: Place, b: Place, c: Place, pi = Math.PI): number | null {
  const back = spanOf(a, b);
  const next = spanOf(b, c);
  if (!back || !next) return null;
  const across = spanOf(a, c);
  // rounding can take the cosine just past -1 on a straight line
  const cos = Math.max(-1, Math.min(1, (back * back + next * next - across * across) / (2 * back * next)));
  return 180 - Math.acos(cos) * (180 / pi);
}

/** Codes are compared without case and punctuation, as in network/loadSpans.ts. */
const plain = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const sameCode = (a: string, b: string) => plain(a) === plain(b);
/** The types for structures of a voltage: a row of that voltage goes before one of any voltage with the same code. No voltage = all of them. */
export function typesAt(towers: TowerType[], voltage?: VoltageId): TowerType[] {
  if (!voltage) return towers;
  const own = towers.filter((t) => t.kv === voltage);
  return towers.filter((t) => t.kv === voltage || (!t.kv && !own.some((q) => sameCode(q.code, t.code))));
}
/** What is certain of rows with one code while none is chosen: the code, and that no row allows more than the largest angle. */
export function commonType(rows: TowerType[]): TowerType {
  if (rows.length === 1) return rows[0];
  return { code: rows[0].code, ...(rows.every((t) => t.angleMax != null) ? { angleMax: Math.max(...rows.map((t) => t.angleMax!)) } : {}) };
}

/**
 * The type to use at a line angle: the one with the highest "chosen above" that the angle passes. Null = none.
 * One chosen above 0 also takes a line that runs straight on. With a voltage, types of another one are left out.
 */
export function typeForAngle(angle: number | null, towers: TowerType[], voltage?: VoltageId): TowerType | null {
  if (angle == null) return null;
  return typesAt(towers, voltage).filter((t) => t.over != null && (angle > t.over || t.over === 0)).sort((a, b) => b.over! - a.over!)[0] ?? null;
}

/** Round up, without a full step for what a span of exactly so many metres is off by in its last digits (under a hundredth of a millimetre). */
const roundUp = (v: number) => Math.ceil(v - 1e-6);

// ------------------------------------------------------------------ the line

export interface TakeoffPoint extends Place {
  id: string;
  /** Type code typed for the structure. */
  code?: string;
  voltage?: VoltageId;
  /** The entry of the tower types chosen for it. */
  towerId?: string;
  /** Counts typed for it, by column key. */
  typed: Counts;
  /** Counts known in another way, used while nothing is typed. */
  known?: Counts;
  /** Its span columns belong to the next span of this line (not to another line that starts here). */
  ownsSpan: boolean;
  /** The first structure of a closed line, met again at the end: counted once. */
  again?: boolean;
}

export type TypeNote = 'differs' | 'unknown' | 'none' | null;
export interface TakeoffRow {
  id: string;
  /** Distance from the start of the line (m). */
  station: number;
  /** Span to the next structure (m); null at the last. */
  span: number | null;
  /** Half of the spans on both sides (m). */
  wind: number;
  /** Null at the ends of the line. */
  angle: number | null;
  /** Code by the angle rule; null = no rule covers it. */
  byAngle: string | null;
  /** The type it counts as; null = not counted. */
  type: string | null;
  typeNote: TypeNote;
  /** The largest line angle its type is made for (°), when this one is above it. */
  aboveMax: number | null;
  /** Count used for each column; null = not known. */
  qty: Record<string, number | null>;
  /** What each column has while nothing is typed. */
  auto: Record<string, number | null>;
  /** Jumper spacers are counted at a tower with no jumper strings. */
  spacerNoJumper: boolean;
}

export interface Takeoff {
  rows: TakeoffRow[];
  /** Length worked out from the coordinates (m). */
  length: number;
  /** Length the wires are ordered for (m): the one typed for the line, else `length`. */
  used: number;
  totals: Counts;
  /** Fields left empty, by column key. */
  empty: Counts;
  insulators: Record<InsulatorKey, { sets: number; per: number; plus: number; total: number }>;
  conductor: { length: number; extra: number; total: number; joints: number; sleeves: number };
  opgw: { length: number; extra: number; total: number };
  types: { code: string; count: number }[];
  towers: number;
  /** Runs of more suspension towers in a row than the rules allow: the first and last structure of each. */
  longRuns: { from: string; to: string; count: number }[];
  /** Stretches between joint boxes (or the ends of the line) longer than the rules allow. Empty while no box is entered. */
  boxGaps: { from: string; to: string; m: number }[];
}

/** `matchType` finds the entry of `towers` that a typed code belongs to. */
export function takeoff(
  points: TakeoffPoint[], rules: TakeoffRules, towers: TowerType[],
  matchType: (code: string | undefined, towers: TowerType[], of: Pick<TakeoffPoint, 'voltage' | 'towerId'>) => TowerType | null,
  opts: { used?: number; insulators?: LineInsulators; pi?: number } = {},
): Takeoff {
  const last = points.length - 1;
  const spans = points.slice(1).map((p, i) => spanOf(points[i], p));
  let station = 0;
  const rows: TakeoffRow[] = points.map((p, i) => {
    if (i) station += spans[i - 1];
    const inner = i > 0 && i < last;
    const angle = inner ? deviation(points[i - 1], p, points[i + 1], opts.pi) : null;
    const rule = typeForAngle(angle, towers, p.voltage);
    const own = matchType(p.code, towers, p);
    const type = p.code ? own : rule && commonType(typesAt(towers, p.voltage).filter((t) => sameCode(t.code, rule.code)));
    // the same leeway as the limits in the checks
    const aboveMax = angle != null && type?.angleMax != null && angle > type.angleMax + 0.05 ? type.angleMax : null;
    const typeNote: TypeNote = p.code ? (!own ? (inner ? 'unknown' : null) : inner && rule && !sameCode(rule.code, own.code) ? 'differs' : null) : inner && !rule ? 'none' : null;
    const auto: TakeoffRow['auto'] = {};
    const qty: TakeoffRow['qty'] = {};
    for (const c of QTY_COLUMNS) {
      auto[c.key] = p.known?.[c.key] ?? null;
      if (c.key === 'spacerDamper') auto[c.key] = i < last ? roundUp((spans[i] / rules.damperEvery) * rules.damperSet) : null;
      qty[c.key] = c.span && (i === last || !p.ownsSpan) ? (c.key === 'spacerDamper' ? auto[c.key] : null) : p.typed[c.key] ?? auto[c.key];
    }
    if (inner) {
      const hangs = (qty.suspension ?? 0) > 0 && !(qty.tension ?? 0);
      auto.jumperSpacer = hangs && !rules.spacerAtSuspension ? 0 : rules.jumperSpacer;
      qty.jumperSpacer = p.typed.jumperSpacer ?? auto.jumperSpacer;
    }
    return {
      id: p.id, station, span: spans[i] ?? null, wind: ((spans[i - 1] ?? 0) + (spans[i] ?? 0)) / 2, angle,
      byAngle: rule?.code ?? null, type: type?.code ?? null, typeNote, aboveMax, qty, auto, spacerNoJumper: false,
    };
  });
  // the ends of the line take half of what the tower beside them has
  if (last > 1) {
    for (const [end, beside] of [[0, 1], [last, last - 1]]) {
      const v = rows[beside].qty.jumperSpacer;
      rows[end].auto.jumperSpacer = v == null ? null : v / 2;
      rows[end].qty.jumperSpacer = points[end].typed.jumperSpacer ?? rows[end].auto.jumperSpacer;
    }
  }
  rows.forEach((r, i) => { r.spacerNoJumper = i > 0 && i < last && (r.qty.jumperSpacer ?? 0) > 0 && r.qty.jumperString === 0; });

  // A suspension tower dressed with tension strings (uplift) ends a run like any tension tower.
  const longRuns: Takeoff['longRuns'] = [];
  let run: TakeoffRow[] = [];
  rows.forEach((r, i) => {
    const q = (k: string) => r.qty[k] ?? rules.sets[r.type ?? '']?.[k] ?? 0;
    if (i > 0 && i < last && q('suspension') > 0 && !q('tension')) run.push(r);
    else {
      if (run.length > rules.maxSuspension) longRuns.push({ from: run[0].id, to: run[run.length - 1].id, count: run.length });
      run = [];
    }
  });
  const boxGaps: Takeoff['boxGaps'] = [];
  if (rows.some((r) => (r.qty.jointBox ?? 0) > 0)) {
    let cut = rows[0];
    rows.forEach((r, i) => {
      if (!i || (i < last && !((r.qty.jointBox ?? 0) > 0))) return;
      if (r.station - cut.station > rules.boxEvery) boxGaps.push({ from: cut.id, to: r.id, m: r.station - cut.station });
      cut = r;
    });
  }

  const totals: Counts = {};
  const empty: Counts = {};
  for (const c of QTY_COLUMNS) {
    totals[c.key] = 0;
    empty[c.key] = 0;
    rows.forEach((r, i) => {
      if (points[i].again && !c.span) return;
      totals[c.key] += r.qty[c.key] ?? 0;
      if (r.qty[c.key] == null && (!c.span || (i < last && points[i].ownsSpan))) empty[c.key]++;
    });
  }
  const length = station;
  const used = opts.used ?? length;
  const wires = (n: number, pct: number) => {
    const len = used * n;
    return { length: len, extra: (len * pct) / 100, total: len * (1 + pct / 100) };
  };
  const conductor = wires(rules.phases * rules.bundle, rules.extraPct);
  const joints = conductor.length / rules.jointEvery;
  // several rows can have one code: it is counted once
  const types = towers.filter((t, k) => towers.findIndex((q) => sameCode(q.code, t.code)) === k).map((t) => ({ code: t.code, count: rows.filter((r, i) => r.type != null && sameCode(r.type, t.code) && !points[i].again).length }));
  return {
    rows, length, used, totals, empty,
    insulators: Object.fromEntries(INSULATORS.map((q) => {
      const own = opts.insulators?.[q.key];
      const per = own?.per ?? rules[q.rule];
      const plus = own?.plus ?? 0;
      return [q.key, { sets: totals[q.sets], per, plus, total: totals[q.sets] * per + plus }];
    })) as Takeoff['insulators'],
    conductor: { ...conductor, joints, sleeves: joints * rules.sleevesPerJoint },
    opgw: wires(rules.gwWires, rules.gwExtraPct),
    types, towers: types.reduce((n, t) => n + t.count, 0), longRuns, boxGaps,
  };
}
