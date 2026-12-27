import { StandardId, STANDARDS } from '../catalog/clearances';
import { VoltageId, VOLTAGES } from '../catalog/voltages';
import { Basis, BasisState, basisState, SourceText, confirmCriterion, CriterionId, isCriterion, STARTING_CASES, WeatherCase } from '../core/criteria';
import { CONDITION_LABEL, LAND_USES, LandUse, LineDesign, LoadCase, WIRE_KEYS, WireDesign } from '../core/lineDesign';
import { DEFAULT_SURVEY_GAP } from '../core/surveyGround';
import { readNum } from './readNum';
import { readTowers, TowerDraft, towerDrafts } from './towerDraft';
import { CONSTANT_ERROR, readWire, WireText, wireText } from './wireText';

// What is typed in the Design criteria window, and how it is read. Only text and values in and
// out: nothing here reads the project or the screen.

export const USE_LABEL: Record<LoadCase, string> = { ...CONDITION_LABEL, wind: 'With wind' };
export const BASIS_TEXT = ['source', 'edition', 'clause', 'by'] as const;
export const BASIS_MAX: Record<(typeof BASIS_TEXT)[number], number> = { source: 120, edition: 60, clause: 60, by: 60 };
export const MAX_CASES = 60;

/** The basis fields of one group, and what Save does with its confirmation. */
export type BasisDraft = Record<(typeof BASIS_TEXT)[number], string> & { ok: 'keep' | 'confirm' | 'clear' };
export interface CaseDraft { id: string; name: string; temp: string; wind: string; state: WeatherCase['state']; use: LoadCase | '' }
export interface CriteriaDraft {
  standard?: StandardId;
  /** The project's own ground clearance by voltage, and its gap to crossing lines by their kV. */
  ground: Partial<Record<VoltageId, string>>;
  cross: Record<string, string>;
  /** The project's own clearances over each land use, by voltage. */
  uses: Partial<Record<VoltageId, Record<LandUse, string>>>;
  /** The voltages with one circuit on the towers. */
  single: VoltageId[];
  /** The sag constants by voltage. */
  wires: Partial<Record<VoltageId, WireText>>;
  towers: TowerDraft[];
  weightAt: LineDesign['weightAt'];
  objectGap: string;
  surveyGap: string;
  rowGap: string;
  cases: CaseDraft[];
  /** The name that goes with what is confirmed. */
  name: string;
  /** Only the groups whose basis was touched. */
  basis: Partial<Record<CriterionId, BasisDraft>>;
  /** What was typed as the source under each standard ("clearance|own"), to come back with it. */
  sources?: Record<string, Required<SourceText>>;
}

const inOrder = (has: (v: VoltageId) => boolean) => (Object.keys(VOLTAGES) as VoltageId[]).filter(has);
/** The voltages with a ground clearance to show: those of the lines, and those with values already. */
export const groundVoltages = (d: LineDesign, lines: VoltageId[]) => inOrder((v) => lines.includes(v) || !!d.wires[v]);
const hasConstants = (d: LineDesign, v: VoltageId) => WIRE_KEYS.some((k) => d.wires[v]?.[k] != null);

/** The groups of values this project has, in the order they are shown. */
export function criteriaInUse(d: LineDesign, lines: VoltageId[]): CriterionId[] {
  return [
    'clearance', 'crossings', 'objectGap', 'surveyGap', 'rowGap', 'cases',
    ...(d.towers.length ? ['towers' as const] : []),
    ...inOrder((v) => lines.includes(v) || hasConstants(d, v)).map((v): CriterionId => `wires:${v}`),
    ...(d.takeoff ? ['quantities' as const] : []),
  ];
}

const usesText = (w: WireDesign | undefined) => Object.fromEntries(LAND_USES.map((u) => [u, String(w?.uses?.[u] ?? '')])) as Record<LandUse, string>;
const crossText = (n: number | undefined) => (n ? String(n) : '');
const caseDrafts = (d: LineDesign): CaseDraft[] =>
  (d.cases ?? STARTING_CASES()).map((c) => ({ id: c.id, name: c.name, temp: String(c.temp ?? ''), wind: String(c.wind ?? ''), state: c.state, use: c.use ?? '' }));
export function newCase(rows: CaseDraft[]): CaseDraft {
  let n = rows.length + 1;
  while (rows.some((r) => r.id === `case-${n}`)) n++;
  return { id: `case-${n}`, name: '', temp: '', wind: '', state: 'final', use: '' };
}

export function criteriaDraft(d: LineDesign, lines: VoltageId[]): CriteriaDraft {
  return {
    standard: d.standard,
    ground: Object.fromEntries(groundVoltages(d, lines).map((v) => [v, String(d.wires[v]?.clearance ?? '')])),
    cross: Object.fromEntries(['34.5', '69', '138', '230', ...Object.keys(d.crossMin)].map((kv) => [kv, crossText(d.crossMin[kv])])),
    uses: Object.fromEntries(groundVoltages(d, lines).map((v) => [v, usesText(d.wires[v])])),
    single: groundVoltages(d, lines).filter((v) => d.wires[v]?.circuits === 1),
    wires: Object.fromEntries(groundVoltages(d, lines).map((v) => [v, wireText(d.wires[v])])),
    towers: towerDrafts(d.towers), weightAt: d.weightAt,
    objectGap: String(d.objectGap ?? ''), surveyGap: String(d.surveyGap), rowGap: String(d.rowGap ?? ''),
    cases: caseDrafts(d),
    name: Object.values(d.basis ?? {}).reduce((last, b) => b?.by ?? last, ''),
    basis: {},
  };
}

/** The basis fields of a group as they are now: typed, else saved. */
export const basisDraft = (d: LineDesign, id: CriterionId, typed?: CriteriaDraft): BasisDraft =>
  typed?.basis[id] ?? { ...(Object.fromEntries(BASIS_TEXT.map((k) => [k, d.basis?.[id]?.[k] ?? ''])) as Record<(typeof BASIS_TEXT)[number], string>), ok: 'keep' };

const sourceOf = (b?: SourceText): Required<SourceText> => ({ source: b?.source ?? '', edition: b?.edition ?? '', clause: b?.clause ?? '' });

/** Another standard: the source typed for the values used before does not hold for it. Back to one used before, its own does again. */
export function withStandard(now: LineDesign, d: CriteriaDraft, standard: StandardId | undefined): CriteriaDraft {
  const basis = { ...d.basis };
  const sources = { ...d.sources };
  for (const id of ['clearance', 'crossings'] as const) {
    sources[`${id}|${d.standard ?? 'own'}`] = sourceOf(basisDraft(now, id, d));
    const { source, edition, clause } = sources[`${id}|${standard ?? 'own'}`] ?? sourceOf(standard === now.standard ? now.basis?.[id] : standard ? undefined : now.basis?.[id]?.own);
    basis[id] = { ...basisDraft(now, id, d), source, edition, clause };
  }
  return { ...d, standard, basis, sources };
}

/** Why a group can not be confirmed, or null. "None" is an answer only for the gaps that are optional. */
export function cannotConfirm(d: LineDesign, id: CriterionId, lines: VoltageId[]): string | null {
  switch (id) {
    case 'clearance': {
      if (d.standard) return null;
      const missing = lines.filter((v) => d.wires[v]?.clearance == null);
      if (missing.length) return `Enter a clearance for ${missing.map((v) => VOLTAGES[v].label).join(', ')} first`;
      return Object.values(d.wires).some((w) => w?.clearance != null) ? null : 'Enter a clearance first';
    }
    case 'crossings': return d.standard || Object.values(d.crossMin).some((n) => n > 0) ? null : 'Enter a gap first';
    case 'cases': return d.cases?.some((c) => c.temp != null) ? null : 'Enter a temperature first';
    case 'towers': return d.towers.length ? null : 'Enter tower types first';
    case 'quantities': return d.takeoff ? null : 'Set the quantity rules first';
    case 'objectGap': case 'surveyGap': case 'rowGap': return null;
    default: return hasConstants(d, id.slice(6) as VoltageId) ? null : 'Enter the sag constants first';
  }
}

/** Wires in the order they have after saving and opening, without empty entries: a confirmation goes by that order too. */
const ordered = (wires: LineDesign['wires']): LineDesign['wires'] =>
  Object.fromEntries(inOrder((v) => Object.values(wires[v] ?? {}).some((q) => q != null)).map((v) => [v, wires[v]]));

function readCases(rows: CaseDraft[], errors: Record<string, string>): WeatherCase[] {
  const at: Partial<Record<LoadCase, { i: number; temp?: number }>> = {};
  const cases = rows.map((r, i): WeatherCase => {
    const temp = readNum(r.temp, -40, 250);
    const wind = readNum(r.wind, 0, 1000);
    if (!r.name.trim()) errors[`cases.${i}.name`] = 'Enter a name';
    if (temp === null) errors[`cases.${i}.temp`] = 'Enter -40 to 250 °C';
    if (wind === null) errors[`cases.${i}.wind`] = 'Enter 0 to 1000 kg/m²';
    if (r.use && at[r.use]) errors[`cases.${i}.use`] = `Another case is already used for ${USE_LABEL[r.use]}`;
    else if (r.use) at[r.use] = { i, temp: temp ?? undefined };
    return { id: r.id, name: r.name.trim(), ...(temp != null && { temp }), ...(wind != null && { wind }), state: r.state, ...(r.use && { use: r.use }) };
  });
  const { hot, everyday, cold } = at;
  const less = (a: typeof hot, b: typeof hot) => a?.temp != null && b?.temp != null && a.temp < b.temp;
  if (less(hot, everyday)) errors[`cases.${hot!.i}.temp`] = 'Hot must not be below everyday';
  if (less(everyday, cold)) errors[`cases.${cold!.i}.temp`] = 'Cold must not be above everyday';
  else if (less(hot, cold)) errors[`cases.${cold!.i}.temp`] = 'Cold must not be above hot';
  return cases;
}

export interface CriteriaRead {
  /** The design as Save would make it. */
  next: LineDesign;
  /** By place: the group, then the field in it. */
  errors: Record<string, string>;
  changed: boolean;
  /** Each group as saved, and as it will be after Save. */
  states: Partial<Record<CriterionId, { now: BasisState; next: BasisState }>>;
}

export function readCriteriaDraft(saved: LineDesign, d: CriteriaDraft, lines: VoltageId[]): CriteriaRead {
  const now: LineDesign = { ...saved, wires: ordered(saved.wires) };
  let next: LineDesign = { ...now, wires: { ...now.wires }, crossMin: { ...now.crossMin } };
  const errors: Record<string, string> = {};
  let changed = false;
  const set = (key: string, text: string, was: string, min: number, max: number, put: (n: number | undefined) => void, hidden = false) => {
    if (text.trim() === was) return;
    const n = readNum(text, min, max);
    // a mistake behind a standard can not be seen: it must not stop Save
    if (n === null && hidden) return;
    changed = true;
    if (n === null) errors[key] = `Enter ${min} to ${max} m`;
    else put(n);
  };

  if (d.standard !== now.standard) {
    changed = true;
    if (d.standard) next.standard = d.standard;
    else delete next.standard;
  }
  for (const [id, t] of Object.entries(d.ground)) {
    const v = id as VoltageId;
    set(`clearance.${v}`, t, String(now.wires[v]?.clearance ?? ''), 0.1, 50, (n) => {
      const { clearance: _was, ...rest }: WireDesign = now.wires[v] ?? {};
      next.wires[v] = n === undefined ? rest : { ...rest, clearance: n };
    }, !!d.standard);
  }
  for (const [id, row] of Object.entries(d.uses)) {
    const v = id as VoltageId;
    const was = usesText(now.wires[v]);
    for (const u of LAND_USES) {
      set(`clearance.${v}.${u}`, row[u], was[u], 0.1, 50, (n) => {
        const { uses, ...rest }: WireDesign = next.wires[v] ?? {};
        const { [u]: _was, ...others } = uses ?? {};
        const all = n === undefined ? others : { ...others, [u]: n };
        next.wires[v] = Object.keys(all).length ? { ...rest, uses: all } : rest;
      }, !!d.standard);
    }
  }
  for (const v of Object.keys(d.uses) as VoltageId[]) {
    const one = d.single.includes(v);
    if (one === (now.wires[v]?.circuits === 1)) continue;
    changed = true;
    const { circuits: _was, ...rest }: WireDesign = next.wires[v] ?? {};
    next.wires[v] = one ? { ...rest, circuits: 1 } : rest;
  }
  for (const [id, t] of Object.entries(d.wires)) {
    const v = id as VoltageId;
    const r = readWire(next.wires[v], t, (k) => { errors[`wires:${v}.${k}`] = CONSTANT_ERROR; });
    if (!r.changed) continue;
    changed = true;
    next.wires[v] = r.wire;
  }
  next.wires = ordered(next.wires);
  const towers = readTowers(now.towers, d.towers);
  if (towers.changed || d.weightAt !== now.weightAt) {
    changed = true;
    next = { ...next, towers: towers.towers, weightAt: d.weightAt };
    for (const [row, bad] of Object.entries(towers.errors)) for (const [k, text] of Object.entries(bad)) errors[`towers.${row}.${k}`] = text;
  }
  // stored as 0, not left out: a missing value would come back as the default
  for (const [kv, t] of Object.entries(d.cross)) set(`crossings.${kv}`, t, crossText(now.crossMin[kv]), 0, 50, (n) => { next.crossMin[kv] = n ?? 0; }, !!d.standard);
  set('objectGap', d.objectGap, String(now.objectGap ?? ''), 0.1, 50, (n) => { if (n === undefined) delete next.objectGap; else next.objectGap = n; });
  set('surveyGap', d.surveyGap, String(now.surveyGap), 1, 1000, (n) => { next.surveyGap = n ?? DEFAULT_SURVEY_GAP; });
  set('rowGap', d.rowGap, String(now.rowGap ?? ''), 0, 1000, (n) => { if (n === undefined) delete next.rowGap; else next.rowGap = n; });
  // the starting cases are only a suggestion until something is typed in them
  if (JSON.stringify(d.cases) !== JSON.stringify(caseDrafts(now))) {
    changed = true;
    const cases = readCases(d.cases, errors);
    if (cases.length) next.cases = cases;
    else delete next.cases;
  }

  // the basis last: what is confirmed are the values as they will be saved
  for (const [k, b] of Object.entries(d.basis)) {
    if (!isCriterion(k) || !b) continue;
    const was = basisDraft(now, k);
    const byStandard = (k === 'clearance' || k === 'crossings') && !!d.standard;
    const other = d.standard !== now.standard && (k === 'clearance' || k === 'crossings');
    if (!other && b.ok === 'keep' && BASIS_TEXT.every((f) => b[f].trim() === was[f])) continue;
    changed = true;
    const one: Basis = {};
    for (const f of BASIS_TEXT) { const t = b[f].trim().slice(0, BASIS_MAX[f]); if (t) one[f] = t; }
    if (byStandard) {
      one.source = STANDARDS[d.standard!].label;
      const own = Object.entries(d.sources?.[`${k}|own`] ?? sourceOf(now.standard ? now.basis?.[k]?.own : now.basis?.[k])).flatMap(([f, t]) => (t.trim() ? [[f, t.trim().slice(0, BASIS_MAX[f as 'source'])]] : []));
      if (own.length) one.own = Object.fromEntries(own);
    }
    const ok = now.basis?.[k]?.ok;
    if (ok && b.ok !== 'clear') one.ok = ok;
    // to the end: the name of the last one confirmed is offered the next time
    const { [k]: _was, ...rest } = next.basis ?? {};
    next.basis = Object.keys(one).length ? { ...rest, [k]: one } : rest;
    if (b.ok !== 'confirm') continue;
    const who = (d.name.trim() || b.by.trim()).slice(0, BASIS_MAX.by);
    if (!who) errors.name = 'Enter the name to confirm with';
    const why = cannotConfirm(next, k, lines);
    if (why) errors[`${k}.confirm`] = why;
    else next = confirmCriterion(next, k, true, who);
  }
  if (next.basis && !Object.keys(next.basis).length) delete next.basis;

  const states: CriteriaRead['states'] = {};
  // a group can come up here: the first tower type, or the first constant of a voltage
  for (const id of new Set<CriterionId>([...criteriaInUse(now, lines), ...criteriaInUse(next, lines), 'towers'])) {
    const was = basisState(now, id);
    // a value that can not be read is no longer the one that was confirmed
    const wrong = Object.keys(errors).some((e) => e === id || e.startsWith(`${id}.`));
    states[id] = { now: was, next: wrong ? (was === 'assumed' ? 'assumed' : 'changed') : basisState(next, id) };
  }
  return { next, errors, changed, states };
}
