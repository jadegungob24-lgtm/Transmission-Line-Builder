import type { LibraryWire } from '../core/criteria';
import { WIRE_LIMITS } from '../core/criteria';
import { MAX_WIRE_NAME, nameKey, newWireId, WIRE_NUMBERS, WireNumber } from '../core/wires';
import { readNum } from './readNum';
import { readExpansion, wireTexts } from './sagDraft';

// What is typed in the table of the wire library, and how it is read.

export type WireTextKey = 'name' | 'source' | 'rev' | 'checkedBy';
export type LibraryDraft = Record<WireNumber | WireTextKey, string> & {
  id: string;
  kind: LibraryWire['kind'];
  /** Who had checked it, when changing a number took that mark away. */
  unchecked?: string;
};
export type LibraryErrors = Partial<Record<WireNumber | WireTextKey, string>>;

export const WIRE_COLUMNS: { key: WireNumber | WireTextKey; label: string; title: string; hint?: string; max?: number }[] = [
  { key: 'area', label: 'Area (mm²)', title: 'Metal section (mm²)' },
  { key: 'dia', label: 'Diameter (mm)', title: 'Overall diameter (mm)' },
  { key: 'weight', label: 'Weight (kg/m)', title: 'Unit weight (kg/m)' },
  { key: 'modulus', label: 'Modulus (kg/mm²)', title: 'Modulus of elasticity (kg/mm²)' },
  { key: 'expansion', label: 'Expansion (per °C)', title: 'Linear expansion (per °C). 1.2e-5 and 12 are read as the same value' },
  { key: 'strength', label: 'Rated strength (kg)', title: 'Rated strength (kg)' },
  { key: 'source', label: 'Data sheet', title: 'Data sheet the numbers come from', max: 120 },
  { key: 'rev', label: 'Revision', title: 'Revision of the data sheet', max: 40 },
  { key: 'checkedBy', label: 'Checked by', title: 'Who checked the numbers against the data sheet', hint: 'Not checked', max: 60 },
];
const isNumber = (k: string): k is WireNumber => (WIRE_NUMBERS as string[]).includes(k);
const readOne = (k: WireNumber, s: string) => (k === 'expansion' ? readExpansion(s) : readNum(s, ...WIRE_LIMITS[k]));

export const wireRow = (w?: LibraryWire): LibraryDraft => ({
  id: w?.id ?? newWireId(), kind: w?.kind ?? 'cond', name: w?.name ?? '', source: w?.source ?? '', rev: w?.rev ?? '', checkedBy: w?.checkedBy ?? '',
  ...wireTexts(w),
});

/** The row with one field changed. The checked mark was for the numbers as they were, so it goes with them. */
export function editRow(r: LibraryDraft, key: WireNumber | WireTextKey, text: string): LibraryDraft {
  const next = { ...r, [key]: text };
  if (key === 'checkedBy' && text.trim()) delete next.unchecked;
  if (!isNumber(key) || !r.checkedBy.trim()) return next;
  const now = readOne(key, text);
  if (now != null && now === readOne(key, r[key])) return next;
  return { ...next, checkedBy: '', unchecked: r.checkedBy.trim() };
}

/** The numbers of a row that can be read. */
export const rowNumbers = (r: LibraryDraft): Partial<Record<WireNumber, number>> =>
  Object.fromEntries(WIRE_NUMBERS.flatMap((k) => { const n = readOne(k, r[k]); return n == null ? [] : [[k, n]]; }));

export const isBlankRow = (r: LibraryDraft) => !r.name.trim() && WIRE_COLUMNS.every((c) => !r[c.key].trim());

/** Check the rows. One left wholly empty is dropped, unless a voltage uses it. */
export function readRows(rows: readonly LibraryDraft[], used: ReadonlySet<string> = new Set()): { library: LibraryWire[]; errors: Record<string, LibraryErrors> } {
  const errors: Record<string, LibraryErrors> = {};
  const kept = rows.filter((r) => used.has(r.id) || !isBlankRow(r));
  const keyOf = (r: LibraryDraft) => `${r.kind} ${nameKey(r.name)}`;
  const names = new Map<string, number>();
  for (const r of kept) names.set(keyOf(r), (names.get(keyOf(r)) ?? 0) + 1);
  const library = kept.map((r): LibraryWire => {
    const err: LibraryErrors = {};
    if (!r.name.trim()) err.name = 'Enter a name';
    else if (r.name.trim().length > MAX_WIRE_NAME) err.name = `Use ${MAX_WIRE_NAME} characters at most`;
    else if (names.get(keyOf(r))! > 1) err.name = `"${r.name.trim()}" is in the table more than once`;
    const n = rowNumbers(r);
    for (const k of WIRE_NUMBERS) {
      if (n[k] != null) continue;
      const [min, max] = WIRE_LIMITS[k];
      err[k] = !r[k].trim() ? 'Enter a value' : k === 'expansion' ? 'Enter 1 to 100 (× 10⁻⁶), or 1e-6 to 1e-4' : `Enter ${min} to ${max}`;
    }
    if (Object.keys(err).length) errors[r.id] = err;
    const more = Object.fromEntries((['source', 'rev', 'checkedBy'] as const).flatMap((k) => (r[k].trim() ? [[k, r[k].trim()]] : [])));
    return { id: r.id, name: r.name.trim(), kind: r.kind, ...(n as Record<WireNumber, number>), ...more };
  });
  return { library, errors };
}
