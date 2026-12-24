import type { Cell, Feature, Row, Sheet } from 'write-excel-file/browser';
import { DEF_BY_ID, modelOf, structureHeight } from '../catalog/structures';
import { VOLTAGES } from '../catalog/voltages';
import { neighbours } from '../network/connectivity';
import { attachmentTotal, negativeSpan, spanText, LoadSpan, loadSpans, WEIGHT_CASE_TEXT, WEIGHT_CASES } from '../network/loadSpans';
import { LineNote, undergroundOf } from '../network/lineNotes';
import { traceLines } from '../network/lines';
import { gridLine, projectSt } from './crs';
import { headCell, numCell, strCell } from './excel';
import { conditionSet } from './lineDesign';
import { structureTag, useStore } from './store';
import { hasElev } from './terrain';
import type { Span, Structure } from './types';

// The Structure List: one row per structure of a line with its station, spans, angle,
// type, coordinates and hardware, one worksheet per line. Every structure takes two
// Excel rows, so what belongs to a span can sit between the two structures it joins.

export interface HwColumn {
  /** Key in `Structure.list.hw`. */
  key: string;
  label: string;
  /** Heading above it in the sheet; columns without one stand alone. */
  group?: string;
  /** Column heading in the sheet. */
  head: string;
  /** Counted per span: kept with the structure the span starts from. */
  span?: boolean;
}

const COND = 'C O N D U C T O R';
const OPGW = 'O P G W';
const GROUND = 'G R O U N D I N G';
export const HW_COLUMNS: HwColumn[] = [
  { key: 'tension', label: 'Conductor tension string', group: COND, head: 'Tension\nString' },
  { key: 'jumperPost', label: 'Conductor jumper post', group: COND, head: 'Jumper\nPost' },
  { key: 'horizontalPost', label: 'Conductor horizontal post', group: COND, head: 'Horizontal\nPost' },
  { key: 'jumperString', label: 'Conductor jumper string', group: COND, head: 'Jumper\nString' },
  { key: 'damper', label: 'Conductor vibration damper', group: COND, head: 'Vibration\nDamper', span: true },
  { key: 'gwSuspension', label: 'OPGW suspension assembly', group: OPGW, head: 'Suspension\nAssy' },
  { key: 'gwTension', label: 'OPGW tension assembly', group: OPGW, head: 'Tension\nAssy' },
  { key: 'gwDamper', label: 'OPGW vibration damper', group: OPGW, head: 'Vibration\nDamper', span: true },
  { key: 'g1', label: 'Grounding type G1', group: GROUND, head: 'Type\nG1' },
  { key: 'g2', label: 'Grounding type G2', group: GROUND, head: 'Type\nG2' },
  { key: 'danger', label: 'Danger sign', head: 'Danger\nSign' },
  { key: 'groundPatrol', label: 'Ground patrol number', head: 'Ground Patrol\nNumber' },
  { key: 'heliPatrol', label: 'Helicopter patrol number', head: 'Helicopter\nPatrol Number' },
];

type Structures = Record<string, Structure>;
type Spans = Record<string, Span>;

/** Every line of the project once, as structure ids in order: the same lines as the quantities. A closed line ends where it starts. */
export function structureLines(structures: Structures, spans: Spans): string[][] {
  const no = (id: string) => structures[id].no ?? 0;
  const seen = new Set<string>();
  return traceLines(structures, spans).map((l) => l.route)
    // two spans between the same two structures are one line here
    .filter((r) => { const key = r.length === 2 ? [...r].sort().join('|') : r.join('|'); return !seen.has(key) && !!seen.add(key); })
    .sort((p, q) => no(p[0]) - no(q[0]) || no(p[1]) - no(q[1]));
}

/** Distance of each structure from the start of its line (m). */
export function stationsOf(route: string[], structures: Structures): number[] {
  let x = 0;
  return route.map((id, i) => (i ? (x += gridLine(structures[route[i - 1]], structures[id]).length) : 0));
}

/**
 * The line that the per-span counts of each structure belong to. Where several lines start at one
 * structure they can only be for one of them: the one whose next structure has the lowest number.
 * It does not depend on the order of the lines, so every list and total gives the same answer.
 */
export function spanOwners(lines: string[][], structures: Structures): Map<string, number> {
  const out = new Map<string, number>();
  const to = new Map<string, string>();
  const before = (a: string, b: string) => ((structures[a]?.no ?? 0) - (structures[b]?.no ?? 0) || (a < b ? -1 : 1)) < 0;
  lines.forEach((l, k) => l.slice(0, -1).forEach((id, i) => {
    const had = to.get(id);
    if (had == null || (had !== l[i + 1] && before(l[i + 1], had))) { out.set(id, k); to.set(id, l[i + 1]); }
  }));
  return out;
}

/** Circuits one end of a span has for it; `layoutSpan` strings as many as both ends have. */
const circuitsAt = (st: Structure, slots: number[]) => { const m = modelOf(st); return m.exclusive ? slots.length : m.circuits.length; };

/**
 * Conductor tension strings: a strain tower ends every phase of every span on it with one.
 * Null for the others: poles and stations do not say how they hold the wires, and a diving
 * structure is always drawn with two circuits, whatever the line has.
 */
export function tensionStrings(st: Structure, structures: Structures, spans: Spans, beside?: { span: Span }[]): number | null {
  if (DEF_BY_ID[st.defId].category !== 'tower' || st.defId === 'diving' || !modelOf(st).strain) return null;
  const n = (beside ?? neighbours(st.id, spans)).reduce((sum, { span: s }) =>
    sum + (structures[s.a] && structures[s.b] ? Math.min(circuitsAt(structures[s.a], s.slotsA), circuitsAt(structures[s.b], s.slotsB)) * 3 : 0), 0);
  return n || null;
}

/** 31.209 → 31° 12' 33", with a minus for a turn to the left. */
export function angleText(deg: number): string {
  const s = Math.round(Math.abs(deg) * 3600);
  const p = (v: number) => String(v).padStart(2, '0');
  return `${deg < 0 && s > 0 ? '-' : ''}${Math.floor(s / 3600)}° ${p(Math.floor((s % 3600) / 60))}' ${p(s % 60)}"`;
}

/** Excel allows 31 characters, not all of them, and takes "a" and "A" for the same name. */
function sheetName(name: string, used: Set<string>): string {
  // eslint-disable-next-line no-control-regex
  const base = name.replace(/[\\/?*[\]:\u0000-\u001f]+/g, ' ').trim().replace(/^'+|'+$/g, '').slice(0, 31).replace(/'+$/, '').trim() || 'Structure List';
  let out = base;
  for (let i = 2; used.has(out.toLowerCase()); i++) out = `${base.slice(0, 31 - ` (${i})`.length)} (${i})`;
  used.add(out.toLowerCase());
  return out;
}

// ------------------------------------------------------------------ worksheet

interface Col { head: string; width: number; group?: string; span?: boolean }
const STATION = 'S T A T I O N  No.';
const SPAN = 'S P A N\n(meters)';
const LEGS = 'LEG EXTENSION';
const COORD = 'C O O R D I N A T E S';
const COLS: Col[] = [
  { head: 'Structure No.', width: 19 },
  { head: '(km.)', width: 6, group: STATION },
  { head: '(meter)', width: 9, group: STATION },
  { head: 'Actual\n(Forward)', width: 9, group: SPAN, span: true },
  { head: 'Wind', width: 8, group: SPAN },
  { head: 'Weight\nCold\n(No Wind)', width: 10, group: SPAN },
  { head: 'Weight\nHot\n(No Wind)', width: 10, group: SPAN },
  { head: 'Deviation Angle\n(+ right, - left)', width: 14 },
  { head: 'P O L E /\nT O W E R\nType', width: 24 },
  { head: 'Structure\nHeight\n(meter)', width: 9 },
  { head: 'BODY\nEXTENSION', width: 14 },
  ...['A', 'B', 'C', 'D'].map((head) => ({ head, width: 7, group: LEGS })),
  { head: 'Soil\nClass', width: 8 },
  { head: 'Easting', width: 12, group: COORD },
  { head: 'Northing', width: 13, group: COORD },
  { head: 'Elevation', width: 9, group: COORD },
  ...HW_COLUMNS.map((c) => ({ head: c.head, width: c.group ? 10 : 12, group: c.group, span: c.span })),
  { head: 'Sheet No.', width: 9 },
  { head: 'REMARKS', width: 30 },
];
/** Shown only for a line with wind constants, so other lists keep the usual columns. */
const WINDY: Col = { head: 'Weight\n(With Wind)', width: 10, group: SPAN };
const HOT_AT = COLS.findIndex((c) => c.head.startsWith('Weight\nHot'));
const COLS_WINDY = [...COLS.slice(0, HOT_AT + 1), WINDY, ...COLS.slice(HOT_AT + 1)];
/** Title, notes and the two heading rows. */
const TOP = 4;
/** Height of one line of text (points). */
const LINE = 12;

const round = (v: number, digits: number) => +v.toFixed(digits);
const SMALL = { fontSize: 9, align: 'center' as const, wrap: true };
const words = (v: string | undefined) => strCell(v || null, SMALL);
const num = (v: number | null | undefined, digits: number, unit = '') =>
  (v == null ? words(undefined) : numCell(round(v, digits), `0${digits ? `.${'0'.repeat(digits)}` : ''}${unit}`, SMALL));
const count = (v: number | null | undefined) => (v == null ? words(undefined) : numCell(v, 'General', SMALL));

/** The numbers of the drawing sheets each structure of a line is on. */
export type SheetNos = (route: string[]) => number[][];
/** Tower types chosen by the line angle, where the project has rules for them. */
export type AngleTypes = (lines: string[][], k: number) => (string | null)[] | null;

export const attachmentNotes = (l: LoadSpan): string[] => l.attachments.flatMap(row =>
  WEIGHT_CASES.flatMap(when => {
    const total = attachmentTotal(row, when);
    const parts = (['back','ahead'] as const).flatMap(side => {
      const v = row[side]?.[when];
      return negativeSpan(v) && row.back && row.ahead ? [`${side} ${spanText(v)} m`] : [];
    });
    if (negativeSpan(total)) parts.unshift(`total ${spanText(total)} m`);
    return parts.length ? [`${row.name} ${WEIGHT_CASE_TEXT[when]} ${parts.join(', ')}`] : [];
  }));

function lineSheet(project: string, name: string, lines: string[][], k: number, owners: Map<string, number>, structures: Structures, spans: Spans, sheetNos: SheetNos, below: Record<string, LineNote>, types: (string | null)[] | null): Sheet<unknown> {
  const route = lines[k];
  const sts = route.map((id) => structures[id]);
  const loads = loadSpans(route, structures, spans);
  // the low points move with the ground on both sides, so all of it has to be known
  const levels = (i: number) => [sts[i - 1], sts[i], sts[i + 1]].every((s) => !s || hasElev(s));
  const windy = loads.some((l) => l.windy.cond != null);
  const cols = windy ? COLS_WINDY : COLS;
  const at = stationsOf(route, structures).map((x) => Math.round(x * 100)); // whole cm, so km and m round together
  const nos = sheetNos(route);
  const places = sts.map((st) => projectSt(st));
  const systems = [...new Map(places.map((p) => [p.crs.id, p.crs])).values()];
  const own = Object.values(spans).filter((s) => route.some((id, i) => (id === s.a && route[i + 1] === s.b) || (id === s.b && route[i + 1] === s.a)));

  const lifted = sts.flatMap((st, i) => (levels(i) ? attachmentNotes(loads[i]).map((s) => `${structureTag(st)} ${s}`) : []));
  const notes = [
    `Coordinates in ${systems.map((c) => c.name).join(' and ')}; stations, spans and angles are worked out from them.`,
    systems.length > 1 ? 'The zone is beside each easting and northing.' : '',
    places.some((p) => p.outside) ? 'Some structures are outside the area this coordinate system is meant for.' : '',
    own.some((s) => s.hotC == null && !conditionSet(s.voltage, 'hot')) ? 'Hot weight spans use the everyday wire constants where no hot ones are entered.' : '',
    loads.some((l) => l.cold.cond == null) ? 'Cold weight spans are blank where no cold wire constants are entered.' : '',
    sts.some((st) => !hasElev(st)) ? 'Elevations that could not be read, and the weight spans beside them, are blank.' : '',
    windy && loads.some((l) => l.windy.cond == null) ? 'Weight spans with wind are blank where no wind constants are entered.' : '',
    lifted.length ? `Negative attachment weight spans (check net uplift separately for suspension strings): ${lifted.join('; ')}.` : '',
  ].filter(Boolean).join(' ');

  // a part that goes on underground takes a row of its own, like a structure at its far end
  const parts = undergroundOf(route, below);
  const before = parts.filter((q) => q.end === 'start').map((q) => q.note);
  const after = parts.filter((q) => q.end === 'end').map((q) => q.note);
  const start = TOP + 2 * before.length;

  const blank = (): Row => cols.map(() => null);
  const data: Row[] = Array.from({ length: start + 2 * (sts.length + after.length) }, blank);
  const volts = [...new Set(own.map((s) => VOLTAGES[s.voltage].label))].join(' / ');
  data[0][0] = { value: `${project} - STRUCTURE LIST - ${structureTag(sts[0])} to ${structureTag(sts[sts.length - 1])} (${volts})`, type: String, fontWeight: 'bold', fontSize: 13, height: 22, alignVertical: 'center' };
  data[1][0] = { value: notes, type: String, fontSize: 9, height: 16, alignVertical: 'center' };

  cols.forEach((c, i) => {
    if (!c.group) {
      data[2][i] = headCell(c.head, { fontSize: 9, rowSpan: 2 });
      return;
    }
    if (cols[i - 1]?.group !== c.group) {
      const title = c.group === COORD ? `${COORD}\n(${systems.map((s) => s.name.replace(/ \(EPSG:\d+\)$/, '')).join(', ')})` : c.group;
      data[2][i] = headCell(title, { fontSize: 9, height: 28, columnSpan: cols.filter((o) => o.group === c.group).length });
    }
    data[3][i] = headCell(c.head, { fontSize: 9, height: 40 });
  });

  const spanCols = cols.flatMap((c, i) => (c.span ? [i] : []));
  // half a row is left over in the span columns above the first structure and below the last
  for (const c of spanCols) for (const r of [TOP, data.length - 1]) data[r][c] = words(undefined);

  sts.forEach((st, i) => {
    const r = start + 2 * i;
    const load = loads[i];
    const p = places[i];
    const list = st.list ?? {};
    const hw = list.hw ?? {};
    const km = Math.floor(at[i] / 100000);
    const zone = systems.length > 1 ? `" (${p.zone})"` : '';
    const known = levels(i);
    const type = st.typeCode ?? types?.[i] ?? DEF_BY_ID[st.defId].short;
    const ends = i < sts.length - 1 && owners.get(route[i]) === k;
    const cells: (Cell | null)[] = [
      strCell(structureTag(st), { ...SMALL, fontWeight: 'bold' }),
      num(i > 0 && km !== Math.floor(at[i - 1] / 100000) ? km : null, 0),
      num((at[i] % 100000) / 100, 2),
      num(load.ahead, 2),
      num(load.wind, 2),
      num(known ? load.cold.cond : null, 1),
      num(known ? load.hot.cond : null, 1),
      ...(windy ? [num(known ? load.windy.cond : null, 1)] : []),
      words(load.angle == null ? undefined : angleText(load.angle)),
      words(type),
      num(structureHeight(st), 2),
      words(list.body),
      ...[0, 1, 2, 3].map((n) => words(list.legs?.[n])),
      words(list.soil),
      num(p.easting, 3, zone),
      num(p.northing, 3, zone),
      num(hasElev(st) ? st.elev : null, 2),
      ...HW_COLUMNS.map((c) => count(c.span && !ends ? null : hw[c.key] ?? (c.key === 'tension' ? tensionStrings(st, structures, spans) : null))),
      nos[i]?.length === 1 ? count(nos[i][0]) : words(nos[i]?.join(', ')),
      strCell(list.remarks ?? null, { ...SMALL, align: 'left' }),
    ];
    // room for the longest wrapped text; a little under the column width, as words do not fill a line
    const texts: [string | undefined, number][] = [[structureTag(st), 0], [type, windy ? 9 : 8], [list.body, windy ? 11 : 10], [list.remarks, cols.length - 1]];
    const rows = Math.max(2, ...texts.map(([t, c]) => Math.ceil((t?.length ?? 0) / (cols[c].width * 0.9))));
    cells.forEach((cell, c) => {
      if (cols[c].span) {
        if (i < sts.length - 1) data[r + 1][c] = { ...(cell as object), rowSpan: 2 };
      } else data[r][c] = { ...(cell as object), rowSpan: 2 };
    });
    // set on cells that are not covered by a merge: a covered one loses its height
    const height = (rows * LINE) / 2;
    (data[r][0] as { height?: number }).height = height;
    const low = data[r + 1][spanCols[0]] as { height?: number } | null;
    if (low) low.height = height;
  });

  /** Its name, the station of its far end and its length, between that end and the structure it goes on from. */
  const underground = (note: LineNote, r: number, spanRow: number, station: [number | null, number | null]) => {
    const label = note.text ?? 'UNDERGROUND PART';
    cols.forEach((c, j) => {
      const cell = j === 0 ? strCell(label, { ...SMALL, fontWeight: 'bold' }) : j === 1 ? num(station[0], 0) : j === 2 ? num(station[1], 2)
        : j === spanCols[0] ? num(note.length, 2) : words(undefined);
      data[c.span ? spanRow : r][j] = { ...(cell as object), rowSpan: 2 };
    });
    const height = (Math.max(2, Math.ceil(label.length / (cols[0].width * 0.9))) * LINE) / 2;
    (data[r][0] as { height?: number }).height = height;
    // the second of its rows only has the span columns to set a height on
    const low = data[r + 1][spanCols[0]] as { height?: number } | null;
    if (low) low.height ??= height;
  };
  before.forEach((note, n) => underground(note, TOP + 2 * n, TOP + 2 * n + 1, [null, null]));
  let end = at[at.length - 1];
  after.forEach((note, n) => {
    const r = start + 2 * (sts.length + n);
    const was = Math.floor(end / 100000);
    end += Math.round((note.length ?? 0) * 100);
    const km = Math.floor(end / 100000);
    underground(note, r, r - 1, [km === was ? null : km, (end % 100000) / 100]);
    // that row is also the second one of the structure above
    (data[r - 1][spanCols[0]] as { height?: number }).height = (data[r - 2][0] as { height?: number }).height;
  });

  return {
    data, sheet: name, orientation: 'landscape', showGridLines: false,
    stickyRowsCount: TOP, stickyColumnsCount: 1, columns: cols.map(({ width }) => ({ width })),
  };
}

/** The worksheets of the Structure List, one per line. */
export function buildStructureListSheets(project: string, structures: Structures, spans: Spans, sheetNos: SheetNos, notes: Record<string, LineNote> = useStore.getState().notes, angleTypes: AngleTypes = () => null): Sheet<unknown>[] {
  const lines = structureLines(structures, spans);
  const owners = spanOwners(lines, structures);
  const used = new Set<string>();
  return lines.map((route, k) => {
    const [a, b] = [route[0], route[route.length - 1]].map((id) => structureTag(structures[id]));
    return lineSheet(project, sheetName(lines.length === 1 ? 'Structure List' : `${a} to ${b}`, used), lines, k, owners, structures, spans, sheetNos, notes, angleTypes(lines, k));
  });
}

const xmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Print setup the library has no option for: A3, one page wide, headings on every page. */
export const LIST_PRINT: Feature<unknown> = {
  files: {
    transform: {
      'xl/worksheets/sheet{id}.xml': {
        transformElementAttributes: (tag, attributes) =>
          (tag === 'pageSetup' ? { ...attributes, paperSize: 8, fitToWidth: 1, fitToHeight: 0 }
            : tag === 'pageMargins' ? { ...attributes, left: 0.4, right: 0.4, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } : attributes),
        transform: (xml) => xml.replace(/<worksheet[^>]*>/, (m) => `${m}<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>`),
      },
      'xl/workbook.xml': {
        transform: (xml, sheets) => xml.replace('<definedNames/>', () => `<definedNames>${sheets.map((s, i) =>
          `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${xmlText((s.sheet ?? '').replace(/'/g, "''"))}'!$${TOP - 1}:$${TOP}</definedName>`).join('')}</definedNames>`),
      },
    },
  },
};
