import type { VoltageId } from '../catalog/voltages';
import { LibraryWire, readLibrary, WIRE_LIMITS } from './criteria';
import type { LineDesign } from './lineDesign';
import type { WireData } from './sagTension';

// Working with wire data: comparing it, taking wires over from the sag calculation, and the
// wire list file. Nothing here invents a value: every number was typed or read from a file.

export type WireNumber = keyof Omit<WireData, 'name'>;
export const WIRE_NUMBERS = Object.keys(WIRE_LIMITS) as WireNumber[];
/** As many as a saved project keeps (see readLibrary). */
export const MAX_WIRES = 60;
export const MAX_WIRE_NAME = 40;

/** Half of the last digit a number is written with; for a whole number, half of one. */
function halfDigit(n: number): number {
  const [digits, exp] = n.toExponential().split('e');
  const decimals = (digits.split('.')[1]?.length ?? 0) - Number(exp);
  return 0.5 * 10 ** -Math.max(0, decimals);
}
/** Whether two numbers can be the same one, with the last digit of one of them rounded: 1.628 and 1.63. */
function closeTo(a: number, b: number): boolean {
  if (a === b) return true;
  const by = Math.abs(a - b);
  // a short number says little about its last digit: 1 and 1.4 kg/m are not the same wire
  return by <= Math.max(halfDigit(a), halfDigit(b)) * (1 + 1e-9) && by <= 0.005 * Math.max(Math.abs(a), Math.abs(b));
}
/** The numbers in which two wires differ. One that either does not have is not counted. */
export const differentNumbers = (a: Partial<WireData>, b: Partial<WireData>): WireNumber[] =>
  WIRE_NUMBERS.filter((k) => a[k] != null && b[k] != null && !closeTo(a[k]!, b[k]!));
const complete = (w: Partial<WireData>) => WIRE_NUMBERS.every((k) => w[k] != null);
/** The same wire data, whatever it is called; differences from rounding the last digit do not count. */
export const sameWire = (a: Partial<WireData>, b: Partial<WireData>): boolean => complete(a) && complete(b) && !differentNumbers(a, b).length;
const exactly = (a: Partial<WireData>, b: Partial<WireData>) => complete(a) && WIRE_NUMBERS.every((k) => a[k] === b[k]);

/** How names are compared: "Wire A" and " wire a" are one name. */
export const nameKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

let lastId = 0;
export const newWireId = () => `w${Date.now().toString(36)}${(++lastId).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A wire in the table, whose numbers may not all be filled in yet. */
export type WireRow = Partial<WireData> & Pick<LibraryWire, 'kind'> & { name: string };
export type NewWire = Omit<LibraryWire, 'id'>;
export interface Added {
  wires: LibraryWire[];
  /** New names of those whose name was taken by other data. */
  renamed: { from: string; to: string }[];
  /** How many were there already, and how many did not fit. */
  same: number;
  full: number;
}

/**
 * The wires of `add` that are not in the list yet. One whose name is taken by a wire of the same
 * kind with other data gets a new name, so neither is lost. `same` says when two are one wire.
 */
export function addWires(have: readonly WireRow[], add: readonly NewWire[], same: (a: Partial<WireData>, b: Partial<WireData>) => boolean = exactly): Added {
  const out: Added = { wires: [], renamed: [], same: 0, full: 0 };
  const all: WireRow[] = [...have];
  for (const w of add) {
    const kind = all.filter((q) => q.kind === w.kind);
    const key = nameKey(w.name);
    if (kind.some((q) => same(q, w) && (!key || !nameKey(q.name) || nameKey(q.name) === key))) { out.same++; continue; }
    if (all.length >= MAX_WIRES) { out.full++; continue; }
    const taken = new Set(kind.map((q) => nameKey(q.name)));
    let name = w.name.trim();
    for (let n = 2; key && taken.has(nameKey(name)); n++) name = `${w.name.trim().slice(0, MAX_WIRE_NAME - ` (${n})`.length).trimEnd()} (${n})`;
    if (name !== w.name.trim()) out.renamed.push({ from: w.name.trim(), to: name });
    const one: LibraryWire = { ...w, name, id: newWireId() };
    out.wires.push(one);
    all.push(one);
  }
  return out;
}

/** The wires of the sag calculations; one without a name has an empty one. */
export function sagWires(d: Pick<LineDesign, 'sag'>): NewWire[] {
  return (Object.keys(d.sag) as VoltageId[]).flatMap((v) => (['cond', 'gw'] as const).flatMap((kind): NewWire[] => {
    const w = d.sag[v]?.[kind];
    if (!w) return [];
    return [{ kind, name: w.name?.trim() ?? '', ...(Object.fromEntries(WIRE_NUMBERS.map((k) => [k, w[k]])) as Record<WireNumber, number>) }];
  }));
}

// ------------------------------------------------------------------ the wire list file

const FILE_TYPE = 'tlb-wire-list';
const FILE_VERSION = 1;

export const wireFile = (library: readonly LibraryWire[]): string =>
  JSON.stringify({ type: FILE_TYPE, version: FILE_VERSION, wires: library.map(({ id: _id, ...w }) => w) }, null, 2);

/** The wires in a wire list file, and how many entries could not be read. */
export function readWireFile(text: string): { wires: NewWire[]; left: number } | { error: string } {
  let d: any;
  try { d = JSON.parse(text); } catch { d = null; }
  if (!d || d.type !== FILE_TYPE || !Array.isArray(d.wires)) return { error: 'This is not a wire list file.' };
  if (d.version !== FILE_VERSION) return { error: 'This wire list was made with another version of the app.' };
  // a kind that is not known must not turn into a conductor by itself
  const listed = d.wires.flatMap((w: any, i: number) => (w && typeof w === 'object' && (w.kind === 'cond' || w.kind === 'gw') ? [{ ...w, id: `f${i}` }] : []));
  const wires = (readLibrary(listed) ?? []).map(({ id: _id, ...w }) => w);
  return wires.length ? { wires, left: d.wires.length - wires.length } : { error: 'No wire in this file could be read.' };
}
