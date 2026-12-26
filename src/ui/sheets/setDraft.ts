import { LENGTH_RANGE, MAX_OVERLAP, MAX_SHEET_NO, MAX_STATION, MIN_STRETCH, SheetSet, stretchOf } from '../../core/sheetSets';
import { chainage } from '../../network/profile';
import { readStation } from '../profile/at';

// The form of a sheet set: what was typed, and the set it makes or what is wrong with it.

export const NUMBERS = ['start', 'end', 'length', 'overlap', 'first', 'total'] as const;
export type NumberKey = (typeof NUMBERS)[number];
export interface SetDraft extends Record<NumberKey, string> { number: string; match: boolean; keyPlan: boolean; printMark: boolean; keepIssued: boolean }
export interface OnLine { at: string; ends?: [string, string]; stations: { id: string; x: number }[]; length: number }

/** The stations of a set as they are counted now. */
function stretchNow(set: SheetSet | undefined, line: OnLine): Pick<SheetSet, 'start' | 'end'> {
  if (!set) return {};
  const s = stretchOf(set, line.stations, line.length);
  // stations that can not be found any more have to be entered again
  return s.problem ? {} : s;
}

export function draftOf(set: SheetSet | undefined, line: OnLine): SetDraft {
  const now = stretchNow(set, line);
  const text = (v: number | undefined) => (v == null ? '' : String(+v.toFixed(2)));
  return {
    start: text(now.start), end: text(now.end), length: text(set?.length), overlap: text(set?.overlap), first: text(set?.first), total: text(set?.total),
    number: set?.number ?? '', match: !!set?.match, keyPlan: !!set?.keyPlan, printMark: !!set?.printMark, keepIssued: !!set?.issued,
  };
}

export type Errors = Partial<Record<NumberKey, string>>;
export function readDraft(d: SetDraft, was: SheetSet | undefined, line: OnLine): { set: SheetSet; errors: Errors } {
  const errors: Errors = {};
  const out: Partial<Record<NumberKey, number>> = {};
  // a field shows two decimals: one that was not touched keeps the value it stands for
  const first = draftOf(was, line);
  const same = (k: NumberKey) => !!was && d[k] === first[k];
  const now = { ...was, start: undefined, end: undefined, ...stretchNow(was, line) };
  const placed = same('start') && same('end');
  for (const k of NUMBERS) {
    const station = k === 'start' || k === 'end';
    if (station ? placed : same(k)) { if (now[k] != null) out[k] = now[k]; continue; }
    if (!d[k].trim()) continue;
    if (station && same(k) && now[k]! <= line.length) { out[k] = now[k]; continue; }
    const v = station ? readStation(d[k]) : /^\d+(\.\d+)?$/.test(d[k].trim()) ? Number(d[k]) : NaN;
    if (!isFinite(v)) errors[k] = station ? 'Enter a station, like 1+250 or 1250.' : 'Enter a number.';
    else if (station && v > Math.min(MAX_STATION, line.length + 0.01)) errors[k] = `The line ends at station ${chainage(line.length, 2)}.`;
    else if (k === 'length' && (v < LENGTH_RANGE[0] || v > LENGTH_RANGE[1])) errors[k] = `Enter ${LENGTH_RANGE[0]} to ${LENGTH_RANGE[1].toLocaleString('en-US')} m.`;
    else if (k === 'overlap' && v > MAX_OVERLAP) errors[k] = `Enter at most ${MAX_OVERLAP.toLocaleString('en-US')} m.`;
    else if ((k === 'first' || k === 'total') && (!Number.isInteger(v) || v < 1 || v > MAX_SHEET_NO)) errors[k] = `Enter a whole number from 1 to ${MAX_SHEET_NO.toLocaleString('en-US')}.`;
    else out[k] = station ? Math.min(v, line.length) : v;
  }
  if (!placed && out.start === line.length) errors.start = 'The start has to be before the end of the line.';
  if (!placed && out.start != null && out.end != null && out.end <= out.start) errors.end = 'The end has to be after the start.';
  if (!placed && !errors.start && !errors.end) {
    const least = Math.min(MIN_STRETCH, line.length);
    const left = (out.end ?? line.length) - (out.start ?? 0);
    if (left < least) errors[out.start != null && !same('start') ? 'start' : 'end'] = `At least ${MIN_STRETCH} m has to be left between the start and the end.`;
  }
  if (out.end === 0) errors.end = 'The end has to be after the beginning of the line.';
  // stations nobody touched stay counted from the structure they were counted from
  const keep = placed && was && (now.start != null || now.end != null);
  const [from, to, start, end] = keep ? [was.from, was.to, was.start, was.end] : [line.stations[0].id, line.stations[line.stations.length - 1].id, out.start, out.end];
  const set: SheetSet = {
    line: line.at, ...(from ? { from } : {}), ...(to ? { to } : {}), ...(line.ends ? { ends: line.ends } : {}), ...(start != null ? { start } : {}), ...(end != null ? { end } : {}),
    ...(out.length != null ? { length: out.length } : {}), ...(out.overlap != null ? { overlap: out.overlap } : {}), ...(out.first != null ? { first: out.first } : {}), ...(out.total != null ? { total: out.total } : {}),
    ...(d.number.trim() ? { number: d.number.trim() } : {}), ...(d.match ? { match: true as const } : {}), ...(d.keyPlan ? { keyPlan: true as const } : {}),
    ...(d.printMark ? { printMark: true as const } : {}), ...(was?.issued && d.keepIssued ? { issued: was.issued } : {}),
  };
  return { set, errors };
}
