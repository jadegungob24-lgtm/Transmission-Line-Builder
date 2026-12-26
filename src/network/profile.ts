import { DEF_BY_ID, modelOf, structureHeight } from '../catalog/structures';
import type { VoltageId } from '../catalog/voltages';
import { layoutSpan, wireHeightAt } from '../conductors/spanWires';
import { gridLine } from '../core/crs';
import type { LL } from '../core/geo';
import { Condition, LandUse, surveyGap } from '../core/lineDesign';
import { structureTag } from '../core/store';
import { hasElev } from '../core/terrain';
import { groundOnSpan, surveyOnSpan } from '../core/surveyGround';
import type { Selection, Span, Structure } from '../core/types';
import { neighbours, SpansAt } from './connectivity';
import { clearanceAt, ZoneMap } from './zones';

// Plan & profile of a transmission line: the run of structures from one end of the
// line to the other (through every tower/pole with exactly two connections),
// the ground along it, and the lowest conductor of each span with its clearance.

/** Ordered structure ids of the whole line through a structure or span, or null. `at` = the spans at each structure, where they are known already. */
export function lineRoute(sel: Selection, structures: Record<string, Structure>, spans: Record<string, Span>, at?: SpansAt): string[] | null {
  const beside = (id: string) => (at ? at.get(id) ?? [] : neighbours(id, spans));
  const through = (id: string) => {
    const st = structures[id];
    return !!st && DEF_BY_ID[st.defId].role === 'line' && beside(id).length === 2;
  };
  const walk = (from: string, prev: string) => {
    const out = [from];
    const seen = new Set([prev, from]);
    let cur = from;
    let back = prev;
    while (through(cur)) {
      const next = beside(cur).map((n) => n.other).find((o) => o !== back);
      // a line that comes back to the tee or station it starts from ends there
      if (next === prev && !through(prev)) out.push(next);
      if (!next || seen.has(next)) break;
      out.push(next);
      seen.add(next);
      back = cur;
      cur = next;
    }
    return out;
  };
  let route: string[];
  if (sel.kind === 'span') {
    const sp = spans[sel.id];
    if (!sp) return null;
    route = [...walk(sp.a, sp.b).reverse(), ...walk(sp.b, sp.a)];
  } else {
    const nb = beside(sel.id);
    if (!structures[sel.id] || nb.length === 0 || nb.length > 2) return null;
    const round = nb.length === 2 && !through(sel.id) ? walk(nb[0].other, sel.id) : [];
    route = round[round.length - 1] === sel.id ? [sel.id, ...round] : nb.length === 1 ? [sel.id, ...walk(nb[0].other, sel.id)] : [...walk(nb[0].other, sel.id).reverse(), sel.id, ...walk(nb[1].other, sel.id)];
  }
  const no = (id: string) => structures[id]?.no ?? 0;
  if (no(route[0]) > no(route[route.length - 1])) route.reverse();
  return route.length >= 2 ? route : null;
}

export interface ProfilePoint {
  /** Chainage from the start of the line (m). */
  x: number;
  ground: number;
  cond: number;
  clear: number;
  /** Clearance to keep here (m): the line's, or that of the land use. */
  need: number;
  /** The ground level is from the survey, not the terrain model. */
  surveyed: boolean;
  /** Ground and conductor elevations support a clearance check here. */
  known: boolean;
}
export interface ProfileSpan {
  id: string;
  from: string;
  to: string;
  voltage: VoltageId;
  x0: number;
  length: number;
  pts: ProfilePoint[];
  /** Earth wire / OPGW, if the span has one. */
  gw: { x: number; z: number }[];
  /** Every wire: its elevation at each of `pts`. kind 0 = conductor, 1 = earth wire. */
  wires: { kind: 0 | 1; z: number[] }[];
  /** Where the clearance has the least to spare. */
  minClear: ProfilePoint | null;
  incomplete: boolean;
  /** Stretches of land use on this span, by chainage. */
  zones: { id: string; use: LandUse; x0: number; x1: number; need: number }[];
  sag: number;
}
export interface ProfileStation {
  id: string;
  tag: string;
  type: string;
  strain: boolean;
  x: number;
  ground: number;
  top: number;
  /** Line deflection (°, + = turns right), null at the ends. */
  deflection: number | null;
}
export interface Profile {
  stations: ProfileStation[];
  spans: ProfileSpan[];
  length: number;
  minClear: { span: number; pt: ProfilePoint } | null;
  below: number;
}

type Ground = (lng: number, lat: number) => number | null;

/**
 * Sample the profile, all in true metres. `ground` returns the terrain elevation, or
 * null where no terrain is loaded; `cache` keeps the samples of spans whose ends have not moved, so live edits stay quick.
 * Clearances are for maximum sag, so the wires are taken hot unless `opts.at` says otherwise.
 */
export function computeProfile(
  route: string[], structures: Record<string, Structure>, spans: Record<string, Span>,
  ground: Ground, cache: Map<string, (number | null)[]>, opts: { at?: Condition; zones?: ZoneMap } = {},
): Profile | null {
  const at = opts.at ?? 'hot';
  const sts = route.map((id) => structures[id]);
  if (sts.some((s) => !s)) return null;
  const all = Object.values(spans);
  // a long line looks each span up instead of going through all of them; the first of two is taken, as in the search
  const known = route.length > 8 ? new Map(all.reverse().flatMap((s) => [[`${s.a}|${s.b}`, s], [`${s.b}|${s.a}`, s]] as [string, Span][])) : null;
  const spanBetween = (a: string, b: string) => (known ? known.get(`${a}|${b}`) : all.find((s) => (s.a === a && s.b === b) || (s.a === b && s.b === a)));

  const stations: ProfileStation[] = [];
  const out: ProfileSpan[] = [];
  let x = 0;
  for (let i = 0; i < sts.length; i++) {
    const st = sts[i];
    const m = modelOf(st);
    let deflection: number | null = null;
    if (i > 0 && i < sts.length - 1) {
      let d = gridLine(st, sts[i + 1]).bearing - gridLine(sts[i - 1], st).bearing;
      d = ((d + 540) % 360) - 180;
      deflection = d;
    }
    stations.push({
      id: st.id, tag: structureTag(st), type: DEF_BY_ID[st.defId].short, strain: m.strain || DEF_BY_ID[st.defId].role !== 'line',
      x, ground: st.elev, top: st.elev + structureHeight(st), deflection,
    });
    if (i === sts.length - 1) break;

    const P = st;
    const Q = sts[i + 1];
    const sp = spanBetween(P.id, Q.id);
    const len = gridLine(P, Q).length;
    if (!sp) return null;
    const A = structures[sp.a];
    const B = structures[sp.b];
    const lay = layoutSpan(sp, A, B, at);
    const low = lay.lowest;
    const gwWire = lay.wires.filter((w) => w.kind === 1).sort((p, q) => q.a.z + q.b.z - (p.a.z + p.b.z))[0];
    const rev = sp.a !== P.id;
    const n = Math.max(8, Math.min(60, Math.round(len / 15)));
    // even steps, plus every surveyed level and every edge of a land use
    const zones = (opts.zones?.on.get(sp.id) ?? []).map((z) => (rev ? { ...z, t0: 1 - z.t1, t1: 1 - z.t0 } : z));
    const extra = [...surveyOnSpan(P, Q).map((q) => q.t), ...zones.flatMap((z) => [z.t0 - 1e-6, z.t0, z.t1, z.t1 + 1e-6])].filter((t) => t > 0 && t < 1);
    const ts = Array.from({ length: n + 1 }, (_, k) => k / n);
    if (extra.length) { ts.push(...extra); ts.sort((p, q) => p - q); }
    const key = `${P.lng},${P.lat}|${Q.lng},${Q.lat}|${n}|${extra.join()}`;
    let gs = cache.get(key);
    if (!gs || gs.some((g) => g == null)) {
      gs = ts.map((t) => ground(P.lng + (Q.lng - P.lng) * t, P.lat + (Q.lat - P.lat) * t));
      cache.set(key, gs);
    }
    const dem = new Map(ts.map((t, k) => [t, gs![k]]));
    const level = groundOnSpan(P, Q, len, surveyGap(), (t) => dem.get(t) ?? null);
    const wires = lay.wires.map((w) => ({ kind: w.kind, z: [] as number[] }));
    const pts: ProfilePoint[] = [];
    const gw: { x: number; z: number }[] = [];
    const ready = !!low && hasElev(P) && hasElev(Q);
    for (const t of ts) {
      const tt = rev ? 1 - t : t;
      const levelAt = level(t);
      const end = t === 0 ? P : t === 1 ? Q : null;
      const g = end ? end.elev : levelAt.z;
      const known = ready && (!!end || levelAt.known);
      const cond = low ? A.elev + wireHeightAt(low, tt) : g;
      pts.push({ x: x + len * t, ground: g, cond, clear: cond - g, need: clearanceAt(sp.voltage, zones, t).need, surveyed: levelAt.surveyed, known: known && Number.isFinite(cond - g) });
      lay.wires.forEach((w, j) => wires[j].z.push(A.elev + wireHeightAt(w, tt)));
      if (gwWire) gw.push({ x: x + len * t, z: A.elev + wireHeightAt(gwWire, tt) });
    }
    // Keep estimates for drawing only. Compare margins because the target varies by land use.
    const inner = pts.slice(1, -1);
    const incomplete = inner.some((p) => !p.known);
    const minClear = inner.reduce<ProfilePoint | null>((best, p) =>
      p.known && (!best || p.clear - p.need < best.clear - best.need) ? p : best, null);
    out.push({ id: sp.id, wires, from: P.id, to: Q.id, voltage: sp.voltage, x0: x, length: len, pts, gw, minClear, incomplete, sag: lay.sag,
      zones: zones.map((z) => ({ id: z.id, use: z.use, x0: x + len * z.t0, x1: x + len * z.t1, need: clearanceAt(sp.voltage, [z], z.t0).need })) });
    x += len;
  }
  let minClear: Profile['minClear'] = null;
  let below = 0;
  for (const [span, s] of out.entries()) {
    const pt = s.minClear;
    if (!pt) continue;
    if (pt.clear < pt.need) below++;
    if (!minClear || pt.clear - pt.need < minClear.pt.clear - minClear.pt.need) minClear = { span, pt };
  }
  return { stations, spans: out, length: x, minClear, below };
}

export type Low = { span: string; label: string } & (
  | { incomplete: true }
  | { incomplete: false; clear: number; target: number; at: string }
);

/** Missing samples and known shortfalls are independent findings. */
export function lowSpan(sp: Span, structures: Record<string, Structure>, zones: ZoneMap, ground: Ground): Low[] {
  const A = structures[sp.a];
  const B = structures[sp.b];
  const label = A && B ? structureTag(A) + ' – ' + structureTag(B) : sp.id;
  const rows: Low[] = [];
  const s = A && B && computeProfile([sp.a, sp.b], structures, { [sp.id]: sp },
    ground, new Map(), { zones })?.spans[0];
  if (!s || s.incomplete) rows.push({ span: sp.id, label, incomplete: true });
  const pt = s?.minClear;
  if (pt && pt.clear < pt.need) rows.push({ span: sp.id, label, incomplete: false, clear: pt.clear, target: pt.need, at: chainage(pt.x) });
  return rows;
}

/** The place at a distance along the line. */
export function pointOnLine(p: Profile, structures: Record<string, Structure>, x: number): LL {
  const s = p.spans.find((q) => x <= q.x0 + q.length) ?? p.spans[p.spans.length - 1];
  const t = Math.max(0, Math.min(1, (x - s.x0) / (s.length || 1)));
  const a = structures[s.from];
  const b = structures[s.to];
  return { lng: a.lng + (b.lng - a.lng) * t, lat: a.lat + (b.lat - a.lat) * t };
}

/** 12345.6 → "12+345.6" (km + m), the usual chainage notation. */
export function chainage(m: number, digits = 0): string {
  // rounded first, so the metres never show as 1000
  const at = +m.toFixed(digits);
  const km = Math.floor(at / 1000);
  const rest = at - km * 1000;
  return `${km}+${rest.toFixed(digits).padStart(digits ? 4 + digits : 3, '0')}`;
}
