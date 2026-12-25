import type { Profile, ProfilePoint, ProfileSpan } from './profile';

// How much of the ground under a line comes from the survey, by length. Between two points of the
// profile the ground is drawn as a straight line, so a stretch is surveyed when both of its ends are.
// A footing with a surveyed elevation counts as such an end, but says nothing by itself about the
// ground beyond the next point; nor does a single surveyed level between terrain ones.

export interface GroundRun {
  surveyed: boolean;
  /** Where it starts and ends along the line (m). */
  x0: number;
  x1: number;
  pts: Pick<ProfilePoint, 'x' | 'ground'>[];
}
export interface Coverage {
  /** Share of the length that is surveyed, 0 to 100 (%). */
  pct: number;
  /** Surveyed length and whole length (m). */
  surveyed: number;
  length: number;
}

/** The ground of these spans, which follow each other, in stretches of one source. */
export function groundRuns(spans: Pick<ProfileSpan, 'pts'>[]): GroundRun[] {
  const out: GroundRun[] = [];
  for (const { pts } of spans) {
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      if (b.x <= a.x) continue;
      const surveyed = a.surveyed && b.surveyed;
      const run = out[out.length - 1];
      if (run && run.surveyed === surveyed && Math.abs(run.x1 - a.x) < 1e-6) { run.pts.push(b); run.x1 = b.x; } else out.push({ surveyed, x0: a.x, x1: b.x, pts: [a, b] });
    }
  }
  return out;
}

/** What is surveyed of these stretches, or of the part of them between two stations. */
export function coverageOf(runs: GroundRun[], x0 = -Infinity, x1 = Infinity): Coverage {
  let length = 0;
  let surveyed = 0;
  for (const r of runs) {
    const d = Math.min(r.x1, x1) - Math.max(r.x0, x0);
    if (d <= 0) continue;
    length += d;
    if (r.surveyed) surveyed += d;
  }
  return { pct: length ? (surveyed / length) * 100 : 0, surveyed, length };
}

export const spanCoverage = (s: Pick<ProfileSpan, 'pts'>): Coverage => coverageOf(groundRuns([s]));

export interface SurveyCoverage extends Coverage { runs: GroundRun[]; spans: Map<string, Coverage> }
export function surveyCoverage(p: Pick<Profile, 'spans'>): SurveyCoverage {
  const runs = groundRuns(p.spans);
  return { ...coverageOf(runs), runs, spans: new Map(p.spans.map((s) => [s.id, spanCoverage(s)])) };
}

/** "40%". Rounding never turns a small part into none, or most into all. */
export function pctText({ pct }: Pick<Coverage, 'pct'>): string {
  if (pct > 0 && pct < 1) return 'under 1%';
  if (pct > 99 && pct < 100 - 1e-9) return 'over 99%';
  return `${Math.round(pct)}%`;
}
