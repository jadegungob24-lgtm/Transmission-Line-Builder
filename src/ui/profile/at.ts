import { Condition, conditionSet } from '../../core/lineDesign';
import type { Span } from '../../core/types';
import type { Profile, ProfilePoint, ProfileSpan } from '../../network/profile';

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
  return { span, t, pt: { known: (f === 1 || a.known) && (f === 0 || b.known), x: mix(a.x, b.x), ground: mix(a.ground, b.ground), cond: mix(a.cond, b.cond), clear: mix(a.clear, b.clear), need: Math.max(a.need, b.need), surveyed: a.surveyed && b.surveyed } };
}

/** A station typed as "1+234.5" or as plain metres; NaN if it is neither. */
export function readStation(s: string): number {
  const t = s.trim();
  const m = /^(\d+)\s*\+\s*(\d{1,3}(?:\.\d*)?)$/.exec(t);
  if (m) return Number(m[1]) * 1000 + Number(m[2]);
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}

/** How many spans have a value for these conditions; hot is drawn as everyday where it has none. */
export type HotValues = 'all' | 'some' | 'none';
export function hotValues(p: Profile, spans: Record<string, Span>): HotValues {
  const n = p.spans.filter((s) => spans[s.id]?.hotC != null || conditionSet(s.voltage, 'hot')).length;
  return n === 0 ? 'none' : n === p.spans.length ? 'all' : 'some';
}

export function conditionTitle(at: Condition, hot: HotValues): string {
  if (at === 'everyday') return 'Usual sag. Ground clearance is still judged hot.';
  if (at === 'cold') return 'Least sag, at the lowest temperature. Ground clearance is still judged hot.';
  const missing = { all: '', some: ' Spans without a hot value use the everyday value.', none: ' No hot value is set, so the everyday value is used.' }[hot];
  return `Most sag, at the highest temperature. Ground clearance is judged here.${missing}`;
}

/** Where the ground between two stations comes from. */
export function groundSource(p: Profile, x0: number, x1: number): 'terrain' | 'survey' | 'part' {
  // the footings themselves say nothing about the ground between them
  const pts = p.spans.flatMap((s) => s.pts.slice(1, -1)).filter((q) => q.x >= x0 && q.x <= x1);
  const n = pts.filter((q) => q.surveyed).length;
  return n === 0 ? 'terrain' : n === pts.length ? 'survey' : 'part';
}
