import writeXlsxFile from 'write-excel-file/browser';
import { headCell, numCell, strCell } from '../../core/excel';
import { structureTag, useStore } from '../../core/store';
import type { Cell as FileCell, Table } from '../../core/tableRead';
import { Col, COLS, copyText, Row } from './columns';
import { Edit, plainNumber } from './edits';

// The schedule as it is on the screen to a file, and typed values from a file back into it.

const project = () => {
  const s = useStore.getState();
  return (s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Project';
};
const decimals = (t: string) => (t.split('.')[1] ?? '').length;
const isNum = (c: Col, r: Row, t: string) => !!c.num && typeof c.value(r) === 'number' && /^-?[\d.]+$/.test(t);

export async function viewToXlsx(cols: Col[], rows: Row[]) {
  const data = [
    cols.map((c) => headCell(c.label, { wrap: true })),
    ...rows.map((r) => cols.map((c) => {
      const t = copyText(c, r);
      return isNum(c, r, t) ? numCell(Number(t), `0${decimals(t) ? `.${'0'.repeat(decimals(t))}` : ''}`) : strCell(t || null);
    })),
  ];
  await writeXlsxFile([{ data, sheet: 'Tower schedule', orientation: 'landscape', stickyRowsCount: 1, stickyColumnsCount: 1, columns: cols.map((c) => ({ width: Math.max(9, Math.round(c.width / 7)) })) }] as Parameters<typeof writeXlsxFile>[0],
    { fontFamily: 'Calibri', fontSize: 10 }).toFile(`${project()} - Schedule view.xlsx`);
}

export const csvOf = (cols: Col[], rows: Row[]) => [cols.map((c) => c.label), ...rows.map((r) => cols.map((c) => {
  const t = copyText(c, r);
  // a text that starts like a formula would be run by a spreadsheet
  return !isNum(c, r, t) && /^[=+\-@]/.test(t) ? `'${t}` : t;
}))].map((l) => l.map((t) => (/[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t)).join(',')).join('\r\n');

export function viewToCsv(cols: Col[], rows: Row[]) {
  // the mark at the start tells Excel the file is UTF-8
  const url = URL.createObjectURL(new Blob(['\ufeff', csvOf(cols, rows)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${project()} - Schedule view.csv`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ------------------------------------------------------------------ from a file

const plain = (v: FileCell) => String(v).toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const full = (v: FileCell) => String(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const KEYS = ['no', 'number', 'name', 'id', 'tower no', 'tower number', 'structure no', 'structure name'];

export interface FileRead {
  cols: Col[];
  /** Headings that belong to a calculated column, or to none. */
  calculated: string[];
  unknown: string[];
  missing: string[];
  twice: string[];
  found: number;
  edits: Edit[];
}

/** Match a table to the schedule by its headings and structure numbers. Throws when it has no usable heading row. */
export function readFile(t: Table, rows: Row[]): FileRead {
  const colOf = (v: FileCell): Col | 'key' | null => {
    if (v === '') return null;
    const exact = COLS.find((c) => full(c.label) === full(v)) ?? COLS.find((c) => plain(c.label) === plain(v));
    return exact?.id === 'name' || (!exact && KEYS.includes(plain(v))) ? 'key' : exact ?? null;
  };
  const at = t.rows.slice(0, 20).findIndex((r) => { const m = r.cells.map(colOf); return m.includes('key') && m.some((c) => c && c !== 'key'); });
  if (at < 0) throw new Error('No heading row was found. It needs a "No." column and at least one heading of the schedule');
  const head = t.rows[at].cells;
  const map = head.map(colOf);
  const key = map.indexOf('key');
  const use = map.map((c, i) => ({ c, i })).filter((q): q is { c: Col; i: number } => !!q.c && q.c !== 'key' && !!q.c.edit && map.indexOf(q.c) === q.i);
  const by = new Map(rows.map((r) => [structureTag(r.st).toLowerCase(), r]));
  const out: FileRead = {
    cols: use.map((q) => q.c), calculated: head.filter((_, i) => { const c = map[i]; return c && c !== 'key' && !c.edit; }).map(String),
    unknown: head.filter((v, i) => v !== '' && !map[i]).map(String), missing: [], twice: [], found: 0, edits: [],
  };
  const seen = new Set<string>();
  for (const line of t.rows.slice(at + 1)) {
    const name = String(line.cells[key] ?? '').trim();
    if (!name) continue;
    const r = by.get(name.toLowerCase());
    if (!r) { out.missing.push(name); continue; }
    if (seen.has(r.id)) { out.twice.push(name); continue; }
    seen.add(r.id);
    out.found++;
    for (const { c, i } of use) {
      let v = line.cells[i];
      // an empty cell leaves the project as it is, and so does the value already shown
      if (v == null || v === '' || c.edit!.off?.(r)) continue;
      const shown = copyText(c, r);
      // the mark put before a text that starts like a formula
      if (typeof v === 'string') v = c.num ? plainNumber(v) : v.replace(/^'(?=[=+\-@])/, '');
      const was = c.value(r);
      const same = c.num && shown !== '' && !isNaN(Number(v)) ? Number(v) === Number(shown) || (typeof was === 'number' && Math.abs(Number(v) - was) < 1e-6) : String(v).trim() === shown;
      if (!same) out.edits.push({ id: r.id, col: c.id, text: typeof v === 'number' ? String(+v.toFixed(6)) : v });
    }
  }
  return out;
}
