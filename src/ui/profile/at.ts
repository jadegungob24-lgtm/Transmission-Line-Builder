import { Condition, hotKnown, LineDesign } from '../../core/lineDesign';
import type { Span } from '../../core/types';
import type { Profile, ProfilePoint, ProfileSpan } from '../../network/profile';
import { coverageOf, groundRuns, pctText } from '../../network/surveyed';
import type { Mark } from '../mark';

// Reading a profile at a station, and what its conditions stand for.

/** The profile at any chainage, read between the samples so it moves smoothly. */
export function pointAt(profile: Profile, x: number): { span: ProfileSpan; pt: ProfilePoint; t: number } {
  const span = profile.spans.find((s) => x <= s.x0 + s.length) ?? profile.spans[profile.spans.length - 1];
  const t = Math.max(0, Math.min(1, (x - span.x0) / (span.length || 1)));
  const at = span.x0 + t * span.length;
  const i = Math.max(0, Math.min(span.pts.length - 2, span.pts.findIndex((q) => q.x > at) - 1));
  const last = at >= span.pts[span.pts.length - 1].x;
  const a = span.pts[last ? span.pts.length - 2 : i];
  const b = span.pts[last ? span.pts.length - 1 : i + 1];
  const f = Math.max(0, Math.min(1, (at - a.x) / (b.x - a.x || 1)));
  const mix = (p: number, q: number) => p + (q - p) * f;
  return { span, t, pt: { known: (f === 1 || a.known) && (f === 0 || b.known), x: mix(a.x, b.x), ground: mix(a.ground, b.ground), cond: mix(a.cond, b.cond), clear: mix(a.clear, b.clear), need: Math.max(a.need, b.need), surveyed: (f === 1 || a.surveyed) && (f === 0 || b.surveyed) } };
}

/** A station typed as "1+234.5" or as plain metres; NaN if it is neither. */
export function readStation(s: string): number {
  const t = s.trim();
  const m = /^(\d+)\s*\+\s*(\d{1,3}(?:\.\d*)?)$/.exec(t);
  if (m) return Number(m[1]) * 1000 + Number(m[2]);
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}

/** How many spans have a true hot value; the others are drawn at the everyday sag. `d` = the project's design if left out. */
export type HotValues = 'all' | 'some' | 'none';
export function hotValues(p: Profile, spans: Record<string, Span>, d?: LineDesign): HotValues {
  const n = p.spans.filter((s) => spans[s.id] && hotKnown(spans[s.id], 'cond', d)).length;
  return n === 0 ? 'none' : n === p.spans.length ? 'all' : 'some';
}

export function conditionTitle(at: Condition, hot: HotValues): string {
  const judged = {
    all: 'Ground clearance is still judged hot.',
    some: 'Ground clearance is still judged hot, but some spans have no hot value.',
    none: 'Hot values are missing, so ground clearance is not evaluated hot.',
  }[hot];
  if (at === 'everyday') return `Usual sag. ${judged}`;
  if (at === 'cold') return `Least sag, at the lowest temperature. ${judged}`;
  return `Most sag, at the highest temperature. ${{
    all: 'Ground clearance is judged here.',
    some: 'Hot values are missing for some spans. They are drawn at the everyday sag, and their clearance is not evaluated hot. Add the values in Design criteria.',
    none: 'Hot values are missing, so the wires are drawn at the everyday sag and the clearance is not evaluated hot. Add the values in Design criteria.',
  }[hot]}`;
}

/** Where the ground between two stations comes from, as printed on the sheet that shows them. */
export function groundText(p: Profile, x0: number, x1: number): string {
  const c = coverageOf(groundRuns(p.spans), x0, x1);
  const share = `(${pctText(c)} of the length on this sheet)`;
  if (c.pct >= 100 - 1e-9) return `Ground between structures is surveyed ${share}.`;
  // the footings themselves say nothing about the ground between them
  const some = c.pct > 0 || p.spans.some((s) => s.pts.slice(1, -1).some((q) => q.surveyed && q.x >= x0 && q.x <= x1));
  if (!some) return 'Ground between structures is read from a satellite terrain model, not surveyed (0% surveyed on this sheet).';
  return `Ground between structures is surveyed ${c.pct ? 'in part' : 'at single points only'} ${share}. The rest is read from a satellite terrain model.`;
}

/** The station of a marked place, or null when it is not on this line. A span may run against the profile. */
export function markStation(m: Pick<Mark, 'span' | 't' | 'structure'>, p: Profile, spans: Record<string, Span>): number | null {
  const s = m.span ? p.spans.find((q) => q.id === m.span) : undefined;
  const own = s && spans[s.id];
  if (s && own) {
    const t = Math.max(0, Math.min(1, m.t ?? 0.5));
    return s.x0 + s.length * (own.a === s.from ? t : 1 - t);
  }
  return p.stations.find((q) => q.id === m.structure)?.x ?? null;
}
