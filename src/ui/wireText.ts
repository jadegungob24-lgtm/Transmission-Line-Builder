import { VoltageId, VOLTAGES } from '../catalog/voltages';
import { CONDITION_LABEL, LoadCase, WIRE_KEYS, WireConstants, WireDesign } from '../core/lineDesign';
import { COLD_NEEDS_CONDUCTOR, constantWarnings } from './constantWarnings';
import { readNum } from './readNum';

// The sag constants of one voltage as text: typed in the Design criteria, worked out in the Line settings.

export type WireText = Record<keyof WireConstants, string>;
export const CONDITIONS: LoadCase[] = ['everyday', 'hot', 'cold', 'wind'];
export const LOAD_LABEL: Record<LoadCase, string> = { ...CONDITION_LABEL, wind: 'With wind' };
/** The constants of each wire, in the order of CONDITIONS. */
export const WIRE_ROWS: { label: string; keys: (keyof WireConstants)[] }[] = [
  { label: 'Conductor', keys: ['C', 'hotC', 'coldC', 'windC'] },
  { label: 'OPGW', keys: ['gwC', 'hotGwC', 'coldGwC', 'windGwC'] },
];
export const CONSTANT_ERROR = 'Enter 50 to 20000 m';
export const readConstant = (s: string) => readNum(s, 50, 20000);
export const wireText = (w: WireDesign | undefined) => Object.fromEntries(WIRE_KEYS.map((k) => [k, String(w?.[k] ?? '')])) as WireText;

/** The value used for each constant while it is empty; text where none is used. */
export function wireHints(v: VoltageId, t: WireText): WireText {
  const show = (n: number) => String(+n.toFixed(2));
  const usual = VOLTAGES[v].catenaryC;
  return {
    C: show(usual), gwC: show(usual * 1.2), hotC: show(readConstant(t.C) ?? usual), hotGwC: show(readConstant(t.gwC) ?? usual * 1.2),
    coldC: 'Not set', coldGwC: 'Not set', windC: 'Not set', windGwC: 'Not set',
  };
}

export function wireWarnings(v: VoltageId, t: WireText): string[] {
  const num = (k: keyof WireConstants) => readConstant(t[k]) ?? undefined;
  return [
    ...constantWarnings('Conductor', num('C') ?? VOLTAGES[v].catenaryC, num('hotC'), num('coldC'), num('windC')),
    ...constantWarnings('OPGW', num('gwC') ?? VOLTAGES[v].catenaryC * 1.2, num('hotGwC'), num('coldGwC'), num('windGwC')),
    ...(num('coldGwC') && !t.coldC.trim() ? [COLD_NEEDS_CONDUCTOR] : []),
  ];
}

/** Put what was typed into the constants of a voltage. What cannot be read is reported and left as it was. */
export function readWire(now: WireDesign | undefined, t: WireText, wrong: (k: keyof WireConstants) => void): { wire: WireDesign; changed: boolean } {
  const was = wireText(now);
  const wire: WireDesign = { ...now };
  let changed = false;
  for (const k of WIRE_KEYS) {
    if (t[k].trim() === was[k]) continue;
    changed = true;
    const n = readConstant(t[k]);
    if (n === null) wrong(k);
    else if (n === undefined) delete wire[k];
    else wire[k] = n;
  }
  return { wire, changed };
}
