import { STANDARDS } from '../catalog/clearances';
import { DEF_BY_ID } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { CHECK_TYPES, CheckRecord, CheckStatus, CheckType, lineIndex, STATUSES, towerName } from '../network/checks';
import { lineAngle, spansAt } from '../network/connectivity';
import { towerKey } from '../network/loadSpans';
import { lineTakeoff } from '../network/lineTakeoff';
import { noteTitle } from '../network/lineNotes';
import { allBack, compareBackup, DESIGN_LABEL } from './backup';
import { BasisState, basisState, CriterionId, isCriterion, RECORD_KEYS, WIRE_LIMITS } from './criteria';
import { crsTitle, getActiveCrs, gridLine, projectSt, setActiveCrs, setNet } from './crs';
import { lineMeta } from './explorer';
import { extensionText } from './extensions';
import { CONDITION_LABEL, crossingName, DUTY_LABEL, LAND_USE_LABEL, LandUse, LineDesign, LoadCase, TOWER_LIMITS, TowerDuty, WIRE_KEYS } from './lineDesign';
import { AREA_LABEL } from './planning';
import { CASE_FIELDS, SagDesign } from './sagTension';
import { CONTENT_LABEL, MAX_REVISIONS, Revision as SheetRow } from './sheetInfo';
import { newId, roadTag, sanitize, Saved, structureTag, useStore } from './store';
import { spanOwners } from './structureList';
import { INSULATORS, QTY_COLUMNS, RULE_FIELDS } from './takeoff';
import { hasElev, surveyedElev } from './terrain';
import type { Span, Structure } from './types';

// Named revisions of a project: a copy of its data with the results that belonged to it, never
// changed afterwards, and what differs between two of them. Nothing here stores or shows anything:
// ui/revisionStore.ts keeps them and ui/Revisions.tsx is the window.

export const REVISION_FORMAT = 1;
export const MAX_REV_NAME = 20;
export const MAX_REV_NOTE = 200;
export const MAX_REV_BY = 60;

export type RevisionData = Omit<Saved, 'treeOpen'>;
/** A number of the results. `value` null = not worked out. */
export interface Item {
  key: string;
  label: string;
  group: 'structures' | 'lines' | 'quantities';
  value: number | null;
  /** Lengths have two decimals and this unit; counts have none. */
  unit?: 'm';
  /** Fields left empty, which count as 0 in the value. */
  empty?: number;
}
/** A check record in short. */
export interface ShortCheck { key: string; type: CheckType; status: CheckStatus; what: string; actual?: string; allowed?: string; sel?: CheckRecord['sel'] }
export interface Results { items: Item[]; checks: ShortCheck[] }
export interface Revision {
  id: string;
  format: number;
  name: string;
  note?: string;
  by?: string;
  /** When it was saved (ISO). */
  date: string;
  data: RevisionData;
  results: Results;
}

// ------------------------------------------------------------------ making one

/** Work something out as if `d` were the open project: lengths and zones follow its coordinate system and lines. */
function within<T>(d: Pick<RevisionData, 'structures' | 'spans' | 'crs'>, f: () => T): T {
  const crs = getActiveCrs();
  setNet(() => d);
  setActiveCrs(d.crs);
  try { return f(); } finally { setNet(useStore.getState); setActiveCrs(crs); }
}
const mm = (v: number) => Math.round(v * 1000) / 1000;
const typeOf = (st: Structure) => st.typeCode ?? DEF_BY_ID[st.defId].short;

function itemsOf(d: RevisionData): Item[] {
  const { structures, spans, design } = d;
  const meta = d.explorer.lines;
  const out: Item[] = [];
  const all = Object.values(structures);
  const strung = Object.values(spans);
  const n = new Map<string, number>();
  for (const st of all) n.set(typeOf(st), (n.get(typeOf(st)) ?? 0) + 1);
  out.push({ key: 'structures', label: 'Structures', group: 'structures', value: all.length });
  for (const [type, value] of [...n].sort(([a], [b]) => (a < b ? -1 : 1))) out.push({ key: `type:${type}`, label: `Structures, ${type}`, group: 'structures', value });
  out.push({ key: 'spans', label: 'Spans', group: 'structures', value: strung.length });
  out.push({ key: 'lineM', label: 'Line length, all spans', group: 'lines', unit: 'm', value: mm(strung.reduce((m, q) => m + gridLine(structures[q.a], structures[q.b]).length, 0)) });
  const { lines } = lineIndex({ structures, spans, meta });
  for (const l of lines) out.push({ key: `line:${l.key}`, label: `Length of ${l.name}`, group: 'lines', unit: 'm', value: mm(l.route.slice(1).reduce((m, id, i) => m + gridLine(structures[l.route[i]], structures[id]).length, 0)) });
  if (!design.takeoff) return out;

  const routes = lines.map((l) => l.route);
  const [at, owners] = [spansAt(spans), spanOwners(routes, structures)];
  const sum = new Map<string, Item>();
  const add = (key: string, label: string, value: number, more: Pick<Item, 'unit' | 'empty'> = {}) => {
    const was = sum.get(key);
    const empty = (was?.empty ?? 0) + (more.empty ?? 0);
    sum.set(key, { key: `q:${key}`, label, group: 'quantities', value: (was?.value ?? 0) + value, ...(more.unit ? { unit: more.unit } : {}), ...(empty ? { empty } : {}) });
  };
  lines.forEach((l, k) => {
    const t = lineTakeoff(routes, k, structures, spans, design, lineMeta(l.spans, l.first, meta), at, owners);
    if (!t) return;
    for (const q of t.types) add(`tower:${q.code}`, `Towers counted as ${q.code}`, q.count);
    for (const c of QTY_COLUMNS) add(c.key, c.label, t.totals[c.key], { empty: t.empty[c.key] });
    for (const q of INSULATORS) add(`ins:${q.key}`, `Insulators, ${q.label.toLowerCase()}`, t.insulators[q.key].total, { empty: t.empty[q.sets] });
    add('cond', 'Conductor, all wires', t.conductor.length, { unit: 'm' });
    add('condAll', 'Conductor with the length for sag', t.conductor.total, { unit: 'm' });
    add('joints', 'Conductor joints', t.conductor.joints);
    add('sleeves', 'Conductor repair sleeves', t.conductor.sleeves);
    add('opgw', 'OPGW, all wires', t.opgw.length, { unit: 'm' });
    add('opgwAll', 'OPGW with the length for sag', t.opgw.total, { unit: 'm' });
  });
  return [...out, ...[...sum.values()].map((q) => ({ ...q, value: mm(q.value!) }))];
}

const cut = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
/** What a project is read from; `checks` have to be those of exactly this project. */
export function makeRevision(from: RevisionData, checks: CheckRecord[], about: { name: string; note?: string; by?: string; date?: Date }): Revision {
  const { structures, spans, roads, crs, design, crossings, sheet, zones, ground, notes, explorer } = from;
  // through the reader once, so what is kept is what comes back
  const { treeOpen: _open, ...read } = sanitize(JSON.parse(JSON.stringify({ structures, spans, roads, crs, design, crossings, sheet: { ...sheet, clientLogo: '' }, zones, ground, notes, explorer })));
  const data: RevisionData = JSON.parse(JSON.stringify(read));
  const [note, by] = [cut(about.note, MAX_REV_NOTE), cut(about.by, MAX_REV_BY)];
  return {
    id: newId('v'), format: REVISION_FORMAT, name: cut(about.name, MAX_REV_NAME) ?? '', ...(note ? { note } : {}), ...(by ? { by } : {}), date: (about.date ?? new Date()).toISOString(), data,
    results: {
      items: within(data, () => itemsOf(data)),
      checks: checks.map(({ key, type, status, what, actual, allowed, sel }) => ({ key, type, status, what, ...(actual ? { actual } : {}), ...(allowed ? { allowed } : {}), ...(sel ? { sel } : {}) })),
    },
  };
}

export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export function nameProblemOf(name: string, taken: string[]): string | null {
  const v = name.trim();
  if (!v) return 'Enter a name for the revision';
  if (v.length > MAX_REV_NAME) return `Use up to ${MAX_REV_NAME} characters`;
  return taken.some((t) => sameName(t, v)) ? `There is already a revision named "${v}"` : null;
}
/** The name, with a number after it when it is taken. */
export function freeRevName(name: string, taken: string[]): string {
  let out = name;
  for (let n = 2; taken.some((t) => sameName(t, out)); n++) out = `${name.slice(0, MAX_REV_NAME - ` (${n})`.length).trim()} (${n})`;
  return out;
}
export function nextRevName(taken: string[]): string {
  let n = 1;
  while (taken.some((t) => sameName(t, `Rev ${n}`))) n++;
  return `Rev ${n}`;
}

// ------------------------------------------------------------------ reading one

const plainObject = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
function readResults(r: any): Results | null {
  if (!Array.isArray(r?.items) || !Array.isArray(r.checks)) return null;
  const text = (v: unknown): v is string => typeof v === 'string';
  const items = r.items.every((q: any) => q && text(q.key) && text(q.label) && ['structures', 'lines', 'quantities'].includes(q.group) && (q.value === null || Number.isFinite(q.value)) && (q.unit === undefined || q.unit === 'm') && (q.empty === undefined || Number.isFinite(q.empty)));
  const checks = r.checks.every((q: any) => q && text(q.key) && text(q.what) && q.type in CHECK_TYPES && STATUSES.includes(q.status) && [q.actual, q.allowed].every((v) => v === undefined || text(v))
    && (q.sel === undefined || (['structure', 'span'].includes(q.sel?.kind) && text(q.sel.id))));
  return items && checks ? { items: r.items, checks: r.checks } : null;
}
/** Read a kept revision with the reader of a project. A text says why it can not be used: one that is not whole is no record. */
export function readRevision(raw: any): Revision | string {
  if (!plainObject(raw)) return 'It is damaged';
  if (typeof raw.format === 'number' && raw.format > REVISION_FORMAT) return 'It was made by a newer version of the app';
  const [id, name] = [cut(raw.id, 40), cut(raw.name, MAX_REV_NAME)];
  if (!id || !name) return 'It has no name';
  if (typeof raw.date !== 'string' || isNaN(Date.parse(raw.date))) return 'It has no date';
  if (!plainObject(raw.data) || !plainObject(raw.data.structures) || !plainObject(raw.data.spans)) return 'Its structures or spans are missing';
  // a part that is gone would be read as the defaults of a new project
  if (['design', 'crossings', 'zones', 'notes', 'roads', 'sheet', 'explorer'].some((k) => !plainObject(raw.data[k])) || !Array.isArray(raw.data.ground)) return 'Part of the project is missing';
  const results = readResults(raw.results);
  if (!results) return 'Its results are damaged';
  try {
    const { treeOpen: _open, ...read } = sanitize(raw.data);
    const data: RevisionData = JSON.parse(JSON.stringify(read));
    if (!allBack(compareBackup(raw.data, data, name, () => 0))) return 'Some of its values can not be used';
    const [note, by] = [cut(raw.note, MAX_REV_NOTE), cut(raw.by, MAX_REV_BY)];
    return { id, format: REVISION_FORMAT, name, ...(note ? { note } : {}), ...(by ? { by } : {}), date: new Date(raw.date).toISOString(), data, results };
  } catch {
    return 'It is damaged';
  }
}
/** The revisions in a backup file; a damaged one is left out and named. */
export function readRevisions(list: unknown): { good: Revision[]; damaged: { name: string; why: string }[] } {
  const good: Revision[] = [];
  const damaged: { name: string; why: string }[] = [];
  (Array.isArray(list) ? list : []).forEach((raw, i) => {
    const r = readRevision(raw);
    if (typeof r !== 'string') good.push(r);
    else damaged.push({ name: cut(raw?.name, MAX_REV_NAME) ?? `Number ${i + 1}`, why: r });
  });
  return { good, damaged };
}

// ------------------------------------------------------------------ the sheets

/** What the revision column of the sheets has room for. */
const SHEET_REV = 6;
const SHEET_TEXT = 60;
const two = (n: number) => String(n).padStart(2, '0');
export const dayOf = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** The revision table of the sheets with one more row. `dropped` are the oldest ones there is no room for. */
export function withSheetRow(rows: SheetRow[], r: Pick<Revision, 'name' | 'note' | 'date'>): { rows: SheetRow[]; row: SheetRow; dropped: SheetRow[]; shortened: boolean } {
  // the column is headed REV, so a name that is too long goes without that word first
  const name = r.name.length > SHEET_REV ? r.name.replace(/^rev(ision)?\b[\s.]*/i, '') || r.name : r.name;
  const row = { rev: name.slice(0, SHEET_REV).trim(), text: (r.note ?? '').slice(0, SHEET_TEXT).trim(), date: dayOf(r.date) };
  const all = [...rows, row];
  return { rows: all.slice(-MAX_REVISIONS), row, dropped: all.slice(0, -MAX_REVISIONS), shortened: name.length > SHEET_REV || (r.note ?? '').length > SHEET_TEXT };
}

// ------------------------------------------------------------------ comparing: what is said of a design

export type Kind = 'structures' | 'spans' | 'criteria' | 'wires' | 'checks' | 'other';
export const KIND_LABEL: Record<Kind, string> = { structures: 'Structures', spans: 'Spans', criteria: 'Design criteria', wires: 'Wires and sag', checks: 'Checks', other: 'Other project data' };
export const KINDS = Object.keys(KIND_LABEL) as Kind[];

/** One value in words. `none` = what it means when it is not there. */
interface Fact { key: string; kind: Kind; label: string; value: string; none?: string; /** Compared instead of the words. */ raw?: string; /** When this one is new or gone, its details say nothing more. */ parent?: string; /** The part of the design it is about. */ of?: string }

const CONSTANT: Record<(typeof WIRE_KEYS)[number], string> = {
  C: 'Conductor, everyday', hotC: 'Conductor, hot', coldC: 'Conductor, cold', windC: 'Conductor, with wind', gwC: 'OPGW, everyday', hotGwC: 'OPGW, hot', coldGwC: 'OPGW, cold', windGwC: 'OPGW, with wind',
};
const LIMIT: Record<(typeof TOWER_LIMITS)[number], string> = {
  over: 'chosen above (°)', angleMin: 'angle min (°)', angleMax: 'angle max (°)', wind: 'wind span (m)', weight: 'weight, cond. (m)', weightGw: 'weight, OPGW (m)', uplift: 'uplift, cond. (m)', upliftGw: 'uplift, OPGW (m)',
};
const RULE: Record<(typeof RULE_FIELDS)[number]['key'], string> = {
  damperSet: 'spacer dampers', damperEvery: 'spacer dampers for every (m)', jumperSpacer: 'jumper spacers per tower', maxSuspension: 'most suspension towers in a row', insSuspension: 'insulators, suspension (pieces)',
  insTension: 'insulators, tension (pieces)', insJumper: 'insulators, jumper (pieces)', phases: 'phase positions', bundle: 'wires per phase', gwWires: 'OPGW wires', extraPct: 'added for sag, conductor (%)', gwExtraPct: 'added for sag, OPGW (%)',
  jointEvery: 'conductor per reel (m)', boxEvery: 'joint boxes at most apart (m)', sleevesPerJoint: 'repair sleeves per joint',
};
const SAG_CASE: Record<(typeof CASE_FIELDS)[number]['key'], string> = {
  span: 'basic span (m)', refT: 'known tension at (°C)', hotT: 'hot (°C)', everydayT: 'everyday (°C)', coldT: 'cold (°C)', wind: 'wind pressure (kg/m²)', windT: 'wind at (°C)', creep: 'permanent stretch (°C)',
};
const WIRE_DATA: Record<keyof typeof WIRE_LIMITS, string> = { area: 'area (mm²)', dia: 'diameter (mm)', weight: 'weight (kg/m)', modulus: 'modulus (kg/mm²)', expansion: 'expansion (per °C)', strength: 'rated strength (kg)' };
const REF: Record<string, string> = { kg: 'kg', N: 'N', pct: '% of the rated strength', C: 'm (H/w)' };
const WEIGHT_AT: Record<LineDesign['weightAt'], string> = { both: 'Hot and cold', all: 'Hot, cold and with wind', hot: 'Hot only', cold: 'Cold only' };
const USED_FOR: Record<LoadCase, string> = { ...CONDITION_LABEL, wind: 'With wind' };
const CRITERION: Record<string, string> = {
  clearance: 'Ground clearance', crossings: 'Minimum gap to crossing lines', objectGap: 'Trees and buildings', surveyGap: 'Surveyed ground', rowGap: 'Distance to other lines', towers: 'Tower types', cases: 'Weather cases', quantities: 'Quantity rules',
};
const criterionName = (id: CriterionId) => CRITERION[id] ?? `Sag constants, ${VOLTAGES[id.slice(6) as VoltageId].label}`;
const STATE: Record<BasisState, string> = { confirmed: 'Confirmed', changed: 'Changed since it was confirmed', assumed: 'Assumed' };
const RECORD: Record<(typeof RECORD_KEYS)[number], string> = { line: 'Line name', stage: 'Stage', levels: 'Vertical datum of the levels', surveyDate: 'Survey date', surveyBy: 'Survey by', notes: 'Design notes' };
const SHEET: Record<string, string> = {
  company: 'Company', companyAddress: 'Company address', projectTitle: 'Project title', projectId: 'Project ID', location: 'Location', drawingTitle: 'Drawing title', drawingNo: 'Drawing number', client: 'Client', clientAddress: 'Client address',
  prepared: 'Prepared by', checked: 'Checked by', approved: 'Approved by', conductor: 'Conductor table', spotting: 'Spotting table', clearances: 'Clearance table', sag: 'Sag table', scaleH: 'Horizontal scale', scaleV: 'Vertical scale', revisions: 'Revision table',
  paper: 'Paper', hide: 'Left out of the sheets', sets: 'Sheet sets',
};
const SHEET_NONE: Record<string, string> = { scaleH: 'Fitted', scaleV: 'Fitted', paper: 'A3', hide: 'Nothing', sets: 'None' };
const NOT = 'Not entered';

/** The same text for the same value, whatever the order it was entered in. */
const canon = (v: unknown): string => JSON.stringify(v, (_k, q) => (plainObject(q) ? Object.fromEntries(Object.entries(q).filter(([, x]) => x != null).sort(([a], [b]) => (a < b ? -1 : 1))) : q)) ?? '';
const short = (s: string) => { const one = s.replace(/\s+/g, ' ').trim(); return one.length > 80 ? `${one.slice(0, 79)}…` : one; };

function designFacts(d: LineDesign): Fact[] {
  const out: Fact[] = [];
  let of = '';
  const add = (kind: Kind, key: string, label: string, v: unknown, more: Partial<Fact> = {}) => { if (v != null && v !== '') out.push({ key: `${of}|${key}`, kind, label, value: short(String(v)), of, raw: String(v), ...more }); };
  const part = (name: string) => { of = name; };

  part('standard');
  add('criteria', '', 'Clearances for this project', d.standard ? STANDARDS[d.standard].label : 'My own values');
  part('wires');
  for (const [v, w] of Object.entries(d.wires) as [VoltageId, NonNullable<LineDesign['wires'][VoltageId]>][]) {
    const volt = VOLTAGES[v].label;
    add('criteria', `${v}.clear`, `Ground clearance, own value, ${volt} (m)`, w.clearance, { none: 'Usual value of the voltage class' });
    for (const [u, m] of Object.entries(w.uses ?? {})) add('criteria', `${v}.use.${u}`, `Ground clearance, own value, ${volt}, ${LAND_USE_LABEL[u as LandUse].toLowerCase()} (m)`, m);
    if (w.circuits === 1) add('criteria', `${v}.circuits`, `Circuits on the towers, ${volt}`, 'One circuit', { none: 'Two circuits' });
    for (const k of WIRE_KEYS) add('wires', `${v}.${k}`, `Sag constant H/w, ${volt}, ${CONSTANT[k]} (m)`, w[k]);
  }
  part('crossMin');
  for (const [kv, m] of Object.entries(d.crossMin)) add('criteria', kv, `Own minimum gap to a crossing line of ${kv} kV (m)`, m || null, { none: 'None' });
  part('objectGap');
  add('criteria', '', 'Smallest gap below the conductors to trees and buildings (m)', d.objectGap, { none: 'None, not checked' });
  part('surveyGap');
  add('criteria', '', 'Join surveyed ground levels up to (m apart)', d.surveyGap);
  part('rowGap');
  add('criteria', '', 'Smallest distance to another line\'s centerline (m)', d.rowGap === 0 ? '0, half the right-of-way of the other line' : d.rowGap, { none: 'Not set for the project' });
  part('weightAt');
  add('criteria', '', 'Weight span limits apply', WEIGHT_AT[d.weightAt]);
  part('cases');
  for (const c of d.cases ?? []) {
    const parent = `cases|${c.id}`;
    add('criteria', c.id, `Weather case ${c.name}`, c.name, { none: 'Not there' });
    add('criteria', `${c.id}.temp`, `Weather case ${c.name}, temperature (°C)`, c.temp, { parent });
    add('criteria', `${c.id}.wind`, `Weather case ${c.name}, wind (kg/m²)`, c.wind, { parent, none: 'None' });
    add('criteria', `${c.id}.state`, `Weather case ${c.name}, wire`, c.state === 'initial' ? 'Initial, before stretch' : 'Final, after stretch', { parent });
    add('criteria', `${c.id}.use`, `Weather case ${c.name}, used for`, c.use && USED_FOR[c.use], { parent, none: 'Only listed' });
  }
  part('towers');
  for (const t of d.towers) {
    // rows of one code are told apart by voltage, project and duty; without those the code is enough
    const id = t.kv || t.project || t.duty ? `${t.code}|${towerKey(t)}` : t.code;
    const name = `Tower type ${towerName(t)}`;
    const parent = `towers|${id}`;
    add('criteria', id, name, 'In the table', { none: 'Not in the table' });
    add('criteria', `${id}.config`, `${name}, configuration`, t.config, { parent });
    add('criteria', `${id}.use`, `${name}, use`, t.use, { parent });
    for (const k of TOWER_LIMITS) add('criteria', `${id}.${k}`, `${name}, ${LIMIT[k]}`, t[k], { parent, none: 'No limit' });
  }
  part('takeoff');
  if (d.takeoff) {
    const parent = 'takeoff|';
    const col = (k: string) => { const l = QTY_COLUMNS.find((c) => c.key === k)?.label ?? k; return /^OPGW/.test(l) ? l : l.charAt(0).toLowerCase() + l.slice(1); };
    add('criteria', '', 'Quantity rules', 'Entered');
    for (const { key } of RULE_FIELDS) add('criteria', key, `Quantity rules, ${RULE[key]}`, d.takeoff[key], { parent });
    add('criteria', 'spacerAtSuspension', 'Quantity rules, jumper spacers at suspension towers', d.takeoff.spacerAtSuspension ? 'Counted' : 'Not counted', { parent });
    for (const [code, set] of Object.entries(d.takeoff.sets)) for (const [k, n] of Object.entries(set)) add('criteria', `set.${code}.${k}`, `Quantity rules, type ${code}, ${col(k)}`, n, { parent });
    for (const [k, n] of Object.entries(d.takeoff.every)) add('criteria', `every.${k}`, `Quantity rules, every tower, ${col(k)}`, n, { parent });
  }
  part('basis');
  for (const [k, b] of Object.entries(d.basis ?? {})) {
    if (!isCriterion(k) || !b) continue;
    const name = criterionName(k);
    add('criteria', `${k}.state`, `Confirmation, ${name}`, STATE[basisState(d, k)], { none: STATE.assumed });
    for (const [f, label] of [['source', 'Source'], ['edition', 'Edition'], ['clause', 'Clause or page'], ['by', 'Set or confirmed by']] as const) add('criteria', `${k}.${f}`, `${label}, ${name}`, b[f]);
  }
  part('sag');
  for (const [v, s] of Object.entries(d.sag) as [VoltageId, SagDesign][]) {
    const volt = VOLTAGES[v].label;
    const parent = `sag|${v}`;
    add('wires', v, `Sag calculation, ${volt}`, 'Entered');
    for (const { key } of CASE_FIELDS) add('wires', `${v}.${key}`, `Sag calculation, ${volt}, ${SAG_CASE[key]}`, s[key], { parent });
    for (const [k, name] of [['cond', 'conductor'], ['gw', 'OPGW']] as const) {
      const w = s[k];
      if (!w) continue;
      add('wires', `${v}.${k}.name`, `Sag calculation, ${volt}, ${name}`, w.name, { parent });
      add('wires', `${v}.${k}.ref`, `Sag calculation, ${volt}, ${name}, known tension`, `${w.ref} ${REF[w.refBy]}`, { parent });
      for (const f of Object.keys(WIRE_DATA) as (keyof typeof WIRE_DATA)[]) add('wires', `${v}.${k}.${f}`, `Sag calculation, ${volt}, ${name}, ${WIRE_DATA[f]}`, w[f], { parent });
    }
  }
  part('library');
  for (const w of d.library ?? []) {
    const parent = `library|${w.id}`;
    add('wires', w.id, `Wire library, ${w.name}`, w.name, { none: 'Not in the library' });
    for (const f of Object.keys(WIRE_DATA) as (keyof typeof WIRE_DATA)[]) add('wires', `${w.id}.${f}`, `Wire library, ${w.name}, ${WIRE_DATA[f]}`, w[f], { parent });
    for (const [f, label] of [['source', 'source'], ['rev', 'revision'], ['checkedBy', 'checked by']] as const) add('wires', `${w.id}.${f}`, `Wire library, ${w.name}, ${label}`, w[f], { parent });
  }
  part('wireOf');
  for (const [v, c] of Object.entries(d.wireOf ?? {}) as [VoltageId, NonNullable<NonNullable<LineDesign['wireOf']>[VoltageId]>][]) {
    const volt = VOLTAGES[v].label;
    const wire = (id?: string) => d.library?.find((w) => w.id === id)?.name;
    // two wires can have the same name, so they are told apart by their id
    add('wires', `${v}.cond`, `Chosen conductor, ${volt}`, wire(c.cond), { none: 'Usual one of the voltage class', raw: c.cond });
    add('wires', `${v}.gw`, `Chosen OPGW, ${volt}`, wire(c.gw), { none: 'None', raw: c.gw });
    add('wires', `${v}.bundle`, `Wires in each phase, ${volt}`, c.bundle, { none: 'Usual number of the voltage class' });
  }
  part('corridor');
  (d.corridor ?? []).forEach((c, i) => add('other', c.id, `Corridor widths, part ${c.note ?? i + 1}`, `${c.left} m left, ${c.right} m right`, { none: 'Not there', raw: canon(c) }));
  part('areas');
  for (const q of d.areas ?? []) add('other', q.id, `Area ${q.name}`, `${AREA_LABEL[q.kind]}, ${q.ring.length} corners${q.reason ? `, ${q.reason}` : ''}`, { none: 'Not there', raw: canon(q) });
  part('accepted');
  for (const [k, q] of Object.entries(d.accepted ?? {})) add('checks', k, 'Accepted finding', `${q.reason} (${q.by}, ${q.date})`, { none: 'Not accepted', raw: canon(q) });
  part('heightRule');
  add('other', '', 'Point out structures higher than (m)', d.heightRule && `${d.heightRule.m}${d.heightRule.source ? `, ${d.heightRule.source}` : ''}`);
  part('record');
  for (const k of RECORD_KEYS) add('other', k, `Project information, ${RECORD[k].toLowerCase()}`, d.record?.[k]);
  return out;
}

const metres = (v: number) => `${v.toFixed(2)} m`;
/** Values of the project that are not on a structure or a span, and are not in the design. */
function otherFacts(d: RevisionData): Fact[] {
  const out: Fact[] = [];
  const add = (key: string, label: string, value: string, raw: unknown = value, none = 'Not there') => out.push({ key, kind: 'other', label, value: short(value), raw: canon(raw), none });
  add('crs', 'Coordinate system', d.crs === 'auto' ? `${crsTitle('auto')}, zone by location` : crsTitle(d.crs));
  for (const c of Object.values(d.crossings)) add(`x:${c.id}`, `Crossing, ${crossingName(c)}`, `Wire at ${metres(c.z)}${c.min ? `, own gap ${metres(c.min)}` : ''}${c.owner ? `, ${c.owner}` : ''}${c.note ? `, ${c.note}` : ''}`, c);
  for (const z of Object.values(d.zones)) add(`z:${z.id}`, `Land use, ${LAND_USE_LABEL[z.use]}`, `${z.clearance ? `Own clearance ${metres(z.clearance)}` : 'Clearance of the land use'}${z.note ? `, ${z.note}` : ''}`, z);
  for (const n of Object.values(d.notes)) add(`n:${n.id}`, `Note, ${noteTitle(n)}`, n.height ? `${metres(n.height)} high` : n.length ? `${metres(n.length)} long` : 'Entered', n);
  for (const { hidden: _h, ...r } of Object.values(d.roads)) add(`r:${r.id}`, `Access road ${roadTag(r)}`, `${r.cls.charAt(0).toUpperCase()}${r.cls.slice(1)}, ${r.widthM} m wide, ${r.pts.length} points`, r);
  if (d.ground.length) add('ground', 'Surveyed ground levels', String(d.ground.length), d.ground, 'None');
  for (const [k, l] of Object.entries(d.explorer.lines)) {
    if (l.name) add(`l:${k}`, 'Line name', l.name, l.name, NOT);
    if (l.length) add(`l:${k}.m`, 'Length for the wires of a line', metres(l.length), l.length, 'Length of the line');
    if (l.insulators) add(`l:${k}.ins`, 'Insulators of a line that differ from the rules', INSULATORS.flatMap(({ key, label }) => { const q = l.insulators![key]; return q ? [`${label.toLowerCase()}${q.per != null ? ` ${q.per} in a set` : ''}${q.plus ? ` ${q.plus} added` : ''}`] : []; }).join(', '), l.insulators, 'As in the rules');
  }
  for (const [k, v] of Object.entries(d.sheet)) {
    if (k === 'clientLogo' || !v || (Array.isArray(v) && !v.length)) continue;
    const text = k === 'revisions' ? d.sheet.revisions.map((r) => r.rev).join(', ') : k === 'hide' ? d.sheet.hide!.map((c) => CONTENT_LABEL[c]).join(', ') : Array.isArray(v) ? String(v.length) : String(v);
    add(`sheet.${k}`, `Sheet details, ${(SHEET[k] ?? k).toLowerCase()}`, text, v, SHEET_NONE[k] ?? NOT);
  }
  return out;
}

// ------------------------------------------------------------------ comparing

/** One difference. */
export interface Change {
  kind: Kind;
  key: string;
  /** The object, or the value. */
  what: string;
  /** What about it: "Moved", "Height (m)". Empty where `what` says it all. */
  item: string;
  old: string;
  new: string;
  diff: string;
  /** Where it can be found, by its id in either of the two. */
  sel?: { kind: 'structure' | 'span'; ids: string[] };
}
export interface Quantity { key: string; label: string; group: Item['group']; unit?: 'm'; old: number | null; new: number | null; diff: number | null; oldEmpty: number; newEmpty: number; differs: boolean }
export interface Comparison {
  changes: Change[];
  quantities: Quantity[];
  /** Counts for the top: objects, not rows. */
  counts: { label: string; n: number }[];
  findings: { status: CheckStatus; old: number; new: number }[];
  /** The two have different coordinate systems: their names. */
  systems: [string, string] | null;
  same: boolean;
}
export const STATUS_WORD: Record<CheckStatus, string> = { fail: 'Fail', warn: 'Warning', none: 'Not evaluated', pass: 'Pass' };

const GONE = '–';
const signed = (v: number, digits: number) => (Math.abs(v) < 0.5 * 10 ** -digits ? (0).toFixed(digits) : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}`);
const WINDS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
/** Structures that moved less than this (m) did not move, and a span has to change by more. */
export const MOVED_M = 0.01;
const ANGLE_MIN = 0.01;

function compareFacts(a: Fact[], b: Fact[]): { rows: Change[]; of: Set<string> } {
  const [A, B] = [a, b].map((l) => new Map(l.map((f) => [f.key, f])));
  const of = new Set<string>();
  const rows: Change[] = [];
  for (const key of new Set([...B.keys(), ...A.keys()])) {
    const [x, y] = [A.get(key), B.get(key)];
    const f = (y ?? x)!;
    if (x && y && (x.raw ?? x.value) === (y.raw ?? y.value)) continue;
    if (f.of) of.add(f.of);
    if (f.parent && !(A.has(f.parent) && B.has(f.parent))) continue;
    const none = f.none ?? NOT;
    const [o, n] = [x?.value ?? none, y?.value ?? none];
    // the wording can be the same while the place or another detail is not
    rows.push({ kind: f.kind, key: `${f.kind}|${key}`, what: f.label, item: x && y ? '' : y ? 'Added' : 'Removed', old: o, new: n, diff: x && y && o === n ? 'Place or details changed' : '' });
  }
  return { rows, of };
}

/** A chosen entry of the tower types in words, from its key (see towerKey). */
function entryText(key: string): string {
  const [project, kv, code, duty] = key.split('|');
  return [code, project, VOLTAGES[kv as VoltageId]?.label, DUTY_LABEL[duty as TowerDuty]?.toLowerCase()].filter(Boolean).join(', ') || key;
}

type Field = [label: string, value: (st: Structure) => string | number | undefined, none?: string];
const STRUCTURE_FIELDS: Field[] = [
  ['Name', (s) => s.name, 'Automatic number'], ['Number', (s) => s.no], ['Type code', (s) => s.typeCode], ['Drawn type', (s) => DEF_BY_ID[s.defId].short], ['Voltage', (s) => VOLTAGES[s.voltage].label],
  ['Height (m)', (s) => s.heightM, 'Height of the drawn type'], ['Body extension', (s) => s.list?.body], ['Leg extensions', (s) => s.list?.legs?.map((q) => q || '0').join(' / ')],
  ['Extension that counts', (s) => s.ext && extensionText(s.ext), 'None'], ['Chosen tower type entry', (s) => s.towerId && entryText(s.towerId), 'None'],
  ['Ground level (m)', (s) => (hasElev(s) ? s.elev.toFixed(2) : undefined), 'Not read'], ['Ground level from', (s) => (surveyedElev(s) != null ? 'Survey' : 'Terrain model')],
  ['OPGW attachment (m)', (s) => s.attach?.gw, 'As drawn'], ['Top conductor attachment (m)', (s) => s.attach?.top, 'As drawn'], ['Middle conductor attachment (m)', (s) => s.attach?.mid, 'As drawn'], ['Bottom conductor attachment (m)', (s) => s.attach?.low, 'As drawn'],
  ['Insulator string (m)', (s) => s.insLen, 'Usual length of the voltage class'], ['Soil', (s) => s.list?.soil], ['Remarks', (s) => s.list?.remarks],
  ...QTY_COLUMNS.map((c): Field => [`${c.label}, typed`, (s) => s.list?.hw?.[c.key]]),
];
const difference = (o: unknown, n: unknown) => {
  const [x, y] = [o, n].map((v) => (typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) ? Number(v) : null));
  return x == null || y == null ? '' : signed(y - x, 2).replace(/\.00$/, '');
};

/** What changed from `a` to `b`. */
export function compareRevisions(a: Pick<Revision, 'data' | 'results'>, b: Pick<Revision, 'data' | 'results'>): Comparison {
  const [A, B] = [a.data, b.data];
  const changes: Change[] = [];
  const n: Record<string, number> = {};
  const count = (k: string) => { n[k] = (n[k] ?? 0) + 1; };
  const sameCrs = A.crs === B.crs;

  // ---- structures, by their id
  const [atA, atB] = [spansAt(A.spans), spansAt(B.spans)];
  const near = (p: { lng: number; lat: number }, q: { lng: number; lat: number }) => p.lng === q.lng && p.lat === q.lat;
  const both = Object.values(B.structures).filter((s) => A.structures[s.id]);
  const moves = within(A, () => new Map(both.flatMap((s) => {
    const was = A.structures[s.id];
    if (near(was, s)) return [];
    const m = gridLine(was, s);
    return m.length > MOVED_M ? [[s.id, { ...m, at: projectSt(was) }] as const] : [];
  })));
  const placeText = (p: ReturnType<typeof projectSt>) => `E ${p.easting.toFixed(2)}, N ${p.northing.toFixed(2)}`;
  const nowAt = within(B, () => new Map([...moves.keys()].map((id) => [id, projectSt(B.structures[id])])));
  const sel = (id: string): Change['sel'] => ({ kind: 'structure', ids: [id] });
  const lone = (s: Structure, item: 'Added' | 'Removed') => {
    const text = `${typeOf(s)}${s.typeCode ? '' : ' (no type code)'}`;
    changes.push({ kind: 'structures', key: `s|${s.id}`, what: structureTag(s), item, old: item === 'Added' ? GONE : text, new: item === 'Added' ? text : GONE, diff: '', sel: sel(s.id) });
    count(`structures ${item.toLowerCase()}`);
  };
  for (const s of Object.values(B.structures)) {
    const was = A.structures[s.id];
    if (!was) { lone(s, 'Added'); continue; }
    const rows: Change[] = [];
    const add = (item: string, o: string, w: string, diff = '') => rows.push({ kind: 'structures', key: `s|${s.id}|${item}`, what: structureTag(s), item, old: o, new: w, diff, sel: sel(s.id) });
    const m = moves.get(s.id);
    if (m) {
      add('Moved', placeText(m.at), placeText(nowAt.get(s.id)!), `${metres(m.length)} to the ${WINDS[Math.round(m.bearing / 45) % 8]} (${m.bearing.toFixed(1)}°)`);
      count('structures moved');
    }
    if (was !== s) {
      for (const [label, f, none = NOT] of STRUCTURE_FIELDS) {
        const [o, w] = [f(was), f(s)];
        if (o !== w) add(label, String(o ?? none), String(w ?? none), label === 'Number' ? '' : difference(o, w));
      }
      // a heading that follows the line changes with it; only one set by hand is a change of its own
      if (was.manualRot !== s.manualRot) add('Heading', was.manualRot ? `${was.rotation.toFixed(1)}°, by hand` : 'Follows the line', s.manualRot ? `${s.rotation.toFixed(1)}°, by hand` : 'Follows the line');
      else if (s.manualRot && Math.abs(((s.rotation - was.rotation + 540) % 360) - 180) > 0.05) add('Heading', `${was.rotation.toFixed(1)}°`, `${s.rotation.toFixed(1)}°`);
    }
    const [p, q] = [lineAngle(was, A.structures, A.spans, atA.get(s.id) ?? []), lineAngle(s, B.structures, B.spans, atB.get(s.id) ?? [])];
    const deg = (v: number | null) => (v == null ? 'No angle' : `${v.toFixed(2)}°`);
    if (p == null || q == null ? p !== q : Math.abs(p - q) >= ANGLE_MIN) add('Line angle', deg(p), deg(q), p == null || q == null ? '' : `${signed(q - p, 2)}°`);
    if (rows.some((r) => r.item !== 'Moved')) count('structures changed');
    changes.push(...rows);
  }
  for (const s of Object.values(A.structures)) if (!B.structures[s.id]) lone(s, 'Removed');

  // ---- spans, by the two structures they join: one that was strung again has another id
  const pair = (s: Span) => [s.a, s.b].sort().join('|');
  const [spA, spB] = [A, B].map((d) => new Map(Object.values(d.spans).map((s) => [pair(s), s])));
  const lengths = (d: RevisionData) => within(d, () => new Map(Object.values(d.spans).map((s) => { const [f, t] = [s.a, s.b].sort(); return [pair(s), gridLine(d.structures[f], d.structures[t]).length]; })));
  const [lenA, lenB] = [lengths(A), lengths(B)];
  // the same end is named first in both, so a span strung the other way round reads the same
  const spanText = (d: RevisionData, s: Span) => { const l = [s.a, s.b].sort((x, y) => (d.structures[x].no ?? 0) - (d.structures[y].no ?? 0)); return l.map((id) => structureTag(d.structures[id])).join(' – '); };
  for (const [k, s] of spB) {
    const was = spA.get(k);
    const what = spanText(B, s);
    const at: Change['sel'] = { kind: 'span', ids: was ? [s.id, was.id] : [s.id] };
    if (!was) { changes.push({ kind: 'spans', key: `c|${k}`, what, item: 'Added', old: GONE, new: metres(lenB.get(k)!), diff: '', sel: at }); count('spans added'); continue; }
    const rows: Change[] = [];
    const add = (item: string, o: string, w: string, diff = '') => rows.push({ kind: 'spans', key: `c|${k}|${item}`, what, item, old: o, new: w, diff, sel: at });
    const [o, w] = [lenA.get(k)!, lenB.get(k)!];
    // in another system every length is a little different, which is no change of the line
    if (sameCrs && Math.abs(w - o) > MOVED_M) add('Length', metres(o), metres(w), `${signed(Number(w.toFixed(2)) - Number(o.toFixed(2)), 2)} m`);
    if (was.voltage !== s.voltage) add('Voltage', VOLTAGES[was.voltage].label, VOLTAGES[s.voltage].label);
    for (const c of WIRE_KEYS) if (was[c] !== s[c]) add(`Own sag constant, ${CONSTANT[c]} (m)`, String(was[c] ?? 'As the line'), String(s[c] ?? 'As the line'), difference(was[c], s[c]));
    const bays = (q: Span) => [[q.a, q.slotsA], [q.b, q.slotsB]].map(([id, l]) => `${id}:${l}`).sort().join('|');
    if (bays(was) !== bays(s)) { const text = (q: Span) => [...q.slotsA, ...q.slotsB].map((i) => i + 1).join(', ') || 'None'; add('Station bays', text(was), text(s)); }
    if (rows.length) count('spans changed');
    changes.push(...rows);
  }
  for (const [k, s] of spA) if (!spB.has(k)) { changes.push({ kind: 'spans', key: `c|${k}`, what: spanText(A, s), item: 'Removed', old: metres(lenA.get(k)!), new: GONE, diff: '', sel: { kind: 'span', ids: [s.id] } }); count('spans removed'); }

  // ---- the design and the rest of the project
  const design = compareFacts(designFacts(A.design), designFacts(B.design));
  changes.push(...design.rows.map((r) => (r.what === 'Accepted finding' ? { ...r, what: `Accepted finding: ${acceptedOf(r.key, b, a)}` } : r)));
  // what is not put in words above still has to show as a difference
  for (const k of new Set([...Object.keys(A.design), ...Object.keys(B.design)]) as Set<keyof LineDesign>) {
    if (!design.of.has(k) && canon(A.design[k]) !== canon(B.design[k])) changes.push({ kind: 'criteria', key: `criteria|${k}`, what: DESIGN_LABEL[k] ?? 'Other design values', item: '', old: '', new: '', diff: 'Order or details changed' });
  }
  changes.push(...compareFacts(otherFacts(A), otherFacts(B)).rows);

  // ---- checks: a finding is everything that did not pass, also what could not be evaluated
  const byKey = (l: ShortCheck[]) => { const m = new Map<string, ShortCheck>(); for (const c of l) { let k = c.key; for (let i = 2; m.has(k); i++) k = `${c.key}#${i}`; m.set(k, c); } return m; };
  const [cA, cB] = [byKey(a.results.checks), byKey(b.results.checks)];
  const found = (c?: ShortCheck) => !!c && c.status !== 'pass';
  const say = (c?: ShortCheck) => (c ? [STATUS_WORD[c.status], c.actual, c.allowed && `${c.allowed} allowed`].filter(Boolean).join(', ') : 'Not checked');
  for (const k of new Set([...cB.keys(), ...cA.keys()])) {
    const [x, y] = [cA.get(k), cB.get(k)];
    const item = found(y) && !found(x) ? 'New finding' : found(x) && !found(y) ? 'Finding gone' : found(x) && found(y) && x!.status !== y!.status ? 'Status changed' : null;
    if (!item) continue;
    const c = (y ?? x)!;
    changes.push({ kind: 'checks', key: `k|${k}`, what: `${CHECK_TYPES[c.type]}: ${c.what}`, item, old: say(x), new: say(y), diff: '', ...(c.sel ? { sel: { kind: c.sel.kind, ids: [...new Set([y, x].flatMap((q) => q?.sel?.id ?? []))] } } : {}) });
    count(item);
  }

  // ---- numbers
  const [iA, iB] = [a, b].map((r) => new Map(r.results.items.map((i) => [i.key, i])));
  const quantities = [...new Set([...iB.keys(), ...iA.keys()])].map((key): Quantity => {
    const [x, y] = [iA.get(key), iB.get(key)];
    const i = (y ?? x)!;
    // no structure of a type is a count of 0; a line or a quantity that is not there has no number
    const none = key.startsWith('type:') ? 0 : null;
    const [o, w] = [x ? x.value : none, y ? y.value : none];
    const [oldEmpty, newEmpty] = [x?.empty ?? 0, y?.empty ?? 0];
    return { key, label: i.label, group: i.group, ...(i.unit ? { unit: i.unit } : {}), old: o, new: w, diff: o == null || w == null ? null : i.unit === 'm' ? mm(Number(w.toFixed(2)) - Number(o.toFixed(2))) : mm(w - o), oldEmpty, newEmpty, differs: o !== w || oldEmpty !== newEmpty };
  });
  // items that are only in the old one go after those of their group
  const GROUPS = ['structures', 'lines', 'quantities'];
  quantities.sort((p, q) => GROUPS.indexOf(p.group) - GROUPS.indexOf(q.group));

  const LABELS = [
    ['structures added', 'Structures added'], ['structures removed', 'Structures removed'], ['structures moved', 'Structures moved'], ['structures changed', 'Structures with other changes'],
    ['spans added', 'Spans added'], ['spans removed', 'Spans removed'], ['spans changed', 'Spans changed'], ['New finding', 'New findings'], ['Finding gone', 'Findings gone'], ['Status changed', 'Findings with another status'],
  ];
  const of = (r: Results, s: CheckStatus) => r.checks.filter((c) => c.status === s).length;
  return {
    changes, quantities,
    counts: [...LABELS.map(([k, label]) => ({ label, n: n[k] ?? 0 })), ...(['criteria', 'wires', 'other'] as Kind[]).map((k) => ({ label: `${KIND_LABEL[k]}, changes`, n: changes.filter((c) => c.kind === k).length }))],
    findings: STATUSES.map((status) => ({ status, old: of(a.results, status), new: of(b.results, status) })),
    systems: sameCrs ? null : [crsTitle(A.crs), crsTitle(B.crs)],
    same: !changes.length && !quantities.some((q) => q.differs),
  };
}
/** What an accepted finding is about, from the checks of either side. */
function acceptedOf(row: string, ...from: Pick<Revision, 'results'>[]): string {
  const key = row.slice('checks|accepted|'.length);
  for (const r of from) { const c = r.results.checks.find((q) => q.key === key); if (c) return c.what; }
  return key;
}

// ------------------------------------------------------------------ as a table

const figure = (v: number, unit?: 'm') => (unit ? v.toFixed(2) : Number.isInteger(v) ? String(v) : v.toFixed(2));
const noFigure = (q: Quantity) => (q.group === 'lines' ? 'No such line' : 'Not worked out');
export function quantityText(q: Quantity, side: 'old' | 'new'): string {
  const [v, empty] = side === 'old' ? [q.old, q.oldEmpty] : [q.new, q.newEmpty];
  return v == null ? noFigure(q) : `${figure(v, q.unit)}${q.unit ? ' m' : ''}${empty ? ` (${empty} not entered)` : ''}`;
}
export const quantityDiff = (q: Quantity) => (q.diff == null ? '' : q.diff === 0 ? '0' : `${signed(q.diff, q.unit || !Number.isInteger(q.diff) ? 2 : 0)}${q.unit ? ' m' : ''}`);

export type TableCell = string | number | null;
/** The whole comparison, for a file: a heading row, then the numbers, then every change. */
export function comparisonTable(c: Comparison): TableCell[][] {
  return [
    ['Kind', 'Object or value', 'What', 'Old', 'New', 'Difference'],
    ...c.counts.map((q): TableCell[] => ['Totals', q.label, '', null, null, q.n]),
    ...c.findings.map((q): TableCell[] => ['Totals', `Check results: ${STATUS_WORD[q.status]}`, '', q.old, q.new, q.new - q.old]),
    ...c.quantities.map((q): TableCell[] => ['Quantities', `${q.label}${q.unit ? ' (m)' : ''}`, [q.oldEmpty && `${q.oldEmpty} not entered in the old one`, q.newEmpty && `${q.newEmpty} not entered in the new one`].filter(Boolean).join(', '), q.old ?? noFigure(q), q.new ?? noFigure(q), q.diff]),
    ...KINDS.flatMap((k) => c.changes.filter((q) => q.kind === k).map((q): TableCell[] => [KIND_LABEL[k], q.what, q.item, q.old, q.new, q.diff])),
  ];
}
export const systemsNote = (s: [string, string]) => `The coordinate systems differ: ${s[0]} before, ${s[1]} after. Structures are compared by their place on the ground, measured in the old system. Lengths and quantities are each in their own system, so they differ a little even where nothing moved, and span lengths are not listed as changed.`;
