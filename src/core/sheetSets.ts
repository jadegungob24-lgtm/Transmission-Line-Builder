// A saved sheet set for one line: which part of it is drawn, how it is cut into sheets, how they
// are numbered, and what was issued. Kept with the sheet details, so it is saved, undone and backed
// up with them. A line without a set is drawn as a whole, at the usual cuts.

export interface Issued {
  /** The day it was marked, as YYYY-MM-DD. */
  date: string;
  /** The last revision in the title block that day; empty = none. */
  rev: string;
  /** Codes of what each sheet showed, in order, and of where the line was cut. */
  sheets: string[];
  cuts: string;
}

export interface SheetSet {
  /** The span the line goes by (`lineMeta(...).at` in core/explorer.ts). Any span of the line finds its set. */
  line: string;
  /** The first and last structure when it was saved: stations are counted from `from` towards `to`. */
  from?: string;
  to?: string;
  /** Its first and last span then, to know the line again when one of its ends is gone. */
  ends?: [string, string];
  /** Stations of the part to draw (m); omitted = from the beginning, to the end of the line. */
  start?: number;
  end?: number;
  /** Stretch of the line on each sheet (m); omitted = by the horizontal scale. */
  length?: number;
  /** Stretch drawn on both of two neighbouring sheets (m); omitted = as usual, at least 25 m. */
  overlap?: number;
  /** Number of the first sheet; omitted = 1. */
  first?: number;
  /** Number of sheets written after the stroke; omitted = the number of the last sheet. */
  total?: number;
  /** Drawing number of each sheet, with {n} for its number; omitted = the one of the sheet details. */
  number?: string;
  match?: true;
  keyPlan?: true;
  issued?: Issued;
  /** Write on the paper that a sheet changed since it was issued. */
  printMark?: true;
}

export const MAX_SETS = 500;
export const MAX_STATION = 1e6;
export const LENGTH_RANGE = [50, 100_000] as const;
export const MAX_OVERLAP = 10_000;
export const MAX_SHEET_NO = 9999;
export const MAX_NUMBER = 60;
/** Sheets one set makes at most; the codes of all of them have to come back when they are read. */
export const MAX_SHEETS = 2000;
const MAX_CODES = 5000;

const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && isFinite(v) && v >= lo && v <= hi ? v : undefined);
const whole = (v: unknown, lo: number, hi: number) => { const n = num(v, lo, hi); return n != null && Number.isInteger(n) ? n : undefined; };
const id = (v: unknown) => (typeof v === 'string' && v && v.length <= 80 ? v : undefined);
const code = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-z]{1,20}$/.test(v);

export function readIssued(d: any): Issued | undefined {
  if (!d || typeof d !== 'object' || typeof d.date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(d.date) || isNaN(Date.parse(d.date))) return undefined;
  // one damaged code would show a sheet as changed that is not, or hide one that is
  if (!code(d.cuts) || !Array.isArray(d.sheets) || !d.sheets.length || d.sheets.length > MAX_CODES || !d.sheets.every(code)) return undefined;
  return { date: d.date, rev: typeof d.rev === 'string' ? d.rev.slice(0, 6) : '', sheets: [...d.sheets], cuts: d.cuts };
}

function readSet(d: any): SheetSet | null {
  const line = id(d?.line);
  if (!line) return null;
  const out: SheetSet = { line };
  const put = <K extends keyof SheetSet>(k: K, v: SheetSet[K] | undefined) => { if (v !== undefined) out[k] = v; };
  put('from', id(d.from));
  put('to', id(d.to));
  if (Array.isArray(d.ends) && d.ends.length === 2 && id(d.ends[0]) && id(d.ends[1])) out.ends = [d.ends[0], d.ends[1]];
  put('start', num(d.start, 0, MAX_STATION));
  put('end', num(d.end, 0, MAX_STATION));
  if (out.start != null && out.end != null && out.end <= out.start) { delete out.start; delete out.end; }
  put('length', num(d.length, ...LENGTH_RANGE));
  put('overlap', num(d.overlap, 0, MAX_OVERLAP));
  put('first', whole(d.first, 1, MAX_SHEET_NO));
  put('total', whole(d.total, 1, MAX_SHEET_NO));
  if (typeof d.number === 'string' && d.number.trim()) out.number = d.number.trim().slice(0, MAX_NUMBER).trim();
  for (const k of ['match', 'keyPlan', 'printMark'] as const) if (d[k] === true) out[k] = true;
  put('issued', readIssued(d.issued));
  return out;
}

/** The saved sets, value by value; undefined when there are none. A line has one set. */
export function readSets(d: unknown): SheetSet[] | undefined {
  if (!Array.isArray(d)) return undefined;
  const out: SheetSet[] = [];
  for (const q of d) {
    const s = readSet(q);
    if (s && out.length < MAX_SETS && !out.some((o) => o.line === s.line)) out.push(s);
  }
  return out.length ? out : undefined;
}

// ------------------------------------------------------------------ the set of a line

export interface LineEnds { /** Its spans and structures, in order. */ spans: string[]; route: string[] }

/**
 * The set of a line. When lines were joined, the first one found along the line counts. When the span a
 * set was kept under is gone, the set stays with the line that still has both of its ends. When no line
 * has both, it goes to the only one of `lines` (all lines of the project) that has one of them and no set.
 */
export function setOf(line: LineEnds, sets: SheetSet[] | undefined, exists: (span: string) => boolean, lines: LineEnds[] = []): SheetSet | undefined {
  if (!sets?.length) return undefined;
  const by = new Map(sets.map((s) => [s.line, s]));
  const at = line.spans.find((q) => by.has(q));
  if (at) return by.get(at);
  const gone = sets.filter((s) => !exists(s.line) && s.from && s.to);
  if (!gone.length) return undefined;
  const has = (l: LineEnds, s: SheetSet, n: 1 | 2) => [s.from!, s.to!].filter((id) => l.route.includes(id)).length >= n;
  const both = gone.find((s) => has(line, s, 2));
  if (both) return both;
  // a station at one end is on other lines too: where it is known, a span of that end tells the line
  const one = (l: LineEnds, s: SheetSet) => has(l, s, 1) && (!s.ends || s.ends.some((q) => l.spans.includes(q)));
  return gone.find((s) => {
    if (!one(line, s) || lines.some((l) => has(l, s, 2))) return false;
    const left = lines.filter((l) => one(l, s) && !l.spans.some((q) => by.has(q)) && !gone.some((g) => g !== s && has(l, g, 2)));
    return left.length === 1 && line.spans.includes(left[0].spans[0]);
  });
}
/** What a set keeps of its line, to find it again. */
export const endsOf = (line: LineEnds): Pick<SheetSet, 'from' | 'to' | 'ends'> => ({ from: line.route[0], to: line.route[line.route.length - 1], ends: [line.spans[0], line.spans[line.spans.length - 1]] });

/** `sets` with the set of one line (`was`, from `setOf`) replaced, or taken out; the other sets its spans had go too. */
export function putSet(sets: SheetSet[] | undefined, line: LineEnds, next: SheetSet | null, was: SheetSet | undefined): SheetSet[] | undefined {
  const rest = (sets ?? []).filter((s) => s !== was && !line.spans.includes(s.line));
  const out = next ? [...rest, next] : rest;
  return out.length ? out : undefined;
}

/** A stretch shorter than this (m) is no use on a sheet. */
export const MIN_STRETCH = 20;
export interface Stretch { start?: number; end?: number; problem?: string }
/**
 * Where a set starts and ends on the line as it is now. The stations were counted from a structure, so
 * they stay at the same place when the line is numbered the other way round or gets longer at its beginning.
 */
export function stretchOf(set: SheetSet, stations: { id: string; x: number }[], length: number): Stretch {
  let { start, end } = set;
  if (start == null && end == null) return {};
  const at = (st?: string) => (st ? stations.findIndex((s) => s.id === st) : -1);
  const [a, b] = [at(set.from), at(set.to)];
  if (set.from && a < 0) return { problem: 'The structure its stations were counted from is no longer on this line, so the whole line is drawn. Enter the start and end again.' };
  if (a >= 0 && set.from !== set.to) {
    const x = stations[a].x;
    // a last structure that is gone says nothing about the direction, except at the far end
    const back = b >= 0 ? b < a : a > 0 && a === stations.length - 1;
    const to = (v: number | undefined) => (v == null ? undefined : +(back ? x - v : x + v).toFixed(6));
    [start, end] = back ? [to(end), to(start)] : [to(start), to(end)];
  }
  if ((start ?? 0) >= length || (end ?? length) <= 0) return { problem: 'Its start and end are not on this line any more, so the whole line is drawn. Enter them again.' };
  if (Math.min(end ?? length, length) - Math.max(start ?? 0, 0) < Math.min(MIN_STRETCH, length)) return { problem: `Less than ${MIN_STRETCH} m is left between its start and end, so the whole line is drawn. Enter them again.` };
  return { ...(start != null && start >= 0 ? { start } : {}), ...(end != null && end <= length ? { end } : {}) };
}

// ------------------------------------------------------------------ cutting and numbering

/** The share of a sheet the last one shows at least, when the set has an end of its own. */
export const LAST = 0.2;

/** The stretches of a set: one after another, `width` metres each, with the same overlap between them, and no more than `most`. */
export function cutLine(length: number, width: number, set?: Pick<SheetSet, 'overlap'>, at: Stretch = {}, most = Infinity): [number, number][] {
  const step = width < 400 ? 20 : 100;
  const end = at.end ?? length;
  const cuts: [number, number][] = [];
  let x0 = at.start ?? (width >= 900 ? -100 : width >= 400 ? -50 : -20);
  for (;;) {
    const x1 = x0 + width;
    if (x1 < end - 1e-6 || at.end == null) cuts.push([x0, x1]);
    else {
      // a sliver of paper helps nobody: the last sheet then starts earlier
      if (cuts.length) x0 = Math.min(x0, end - width * LAST);
      cuts.push([x0, end]);
    }
    if (x1 >= end - (at.end == null ? 0 : 1e-6) || cuts.length >= most) return cuts;
    if (set?.overlap != null) { x0 = x1 - Math.min(set.overlap, width / 2); continue; }
    const next = Math.floor((x1 - 25) / step) * step;
    x0 = next > x0 ? next : x0 + width / 2;
  }
}

export const lastNo = (set: Pick<SheetSet, 'first'> | undefined, n: number) => (set?.first ?? 1) + n - 1;
export const totalOf = (set: Pick<SheetSet, 'first' | 'total'> | undefined, n: number) => set?.total ?? lastNo(set, n);

/** The drawing number of a sheet: {n} is its number, {nn} or {nnn} the same with zeros before it. Without one the number goes at the end. */
export function drawingNo(pattern: string | undefined, no: number, usual: string): string {
  if (!pattern) return usual;
  const at = /\{(n{1,4})\}/gi;
  const text = pattern.replace(at, (_, n: string) => String(no).padStart(n.length, '0'));
  return text === pattern ? `${pattern}${no}` : text;
}

/** The sheets of a set in words: "3 to 7 of 12". */
export function numbersText(set: SheetSet | undefined, n: number): string {
  const first = set?.first ?? 1;
  return n === 1 ? `${first} of ${totalOf(set, n)}` : `${first} to ${lastNo(set, n)} of ${totalOf(set, n)}`;
}

// ------------------------------------------------------------------ issued, and changed since

/** A short code of some values; the same values always give the same one. */
export function codeOf(v: unknown): string {
  const s = JSON.stringify(v);
  let a = 0x811c9dc5;
  let b = 5381;
  for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 0x01000193) >>> 0; b = (Math.imul(b, 33) + s.charCodeAt(i)) >>> 0; }
  return `${a.toString(36)}${b.toString(36)}`;
}

export interface Codes { sheets: string[]; cuts: string }
export type Changed = false | 'all' | number[];
/** What is different from what was issued: single sheets (from 0) while the line is still cut at the same places, else the set as a whole. */
export function changedSince(was: Codes, now: Codes): Changed {
  if (was.cuts !== now.cuts || was.sheets.length !== now.sheets.length) return 'all';
  const out = now.sheets.flatMap((c, i) => (c === was.sheets[i] ? [] : [i]));
  return !out.length ? false : out.length === now.sheets.length ? 'all' : out;
}
export const isChanged = (c: Changed, i: number) => c === 'all' || (c !== false && c.includes(i));
/** "2026-01-31, Rev 2", also where the revision was typed as "Rev 2". */
export const issueText = (q: Pick<Issued, 'date' | 'rev'>) => { const rev = q.rev.trim(); return `${q.date}, ${!rev ? 'no revision' : /^rev/i.test(rev) ? rev : `Rev ${rev}`}`; };
