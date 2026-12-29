import { STANDARDS } from '../catalog/clearances';
import { DEF_BY_ID, structureHeight } from '../catalog/structures';
import { groundClearance, VoltageId, VOLTAGES } from '../catalog/voltages';
import { acceptance } from '../network/accepted';
import {
  basisSource, CHECK_TYPES, CheckInput, CheckLine, CheckRecord, CheckStatus, CheckType, groupChecks, LineIndex, lineIndex, towerName,
} from '../network/checks';
import { basisState, BasisState, caseFor, CriterionId } from './criteria';
import { crsTitle, CrsId, projectSt } from './crs';
import { byStandard, LAND_USE_LABEL, LAND_USES, LineDesign, WIRE_KEYS, WireConstants } from './lineDesign';
import type { Accepted } from './planning';
import type { SheetInfo } from './sheetInfo';
import { structureTag } from './store';
import { stationsOf } from './structureList';
import { hasElev, surveyedElev } from './terrain';
import type { Structure } from './types';

// The reports as plain data: the preview, the printed pages and the Excel file are all made from
// the same rows. No value of the design is worked out here: the numbers of the checks are those of their
// records, and the rest comes from the functions the other views use. Crossings: core/reportCrossings.ts.

// ------------------------------------------------------------------ what a report is made of

/** A number, the text it is shown as and the Excel format that gives the same text. */
export interface Num { v: number; text: string; format: string }
export type Cell = string | Num;
export interface Col { label: string; right?: boolean; /** Width in the Excel file (characters). */ width?: number }
export interface Row { cells: Cell[]; tone?: 'fail' | 'warn' | 'none'; /** What was found, below the row. */ note?: string; steps?: string[] }
/** `sheet` = the worksheet a block is on; `only` = left out of the other kind of output. */
interface Common { sheet: string; title?: string; note?: string; only?: 'paper' | 'xlsx' }
export type Block =
  | (Common & { kind: 'facts'; rows: [string, Cell][] })
  | (Common & { kind: 'table'; cols: Col[]; rows: Row[]; empty: string })
  | (Common & { kind: 'text'; lines: string[] })
  | (Common & { kind: 'crossing'; item: CrossingItem });
export type ReportKind = 'checks' | 'crossings' | 'structures';
export const REPORTS: Record<ReportKind, { title: string; about: string; landscape: boolean }> = {
  checks: { title: 'Design check report', about: 'Every check with its result, the accepted findings and what was not evaluated', landscape: true },
  crossings: { title: 'Crossing report', about: 'One page for each line that is crossed', landscape: false },
  structures: { title: 'Structure position and height report', about: 'Coordinates, ground level and height of every structure', landscape: true },
};
export interface Report { kind: ReportKind; title: string; landscape: boolean; project: string; line: string; revision: string; blocks: Block[] }

export interface ReportInput extends CheckInput {
  checks: CheckRecord[];
  project: string;
  sheet: SheetInfo;
  ground: (lng: number, lat: number) => number | null;
}
export interface ReportOptions {
  /** Key of the line (as in the checks); empty = all lines. */
  line: string;
  revision: string;
  made: Date;
  /** The groups of criteria to list. */
  criteria: CriterionId[];
  passes: boolean;
  steps: boolean;
}

export const APP = 'Transmission Line Builder';
export const NOT_ENTERED = 'Not entered';
export const AID = 'This report is a design aid. An engineer has to review the design and these results before they are used.';
export const entered = (s: string | undefined) => s?.trim() || NOT_ENTERED;

/** Half a unit goes up, as in Excel: 44.675 is kept as a little less by the computer. */
const fixed = (v: number, digits: number) => (v + Math.sign(v) * 1e-9).toFixed(digits);
export const num = (v: number, digits: number, unit = ''): Num => ({ v, text: `${fixed(v, digits)}${unit}`, format: `0${digits ? `.${'0'.repeat(digits)}` : ''}${unit && `"${unit}"`}` });
/** A value of a check as a number that looks the same: "8.40 m", and "0.60 m short" as −0.60. */
export function quantity(s: string | undefined, none = '–'): Cell {
  if (!s) return none;
  const m = /^(-?\d+(?:\.(\d+))?)((?: m|°)(?: [a-z ]+)?)$/.exec(s);
  if (!m) return s;
  const n = num(Number(m[1]), m[2]?.length ?? 0, m[3]);
  if (!s.endsWith(' short')) return n;
  // no "short" by nothing: a zero has no sign to show it with
  return n.v ? { v: -n.v, text: s, format: `${n.format.replace(/ short"$/, ' to spare"')};${n.format}` } : s;
}

// ------------------------------------------------------------------ the part of the project it is about

export interface Scope { idx: LineIndex; line: CheckLine | null; lines: CheckLine[]; checks: CheckRecord[]; lineName: string }

/** The spans of a crossing between two lines of the project, or null. */
export const crossedSpans = (r: CheckRecord, spans: ReportInput['spans']): [string, string] | null => {
  const me = r.sel?.id;
  const other = r.other ?? null;
  return me && other && spans[me] && spans[other] ? [me, other] : null;
};

/** The findings of one line: also those about the whole project, and crossings recorded with the other line. */
export function scopeOf(p: ReportInput, key: string): Scope {
  const idx = lineIndex(p);
  const line = idx.lines.find((l) => l.key === key) ?? null;
  const on = (r: CheckRecord) => !line || !r.line || r.line === line.key || !!crossedSpans(r, p.spans)?.some((id) => idx.ofSpan.get(id) === line);
  return { idx, line, lines: line ? [line] : idx.lines, checks: p.checks.filter(on), lineName: line ? line.name : `All lines (${idx.lines.length})` };
}

// ------------------------------------------------------------------ findings

export const STATUS_WORD: Record<CheckStatus, string> = { fail: 'Fail', warn: 'Warning', none: 'Not evaluated', pass: 'Pass' };
export interface Finding { r: CheckRecord; now?: Accepted; old?: Accepted }
/** Every finding with its acceptance. One that is not evaluated any more can not be accepted, so what was accepted has changed. */
export const findingsOf = (checks: CheckRecord[], accepted: LineDesign['accepted']): Finding[] => checks.map((r) => ({
  r, ...(r.status === 'none' && accepted && Object.prototype.hasOwnProperty.call(accepted, r.key) ? { old: accepted[r.key] } : acceptance(r, accepted)),
}));
export const statusText = ({ r, now, old }: Finding) => `${STATUS_WORD[r.status]}${now ? ', accepted' : old ? ', accepted before, changed since' : ''}`;
const tone = ({ r }: Finding): Row['tone'] => (r.status === 'pass' ? undefined : r.status);

export interface Counts { fail: number; warn: number; none: number; okFail: number; okWarn: number; pass: number }
/** An accepted finding is counted by itself: it is not open, and it is not a pass. */
export function countFindings(list: Finding[]): Counts {
  const out: Counts = { fail: 0, warn: 0, none: 0, okFail: 0, okWarn: 0, pass: 0 };
  for (const { r, now } of list) out[now ? (r.status === 'fail' ? 'okFail' : 'okWarn') : r.status]++;
  return out;
}
/** The one with the least to spare. */
export const governing = (list: Finding[]): Finding | null => list.reduce<Finding | null>((a, f) => (f.r.spare != null && (!a || f.r.spare < a.r.spare!) ? f : a), null);

// ------------------------------------------------------------------ the start of every report

const CRITERION: Record<string, string> = {
  clearance: 'Ground clearance', crossings: 'Minimum gap to crossing lines', objectGap: 'Trees and buildings', surveyGap: 'Surveyed ground', rowGap: 'Distance to other lines',
  towers: 'Tower types', cases: 'Weather cases', quantities: 'Quantity rules',
};
const voltOf = (id: CriterionId) => (id.startsWith('wires:') ? (id.slice(6) as VoltageId) : null);
const STATE: Record<BasisState, string> = { confirmed: 'Confirmed', changed: 'Changed since it was confirmed', assumed: 'Assumed' };
const CONSTANT: Record<keyof WireConstants, string> = {
  C: 'conductor everyday', hotC: 'conductor hot', coldC: 'conductor cold', windC: 'conductor with wind', gwC: 'OPGW everyday', hotGwC: 'OPGW hot', coldGwC: 'OPGW cold', windGwC: 'OPGW with wind',
};
const WEIGHT_AT: Record<LineDesign['weightAt'], string> = { both: 'hot and cold', all: 'hot, cold and with wind', hot: 'hot only', cold: 'cold only' };

/** The value of a criterion in words. */
function criterionValue(p: ReportInput, id: CriterionId, volts: VoltageId[]): string {
  const { design: d } = p;
  const v = voltOf(id);
  if (v) return WIRE_KEYS.flatMap((k) => (d.wires[v]?.[k] != null ? [`${CONSTANT[k]} ${d.wires[v]![k]}`] : [])).join(', ').replace(/^(.+)$/, 'H/w (m): $1') || NOT_ENTERED;
  switch (id) {
    case 'clearance': return volts.map((q) => {
      const by = byStandard(d, q, null);
      const own = d.wires[q]?.clearance;
      const uses = by ? [] : LAND_USES.flatMap((u) => (d.wires[q]?.uses?.[u] != null ? [`${LAND_USE_LABEL[u].toLowerCase()} ${d.wires[q]!.uses![u]} m`] : []));
      return `${VOLTAGES[q].label}: ${by ? `${by.m} m` : own != null ? `${own} m` : `${groundClearance(VOLTAGES[q].kv)} m, the usual value of the voltage class`}${uses.length ? `, ${uses.join(', ')}` : ''}`;
    }).join('; ') || NOT_ENTERED;
    case 'crossings': return d.standard ? 'By the voltages of both lines'
      : Object.entries(d.crossMin).filter(([, m]) => m > 0).sort(([a], [b]) => Number(a) - Number(b)).map(([kv, m]) => `${kv} kV: ${m} m`).join('; ') || NOT_ENTERED;
    case 'objectGap': return d.objectGap == null ? NOT_ENTERED : `Smallest gap below the conductors ${d.objectGap} m`;
    case 'surveyGap': return `Surveyed levels up to ${d.surveyGap} m apart are joined`;
    case 'rowGap': {
      const m = d.rowGap ?? p.rowMinM;
      return `${m > 0 ? `${m} m` : 'Half the right-of-way of the other line'}${d.rowGap == null ? ', from the setting of this browser' : ''}`;
    }
    case 'towers': return d.towers.length ? `${d.towers.map(towerName).join(', ')}. Weight span limits apply ${WEIGHT_AT[d.weightAt]}` : NOT_ENTERED;
    case 'cases': return (['hot', 'everyday', 'cold', 'wind'] as const).flatMap((u) => { const c = caseFor(d, u); return c ? [`${c.name}: ${c.temp != null ? `${c.temp} °C` : 'temperature not entered'}${c.wind ? `, wind ${c.wind} kg/m²` : ''}`] : []; }).join('; ') || NOT_ENTERED;
    default: return d.takeoff ? `${d.takeoff.phases} phase positions, ${d.takeoff.bundle} wires in each, ${d.takeoff.extraPct} % added for sag` : NOT_ENTERED;
  }
}
function criterionSource(d: LineDesign, id: CriterionId): string {
  if (d.standard && (id === 'clearance' || id === 'crossings')) return [STANDARDS[d.standard].label, d.basis?.[id]?.edition, d.basis?.[id]?.clause].filter(Boolean).join(', ');
  return d.basis?.[id]?.source ? basisSource(d, id) : NOT_ENTERED;
}

const two = (n: number) => String(n).padStart(2, '0');
export const timeText = (t: Date) => `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())} ${two(t.getHours())}:${two(t.getMinutes())}`;
/** The coordinate system, with the zone or zones where they are chosen by location. */
function crsText(crs: CrsId, sts: Structure[]): string {
  const names = [...new Set(sts.map((s) => projectSt(s, crs).crs.name))];
  return `${names.join(', ') || crsTitle(crs)}${crs === 'auto' ? ', zone by location' : ''}`;
}

const HEAD = 'Report';
/** What every report starts with. */
function headOf(kind: ReportKind, p: ReportInput, o: ReportOptions, s: Scope, all: Finding[]): Block[] {
  const { sheet, design: d } = p;
  const rec = d.record ?? {};
  const ids = new Set(s.lines.flatMap((l) => l.route));
  const sts = (s.line ? [...ids].map((id) => p.structures[id]) : Object.values(p.structures));
  const volts = [...new Set(s.lines.flatMap((l) => l.spans.map((id) => p.spans[id].voltage)))].sort((a, b) => VOLTAGES[a].kv - VOLTAGES[b].kv);
  const n = countFindings(all);
  return [
    {
      kind: 'facts', sheet: HEAD, rows: [
        ['Project', entered(p.project)], ['Line', s.lineName], ['Client', entered(sheet.client)], ['Revision', entered(o.revision)], ['Made', timeText(o.made)], ['Made with', APP],
        ['Project title', entered(sheet.projectTitle)], ['Project ID', entered(sheet.projectId)], ['Location', entered(sheet.location)], ['Line name in the project information', entered(rec.line)], ['Stage', entered(rec.stage)],
        ['Coordinate system', crsText(p.crs as CrsId, sts)], ['Vertical datum of the levels', entered(rec.levels)], ['Survey date', entered(rec.surveyDate)], ['Survey by', entered(rec.surveyBy)],
        ...(kind === 'checks' ? [['Design notes', entered(rec.notes)] as [string, Cell]] : []),
      ],
    },
    {
      kind: 'facts', sheet: HEAD, title: 'Open findings of the design checks', note: s.line ? 'Those of this line, and those about the whole project.' : undefined, rows: [
        ['Fail', num(n.fail, 0)], ['Warning', num(n.warn, 0)], ['Not evaluated', num(n.none, 0)],
        ['Accepted, not counted above', num(n.okFail + n.okWarn, 0)],
      ],
    },
    { kind: 'text', sheet: HEAD, lines: [AID] },
    {
      kind: 'table', sheet: HEAD, title: 'Design criteria used', empty: NOT_ENTERED,
      cols: [{ label: 'Criterion', width: 32 }, { label: 'Value', width: 60 }, { label: 'Source', width: 36 }, { label: 'State', width: 34 }],
      rows: o.criteria.map((id) => {
        const v = voltOf(id);
        const state = basisState(d, id);
        const by = d.basis?.[id]?.by;
        return { cells: [v ? `Sag constants, ${VOLTAGES[v].label}` : CRITERION[id], criterionValue(p, id, volts), criterionSource(d, id), `${STATE[state]}${state === 'confirmed' && by ? ` by ${by}` : ''}`] };
      }),
    },
  ];
}
export const frame = (kind: ReportKind, p: ReportInput, o: ReportOptions, s: Scope, all: Finding[], blocks: Block[]): Report =>
  ({ kind, title: REPORTS[kind].title, landscape: REPORTS[kind].landscape, project: p.project, line: s.lineName, revision: o.revision.trim(), blocks: [...headOf(kind, p, o, s, all), ...blocks] });

// ------------------------------------------------------------------ design checks

const RESULT: Col[] = [
  { label: 'Status', width: 18 }, { label: 'Object', width: 34 }, { label: 'Line', width: 24 }, { label: 'Actual', right: true, width: 18 }, { label: 'Allowed', right: true, width: 14 },
  { label: 'Margin', right: true, width: 18 }, { label: 'Governed by', width: 32 }, { label: 'Source of the limit', width: 32 },
];
const ALL_DONE = 'Every check with a result was evaluated.';
const ORDER: CheckStatus[] = ['fail', 'warn', 'none', 'pass'];

export function checksReport(p: ReportInput, o: ReportOptions): Report {
  const s = scopeOf(p, o.line);
  const all = findingsOf(s.checks, p.design.accepted);
  const names = new Map(s.idx.lines.map((l) => [l.key, l.name]));
  const lineOf = (r: CheckRecord) => names.get(r.line ?? '') ?? (r.sel ? '–' : 'Whole project');
  const objectOf = (r: CheckRecord) => r.name ?? r.what;
  const by = new Map<CheckType, Finding[]>();
  for (const f of all) { const l = by.get(f.r.type); if (l) l.push(f); else by.set(f.r.type, [f]); }
  const types = (Object.keys(CHECK_TYPES) as CheckType[]).filter((t) => by.has(t));
  const absent = (Object.keys(CHECK_TYPES) as CheckType[]).filter((t) => !by.has(t));
  const numbers = (r: CheckRecord): Cell[] => [quantity(r.actual), quantity(r.allowed), quantity(r.margin)];

  const summary: Block = {
    kind: 'table', sheet: 'Summary', title: 'Summary by check', empty: 'There are no results.',
    note: 'Fail and Warning count what is open. Accepted findings have columns of their own and are not passes. The governing case is the one with the least margin of those that could be worked out.',
    cols: [
      { label: 'Check', width: 24 }, ...['Pass', 'Warning', 'Warning, accepted', 'Fail', 'Fail, accepted', 'Not evaluated'].map((label) => ({ label, right: true, width: 12 })),
      { label: 'Governing case', width: 44 }, { label: 'Margin', right: true, width: 18 },
    ],
    rows: types.map((t) => {
      const list = by.get(t)!;
      const n = countFindings(list);
      const g = governing(list);
      return {
        tone: n.fail ? 'fail' : n.warn ? 'warn' : n.none ? 'none' : undefined,
        cells: [CHECK_TYPES[t], ...[n.pass, n.warn, n.okWarn, n.fail, n.okFail, n.none].map((v) => num(v, 0)), g ? `${objectOf(g.r)}${g.r.governs ? `. ${g.r.governs}` : ''} (${statusText(g).toLowerCase()})` : 'No margin worked out', quantity(g?.r.margin)],
      };
    }),
  };

  const rowOf = (f: Finding): Row => ({
    tone: tone(f), note: f.r.detail, steps: o.steps ? f.r.steps : undefined,
    cells: [statusText(f), objectOf(f.r), lineOf(f.r), ...numbers(f.r), f.r.governs ?? '–', f.r.source ?? '–'],
  });
  const details = types.flatMap((t): Block[] => {
    const list = by.get(t)!.filter((f) => f.r.status !== 'none' && (o.passes || f.r.status !== 'pass'))
      .sort((a, b) => ORDER.indexOf(a.r.status) - ORDER.indexOf(b.r.status) || Number(!!a.now) - Number(!!b.now) || (a.r.spare ?? Infinity) - (b.r.spare ?? Infinity) || 0);
    return list.length ? [{ kind: 'table', sheet: 'Results', title: CHECK_TYPES[t], cols: RESULT, rows: list.map(rowOf), empty: '' }] : [];
  });

  const held = all.filter((f) => f.now);
  const changed = all.filter((f) => f.old);
  const acceptedCols: Col[] = [{ label: 'Status', width: 34 }, { label: 'Check', width: 22 }, ...RESULT.slice(1, 6), { label: 'Accepted by', width: 20 }, { label: 'Reason', width: 40 }, { label: 'Date', width: 12 }];
  const acceptedRow = (f: Finding): Row => {
    const q = (f.now ?? f.old)!;
    return { tone: tone(f), cells: [statusText(f), CHECK_TYPES[f.r.type], objectOf(f.r), lineOf(f.r), ...numbers(f.r), q.by, q.reason, q.date] };
  };
  const missing = groupChecks(all.filter((f) => f.r.status === 'none').map((f) => f.r)).flatMap((g) => g.rows.map((row): Row => {
    const { reason, detail } = row.records[0];
    return { tone: 'none', cells: [CHECK_TYPES[g.type], reason ?? detail, num(row.records.length, 0), row.records.map(objectOf).join(', ')] };
  }));

  return frame('checks', p, o, s, all, [
    summary,
    ...(absent.length ? [{ kind: 'text' as const, sheet: 'Summary', lines: [`Without any result, so nothing is said about them: ${absent.map((t) => CHECK_TYPES[t].toLowerCase()).join(', ')}.`] }] : []),
    { kind: 'text', sheet: 'Results', title: 'Results', lines: [
      ...(o.passes ? [] : [`Passed checks are counted in the summary (${countFindings(all).pass}) and not listed here.`]),
      ...(details.length ? [] : ['There is nothing else to list.']), 'What was not evaluated is in a list of its own below.',
    ] },
    ...details,
    { kind: 'table', sheet: 'Accepted', title: 'Accepted findings', cols: acceptedCols, rows: held.map(acceptedRow), empty: 'No finding is accepted.', note: 'These were found and accepted by a reviewer. They are not passes.' },
    { kind: 'table', sheet: 'Accepted', title: 'Accepted before, changed since', cols: acceptedCols, rows: changed.map(acceptedRow), empty: 'None.', note: 'What was accepted is not what is found now, so these count as open.' },
    {
      kind: 'table', sheet: 'Not evaluated', only: 'xlsx', title: 'Not evaluated', cols: [{ label: 'Check', width: 24 }, { label: 'Object', width: 40 }, { label: 'Line', width: 24 }, { label: 'Reason', width: 80 }],
      rows: all.filter((f) => f.r.status === 'none').map(({ r }) => ({ tone: 'none', cells: [CHECK_TYPES[r.type], objectOf(r), lineOf(r), r.detail] })), empty: ALL_DONE,
    },
    { kind: 'table', sheet: 'Not evaluated', only: 'paper', title: 'Not evaluated', cols: [{ label: 'Check', width: 24 }, { label: 'Reason', width: 60 }, { label: 'Number', right: true, width: 10 }, { label: 'Objects', width: 80 }], rows: missing, empty: ALL_DONE },
  ]);
}

// ------------------------------------------------------------------ positions and heights

/** Degrees, minutes and seconds to a hundredth of a second (about 0.3 m). */
export function dms(v: number, plus: string, minus: string): string {
  // rounded first, so it never shows 60 seconds
  const all = Math.round(Math.abs(v) * 360000);
  const sec = all % 6000;
  return `${Math.floor(all / 360000)}°${two(Math.floor(all / 6000) % 60)}'${two(Math.floor(sec / 100))}.${two(sec % 100)}"${v < 0 ? minus : plus}`;
}
/** How a height stands to the limit; a difference that can not be entered (under a millimetre) counts as none. */
export const heightFlag = (h: number, max: number): 'Above' | 'At the limit' | 'Below' => (Math.abs(h - max) < 5e-4 ? 'At the limit' : h > max ? 'Above' : 'Below');

export function structuresReport(p: ReportInput, o: ReportOptions): Report {
  const s = scopeOf(p, o.line);
  const rule = p.design.heightRule;
  const cols: Col[] = [
    { label: 'Number', width: 14 }, { label: 'Type', width: 18 }, { label: 'Latitude (°)', right: true, width: 13 }, { label: 'Longitude (°)', right: true, width: 13 }, { label: 'Latitude', right: true, width: 16 }, { label: 'Longitude', right: true, width: 17 },
    { label: 'Easting (m)', right: true, width: 14 }, { label: 'Northing (m)', right: true, width: 15 }, { label: 'Ground level (m)', right: true, width: 13 }, { label: 'Ground from', width: 15 },
    { label: 'Height above ground (m)', right: true, width: 14 }, { label: 'Height from', width: 16 }, { label: 'Top level (m)', right: true, width: 13 }, { label: 'Distance along the line (m)', right: true, width: 16 },
    ...(rule ? [{ label: `Against the ${rule.m} m limit`, width: 18 }] : []),
  ];
  const above = new Set<string>();
  const seen = new Set<string>();
  const row = (st: Structure, station: number | null): Row => {
    const c = projectSt(st, p.crs as CrsId);
    const known = hasElev(st);
    const ground = surveyedElev(st) ?? st.elev;
    const h = structureHeight(st);
    const flag = rule && heightFlag(h, rule.m);
    seen.add(st.id);
    if (flag === 'Above') above.add(st.id);
    return {
      tone: flag === 'Above' ? 'warn' : undefined,
      cells: [
        structureTag(st), st.typeCode ?? DEF_BY_ID[st.defId].short, num(st.lat, 6), num(st.lng, 6), dms(st.lat, 'N', 'S'), dms(st.lng, 'E', 'W'), num(c.easting, 3), num(c.northing, 3),
        known ? num(ground, 2) : 'Not known', !known ? '–' : surveyedElev(st) != null ? 'Survey' : 'Terrain model', num(h, 2), st.heightM != null ? 'Entered' : 'Drawn structure', known ? num(ground + h, 2) : 'Not known',
        station == null ? '–' : num(station, 2), ...(flag ? [flag === 'Above' ? `Above by ${h - rule!.m < 0.005 ? 'less than 0.01' : (h - rule!.m).toFixed(2)} m` : flag] : []),
      ],
    };
  };
  const table = (title: string, rows: Row[]): Block => ({ kind: 'table', sheet: 'Structures', title, cols, rows, empty: 'There are no structures.' });
  const tables = s.lines.map((l) => {
    const at = stationsOf(l.route, p.structures);
    // a closed line comes back to its first structure
    return table(`${l.name}, ${projectSt(p.structures[l.route[0]], p.crs as CrsId).label}`, l.route.flatMap((id, i) => (l.route.indexOf(id) < i ? [] : [row(p.structures[id], at[i])])));
  });
  if (!s.line) {
    const on = new Set(s.lines.flatMap((l) => l.route));
    const alone = Object.values(p.structures).filter((st) => !on.has(st.id)).sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
    if (alone.length) tables.push(table('Not on a line', alone.map((st) => row(st, null))));
  }
  return frame('structures', p, o, s, findingsOf(s.checks, p.design.accepted), [
    {
      kind: 'facts', sheet: HEAD, title: 'Height limit', rows: rule
        ? [['Limit above ground', num(rule.m, 2, ' m')], ['Source', entered(rule.source)], ['Structures above the limit', `${above.size} of ${seen.size}`]]
        : [['Limit above ground', 'No height limit entered'], ['Structures listed', num(seen.size, 0)]],
    },
    {
      kind: 'text', sheet: HEAD, lines: [
        'Latitude and longitude are WGS 84. Levels are above sea level.',
        'Ground from: "Survey" is a level entered from a survey, "Terrain model" is read from a satellite terrain model and not surveyed.',
        'Height from: "Entered" is the height entered for the structure, "Drawn structure" is the usual height of the type that is drawn and still has to be confirmed.',
      ],
    },
    ...tables,
  ]);
}

/** Filled in by core/reportCrossings.ts. */
export interface CrossingItem {
  key: string;
  title: string;
  tone: Row['tone'];
  facts: [string, Cell][];
  steps: string[];
  profile: ProfileSketch | string;
  plan: PlanSketch;
}
/** The span with the crossing, along the line; levels in metres above sea level. */
export interface ProfileSketch {
  from: string;
  to: string;
  length: number;
  /** The wires are drawn at this condition. */
  at: string;
  /** Ground levels; null where they are not known. */
  ground: { x: number; z: number | null }[];
  wires: { gw: boolean; pts: { x: number; z: number }[] }[];
  cross: { x: number; ours: number; theirs: number; label: string };
}
/** East and north of the first structure (m). */
export interface PlanSketch {
  ours: { from: string; to: string; line: [number, number][] };
  /** The span of the other line; null = its direction is not known. */
  theirs: { from: string; to: string; line: [number, number][] } | null;
  at: [number, number];
  label: string;
}
