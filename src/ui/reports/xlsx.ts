import type { Row as FileRow } from 'write-excel-file/browser';
import writeXlsxFile from 'write-excel-file/browser';
import { headCell, numCell, strCell } from '../../core/excel';
import type { Cell, Report } from '../../core/reports';

// A report as an Excel file, one worksheet for each part. Numbers stay numbers and look as in the report.

/** The most text a cell of Excel can hold. */
const MAX = 32767;
const words = (s: string, more = {}) => strCell(s.slice(0, MAX), { align: 'left', alignVertical: 'top', wrap: true, ...more });
const cell = (c: Cell, right = false) => (typeof c === 'string' ? words(c, right ? { align: 'right' } : {}) : numCell(c.v, c.format, { alignVertical: 'top' }));
const heading = (s: string, size: number): FileRow => [{ value: s, type: String, fontWeight: 'bold', fontSize: size }];
const plain = (s: string): FileRow => [{ value: s, type: String, fontSize: 10 }];

export function reportSheets(r: Report) {
  const sheets = new Map<string, { data: FileRow[]; width: number[] }>();
  for (const b of r.blocks) {
    if (b.only === 'paper' || b.kind === 'crossing') continue;
    let s = sheets.get(b.sheet);
    if (!s) sheets.set(b.sheet, (s = { data: [heading(`${r.title}: ${r.project}`, 14), []], width: [] }));
    const { data } = s;
    const wide = (w: number[]) => w.forEach((v, i) => { s!.width[i] = Math.max(s!.width[i] ?? 0, v); });
    if (b.title) data.push(heading(b.title, 11));
    if (b.note) data.push(plain(b.note));
    if (b.kind === 'text') data.push(...b.lines.map(plain));
    else if (b.kind === 'facts') { wide([32, 60]); data.push(...b.rows.map(([k, v]): FileRow => [words(k, { fontWeight: 'bold' }), typeof v === 'string' ? words(v) : numCell(v.v, v.format, { align: 'left' })])); }
    else if (!b.rows.length) data.push(plain(b.empty));
    else {
      const note = b.rows.some((q) => q.note);
      const steps = b.rows.some((q) => q.steps?.length);
      wide([...b.cols.map((c) => c.width ?? 14), ...(note ? [60] : []), ...(steps ? [90] : [])]);
      data.push([...b.cols.map((c) => headCell(c.label)), ...(note ? [headCell('Result')] : []), ...(steps ? [headCell('How it was worked out')] : [])]);
      for (const q of b.rows) data.push([...q.cells.map((c, i) => cell(c, b.cols[i].right)), ...(note ? [words(q.note ?? '')] : []), ...(steps ? [words(q.steps?.join('\n') ?? '')] : [])]);
    }
    data.push([]);
  }
  return [...sheets].map(([sheet, { data, width }]) => ({ data, sheet, orientation: 'landscape' as const, columns: width.map((w) => ({ width: w })) }));
}

export const saveReport = (r: Report) => writeXlsxFile(reportSheets(r) as Parameters<typeof writeXlsxFile>[0], { fontFamily: 'Calibri', fontSize: 10 })
  .toFile(`${r.project.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Project'} - ${r.title}.xlsx`);
