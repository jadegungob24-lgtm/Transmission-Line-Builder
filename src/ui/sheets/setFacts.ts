import { DEF_BY_ID, structureHeight } from '../../catalog/structures';
import { CrsId, projectSt } from '../../core/crs';
import type { LineMeta } from '../../core/explorer';
import { lineMeta } from '../../core/explorer';
import type { LL } from '../../core/geo';
import { Crossing, LAND_USES, LineDesign, Zone } from '../../core/lineDesign';
import type { SheetInfo } from '../../core/sheetInfo';
import { buildRowCorridorsGeo } from '../../core/row';
import { Changed, changedSince, codeOf, Codes, drawingNo, Issued, MAX_SHEETS, readIssued, setOf, SheetSet } from '../../core/sheetSets';
import { structureTag } from '../../core/store';
import type { GroundPt } from '../../core/surveyGround';
import { hasElev } from '../../core/terrain';
import type { Span, Structure } from '../../core/types';
import { alongSpan, CrossPoint, findCrossings } from '../../network/crossings';
import { LineNote, NotedProfile, noteTitle, tooClose, withNotes } from '../../network/lineNotes';
import { Line, traceLines } from '../../network/lines';
import { corridorOn } from '../../network/corridor';
import { computeProfile } from '../../network/profile';
import { ZoneMap, zonesOnSpans } from '../../network/zones';
import { hotValues } from '../profile/at';
import { dms, PlacedCrossing } from '../profile/draw';
import { arrowAt, Box, place as placeOn, viewOf } from '../profile/MapStrip';
import { kindsOf } from '../profile/notes';
import { bandRows, zoneRuns } from '../profile/zones';
import { countSheets, manySheets, planSheets, SheetPart, SheetPlan, U, ZONE_LANES } from './plan';
import { sideTables } from './tables';

// What the sheets of each line show, as short codes, to tell whether a set still is what was issued.
// Only what the project itself holds counts. The terrain model loads later than the project, and a set must
// not look changed because of that: the line is worked out without it, with straight ground between the known
// levels. So ground read from the model, and gaps and clearances above it, are not compared, and the automatic
// vertical scale is the one this line would have without it.

/** The parts of the project a sheet draws; the state of the app's store has them all. */
export interface SheetProject {
  structures: Record<string, Structure>;
  spans: Record<string, Span>;
  crossings: Record<string, Crossing>;
  zones: Record<string, Zone>;
  notes: Record<string, LineNote>;
  /** The surveyed ground, which has to be the active one (the store keeps it so, like the design and the coordinate system). */
  ground: GroundPt[];
  design: LineDesign;
  crs: CrsId;
  explorer: { lines: Record<string, LineMeta> };
}
/** A straight piece of something on the plan strip, with the area it lies in (degrees). */
interface Piece { a: LL; b: LL; w: number; e: number; s: number; n: number; span?: Span }
const piece = (a: LL, b: LL, span?: Span): Piece => ({ a, b, w: Math.min(a.lng, b.lng), e: Math.max(a.lng, b.lng), s: Math.min(a.lat, b.lat), n: Math.max(a.lat, b.lat), ...(span ? { span } : {}) });
const pieces = (l: LL[]) => l.slice(1).map((b, i) => piece(l[i], b));
interface Shared { crossings: Map<string, CrossPoint[]>; zones: ZoneMap; /** Edges of all corridors, with the project's own widths, and all spans. */ corridors: Piece[]; spans: Piece[] }

/** What all lines need, worked out once. */
function sharedOf(p: SheetProject, sheet: SheetInfo): Shared {
  const crossings: Shared['crossings'] = new Map();
  for (const c of findCrossings(p.structures, p.spans, p.crossings, 'hot')) { const l = crossings.get(c.span); if (l) l.push(c); else crossings.set(c.span, [c]); }
  const own = p.design.corridor?.length ? corridorOn(p.structures, p.spans, p.design.corridor).spans : new Map();
  const map = !sheet.hide?.includes('map');
  return {
    crossings, zones: zonesOnSpans(p.structures, p.spans, p.zones),
    corridors: map ? buildRowCorridorsGeo(p.structures, p.spans, own).flatMap((c) => [...pieces(c.left), ...pieces(c.right)]) : [],
    spans: map ? Object.values(p.spans).filter((q) => p.structures[q.a] && p.structures[q.b]).map((q) => piece(p.structures[q.a], p.structures[q.b], q)) : [],
  };
}

interface Drawn { profile: NotedProfile; crossings: PlacedCrossing[] }
/** The line as its sheets draw it; without `ground`, without the terrain model. */
function drawn(line: Pick<Line, 'route' | 'spans'>, p: SheetProject, all: Pick<Shared, 'crossings' | 'zones'>, ground: (lng: number, lat: number) => number | null = () => null): Drawn | null {
  const own = Object.fromEntries(line.spans.map((id) => [id, p.spans[id]]));
  const bare = computeProfile(line.route, p.structures, own, ground, new Map(), { zones: all.zones });
  if (!bare) return null;
  const crossings = bare.spans.flatMap((s) => (all.crossings.get(s.id) ?? []).map((c) => ({ ...c, x: s.x0 + alongSpan(c, p.spans[s.id], p.structures, s.from) })));
  return { profile: withNotes(bare, p.structures, p.notes), crossings };
}

const r2 = (v: number) => +v.toFixed(2);
const r3 = (v: number) => +v.toFixed(3);
const place = (q: LL) => [+q.lng.toFixed(7), +q.lat.toFixed(7)];

type Pt = [number, number];
/** Whether any part of a straight piece is inside a box. */
function hits([ax, ay]: Pt, [bx, by]: Pt, q: Box): boolean {
  let lo = 0;
  let hi = 1;
  for (const [p, d, min, max] of [[ax, bx - ax, q.x, q.x + q.w], [ay, by - ay, q.y, q.y + q.h]]) {
    if (Math.abs(d) < 1e-12) { if (p < min || p > max) return false; continue; }
    const [t0, t1] = [(min - p) / d, (max - p) / d];
    lo = Math.max(lo, Math.min(t0, t1));
    hi = Math.min(hi, Math.max(t0, t1));
  }
  return lo <= hi;
}

/** The codes of a set, sheet by sheet, so a long one can be worked out in parts. */
interface Coder { n: number; cuts: string; sheet: (i: number) => string }
function coderOf({ profile, crossings }: Drawn, plan: SheetPlan, sheet: SheetInfo, p: SheetProject, all: Shared): Coder {
  const { structures, spans, design, crs } = p;
  const { page, set } = plan;
  const map = page.shows('map');
  const blocks = page.shows('blocks');
  const placed = profile.notes?.placed ?? [];
  const ends = profile.notes?.ends ?? [];
  const count = profile.stations.length;
  const zones = zoneRuns(profile, ZONE_LANES);
  const mine = new Set(profile.stations.map((s) => s.id));
  const others = all.spans.filter((q) => !(mine.has(q.span!.a) && mine.has(q.span!.b)));
  const track = profile.stations.map((s) => structures[s.id]);
  const own = map ? pieces(track) : [];
  /** What the gap to things below the conductors is judged by; it is only written where one has a height. */
  const gap = placed.some((q) => q.note.height) ? design.objectGap ?? 0 : 0;
  const legend = page.shows('legend');
  const { company, companyAddress, projectTitle, projectId, location, drawingTitle, client, clientAddress, clientLogo, prepared, checked, approved, revisions } = sheet;
  // the same on every sheet
  const shared = codeOf([
    page.id, sheet.hide ?? [], plan.scaleH, sheet.scaleV, plan.scaleV, bandRows(zones), plan.keepIn, plan.of, [company, companyAddress, projectTitle, projectId, location, drawingTitle, client, clientAddress, clientLogo, prepared, checked, approved, revisions],
    sideTables(sheet, profile, design, crossings).map((t) => [t.title, t.rows]), hotValues(profile, spans, design),
    legend ? [LAND_USES.filter((u) => profile.spans.some((s) => s.zones.some((z) => z.use === u))), kindsOf(profile.notes), gap, placed.some((q) => tooClose(q, design.objectGap))] : 0,
    set?.keyPlan ? [track.map(place), profile.stations[0].tag, profile.stations[count - 1].tag] : 0,
  ]);

  /** Everything the plan strip of a sheet shows, in its place on the paper (mm). */
  const strip = (part: SheetPart) => {
    const { draw } = page;
    const box: Box = { x: draw.left, y: draw.mapTop, w: part.right - draw.left, h: draw.mapBottom - draw.mapTop };
    const v = viewOf(profile, structures, part.x0, part.x1, box);
    const to = placeOn(v);
    // first by area, which is quick; a little too large, for a degree is not the same length everywhere
    const lat = (v.m * Math.hypot(box.w, box.h) * 0.51) / 110000;
    const lng = lat / Math.max(0.05, Math.cos((Math.abs(v.c.lat) + lat) * Math.PI / 180));
    const seen = (l: Piece[]) => l.flatMap((q) => {
      if (q.w > v.c.lng + lng || q.e < v.c.lng - lng || q.s > v.c.lat + lat || q.n < v.c.lat - lat) return [];
      const [a, b] = [to(q.a), to(q.b)];
      return hits(a, b, box) ? [[...(q.span ? [q.span.voltage] : []), r2(a[0]), r2(a[1]), r2(b[0]), r2(b[1])]] : [];
    });
    const at = (q: LL) => { const [x, y] = to(q); return x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h ? [r2(x), r2(y)] : null; };
    const named = <T,>(l: T[], where: (t: T) => LL, what: (t: T) => unknown[]) => l.flatMap((t) => { const q = at(where(t)); return q ? [[...q, ...what(t)]] : []; });
    return [
      seen(all.corridors), seen(others), seen(own), named(profile.stations, (s) => structures[s.id], (s) => [s.tag]), named(crossings, (c) => c, (c) => [c.kv, c.label]),
      // an underground part goes on from its structure, so it can be seen from just outside
      ends.map((e) => { const [x, y] = to(track[e.end === 'end' ? count - 1 : 0]); return Math.hypot(Math.max(box.x - x, 0, x - box.x - box.w), Math.max(box.y - y, 0, y - box.y - box.h)) < U * 3 ? [r2(x), r2(y), noteTitle(e.note), to(track[e.end === 'end' ? count - 2 : 1]).map(r2)] : 0; }),
      arrowAt(track.map(to), box, U).map(r2), r2(Math.atan2(v.sin, v.cos) * 57.3),
    ];
  };

  const one = (part: SheetPart) => {
    const inside = (x: number) => x >= part.x0 - 1e-6 && x <= part.x1 + 1e-6;
    const over = (a: number, b: number) => a < part.x1 && b > part.x0;
    return codeOf([
      shared, part.no, drawingNo(set?.number, part.no, sheet.drawingNo), r2(part.x0), r2(part.x1), r2(part.z0), part.before ? [part.before.no, r2(part.before.x)] : 0, part.after ? [part.after.no, r2(part.after.x)] : 0,
      profile.stations.filter((s) => inside(s.x)).map((s) => {
        const st = structures[s.id];
        const c = blocks ? projectSt(st, crs) : null;
        return [s.tag, blocks ? [st.typeCode ?? DEF_BY_ID[st.defId].short, r2(c!.easting), r2(c!.northing), s.deflection == null ? '' : dms(s.deflection)] : 0, s.strain, r2(s.x), r2(structureHeight(st)), r2(s.ground)];
      }),
      // a span is compared as a whole, also where only a part of it is on this sheet
      profile.spans.filter((s) => over(s.x0, s.x0 + s.length)).map((s) => {
        // three places on a wire settle its whole curve
        const at = [0, s.pts.length >> 1, s.pts.length - 1];
        return [
          s.voltage, r2(s.x0), r2(s.length), s.wires.map((w) => [w.kind, at.map((i) => r3(w.z[i]))]), at.map((i) => r2(s.pts[i].x)),
          [...new Set(s.pts.map((q) => q.need))], s.zones.map((z) => [z.use, r2(z.x0), r2(z.x1), z.need]), s.pts.filter((q) => q.surveyed).map((q) => [r2(q.x), r2(q.ground)]),
        ];
      }),
      zones.filter((z) => over(z.x0, z.x1)).map((z) => [z.use, r2(z.x0), r2(z.x1), z.need, z.lane]),
      crossings.filter((c) => inside(c.x)).map((c) => [r2(c.x), r2(c.z), c.kv, c.label, r2(c.gap), c.cond ? r2(c.cond.gap) : 0, c.gw ? r2(c.gw.gap) : 0, c.min ?? 0, c.low]),
      placed.filter((q) => q.x0 <= part.x1 && q.x1 >= part.x0).map((q) => [q.note.kind, q.note.height ?? 0, noteTitle(q.note), r2(q.x0), r2(q.x1), q.beside, q.note.height ? [gap, tooClose(q, design.objectGap)] : 0, map ? [q.note.a && place(q.note.a), q.note.b && place(q.note.b)] : 0]),
      ends.filter((e) => inside(e.end === 'end' ? profile.length : 0)).map((e) => [e.end, e.note.length ?? 0, noteTitle(e.note)]),
      map ? strip(part) : 0,
    ]);
  };
  return { n: plan.sheets.length, cuts: codeOf(plan.sheets.map((s) => [r2(s.x0), r2(s.x1)])), sheet: (i) => one(plan.sheets[i]) };
}
const codesOf = (c: Coder): Codes => ({ sheets: Array.from({ length: c.n }, (_, i) => c.sheet(i)), cuts: c.cuts });

// ------------------------------------------------------------------ the sets of the project

export interface LineSheets {
  /** The span the line goes by, and its name as the Project Explorer shows it. */
  at: string;
  name: string;
  line: Pick<Line, 'route' | 'spans'>;
  set?: SheetSet;
  plan: SheetPlan | null;
  /** What was issued, and what is different now; `changed` is false when nothing is. */
  issued?: Issued;
  changed: Changed;
  /** Another span between the same two structures comes first: the profile shows that one, so these sheets can not be opened. */
  behind?: true;
}
const pairOf = (s: Span) => [s.a, s.b].sort().join('|');

function named(line: Line, lines: Line[], sheet: SheetInfo, p: SheetProject): Pick<LineSheets, 'at' | 'name' | 'line' | 'set'> {
  const meta = lineMeta(line.spans, line.first, p.explorer.lines);
  const set = setOf(line, sheet.sets, (id) => !!p.spans[id], lines);
  const tag = (id: string) => structureTag(p.structures[id]);
  return { at: meta.at, name: meta.name ?? `${tag(line.route[0])} – ${tag(line.route[line.route.length - 1])}`, line, ...(set ? { set } : {}) };
}

/** The line through this span, with its name and its set. */
export function lineOf(span: string, sheet: SheetInfo, p: SheetProject) {
  const lines = traceLines(p.structures, p.spans);
  const line = lines.find((l) => l.spans.includes(span));
  return line ? named(line, lines, sheet, p) : null;
}
/** A line drawn along its own route, above this ground: a closed line can be opened from any of its spans, but its set has one beginning. */
export const drawnLine = (line: Pick<Line, 'route' | 'spans'>, p: SheetProject, ground: (lng: number, lat: number) => number | null) => {
  const on = new Set(line.spans);
  const crossings: Shared['crossings'] = new Map();
  for (const c of findCrossings(p.structures, p.spans, p.crossings, 'hot')) if (on.has(c.span)) crossings.set(c.span, [...(crossings.get(c.span) ?? []), c]);
  return drawn(line, p, { crossings, zones: zonesOnSpans(p.structures, p.spans, p.zones) }, ground);
};
function coderFor(q: Pick<LineSheets, 'line' | 'set'>, sheet: SheetInfo, p: SheetProject, all: Shared): Coder | null {
  const d = drawn(q.line, p, all);
  return d && coderOf(d, planSheets(d.profile, d.crossings, sheet, q.set), sheet, p, all);
}

/** Whether what was issued of a line still holds. This works the line out again, so it takes a moment on a long one. */
export function changesOf(q: Pick<LineSheets, 'line' | 'set'>, sheet: SheetInfo, p: SheetProject): Changed {
  if (!q.set?.issued) return false;
  const c = coderFor(q, sheet, p, sharedOf(p, sheet));
  return c ? changedSince(q.set.issued, codesOf(c)) : 'all';
}
/** Longest piece of work between two breaks (ms). */
const PIECE = 12;
/** The same in parts, so the page stays usable; null when `stopped` says it is no longer wanted. */
export async function changesInParts(q: Pick<LineSheets, 'line' | 'set'>, sheet: SheetInfo, p: SheetProject, stopped: () => boolean): Promise<Changed | null> {
  if (!q.set?.issued) return false;
  const breathe = () => new Promise((done) => setTimeout(done, 0));
  const all = sharedOf(p, sheet);
  await breathe();
  if (stopped()) return null;
  const d = drawn(q.line, p, all);
  await breathe();
  if (stopped()) return null;
  if (!d) return 'all';
  const plan = planSheets(d.profile, d.crossings, sheet, q.set);
  await breathe();
  if (stopped()) return null;
  const c = coderOf(d, plan, sheet, p, all);
  const sheets: string[] = [];
  let t = performance.now();
  for (let i = 0; i < c.n; i++) {
    sheets.push(c.sheet(i));
    if (performance.now() - t < PIECE) continue;
    await breathe();
    if (stopped()) return null;
    t = performance.now();
  }
  return changedSince(q.set.issued, { sheets, cuts: c.cuts });
}

function sheetsOf(line: Line, lines: Line[], sheet: SheetInfo, p: SheetProject, all: Shared, first: Map<string, string>): LineSheets {
  const base = named(line, lines, sheet, p);
  const { set } = base;
  const d = drawn(line, p, all);
  const plan = d && planSheets(d.profile, d.crossings, sheet, set);
  return {
    ...base, plan, ...(line.spans.some((id) => first.get(pairOf(p.spans[id])) !== id) ? { behind: true as const } : {}),
    ...(set?.issued ? { issued: set.issued } : {}), changed: set?.issued ? (d && plan ? changedSince(set.issued, codesOf(coderOf(d, plan, sheet, p, all))) : 'all') : false,
  };
}

/** What to keep when the sheets of a line are issued today, or why they can not be. */
export function issueNow(q: Pick<LineSheets, 'line' | 'set'>, sheet: SheetInfo, p: SheetProject, today: Date): Issued | string {
  const all = sharedOf(p, sheet);
  const d = drawn(q.line, p, all);
  if (!d) return 'This line can not be drawn, so its sheets can not be issued.';
  // the record makes a set of the line, so the limit of a set holds
  const n = countSheets(d.profile, sheet, q.set);
  if (n > MAX_SHEETS) return `${manySheets(n)} Use a longer length or a smaller scale to mark them as issued.`;
  const two = (v: number) => String(v).padStart(2, '0');
  const out: Issued = {
    date: `${today.getFullYear()}-${two(today.getMonth() + 1)}-${two(today.getDate())}`, rev: (sheet.revisions[sheet.revisions.length - 1]?.rev ?? '').trim().slice(0, 6),
    ...codesOf(coderOf(d, planSheets(d.profile, d.crossings, sheet, q.set), sheet, p, all)),
  };
  return readIssued(out) ? out : 'The record of these sheets could not be made, so nothing was stored.';
}
/** Structures of a line whose ground elevation is not known yet: what is issued now would change once it is. */
export const withoutElev = (line: Pick<Line, 'route'>, p: Pick<SheetProject, 'structures'>) => new Set(line.route.filter((id) => !hasElev(p.structures[id]))).size;

export interface SheetSetFacts {
  /** Lines in the project. */
  lines: number;
  /** Lines with a saved sheet set. */
  sets: number;
  /** Lines whose sheets were marked as issued. */
  issued: number;
  /** Of those, the ones that changed since. */
  outOfDate: number;
  rows: LineSheets[];
  /** Saved sets whose line is gone. */
  lost: SheetSet[];
}
let last: { sheet: SheetInfo; p: SheetProject; out: SheetSetFacts } | null = null;
const USED = ['structures', 'spans', 'crossings', 'zones', 'notes', 'ground', 'design', 'crs'] as const;

/** The sheets of every line. `p` can be the state of the store; asking again for the same project costs nothing. */
export function sheetSetFacts(sheet: SheetInfo, p: SheetProject): SheetSetFacts {
  if (last && last.sheet === sheet && USED.every((k) => last!.p[k] === p[k]) && last.p.explorer.lines === p.explorer.lines) return last.out;
  const all = sharedOf(p, sheet);
  const lines = traceLines(p.structures, p.spans);
  const first = new Map<string, string>();
  for (const s of Object.values(p.spans)) { const k = pairOf(s); if (!first.has(k)) first.set(k, s.id); }
  const rows = lines.map((l) => sheetsOf(l, lines, sheet, p, all, first));
  const used = new Set(rows.map((q) => q.set));
  const out: SheetSetFacts = {
    lines: rows.length, sets: rows.filter((q) => q.set).length, issued: rows.filter((q) => q.issued).length, outOfDate: rows.filter((q) => q.issued && q.changed !== false).length, rows,
    // one of two sets on lines that were joined is not lost: it counts again when they are parted
    lost: (sheet.sets ?? []).filter((s) => !used.has(s) && !p.spans[s.line]),
  };
  last = { sheet, p, out };
  return out;
}
