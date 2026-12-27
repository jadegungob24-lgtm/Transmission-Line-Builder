import { Content, PaperId, PAPERS, SheetInfo } from '../../core/sheetInfo';
import { cutLine, MAX_SHEETS, SheetSet, stretchOf, totalOf } from '../../core/sheetSets';
import type { NotedProfile } from '../../network/lineNotes';
import { heightRange, PlacedCrossing } from '../profile/draw';
import { DEEP } from '../profile/notes';
import { bandRows, zoneRuns } from '../profile/zones';

// How a line is cut into sheets: the stretch and heights each one shows, at one scale for
// the whole set, and where everything stands on the paper. All paper sizes are in millimetres.

/** Text height on the drawing. */
export const U = 1.9;
/** Rows of land use shown at most. */
export const ZONE_LANES = 3;
/** The profile, and the map strip right under it, on A3. */
const DRAW = { left: 12.6, right: 297, top: 54.8, bottom: 161.8, mapTop: 162, mapBottom: 239.6 };
/** Share of the extra height of larger paper that goes to the profile; the map strip gets the rest. */
const TO_PROFILE = 0.65;
/** Top of the profile without the structure data above it. */
const BARE_TOP = 12;
/** Stretch shown by an A3 sheet at the automatic scale (m); other widths show more or less at the same scale. */
const AUTO = 940;

/** Where the parts of a sheet stand. Larger paper gives the drawing more room; everything else keeps its size. */
export interface Page {
  id: PaperId;
  w: number;
  h: number;
  draw: typeof DRAW;
  /** The tables, legend and key plan on the right; null when none of them is shown. */
  panel: { x: number; w: number; top: number; bottom: number } | null;
  /** Top left corner of the title block. */
  title: { x: number; y: number };
  shows: (c: Content) => boolean;
}
export function pageOf(info: Pick<SheetInfo, 'paper' | 'hide'>, keyPlan = false): Page {
  const id = info.paper ?? 'A3';
  const { w, h } = PAPERS[id];
  const [dw, dh] = [w - PAPERS.A3.w, h - PAPERS.A3.h];
  const shows = (c: Content) => !info.hide?.includes(c);
  const panel = keyPlan || (['conductor', 'spotting', 'clearances', 'sag', 'legend'] as const).some(shows);
  const mapBottom = DRAW.mapBottom + dh;
  return {
    id, w, h, shows,
    draw: {
      left: DRAW.left, right: panel ? DRAW.right + dw : w - 16.5, top: shows('blocks') ? DRAW.top : BARE_TOP,
      bottom: shows('map') ? DRAW.bottom + dh * TO_PROFILE : mapBottom, mapTop: DRAW.mapTop + dh * TO_PROFILE, mapBottom,
    },
    panel: panel ? { x: 309.5 + dw, w: 102.5, top: 8.5, bottom: 263 + dh } : null,
    title: { x: 6 + dw, y: 267.5 + dh },
  };
}
const V_SCALES = [100, 150, 200, 250, 300, 400, 500, 600, 750, 800, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 50000];

/** The edge where a sheet goes on: the neighbour's number, and the station where one takes over from the other. */
export interface Match { no: number; x: number }
export interface SheetPart {
  x0: number; x1: number; z0: number; z1: number;
  /** The number written on it. */
  no: number;
  /** Right edge of the drawing: the last sheet of a set with an end of its own can be narrower. */
  right: number;
  before?: Match;
  after?: Match;
}
export interface SheetPlan {
  sheets: SheetPart[];
  /** Number of sheets written on each. */
  of: number;
  page: Page;
  set?: SheetSet;
  /** Labels are kept inside the drawing. Sheets on A3 at the usual cuts stay as they always were. */
  keepIn: boolean;
  /** Why the set could not be used as it is. */
  problem?: string;
  scaleH: number;
  scaleV: number;
  /** The chosen vertical scale is too large for the drawing, so its top is cut off. */
  tooTall: boolean;
}

/** The stretches on the sheets, all of them: a set may ask for more than are drawn. */
function cutsOf(profile: Pick<NotedProfile, 'stations' | 'length'>, info: Pick<SheetInfo, 'scaleH' | 'paper' | 'hide'>, set: SheetSet | undefined, most?: number) {
  const { draw } = pageOf(info, set?.keyPlan);
  const paper = draw.right - draw.left;
  // larger than 1:200 a sheet would show less than one span
  const width = set?.length ?? (info.scaleH ? (paper / 1000) * Math.max(200, info.scaleH) : AUTO * (paper / (DRAW.right - DRAW.left)));
  const { problem, ...own } = set ? stretchOf(set, profile.stations, profile.length) : {} as ReturnType<typeof stretchOf>;
  return { width, problem, cuts: cutLine(profile.length, width, set, own, most) };
}
/** How many sheets a set makes, without working out what is on them. */
export const countSheets = (profile: Pick<NotedProfile, 'stations' | 'length'>, info: Pick<SheetInfo, 'scaleH' | 'paper' | 'hide'>, set?: SheetSet) => cutsOf(profile, info, set).cuts.length;
/** The most two sheets of a set can have in common (m). */
export const mostOverlap = (profile: Pick<NotedProfile, 'stations' | 'length'>, info: Pick<SheetInfo, 'scaleH' | 'paper' | 'hide'>, set?: SheetSet) => cutsOf(profile, info, set, 1).width / 2;
export const manySheets = (n: number) => `This makes ${n.toLocaleString('en-US')} sheets. A sheet set can have ${MAX_SHEETS.toLocaleString('en-US')} at most.`;

/** `set` = the saved set of this line, if it has one (see `setOf`). */
export function planSheets(profile: NotedProfile, crossings: PlacedCrossing[], info: Pick<SheetInfo, 'scaleH' | 'scaleV' | 'paper' | 'hide'>, set?: SheetSet): SheetPlan {
  const page = pageOf(info, set?.keyPlan);
  const WIDTH = (page.draw.right - page.draw.left) / 1000; // metres of paper
  const HEIGHT = (page.draw.bottom - page.draw.top) / 1000;
  const all = cutsOf(profile, info, set, set ? MAX_SHEETS + 1 : undefined);
  const { width } = all;
  const cuts = set ? all.cuts.slice(0, MAX_SHEETS) : all.cuts;
  const problem = cuts.length < all.cuts.length ? `${manySheets(countSheets(profile, info, set))} Only the first are drawn. Use a longer length or a smaller scale.` : all.problem;

  const parts = cuts.map(([a, b]) => {
    const [lo, hi] = heightRange(profile, a, b, crossings, profile.notes?.placed);
    // an underground part is drawn below the ground of its end structure
    const ends = (profile.notes?.ends ?? []).map((e) => profile.stations[e.end === 'end' ? profile.stations.length - 1 : 0]).filter((s) => s.x >= a && s.x <= b);
    return { x0: a, x1: b, lo, hi, deep: Math.min(...ends.map((s) => s.ground)) };
  });
  // the land use band needs room of its own below the ground: more metres at a smaller scale
  const band = (bandRows(zoneRuns(profile, ZONE_LANES)) * U) / 1000;
  const foot = (s: { lo: number; deep: number }, v: number) => Math.floor(Math.min(s.lo - Math.max(2, band * v), s.deep - (band + (DEEP * U) / 1000) * v) / 10) * 10;
  const riseAt = (v: number) => Math.max(...parts.map((s) => s.hi - foot(s, v)));
  // free space above: 3 m, and never less than the structure names need on paper
  const scaleV = info.scaleV || (V_SCALES.find((v) => riseAt(v) + Math.max(3, v * 0.004) <= HEIGHT * v) ?? Math.ceil(riseAt(0) / HEIGHT / 10000 + 1) * 10000);
  const no = (i: number) => (set?.first ?? 1) + i;
  /** Sheets i and i + 1 meet in the middle of what both show. */
  const meet = (i: number) => (cuts[i][1] + cuts[i + 1][0]) / 2;
  return {
    sheets: parts.map((s, i) => {
      const z0 = foot(s, scaleV);
      const part = s.x1 - s.x0 < width - 1e-6 ? (s.x1 - s.x0) / width : 1;
      return {
        x0: s.x0, x1: s.x1, z0, z1: z0 + HEIGHT * scaleV, no: no(i), right: part < 1 ? page.draw.left + (page.draw.right - page.draw.left) * part : page.draw.right,
        ...(set?.match && i > 0 ? { before: { no: no(i - 1), x: meet(i - 1) } } : {}), ...(set?.match && i < cuts.length - 1 ? { after: { no: no(i + 1), x: meet(i) } } : {}),
      };
    }),
    keepIn: page.id !== 'A3' || (!!set && [set.start, set.end, set.length, set.overlap].some((v) => v != null)),
    of: totalOf(set, cuts.length),
    page,
    ...(set ? { set } : {}),
    ...(problem ? { problem } : {}),
    scaleH: Math.round(width / WIDTH),
    scaleV,
    tooTall: riseAt(scaleV) > HEIGHT * scaleV,
  };
}
