import { CrsId, enProblem, placeEN, projectLL, unprojectEN } from './crs';
import { LL, trueOffset } from './geo';
import { MAX_NAME, structureTag } from './store';
import { GROUND_OFFSET_M, GroundPt } from './surveyGround';
import { Cell, colName, TableRow } from './tableRead';
import type { Span, Structure } from './types';
import type { VoltageId } from '../catalog/voltages';

// Turning the rows of a survey table into ground points or structures: which column is
// which, what the numbers mean, and what is wrong with each row. A row that cannot be
// read is reported with its number and the reason; no value is ever made up.

export type ImportKind = 'ground' | 'structures';
export type Field = 'name' | 'e' | 'n' | 'lat' | 'lng' | 'z' | 'h' | 'type' | 'gw' | 'top' | 'mid' | 'low' | 'desc';
/** Which column each value is in (from 0). */
export type Columns = Partial<Record<Field, number>>;
/** How places are written: easting / northing or latitude / longitude. */
export type PlaceForm = 'en' | 'll';
export type DecimalMark = '.' | ',';

export const FIELD_LABEL: Record<Field, string> = {
  name: 'Name', e: 'Easting', n: 'Northing', lat: 'Latitude', lng: 'Longitude', z: 'Elevation (m)', h: 'Height (m)', type: 'Type code',
  gw: 'OPGW height (m)', top: 'Top wire height (m)', mid: 'Middle wire height (m)', low: 'Bottom wire height (m)', desc: 'Description',
};
const WIRES = ['gw', 'top', 'mid', 'low'] as const;
/** Structures are strung one by one, so an import is kept to a size that stays quick. */
export const MAX_IMPORT_STRUCTURES = 2000;

export function fieldsFor(kind: ImportKind, form: PlaceForm): { field: Field; required: boolean }[] {
  const place: Field[] = form === 'en' ? ['e', 'n'] : ['lat', 'lng'];
  const need = (f: Field) => ({ field: f, required: true });
  const may = (f: Field) => ({ field: f, required: false });
  return kind === 'ground'
    ? [...place.map(need), need('z'), may('desc')]
    : [may('name'), ...place.map(need), ...(['z', 'h', 'type', ...WIRES] as Field[]).map(may)];
}

// ---------------------------------------------------------------- headings

/** Common headings, best first. Tested on the heading in lower case, without signs or units. */
const HEADINGS: Record<Field, RegExp[]> = {
  name: [
    /^(structure|str|tower|twr|pole) (no|number|name|id|tag)\b/, /^(structure|tower|pole)$/, /^(station|sta) (no|number|name)$/, /^(name|tag)$/,
    /^(point|pt) (no|number|name|id)$/, /^(id|no|number|point|pt)$/,
  ],
  e: [/^(e|east|easting|eastings)$/, /^(x|e x|x e)$/, /\beastings?\b/, /^(x coord\w*|coord\w* x)$/],
  n: [/^(n|north|northing|northings)$/, /^(y|n y|y n)$/, /\bnorthings?\b/, /^(y coord\w*|coord\w* y)$/],
  lat: [/^lat(itude)?$/, /\blat(itude)?\b/],
  lng: [/^(long|lon|lng|longitude)$/, /\b(lon|lng|longitude)\b/],
  z: [/^(z|elev|elevation|rl|reduced level|(ground|gr|existing ground|natural ground) (elev|elevation|level|rl))$/, /^(level|alt|altitude|gl|egl|ngl)$/, /\b(elev|elevation|rl)\b/],
  h: [/^(structure|str|tower|twr|pole|total|overall) (height|ht)$/, /^(height|ht|h|height above ground)$/],
  type: [/^(type|type code|(structure|str|tower|twr|pole) type( code)?)$/, /^(code|structure code)$/],
  gw: [/^(opgw|ohgw|ogw|gw|ground wire|shield wire|earth wire)$/, /\b(opgw|ohgw|ogw|gw|ground wire|shield wire|earth wire)\b/],
  top: [/^(top|upper)$/, /^(top|upper) (wire|conductor|phase|height|arm|crossarm|attachment)\b/],
  mid: [/^(mid|middle)$/, /^(mid|middle) (wire|conductor|phase|height|arm|crossarm|attachment)\b/],
  low: [/^(bottom|bot|low|lower|lowest)$/, /^(bottom|bot|low|lower|lowest) (wire|conductor|phase|height|arm|crossarm|attachment)\b/],
  desc: [/^(description|desc)$/, /^(remarks?|notes?|feature|code|point code)$/, /^(point|pt|name|id|no|number|(point|pt) (no|name|number|id))$/],
};
const GROUND_FIELDS: Field[] = ['e', 'n', 'lat', 'lng', 'z', 'desc'];
const STRUCTURE_FIELDS: Field[] = ['name', 'e', 'n', 'lat', 'lng', 'z', 'h', 'type', ...WIRES];
const WIRE_WORDS = /\b(opgw|ohgw|ogw|gw|wire|conductor|phase|top|upper|mid|middle|bottom|lower|attachment|crossarm)\b/;

function plain(heading: Cell): string {
  if (typeof heading === 'number') return '';
  return heading.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/( (m|meters?|metres?|masl|amsl|msl|deg|degrees|dd))+$/, '');
}

function rank(field: Field, h: string): number {
  // feet and millimetres are left for the user to notice, never taken as metres
  if (!h || /\b(ft|feet|foot|mm|cm|km)\b/.test(h)) return -1;
  // a wire's elevation above sea level is neither the ground nor a height above ground
  const elev = /\b(elev|elevation|rl|z)\b/.test(h);
  if (elev && (WIRES as readonly Field[]).includes(field)) return -1;
  if (field === 'z' && WIRE_WORDS.test(h)) return -1;
  return HEADINGS[field].findIndex((r) => r.test(h));
}

/** The columns whose headings are recognised; each column is used once. */
export function guessColumns(headings: Cell[], kind: ImportKind): Columns {
  const found: { field: Field; col: number; r: number }[] = [];
  headings.forEach((h, col) => {
    const t = plain(h);
    for (const field of kind === 'ground' ? GROUND_FIELDS : STRUCTURE_FIELDS) {
      const r = rank(field, t);
      if (r >= 0) found.push({ field, col, r });
    }
  });
  found.sort((a, b) => a.r - b.r || a.col - b.col);
  const out: Columns = {};
  const used = new Set<number>();
  for (const { field, col } of found) {
    if (out[field] != null || used.has(col)) continue;
    out[field] = col;
    used.add(col);
  }
  return out;
}

export function guessForm(cols: Columns): PlaceForm {
  return (cols.e == null || cols.n == null) && cols.lat != null && cols.lng != null ? 'll' : 'en';
}

export function guessKind(headings: Cell[]): ImportKind {
  const about = headings.some((h) => {
    const t = plain(h);
    return [0, 1].includes(rank('name', t)) || rank('h', t) >= 0 || rank('type', t) === 0 || WIRES.some((w) => rank(w, t) >= 0);
  });
  return about ? 'structures' : 'ground';
}

export interface HeadingRows {
  /** Index in the rows; -1 = the table has no headings. */
  at: number;
  /** 2 when the headings take two rows ("Coordinates" over "Easting" and "Northing"). */
  span: number;
}

/** Headings of the table: the lower of two rows wins where both have text. */
export function headingsOf(rows: TableRow[], h: HeadingRows): Cell[] {
  if (h.at < 0) return [];
  const [a, b] = [rows[h.at]?.cells ?? [], h.span > 1 ? rows[h.at + 1]?.cells ?? [] : []];
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ((b[i] ?? '') !== '' ? b[i] : a[i] ?? ''));
}

const known = (headings: Cell[]) => Math.max(...(['ground', 'structures'] as const).map((k) => Object.keys(guessColumns(headings, k)).length));

/** One or two heading rows from this row on? */
export function headingSpan(rows: TableRow[], at: number): HeadingRows {
  const next = rows[at + 1];
  const two = next && next.n === rows[at].n + 1 && !next.cells.some((c) => typeof c === 'number' || /^[+-]?[\d.,]+$/.test(c));
  return { at, span: two && known(headingsOf(rows, { at, span: 2 })) > known(headingsOf(rows, { at, span: 1 })) ? 2 : 1 };
}

/** How far down a heading row is looked for, below titles and notes. */
export const HEADING_SEARCH = 30;

export function findHeadings(rows: TableRow[]): HeadingRows {
  let best: HeadingRows = { at: -1, span: 1 };
  let most = 1; // one known word alone is more likely a title
  for (let i = 0; i < Math.min(rows.length, HEADING_SEARCH); i++) {
    const h = headingSpan(rows, i);
    const k = known(headingsOf(rows, h));
    // a title just above complete headings is not part of them
    if (k > most || (k === most && best.span > h.span)) { most = k; best = h; }
  }
  return best;
}

// ---------------------------------------------------------------- numbers

const NUM: Record<DecimalMark, { one: RegExp; grouped: RegExp }> = {
  '.': { one: /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i, grouped: /^[+-]?\d{1,3}([, ])\d{3}(\1\d{3})*(\.\d+)?$/ },
  ',': { one: /^[+-]?(\d+,?\d*|,\d+)(e[+-]?\d+)?$/i, grouped: /^[+-]?\d{1,3}([. ])\d{3}(\1\d{3})*(,\d+)?$/ },
};
const tidy = (s: string) => s.trim().replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/\u2212/g, '-');
/** Empty, or the dash many tables use for "none". */
const blank = (c: Cell | undefined) => c == null || (typeof c === 'string' && /^[-\u2013\u2014]?$/.test(c.trim()));

/** A cell as a number; null when it is not one. */
export function cellNumber(c: Cell, mark: DecimalMark): number | null {
  if (typeof c === 'number') return isFinite(c) ? c : null;
  const s = tidy(c);
  const f = NUM[mark];
  if (!f.one.test(s) && !f.grouped.test(s)) return null;
  const v = Number(mark === '.' ? s.replace(/[, ]/g, '') : s.replace(/[. ]/g, '').replace(',', '.'));
  return isFinite(v) ? v : null;
}

/**
 * Is the decimal mark a point or a comma in these columns? null = the table does not
 * tell ("12,345" alone could be either), so the user has to say.
 */
export function guessDecimalMark(rows: TableRow[], columns: number[]): { mark: DecimalMark | null; commas: boolean } {
  let point = false;
  let comma = false;
  let commas = false;
  for (const r of rows) {
    for (const i of columns) {
      const c = r.cells[i];
      if (typeof c !== 'string') continue;
      const s = tidy(c);
      if (!/^[+-]?[\d., ]*\d$/.test(s)) continue;
      if (s.includes(',')) commas = true;
      const pt = NUM['.'].one.test(s) || NUM['.'].grouped.test(s);
      const cm = NUM[','].one.test(s) || NUM[','].grouped.test(s);
      if (pt && !cm) point = true;
      if (cm && !pt) comma = true;
    }
  }
  if (point !== comma) return { mark: point ? '.' : ',', commas };
  return { mark: commas ? null : '.', commas };
}

// ---------------------------------------------------------------- rows

export interface BadRow { n: number; why: string }
export interface ReadOptions {
  columns: Columns;
  form: PlaceForm;
  /** The system the eastings and northings are in (not 'auto'). */
  crs: CrsId;
  mark: DecimalMark;
}

const quote = (c: Cell) => `"${String(c).slice(0, 30)}"`;
const at = (r: TableRow, col: number | undefined): Cell => (col == null ? '' : r.cells[col] ?? '');

/** A value that must be there, as a number, or why not. */
function mustRead(r: TableRow, f: Field, o: ReadOptions): number | string {
  const c = at(r, o.columns[f]);
  const label = FIELD_LABEL[f].replace(' (m)', '');
  if (blank(c)) return `${label} is empty`;
  return cellNumber(c, o.mark) ?? `${label} is ${quote(c)}, not a number`;
}

/** Same limits as the coordinate check of the map: the Philippines and its waters. */
const llProblem = (lng: number, lat: number) => (lat < 3.5 || lat > 22 || lng < 114 || lng > 127.5 ? 'Those coordinates are outside the Philippines' : null);

/** The place in a row, or why it cannot be read. `outside`: beyond the area the system is meant for. A structure has to show the coordinates it came with, so it is placed with `placeEN`. */
function readPlace(r: TableRow, o: ReadOptions, place = unprojectEN): (LL & { outside: boolean }) | string {
  const a = mustRead(r, o.form === 'en' ? 'e' : 'lat', o);
  if (typeof a === 'string') return a;
  const b = mustRead(r, o.form === 'en' ? 'n' : 'lng', o);
  if (typeof b === 'string') return b;
  if (o.form === 'll') return llProblem(b, a) ?? { lng: b, lat: a, outside: false };
  return enProblem(a, b) ?? fromEN(a, b, o.crs, place);
}

function fromEN(e: number, n: number, crs: CrsId, place = unprojectEN) {
  const p = place(crs, e, n);
  return { ...p, outside: projectLL(p.lng, p.lat, crs).outside };
}

/** True when most places only make sense with the two columns the other way round. */
export function looksSwapped(rows: TableRow[], o: ReadOptions): boolean {
  let now = 0;
  let turned = 0;
  let seen = 0;
  for (const r of rows) {
    const a = mustRead(r, o.form === 'en' ? 'e' : 'lat', o);
    const b = mustRead(r, o.form === 'en' ? 'n' : 'lng', o);
    if (typeof a === 'string' || typeof b === 'string') continue;
    const fits = (x: number, y: number) => (o.form === 'll' ? !llProblem(y, x) : !enProblem(x, y) && !fromEN(x, y, o.crs).outside);
    if (fits(a, b)) now++;
    if (fits(b, a)) turned++;
    if (++seen >= 200) break; // enough to tell
  }
  return turned > now && turned > seen / 2;
}

export interface GroundRead { points: GroundPt[]; bad: BadRow[]; outside: number }

// a tenth of a millimetre: longer numbers only fill the browser's storage
const round9 = (v: number) => Math.round(v * 1e9) / 1e9;

export function readGroundRows(rows: TableRow[], o: ReadOptions): GroundRead {
  const out: GroundRead = { points: [], bad: [], outside: 0 };
  for (const r of rows) {
    const p = readPlace(r, o);
    let z: number | string = typeof p === 'string' ? p : mustRead(r, 'z', o);
    if (typeof z === 'number' && (z < -50 || z > 3000)) z = `Elevation is ${z}: enter -50 to 3000 m`;
    if (typeof p === 'string' || typeof z === 'string') {
      const desc = String(at(r, o.columns.desc)).slice(0, 30);
      out.bad.push({ n: r.n, why: `${z}${desc ? ` (${desc})` : ''}` });
      continue;
    }
    if (p.outside) out.outside++;
    out.points.push([round9(p.lng), round9(p.lat), z]);
  }
  return out;
}

export type NewStructure = Omit<Structure, 'id' | 'no' | 'builtAt' | 'rotation' | 'manualRot'>;
type Draft = Record<'typeCode' | 'heightM' | 'gw' | 'top' | 'mid' | 'low' | 'elev', string>;
/** The rules of the Properties panel for heights and elevations (readDetails), handed in by the window. */
export type CheckDetails = (st: Structure, d: Draft) => { patch: Partial<Structure>; errors: Partial<Record<keyof Draft, string>> };

const DRAFT_OF: { field: Field; key: keyof Draft; label: string }[] = [
  { field: 'h', key: 'heightM', label: 'Height' }, { field: 'gw', key: 'gw', label: 'OPGW height' }, { field: 'top', key: 'top', label: 'Top wire' },
  { field: 'mid', key: 'mid', label: 'Middle wire' }, { field: 'low', key: 'low', label: 'Bottom wire' }, { field: 'z', key: 'elev', label: 'Elevation' },
];

export interface StructureOptions extends ReadOptions {
  voltage: VoltageId;
  defId: string;
  /** Model per type code, where it differs from `defId`. */
  defOf: Record<string, string>;
  /** Put before every name. */
  prefix: string;
  /** Names typed in the window, by row number. */
  renamed: Record<number, string>;
  check: CheckDetails;
}
export interface StructureRead {
  items: NewStructure[];
  /** The row each item came from. */
  from: number[];
  bad: BadRow[];
  outside: number;
  /** Structures without a surveyed elevation. */
  noElev: number;
  /** Names cut to the longest the project keeps. */
  cut: number;
}

const words = (c: Cell) => String(c).replace(/[\s\u0000-\u001f]+/g, ' ').trim();
export const typeCodeOf = (r: TableRow, c: Columns): string => {
  const v = at(r, c.type);
  return blank(v) ? '' : words(v).slice(0, 40).trim();
};

export function readStructureRows(rows: TableRow[], o: StructureOptions): StructureRead {
  const out: StructureRead = { items: [], from: [], bad: [], outside: 0, noElev: 0, cut: 0 };
  for (const r of rows) {
    const bad = (why: string) => out.bad.push({ n: r.n, why });
    let name: string | undefined;
    let cut = false;
    if (o.columns.name != null) {
      const given = at(r, o.columns.name);
      if (blank(given)) { bad('Name is empty'); continue; }
      const full = o.renamed[r.n] != null ? words(o.renamed[r.n]) : words(o.prefix + String(given));
      name = full.slice(0, MAX_NAME).trim();
      cut = full.length > MAX_NAME;
    }
    const p = readPlace(r, o, placeEN);
    if (typeof p === 'string') { bad(p); continue; }

    const typeCode = typeCodeOf(r, o.columns);
    const draft: Draft = { typeCode, heightM: '', gw: '', top: '', mid: '', low: '', elev: '' };
    let wrong = '';
    for (const { field, key, label } of DRAFT_OF) {
      const c = at(r, o.columns[field]);
      if (blank(c)) continue;
      const v = cellNumber(c, o.mark);
      if (v == null) { wrong = `${label} is ${quote(c)}, not a number`; break; }
      draft[key] = String(v);
    }
    if (wrong) { bad(wrong); continue; }
    const base: NewStructure = { defId: (typeCode && Object.prototype.hasOwnProperty.call(o.defOf, typeCode) && o.defOf[typeCode]) || o.defId, voltage: o.voltage, lng: p.lng, lat: p.lat, elev: 0 };
    const { patch, errors } = o.check({ ...base, id: '', rotation: 0, manualRot: false, builtAt: 0 }, draft);
    const e = DRAFT_OF.find((d) => errors[d.key]);
    if (e) { bad(`${e.label}: ${errors[e.key]}`); continue; }

    if (p.outside) out.outside++;
    if (!draft.elev) out.noElev++;
    if (cut) out.cut++;
    out.items.push({ ...base, ...patch, ...(name ? { name } : {}) });
    out.from.push(r.n);
  }
  return out;
}

/** Rows whose name is empty after editing, twice in the file, or already in the project. */
export function nameClashes(read: StructureRead, structures: Record<string, Structure>): Map<number, string> {
  const taken = new Set(Object.values(structures).map((s) => structureTag(s).toLowerCase()));
  const times = new Map<string, number>();
  for (const it of read.items) if (it.name) times.set(it.name.toLowerCase(), (times.get(it.name.toLowerCase()) ?? 0) + 1);
  const out = new Map<number, string>();
  read.items.forEach((it, i) => {
    const k = it.name?.toLowerCase();
    if (k && taken.has(k)) out.set(read.from[i], 'Already used in this project');
    else if (k && times.get(k)! > 1) out.set(read.from[i], 'More than once in the file');
  });
  return out;
}

// ---------------------------------------------------------------- ground points

const pointKey = (p: GroundPt) => `${p[0].toFixed(9)},${p[1].toFixed(9)},${p[2]}`;

/** The points to add, without those the project already has. */
export function newPoints(points: GroundPt[], have: GroundPt[]): GroundPt[] {
  if (!have.length) return points;
  const known = new Set(have.map(pointKey));
  return points.filter((p) => !known.has(pointKey(p)));
}

/**
 * How many points count as ground under a line, by the same rule as surveyOnSpan: within
 * GROUND_OFFSET_M of a span, and not at a structure, whose own elevation is used there.
 */
export function pointsNearLines(points: GroundPt[], structures: Record<string, Structure>, spans: Record<string, Span>): { near: number; atEnd: number; off: number } {
  const pad = 0.0003;
  const lines = Object.values(spans).filter((s) => structures[s.a] && structures[s.b]).map((s) => {
    const A = structures[s.a];
    const B = structures[s.b];
    const [bx, by] = trueOffset(A, B);
    return { A, bx, by, len: Math.hypot(bx, by) || 1, w: Math.min(A.lng, B.lng) - pad, e: Math.max(A.lng, B.lng) + pad, s: Math.min(A.lat, B.lat) - pad, n: Math.max(A.lat, B.lat) + pad };
  });
  const out = { near: 0, atEnd: 0, off: 0 };
  for (const [lng, lat] of points) {
    let best: 'near' | 'atEnd' | 'off' = 'off';
    for (const l of lines) {
      if (lng < l.w || lng > l.e || lat < l.s || lat > l.n) continue;
      const [px, py] = trueOffset(l.A, { lng, lat });
      const along = (px * l.bx + py * l.by) / l.len;
      if (Math.abs(px * l.by - py * l.bx) / l.len > GROUND_OFFSET_M || along < -GROUND_OFFSET_M || along > l.len + GROUND_OFFSET_M) continue;
      if (along >= 0.5 && l.len - along >= 0.5) { best = 'near'; break; }
      if (Math.abs(along) < 0.5 || Math.abs(l.len - along) < 0.5) best = 'atEnd';
    }
    out[best]++;
  }
  return out;
}

// ---------------------------------------------------------------- examples

/** Made-up tables to start from. The two belong together: the ground lies under the structures' line. */
export function exampleCsv(kind: ImportKind): string {
  const f = (v: number, d = 2) => v.toFixed(d);
  const level = (x: number) => 20 + 4 * Math.sin(x / 160) + x / 250;
  const lines: string[] = [];
  if (kind === 'ground') {
    lines.push('Easting,Northing,Elevation,Description');
    for (let x = 25; x < 1000; x += 25) if (x % 250) lines.push([f(500000 + x, 3), f(1600000 + ((x / 25) % 3) - 1, 3), f(level(x)), 'Ground'].join(','));
  } else {
    lines.push('Structure No.,Easting,Northing,Elevation,Height,Type code,OPGW,Top,Middle,Bottom');
    ['DE', 'SUS', 'SUS', 'SUS', 'DE'].forEach((t, i) =>
      lines.push([`S-${i + 1}`, f(500000 + i * 250, 3), f(1600000, 3), f(level(i * 250)), 45, t, 44, 38, 33, 28].join(',')));
  }
  return `${lines.join('\r\n')}\r\n`;
}

export const columnLabel = (i: number, heading: Cell | undefined) => {
  const h = heading == null ? '' : words(heading).slice(0, 40);
  return h ? `${colName(i)}: ${h}` : `Column ${colName(i)}`;
};
