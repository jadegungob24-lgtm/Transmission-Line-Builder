import { LL, trueOffset } from './geo';
import { surveyedElev } from './terrain';
import type { Structure } from './types';

// Surveyed ground levels along the lines. Near the centreline they replace the terrain
// model; where the survey has a long gap the terrain is used, shifted to meet the
// surveyed levels at both ends of the gap.

/** One surveyed level: longitude, latitude, elevation (m). Kept short because a project can hold thousands. */
export type GroundPt = [lng: number, lat: number, z: number];

/** Points this far off the centreline or less count as ground under the line (m). */
export const GROUND_OFFSET_M = 10;
/** Surveyed levels further apart than this are not joined by a straight line (m), unless the project says otherwise. */
export const DEFAULT_SURVEY_GAP = 60;
export const MAX_GROUND_PTS = 20000;

export function readGround(d: any): GroundPt[] {
  if (!Array.isArray(d)) return [];
  return d.filter((p) => Array.isArray(p) && p.length >= 3 && [p[0], p[1], p[2]].every((v) => typeof v === 'number' && isFinite(v)))
    .slice(0, MAX_GROUND_PTS).map((p) => [p[0], p[1], p[2]]);
}

let active: GroundPt[] = [];
let near = new Map<string, { t: number; z: number }[]>();
/** The current project's points (kept in step by the store). */
export function setActiveGround(g: GroundPt[]) {
  if (g === active) return;
  active = g;
  near = new Map();
}

/** Surveyed levels on the span from A to B, in order: position 0–1 along it and elevation. */
export function surveyOnSpan(A: LL, B: LL): { t: number; z: number }[] {
  if (!active.length) return [];
  const key = `${A.lng},${A.lat}|${B.lng},${B.lat}`;
  const had = near.get(key);
  if (had) return had;
  const pad = 0.0003;
  const w = Math.min(A.lng, B.lng) - pad, e = Math.max(A.lng, B.lng) + pad;
  const s = Math.min(A.lat, B.lat) - pad, n = Math.max(A.lat, B.lat) + pad;
  const [bx, by] = trueOffset(A, B);
  const len = Math.hypot(bx, by) || 1;
  const out: { t: number; z: number }[] = [];
  for (const [lng, lat, z] of active) {
    if (lng < w || lng > e || lat < s || lat > n) continue;
    const [px, py] = trueOffset(A, { lng, lat });
    const t = (px * bx + py * by) / (len * len);
    if (t * len < 0.5 || (1 - t) * len < 0.5 || Math.abs(px * by - py * bx) / len > GROUND_OFFSET_M) continue;
    out.push({ t, z });
  }
  out.sort((a, b) => a.t - b.t);
  // points at the same station (off to either side): the higher ground governs
  const kept: typeof out = [];
  for (const p of out) {
    const last = kept[kept.length - 1];
    if (last && (p.t - last.t) * len < 0.5) { if (p.z > last.z) last.z = p.z; } else kept.push(p);
  }
  if (near.size > 5000) near = new Map();
  near.set(key, kept);
  return kept;
}

/**
 * The ground along a span: `dem` gives the terrain model at a position (null = not loaded).
 * `surveyed` is true where the level comes from the survey rather than the terrain model.
 */
export function groundOnSpan(A: Structure, B: Structure, length: number, gap: number, dem: (t: number) => number | null): (t: number) => { z: number; surveyed: boolean; known: boolean } {
  const inner = surveyOnSpan(A, B);
  const end = (st: Structure, t: number) => ({ t, z: st.elev, real: surveyedElev(st) != null });
  const pts = [end(A, 0), ...inner.map((p) => ({ ...p, real: true })), end(B, 1)];
  const shift = pts.map((p) => { const d = p.real ? dem(p.t) : null; return d == null ? 0 : p.z - d; });
  return (t) => {
    let i = 0;
    while (i < pts.length - 2 && t > pts[i + 1].t) i++;
    const a = pts[i];
    const b = pts[i + 1];
    const f = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t || 1)));
    const straight = a.z + (b.z - a.z) * f;
    if (a.real && t === a.t) return { z: a.z, surveyed: true, known: true };
    if (b.real && t === b.t) return { z: b.z, surveyed: true, known: true };
    if (inner.length && a.real && b.real && (b.t - a.t) * length <= gap) return { z: straight, surveyed: true, known: true };
    const d = dem(t);
    if (d == null) return { z: straight, surveyed: false, known: false }; // no terrain loaded: a straight line
    return { z: d + shift[i] + (shift[i + 1] - shift[i]) * f, surveyed: false, known: true };
  };
}
