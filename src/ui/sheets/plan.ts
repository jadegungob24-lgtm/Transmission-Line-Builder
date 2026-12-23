import type { SheetInfo } from '../../core/sheetInfo';
import type { Profile } from '../../network/profile';
import { heightRange, PlacedCrossing } from '../profile/draw';
import { bandRows, zoneRuns } from '../profile/zones';

// How a line is cut into A3 sheets: the stretch and heights each one shows, at one
// scale for the whole set. All paper sizes are in millimetres.

/** Text height on the drawing. */
export const U = 1.9;
/** Rows of land use shown at most. */
export const ZONE_LANES = 3;
/** The profile, and the map strip right under it. */
export const DRAW = { left: 12.6, right: 297, top: 54.8, bottom: 161.8, mapTop: 162, mapBottom: 239.6 };
const WIDTH = (DRAW.right - DRAW.left) / 1000; // metres of paper
const HEIGHT = (DRAW.bottom - DRAW.top) / 1000;
/** Stretch shown by a sheet at the automatic scale (m). */
const AUTO = 940;
const V_SCALES = [100, 150, 200, 250, 300, 400, 500, 600, 750, 800, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 50000];

export interface SheetPart { x0: number; x1: number; z0: number; z1: number }
export interface SheetPlan {
  sheets: SheetPart[];
  scaleH: number;
  scaleV: number;
  /** The chosen vertical scale is too large for the drawing, so its top is cut off. */
  tooTall: boolean;
}

export function planSheets(profile: Profile, crossings: PlacedCrossing[], info: Pick<SheetInfo, 'scaleH' | 'scaleV'>): SheetPlan {
  // larger than 1:200 a sheet would show less than one span
  const width = info.scaleH ? WIDTH * Math.max(200, info.scaleH) : AUTO;
  const step = width < 400 ? 20 : 100;
  const cuts: [number, number][] = [];
  let x0 = width >= 900 ? -100 : width >= 400 ? -50 : -20;
  for (;;) {
    const x1 = x0 + width;
    cuts.push([x0, x1]);
    if (x1 >= profile.length) break;
    const next = Math.floor((x1 - 25) / step) * step;
    x0 = next > x0 ? next : x0 + width / 2;
  }

  const parts = cuts.map(([a, b]) => {
    const [lo, hi] = heightRange(profile, a, b, crossings);
    return { x0: a, x1: b, lo, hi };
  });
  // the land use band needs room of its own below the ground: more metres at a smaller scale
  const band = (bandRows(zoneRuns(profile, ZONE_LANES)) * U) / 1000;
  const foot = (lo: number, v: number) => Math.floor((lo - Math.max(2, band * v)) / 10) * 10;
  const riseAt = (v: number) => Math.max(...parts.map((s) => s.hi - foot(s.lo, v)));
  // free space above: 3 m, and never less than the structure names need on paper
  const scaleV = info.scaleV || (V_SCALES.find((v) => riseAt(v) + Math.max(3, v * 0.004) <= HEIGHT * v) ?? Math.ceil(riseAt(0) / HEIGHT / 10000 + 1) * 10000);
  return {
    sheets: parts.map(({ x0: a, x1: b, lo }) => { const z0 = foot(lo, scaleV); return { x0: a, x1: b, z0, z1: z0 + HEIGHT * scaleV }; }),
    scaleH: Math.round(width / WIDTH),
    scaleV,
    tooTall: riseAt(scaleV) > HEIGHT * scaleV,
  };
}
