// Reading a table from an Excel workbook (.xlsx, a zip of XML files) or a text file
// (.csv / .txt) into rows, without a library. Cells come back as they are stored: a
// number stays a number, everything else is text. What the numbers mean is decided in
// surveyImport.ts.

export type Cell = string | number;
export interface TableRow {
  /** Row number as the spreadsheet shows it. */
  n: number;
  /** Cells from column A on; an empty cell is ''. */
  cells: Cell[];
}
export interface Table {
  /** Only rows with something in them. */
  rows: TableRow[];
  /** How many of those rows are hidden in Excel (they are read all the same). */
  hidden: number;
  /** Columns past MAX_COLS were left out. */
  cut: boolean;
}
export interface Book {
  sheets: { name: string; hidden: boolean }[];
  /** True for a text file, where numbers can be written with a decimal comma. */
  text: boolean;
  read: (sheet: number) => Promise<Table>;
}

export const MAX_FILE_MB = 20;
export const MAX_ROWS = 50000;
const MAX_COLS = 256;
const MAX_CELL = 500;
/** A small zip can unpack to gigabytes: stop here, whatever size it claims (bytes per part of the workbook). */
const MAX_UNPACKED = 60 * 1024 * 1024;
const NOT_XLSX = 'This file is damaged or is not an Excel workbook';

/** Open a table file. Throws an Error with a readable message if it cannot be read. */
export async function openTable(file: { name: string; size: number; arrayBuffer: () => Promise<ArrayBuffer> }): Promise<Book> {
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`This file is larger than ${MAX_FILE_MB} MB`);
  const buf = new Uint8Array(await file.arrayBuffer());
  if (!buf.length) throw new Error('This file is empty');
  if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) {
    throw new Error(hasWideText(buf, 'EncryptedPackage')
      ? 'This workbook is protected with a password. Remove the password in Excel, save it and try again'
      : 'This is an old Excel file (.xls). Open it in Excel and save it as .xlsx');
  }
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    try {
      return await openXlsx(buf);
    } catch (e) {
      if (e instanceof RangeError) throw new Error(NOT_XLSX); // an offset pointed outside the file
      throw e;
    }
  }
  const table = parseText(decodeText(buf));
  return { sheets: [{ name: file.name, hidden: false }], text: true, read: async () => table };
}

// ---------------------------------------------------------------- text files

function decodeText(buf: Uint8Array): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  if (buf.subarray(0, 4096).includes(0)) throw new Error('This is not a table. Choose an .xlsx, .csv or .txt file');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf); // how Excel on Windows saves a plain .csv
  }
}

/** The separator that splits the first lines most evenly. A tab or semicolon wins a tie: a comma may be a decimal mark. */
export function guessSeparator(text: string): string {
  const lines = text.slice(0, 20000).replace(/"[^"]*"/g, '').split(/\r\n|\r|\n/).filter((l) => l.trim()).slice(0, 30);
  let best = ',';
  let most = 0;
  for (const sep of ['\t', ';', ',']) {
    const times = new Map<number, number>();
    for (const l of lines) {
      const k = l.split(sep).length - 1;
      if (k) times.set(k, (times.get(k) ?? 0) + 1);
    }
    const same = Math.max(0, ...times.values());
    if (same > most) { most = same; best = sep; }
  }
  return best;
}

export function parseText(raw: string): Table {
  let text = raw.replace(/^\ufeff/, '');
  if (/^\s*<(!doctype|html|table|\?xml)/i.test(text)) throw new Error('This is a web page or XML file, not a table. Open it in Excel and save it as .xlsx');
  const told = /^sep=(.)(\r\n|\r|\n)/i.exec(text); // Excel's own note of the separator
  if (told) text = text.slice(told[0].length);
  const sep = told ? told[1] : guessSeparator(text);

  const out = collector();
  let n = told ? 2 : 1;
  let cells: Cell[] = [];
  let i = 0;
  const put = (v: string) => { cells.push(v.trim()); };
  const endRow = () => { out.add(n++, cells, false); cells = []; };
  while (i < text.length) {
    // one field from here
    let q = i;
    while (text[q] === ' ') q++;
    if (text[q] === '"') {
      let v = '';
      let p = q + 1;
      for (;;) {
        const end = text.indexOf('"', p);
        if (end < 0) throw new Error(`Row ${n} opens a quotation mark that is never closed`);
        v += text.slice(p, end);
        p = end + 1;
        if (text[p] !== '"') break;
        v += '"';
        p++;
      }
      // anything between the closing quote and the separator belongs to the field
      const start = p;
      while (p < text.length && text[p] !== sep && text[p] !== '\n' && text[p] !== '\r') p++;
      put(v + text.slice(start, p));
      i = p;
    } else {
      let p = i;
      while (p < text.length && text[p] !== sep && text[p] !== '\n' && text[p] !== '\r') p++;
      put(text.slice(i, p));
      i = p;
    }
    if (i >= text.length) break;
    if (text[i] === sep) {
      i++;
      if (i >= text.length) put('');
      continue;
    }
    i += text[i] === '\r' && text[i + 1] === '\n' ? 2 : 1;
    endRow();
  }
  if (cells.length) endRow();
  return out.table();
}

/** Collects rows, leaving out blank ones and keeping within the limits. */
function collector() {
  const rows: TableRow[] = [];
  let hidden = 0;
  let cut = false;
  return {
    add(n: number, cells: Cell[], isHidden: boolean) {
      let last = cells.length;
      while (last && (cells[last - 1] ?? '') === '') last--;
      if (!last) return;
      if (last > MAX_COLS) { cut = true; last = MAX_COLS; }
      if (rows.length >= MAX_ROWS) throw new Error(`This table has more than ${MAX_ROWS.toLocaleString('en')} rows. Split it into smaller files`);
      // Array.from fills the gaps that sparse rows leave
      rows.push({ n, cells: Array.from({ length: last }, (_, i) => { const v = cells[i] ?? ''; return typeof v === 'string' ? v.slice(0, MAX_CELL) : v; }) });
      if (isHidden) hidden++;
    },
    table: (): Table => ({ rows, hidden, cut }),
  };
}

// ---------------------------------------------------------------- the zip

interface Entry { method: number; flags: number; csize: number; off: number }

function hasWideText(buf: Uint8Array, word: string): boolean {
  const want = [...word].flatMap((c) => [c.charCodeAt(0), 0]);
  for (let i = buf.indexOf(want[0]); i >= 0; i = buf.indexOf(want[0], i + 1)) {
    if (want.every((b, k) => buf[i + k] === b)) return true;
  }
  return false;
}

function zipEntries(buf: Uint8Array): Map<string, Entry> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(NOT_XLSX);
  const out = new Map<string, Entry>();
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const nl = dv.getUint16(p + 28, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nl)).replace(/\\/g, '/').toLowerCase();
    out.set(name, { flags: dv.getUint16(p + 8, true), method: dv.getUint16(p + 10, true), csize: dv.getUint32(p + 20, true), off: dv.getUint32(p + 42, true) });
    p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return out;
}

/** Unpack one file of the zip as text, counting the bytes as they come. */
async function unpack(buf: Uint8Array, e: Entry): Promise<string> {
  if (e.flags & 1) throw new Error('This workbook is protected with a password. Remove the password in Excel, save it and try again');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (e.off + 30 > buf.length) throw new Error(NOT_XLSX);
  const from = e.off + 30 + dv.getUint16(e.off + 26, true) + dv.getUint16(e.off + 28, true);
  const data = buf.subarray(from, from + e.csize);
  if (e.method === 0) return xmlText([data]);
  if (e.method !== 8) throw new Error('This workbook uses a compression method that cannot be read. Save it again in Excel');
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack .xlsx files. Save the sheet as .csv instead');
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let step: ReadableStreamReadResult<Uint8Array>;
    try {
      step = await reader.read();
    } catch {
      throw new Error(NOT_XLSX);
    }
    if (step.done) break;
    size += step.value.length;
    if (size > MAX_UNPACKED) {
      void reader.cancel().catch(() => {});
      throw new Error('This workbook is too large once unpacked. Copy the table to a new workbook, or save the sheet as .csv');
    }
    parts.push(step.value);
  }
  return xmlText(parts);
}

function xmlText(parts: Uint8Array[]): string {
  const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  const wide = all[0] === 0xff && all[1] === 0xfe ? 'utf-16le' : all[0] === 0xfe && all[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(wide).decode(all);
}

// ---------------------------------------------------------------- the workbook

/** The only place that needs a browser's XML reader, so tests can put another in. */
export const xml = { parse: (text: string): Document => new DOMParser().parseFromString(text, 'application/xml') };

function parseXml(text: string): Element {
  // Excel never writes a DOCTYPE; one could define entities that unpack without end
  if (/<!DOCTYPE/i.test(text)) throw new Error(NOT_XLSX);
  const doc = xml.parse(text);
  if (!doc.documentElement || doc.getElementsByTagName('parsererror').length) throw new Error(NOT_XLSX);
  return doc.documentElement;
}

function* kids(el: Element | null | undefined, tag: string): Generator<Element> {
  for (let c = el?.firstElementChild ?? null; c; c = c.nextElementSibling) if (c.localName === tag) yield c;
}
const kid = (el: Element | null | undefined, tag: string): Element | undefined => kids(el, tag).next().value as Element | undefined;

/** Text of a shared or inline string: plain or in formatted runs, without the phonetic guide. */
function richText(el: Element | undefined): string {
  let s = '';
  for (const t of kids(el, 't')) s += t.textContent ?? '';
  for (const r of kids(el, 'r')) for (const t of kids(r, 't')) s += t.textContent ?? '';
  // Excel writes control characters as _x000D_
  return s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16))).trim();
}

/** "C12" → 2 (columns count from 0). */
function colOf(ref: string): number {
  let c = 0;
  for (const ch of /^[A-Z]*/i.exec(ref)![0].toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64;
  return c - 1;
}
/** 2 → "C". */
export function colName(i: number): string {
  let s = '';
  for (let c = i + 1; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s;
  return s;
}

function cellValue(c: Element, shared: string[]): Cell {
  const type = c.getAttribute('t') ?? 'n';
  if (type === 'inlineStr') return richText(kid(c, 'is'));
  const v = kid(c, 'v')?.textContent?.trim() ?? '';
  if (type === 's') return v === '' ? '' : shared[Number(v)] ?? '';
  if (type === 'b') return v === '' ? '' : v === '1' ? 'TRUE' : 'FALSE';
  // some programs save formulas without their results: say so rather than show an empty cell
  if (v === '') return kid(c, 'f') && type !== 'str' ? '(formula without a result)' : '';
  if (type !== 'n') return v.trim();
  const num = Number(v);
  // Excel itself keeps 15 digits; the rest is noise from binary fractions
  return isFinite(num) ? Number(num.toPrecision(15)) : v;
}

export function parseSheet(text: string, shared: string[]): Table {
  const out = collector();
  let n = 0;
  for (const row of kids(kid(parseXml(text), 'sheetData'), 'row')) {
    n = Number(row.getAttribute('r')) || n + 1;
    const cells: Cell[] = [];
    let col = -1;
    for (const c of kids(row, 'c')) {
      const ref = c.getAttribute('r');
      col = ref ? colOf(ref) : col + 1;
      if (col < 0 || col > 16383) throw new Error(NOT_XLSX);
      cells[col] = cellValue(c, shared);
    }
    const h = row.getAttribute('hidden');
    out.add(n, cells, h === '1' || h === 'true');
  }
  return out.table();
}

async function openXlsx(buf: Uint8Array): Promise<Book> {
  const files = zipEntries(buf);
  const part = async (path: string) => {
    const e = files.get(path.toLowerCase());
    return e ? await unpack(buf, e) : null;
  };
  const book = await part('xl/workbook.xml');
  if (!book) {
    throw new Error(files.has('xl/workbook.bin') ? 'This is a binary Excel workbook (.xlsb). Save it as .xlsx'
      : files.has('content.xml') ? 'This is an OpenDocument file. Save it as .xlsx' : NOT_XLSX);
  }
  const rels = await part('xl/_rels/workbook.xml.rels');
  if (!rels) throw new Error(NOT_XLSX);
  const target = new Map<string, { type: string; path: string }>();
  for (const r of kids(parseXml(rels), 'Relationship')) {
    const to = r.getAttribute('Target') ?? '';
    target.set(r.getAttribute('Id') ?? '', { type: (r.getAttribute('Type') ?? '').split('/').pop()!, path: to.startsWith('/') ? to.slice(1) : `xl/${to.replace(/^\.\//, '')}` });
  }

  const sheets: (Book['sheets'][number] & { path: string })[] = [];
  for (const s of kids(kid(parseXml(book), 'sheets'), 'sheet')) {
    // r:id, whatever prefix the file gives that namespace
    const t = target.get(Array.from(s.attributes).find((a) => a.localName === 'id')?.value ?? '');
    if (t?.type === 'worksheet') sheets.push({ name: (s.getAttribute('name') ?? '').slice(0, 100) || `Sheet ${sheets.length + 1}`, hidden: !!s.getAttribute('state') && s.getAttribute('state') !== 'visible', path: t.path });
  }
  if (!sheets.length) throw new Error('This workbook has no sheets with cells');

  let shared: string[] | null = null;
  return {
    sheets: sheets.map(({ name, hidden }) => ({ name, hidden })),
    text: false,
    read: async (i) => {
      if (!shared) {
        const path = [...target.values()].find((t) => t.type === 'sharedStrings')?.path;
        const text = path ? await part(path) : null;
        shared = text ? Array.from(kids(parseXml(text), 'si'), richText) : [];
      }
      const text = await part(sheets[i].path);
      if (text == null) throw new Error(NOT_XLSX);
      return parseSheet(text, shared);
    },
  };
}
