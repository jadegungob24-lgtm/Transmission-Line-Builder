import type { VoltageId } from '../catalog/voltages';
import { WireConstants } from '../core/lineDesign';
import { rulingSpan, sagConstants, SagDesign } from '../core/sagTension';
import type { Span } from '../core/types';
import type { Profile } from './profile';

// A line divided at its strain structures. The wire is held there, so between two of
// them it finds one tension of its own, that of the section's ruling span.

export interface Section {
  from: string;
  to: string;
  spans: string[];
  /** Ruling span (m). */
  ruling: number;
}

/** The sections of one voltage. They also end where the line does, or changes voltage. */
export function lineSections(p: Profile, v: VoltageId): Section[] {
  const out: Section[] = [];
  let first = 0;
  p.spans.forEach((sp, i) => {
    if (sp.voltage !== v) return;
    if (!i || p.stations[i].strain || p.spans[i - 1].voltage !== v) first = i;
    const next = p.spans[i + 1];
    if (next && next.voltage === v && !p.stations[i + 1].strain) return;
    const run = p.spans.slice(first, i + 1);
    out.push({ from: p.stations[first].tag, to: p.stations[i + 1].tag, spans: run.map((s) => s.id), ruling: rulingSpan(run.map((s) => s.length)) });
  });
  return out;
}

/** The constants for a ruling span; null when impossible, or outside what a project can hold (50 to 20000 m). */
export function usableConstants(d: SagDesign, S = d.span): WireConstants | null {
  const c = sagConstants(d, S);
  return c && Object.values(c).every((n) => n >= 50 && n <= 20000) ? c : null;
}

const COND = ['C', 'hotC', 'coldC', 'windC'] as const;
const GW = ['gwC', 'hotGwC', 'coldGwC', 'windGwC'] as const;
/** Whether a span has constants of its own among those a sag design sets. */
export const hasOwn = (sp: Span | undefined, withGw: boolean) => !!sp && [...COND, ...(withGw ? GW : [])].some((k) => sp[k] != null);
