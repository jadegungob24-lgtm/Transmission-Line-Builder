import { CrsId, CRS_LIST } from './crs';
import { Frame, Unit, UNITS } from './drawingRead';
import { Columns, DecimalMark, Field, FIELD_LABEL, findHeadings, HeadingRows, headingSpan, headingsOf, ImportKind, PlaceForm } from './surveyImport';
import type { Cell, TableRow } from './tableRead';

// How a file was read, kept under a name so the next file of the same make does not have to be
// set up again. Kept in this browser, not in the project. What comes back from the browser is
// checked value by value: it may be damaged, or written by another version.

export const SETTINGS_KEY = 'phgrid.importSettings.v1';
export const MAX_SETTINGS = 30;
export const MAX_SETTINGS_NAME = 60;

/** A column by its heading; `nth` tells two columns with the same heading apart. */
export interface NamedColumn { heading: string; nth: number }
export interface TableSettings {
  for: 'table';
  kind: ImportKind;
  form: PlaceForm;
  /** '' = none was chosen. */
  crs: CrsId | '';
  /** Row number of the headings as the spreadsheet shows it; 0 = no headings. */
  row: number;
  columns: Partial<Record<Field, NamedColumn>>;
  /** Columns without a heading, by their place from 0. */
  bare: Columns;
  /** Only when the user chose it. */
  mark?: DecimalMark;
}
export type TakeAs = 'drawing' | 'ground' | 'crossings';
export interface DrawingSettings { for: 'drawing'; crs: Frame['crs'] | ''; unit: Unit | ''; swap: boolean; as: TakeAs }
export type AnySettings = TableSettings | DrawingSettings;
export type Saved<T extends AnySettings = AnySettings> = { id: string; name: string; what: T };

const own = (o: object, k: unknown): boolean => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const isCrs = (v: unknown): v is CrsId => CRS_LIST.some((c) => c.id === v && c.id !== 'auto');
const oneOf = <T extends string>(v: unknown, all: readonly T[]): v is T => all.includes(v as T);
const whole = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;

function readWhat(d: any): AnySettings | null {
  if (!d || typeof d !== 'object') return null;
  if (d.for === 'drawing') {
    if (!oneOf(d.as, ['drawing', 'ground', 'crossings'] as const)) return null;
    return { for: 'drawing', crs: d.crs === 'll' || isCrs(d.crs) ? d.crs : '', unit: UNITS.some((u) => u.id === d.unit) ? d.unit : '', swap: d.swap === true, as: d.as };
  }
  if (d.for !== 'table' || !oneOf(d.kind, ['ground', 'structures'] as const) || !oneOf(d.form, ['en', 'll'] as const) || !whole(d.row, 1e7)) return null;
  const out: TableSettings = { for: 'table', kind: d.kind, form: d.form, crs: isCrs(d.crs) ? d.crs : '', row: d.row, columns: {}, bare: {}, ...(oneOf(d.mark, ['.', ','] as const) ? { mark: d.mark } : {}) };
  for (const f of Object.keys(FIELD_LABEL) as Field[]) {
    const c = d.columns && own(d.columns, f) ? d.columns[f] : null;
    if (typeof c?.heading === 'string' && c.heading.trim()) out.columns[f] = { heading: c.heading.slice(0, 500), nth: whole(c.nth, 255) ? c.nth : 0 };
    else if (d.bare && own(d.bare, f) && whole(d.bare[f], 255)) out.bare[f] = d.bare[f];
  }
  return out;
}

const nameOf = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MAX_SETTINGS_NAME) : '');

export interface Store { list: Saved[]; /** What went wrong in reading; '' = nothing. */ problem: string }
export function loadSettings(): Store {
  let raw: string | null;
  try { raw = localStorage.getItem(SETTINGS_KEY); } catch { return { list: [], problem: 'This browser does not allow the app to keep settings.' }; }
  if (raw == null) return { list: [], problem: '' };
  let d: any;
  try { d = JSON.parse(raw); } catch { d = null; }
  if (!Array.isArray(d)) return { list: [], problem: 'The saved import settings are damaged and cannot be read. Saving new ones replaces them.' };
  const list: Saved[] = [];
  let lost = 0;
  const ids = new Set<string>();
  for (const q of d) {
    const what = readWhat(q?.what);
    const name = nameOf(q?.name);
    if (!what || !name || typeof q.id !== 'string' || !q.id || ids.has(q.id) || list.length >= MAX_SETTINGS) { lost++; continue; }
    ids.add(q.id);
    list.push({ id: q.id, name, what });
  }
  return { list, problem: lost ? `${lost} of the saved import settings could not be read and ${lost === 1 ? 'is' : 'are'} left out.` : '' };
}

/** What the browser said to a change; '' = done. */
function store(list: Saved[]): string {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(list)); return ''; } catch { return 'The settings could not be saved: the browser has no room left or does not allow it.'; }
}
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The settings of this kind with this name, if there are any: saving under it replaces them. */
export const findSettings = (list: Saved[], what: AnySettings['for'], name: string) => list.find((s) => s.what.for === what && same(s.name, nameOf(name)));

export function saveSettings(name: string, what: AnySettings): string {
  const n = nameOf(name);
  if (!n) return 'Enter a name for the settings.';
  const { list } = loadSettings(); // as they are now: another tab may have changed them
  const had = findSettings(list, what.for, n);
  if (!had && list.length >= MAX_SETTINGS) return `At most ${MAX_SETTINGS} settings can be kept. Delete one first.`;
  let id = Date.now().toString(36);
  while (list.some((s) => s.id === id)) id += '-';
  return store(had ? list.map((s) => (s === had ? { ...s, name: n, what } : s)) : [...list, { id, name: n, what }]);
}
export function renameSettings(id: string, name: string): string {
  const n = nameOf(name);
  if (!n) return 'Enter a name for the settings.';
  const { list } = loadSettings();
  const it = list.find((s) => s.id === id);
  if (!it) return 'These settings are no longer there.';
  if (list.some((s) => s.id !== id && s.what.for === it.what.for && same(s.name, n))) return 'Other settings already have this name.';
  return store(list.map((s) => (s.id === id ? { ...s, name: n } : s)));
}
export const deleteSettings = (id: string): string => store(loadSettings().list.filter((s) => s.id !== id));

// ---------------------------------------------------------------- columns by their headings

const plain = (h: Cell | undefined) => String(h ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** The settings in the window, with every column by its heading. */
export function tableSettings(rows: TableRow[], heading: HeadingRows, cols: Columns, o: Pick<TableSettings, 'kind' | 'form' | 'crs' | 'mark'>): TableSettings {
  const names = headingsOf(rows, heading);
  const out: TableSettings = { for: 'table', kind: o.kind, form: o.form, crs: o.crs, row: heading.at < 0 ? 0 : rows[heading.at].n, columns: {}, bare: {}, ...(o.mark ? { mark: o.mark } : {}) };
  for (const f of Object.keys(cols) as Field[]) {
    const i = cols[f]!;
    const h = plain(names[i]);
    if (h) out.columns[f] = { heading: String(names[i]).replace(/\s+/g, ' ').trim(), nth: names.slice(0, i).filter((q) => plain(q) === h).length };
    else out.bare[f] = i;
  }
  return out;
}

export interface Matched { heading: HeadingRows; columns: Columns; /** Columns the settings ask for that this file does not have. */ missing: { field: Field; heading: string }[] }

/** The columns of this file the settings mean. What is not found is told and left empty, never filled with a guess. */
export function matchTable(rows: TableRow[], s: TableSettings): Matched {
  const none: HeadingRows = { at: -1, span: 1 };
  const read = (heading: HeadingRows): Matched => {
    const names = headingsOf(rows, heading).map(plain);
    const width = rows.reduce((m, r) => Math.max(m, r.cells.length), 0);
    const out: Matched = { heading, columns: {}, missing: [] };
    for (const f of Object.keys(FIELD_LABEL) as Field[]) {
      const want = s.columns[f];
      if (want) {
        const at = names.flatMap((n, i) => (n === plain(want.heading) ? [i] : []))[want.nth];
        if (at != null) out.columns[f] = at; else out.missing.push({ field: f, heading: want.heading });
      } else if (s.bare[f] != null) {
        // a column known only by its place must still be one without a heading
        if (s.bare[f]! < width && !names[s.bare[f]!]) out.columns[f] = s.bare[f]; else out.missing.push({ field: f, heading: '' });
      }
    }
    return out;
  };
  if (!s.row) return read(none);
  // the headings may be on another row in this file
  const at = rows.findIndex((r) => r.n === s.row);
  const tries = [...(at >= 0 ? [read(headingSpan(rows, at)), read({ at, span: 1 })] : []), read(findHeadings(rows))];
  return tries.reduce((best, t) => (t.missing.length < best.missing.length ? t : best));
}
