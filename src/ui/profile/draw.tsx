import { useId } from 'react';
import { DEF_BY_ID, structureHeight } from '../../catalog/structures';
import { VOLTAGES } from '../../catalog/voltages';
import { CrsId, projectSt } from '../../core/crs';
import { keyOf } from '../../core/explorer';
import { Box, boxAround, boxAt, sidesOf } from '../../core/labels';
import { Condition, CONDITION_LABEL } from '../../core/lineDesign';
import { hasElev } from '../../core/terrain';
import type { Structure } from '../../core/types';
import { SELECTED, SELECTED_EDGE } from '../../map/selected';
import type { CrossPoint } from '../../network/crossings';
import type { LineNote, LineNotes, PlacedNote } from '../../network/lineNotes';
import { chainage, Profile, ProfileSpan } from '../../network/profile';
import { groundRuns, pctText, SurveyCoverage } from '../../network/surveyed';
import { Glow, IconMark, LabelText, Movable, ProfileLabels, Ring } from './labels';
import { noteRects, NoteMarks, topsOf } from './notes';

// The drawing parts of a line profile, used by the panel on screen (units: pixels) and
// by the printed sheets (units: millimetres), so both always show the same thing.

export interface Palette {
  text: string; muted: string; grid: string; axis: string; ground: string; fill: string;
  tower: string; gw: string; cond: string | null; clear: string; bad: string; paper: string;
}
export const SCREEN: Palette = {
  text: 'var(--text)', muted: 'var(--muted)', grid: 'var(--hair)', axis: 'var(--line)', ground: '#c9a26b', fill: 'rgba(176,138,84,0.28)',
  tower: 'var(--text)', gw: '#9aa3ad', cond: null, clear: '#2fa85a', bad: '#ff4d4d', paper: 'var(--bg)',
};
export const PAPER: Palette = {
  text: '#000', muted: '#333', grid: '#c9c9c9', axis: '#888', ground: '#000', fill: 'none',
  tower: '#e00000', gw: '#00bccc', cond: '#e02020', clear: '#12a512', bad: '#e00000', paper: '#fff',
};

export interface Frame {
  /** Stations shown (m) and the box they fill. */
  x0: number; x1: number; left: number; right: number;
  z0: number; z1: number; top: number; bottom: number;
  /** Text height; line weights follow it. */
  u: number;
  pal: Palette;
}
export const sxOf = (f: Frame) => (x: number) => f.left + ((x - f.x0) / (f.x1 - f.x0 || 1)) * (f.right - f.left);
export const syOf = (f: Frame) => (z: number) => f.bottom - ((z - f.z0) / (f.z1 - f.z0 || 1)) * (f.bottom - f.top);

/** Colour of a crossing line's marker. */
export const kvColor = (kv: number) => (kv === 138 ? '#2b50ff' : kv === 69 ? '#18a818' : kv === 34.5 ? '#f08c1a' : Object.values(VOLTAGES).find((v) => v.kv === kv)?.color ?? '#a050d0');

let ruler: CanvasRenderingContext2D | null = null;
/** Width of a text at height `u`, in the same units. */
export function textW(s: string, u: number) {
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return s.length * u * 0.55;
  ruler.font = '100px "IBM Plex Sans", Arial, sans-serif';
  return (ruler.measureText(s).width / 100) * u;
}

/** 31.209 → 31°12'33", with − for a turn to the left. */
export function dms(deg: number): string {
  const s = Math.round(Math.abs(deg) * 3600);
  const p = (v: number) => String(v).padStart(2, '0');
  return `${deg < 0 && s > 0 ? '−' : ''}${Math.floor(s / 3600)}°${p(Math.floor((s % 3600) / 60))}'${p(s % 60)}"`;
}

const shown = (f: Frame) => (s: ProfileSpan) => s.x0 < f.x1 && s.x0 + s.length > f.x0;
const near = (f: Frame) => (o: { x: number }) => o.x >= f.x0 - 1e-6 && o.x <= f.x1 + 1e-6;

/** Lowest and highest things drawn between two stations. */
export function heightRange(p: Profile, x0: number, x1: number, crossings: PlacedCrossing[], notes: PlacedNote[] = []): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  const f = { x0, x1 } as Frame;
  for (const s of p.stations.filter(near(f))) { lo = Math.min(lo, s.ground); hi = Math.max(hi, s.top); }
  for (const s of p.spans.filter(shown(f))) {
    s.pts.forEach((q, i) => {
      if (q.x < x0 || q.x > x1) return;
      lo = Math.min(lo, q.ground);
      for (const w of s.wires) hi = Math.max(hi, w.z[i]);
    });
  }
  for (const c of crossings.filter(near(f))) { lo = Math.min(lo, c.z); hi = Math.max(hi, c.z); }
  for (const z of topsOf(p, notes, x0, x1)) hi = Math.max(hi, z);
  return isFinite(lo) ? [lo, hi] : [0, 20];
}

// ------------------------------------------------------------------ grid

const pickStep = (steps: number[], unit: number, min: number) => steps.find((s) => s * unit >= min) ?? steps[steps.length - 1];
const range = (a: number, b: number, step: number) => {
  const out: number[] = [];
  for (let k = Math.ceil(a / step - 1e-6); k * step <= b + 1e-6; k++) out.push(k * step);
  return out;
};

/**
 * The CAD layer of each part, as an export to DWG names it (data-layer on the drawing).
 * These are PLS-CADD's own names, so the sheets fit drawings made from it.
 */
export const CAD = {
  station: 'Major Station Grid Profile', elevation: 'Major Elevation Grid and Contour Lines Profile', ground: 'Ground Line Profile', wires: 'Sections Profile',
  clearance: 'Clearance line Profile', structures: 'Structures Profile', crossings: 'Annotation Profile', zones: 'Spotting Constraints Profile',
  notes: 'Terrain Symbols text leaders Profile', route: 'Alignment and PI Symbols Plan', corridor: 'Right of Way Plan', structuresPlan: 'Structures Plan',
  crossingsPlan: 'Annotation Plan', marksPlan: 'Markers Plan', border: 'Sheet Border Profile', title: 'Sheet Title Area Profile', scales: 'Sheet Scales Area Profile',
} as const;

/** 20 m × 2 m grid with labels every 100 m and 10 m; coarser when the drawing is small. */
export function Grid({ f, km, keepIn }: { f: Frame; km: boolean; /** No station is written past the right edge. */ keepIn?: boolean }) {
  const sx = sxOf(f);
  const sy = syOf(f);
  const ux = (f.right - f.left) / (f.x1 - f.x0 || 1);
  const uz = (f.bottom - f.top) / (f.z1 - f.z0 || 1);
  const gx = pickStep([20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000], ux, f.u * 0.8);
  const gz = pickStep([2, 5, 10, 20, 50, 100, 200, 500], uz, f.u * 0.6);
  const lx = pickStep([100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000], ux, f.u * (km ? 6 : 3));
  const lz = pickStep([10, 20, 50, 100, 200, 500, 1000], uz, f.u * 1.8);
  const w = f.u * 0.06;
  return (
    <g fontSize={f.u} fill={f.pal.muted} data-layer={CAD.elevation}>
      {range(f.x0, f.x1, gx).map((x) => <line key={`x${x}`} x1={sx(x)} x2={sx(x)} y1={f.top} y2={f.bottom} stroke={f.pal.grid} strokeWidth={w} data-layer={CAD.station} />)}
      {range(f.z0, f.z1, gz).map((z) => <line key={`z${z}`} x1={f.left} x2={f.right} y1={sy(z)} y2={sy(z)} stroke={f.pal.grid} strokeWidth={w} data-layer={CAD.elevation} />)}
      <rect x={f.left} y={f.top} width={f.right - f.left} height={f.bottom - f.top} fill="none" stroke={f.pal.axis} strokeWidth={w * 1.4} />
      {range(f.z0, f.z1, lz).map((z) => (
        <g key={`t${z}`}>
          <text x={f.left - f.u * 0.4} y={sy(z) + f.u * 0.35} textAnchor="end">{z}</text>
          <text x={f.right + f.u * 0.4} y={sy(z) + f.u * 0.35}>{z}</text>
        </g>
      ))}
      {range(f.x0, f.x1, lx).filter((x) => !km || x >= 0).map((x) => (km
        ? <text key={`l${x}`} data-layer={CAD.station} x={sx(x)} y={f.bottom + f.u * 1.1} textAnchor="middle">{chainage(x)}</text>
        : <text key={`l${x}`} data-layer={CAD.station} transform={`translate(${sx(x) + f.u * (keepIn && sx(x) + f.u * 1.2 > f.right ? -0.25 : 0.95)} ${f.top + f.u * 0.4}) rotate(-90)`} textAnchor="end">{x}</text>))}
    </g>
  );
}

// ------------------------------------------------------------------ profile

export interface PlacedCrossing extends CrossPoint { x: number }

/** A click on a structure; Ctrl adds it to the selection. */
export type OnStation = (id: string, e: React.MouseEvent) => void;

export interface DrawOpts {
  wires: boolean;
  clearance: boolean;
  crossings: PlacedCrossing[];
  /** Span lengths above the wires (the straight plan strip has its own). */
  lengths: boolean;
  /** The line at its most sag, which decides what is too low; the drawn one if left out. */
  judge?: Profile;
  /** Condition of the crossing gaps, named in their tooltips. */
  at?: Condition;
  /** Height kept free of labels at the foot, for the land use band. */
  foot?: number;
  /** Trees, roads and other notes, with the smallest gap to keep above them (m). */
  notes?: LineNotes;
  objectGap?: number;
  onNote?: (n: LineNote, q?: PlacedNote) => void;
  /** Selected structures and spans. */
  selected?: Set<string>;
  onStation?: OnStation;
  onCrossing?: (c: PlacedCrossing) => void;
  /** The label settings, on screen. Printed sheets leave this out and keep their own look. */
  labels?: ProfileLabels;
  /** Writes how much of each span is surveyed below its ground, where there is room. */
  coverage?: SurveyCoverage;
  /** Structure names stay between the edges of the drawing. */
  keepIn?: boolean;
}

export type Rect = [left: number, top: number, right: number, bottom: number];
/** Dashes of ground read from the terrain model, for text height `u`. */
export const modelDash = (u: number) => `${(u * 0.7).toFixed(2)} ${(u * 0.4).toFixed(2)}`;
const path = (pts: [number, number][]) => pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');

/** The samples of a span in stretches that keep the same clearance. */
function needRuns(s: ProfileSpan) {
  const out: ProfileSpan['pts'][] = [];
  for (const q of s.pts) {
    const run = out[out.length - 1];
    if (run && run[0].need === q.need) run.push(q); else out.push([q]);
  }
  return out;
}

export function ProfileLayers({ f, p, o }: { f: Frame; p: Profile; o: DrawOpts }) {
  const clip = useId();
  const sx = sxOf(f);
  const sy = syOf(f);
  const w = f.u * 0.1;
  const spans = p.spans.filter(shown(f));
  const stations = p.stations.filter(near(f));
  /** Where labels are already written, so no two overlap. */
  const taken: Rect[] = o.crossings.filter(near(f)).map((c) => [sx(c.x) - f.u * 0.4, sy(c.z) - f.u * 0.4, sx(c.x) + f.u * 0.4, sy(c.z) + f.u * 0.4]);
  if (o.foot) taken.push([f.left, f.bottom - o.foot, f.right, f.bottom]);
  if (o.notes) taken.push(...noteRects(f, p, o.notes, o.foot ?? 0));
  const judged = new Map((o.judge ?? p).spans.map((s) => [s.id, s]));
  const posts: Rect[] = stations.map((s) => [sx(s.x) - w * 2, sy(s.top), sx(s.x) + w * 2, sy(s.ground)]);
  const clearOf = (r: Rect) => !posts.some((t) => r[0] < t[2] && t[0] < r[2] && r[1] < t[3] && t[1] < r[3]) && free(r);
  const free = (r: Rect) => {
    if (r[0] < f.left || r[2] > f.right || taken.some((t) => r[0] < t[2] && t[0] < r[2] && r[1] < t[3] && t[1] < r[3])) return false;
    taken.push(r);
    return true;
  };
  const ground = spans.flatMap((s) => s.pts.map((q) => [sx(q.x), sy(q.ground)] as [number, number]));
  const L = o.labels;
  /** Text height of the labels, and how much farther out than usual they go. */
  const lu = f.u * (L?.k ?? 1);
  const far = L ? ((L.o.gap - 6) / 12) * f.u : 0;
  const sizeOf = (lines: string[]) => ({ w: Math.max(...lines.map((t) => textW(t, lu))), h: lines.length * lu * 1.15 });
  const rectOf = (b: Box): Rect => [b.l, b.t, b.r, b.b];
  /** Highest wire in the middle of a span, where its length is written. */
  const midOf = (s: ProfileSpan) => {
    const half = s.x0 + s.length / 2;
    const im = s.pts.reduce((best, q, i) => (Math.abs(q.x - half) < Math.abs(s.pts[best].x - half) ? i : best), 0);
    return { x: sx(half), y: sy(Math.max(...s.wires.map((q) => q.z[im]), s.pts[im].cond)) };
  };
  // labels put by hand stay where they are, so the others keep clear of them
  if (L) {
    for (const st of stations) {
      const off = L.moved(keyOf('s', st.id));
      const lines = off ? L.of(st) : [];
      if (off && lines.length) { const { w: lw, h } = sizeOf(lines); taken.push(rectOf(boxAround(sx(st.x) + off[0], sy(st.top) + off[1], lw, h))); }
    }
    if (o.lengths) for (const s of spans) {
      const off = L.moved(keyOf('c', s.id));
      const text = off ? L.span(s) : [];
      if (off && text.length) { const { w: lw, h } = sizeOf([text.join(' · ')]); const m = midOf(s); taken.push(rectOf(boxAround(m.x + off[0], m.y + off[1], lw, h))); }
    }
  }
  /** A label with its middle at (cx, cy); one that was put well away is tied to (x, y) by a thin line. */
  const label = (id: string, lines: string[], cx: number, cy: number, x: number, y: number, on = false) => {
    const { w: lw, h } = sizeOf(lines);
    const [dx, dy] = [cx - x, cy - y];
    const k = Math.max(Math.abs(dx) / (lw / 2), Math.abs(dy) / (h / 2));
    const tied = L!.moved(id) && k > 1 && Math.hypot(dx, dy) * (1 - 1 / k) > 12;
    return (
      <Movable id={id} off={[dx, dy]} w={lw} h={h} x={cx} y={cy} placing={L!.placing} name={lines[0]}>
        {tied && <line x1={x} y1={y} x2={cx - dx / k} y2={cy - dy / k} stroke={f.pal.muted} strokeWidth={w * 0.7} />}
        <LabelText lines={lines} x={cx} y={cy - h / 2 + lu * 0.95} u={lu} w={lw} on={on} fill={L!.ink ? 'var(--lbl)' : undefined} back={L!.o.back} pal={f.pal} />
      </Movable>
    );
  };
  /** A structure's label by the settings: on the first side with room, else upright above it as the names always are. */
  const stationLabel = (st: Profile['stations'][number], i: number, gap: number, on: boolean) => {
    const lines = L!.of(st);
    if (!lines.length) return null;
    const id = keyOf('s', st.id);
    const [x, yt, yb] = [sx(st.x), sy(st.top), sy(st.ground)];
    const { w: lw, h } = sizeOf(lines);
    const off = L!.moved(id);
    if (off) return label(id, lines, x + off[0], yt + off[1], x, yt, on);
    for (const side of sidesOf(L!.o.side)) {
      if (side === 'above') {
        if (gap <= lw * 1.1 && L!.o.avoid) continue;
        const cy = yt - lu * 0.2 - far - h / 2;
        taken.push([x - lw / 2, cy - h / 2 + lu * 0.05, x + lw / 2, cy + h / 2 - lu * 0.1]);
        return label(id, lines, x, cy, x, yt, on);
      }
      const b = boxAt(side, x, side === 'below' ? yb + f.u * 0.8 : yt, lw, h, Math.max(f.u * 0.3, (L!.o.gap / 12) * f.u));
      if (b.b <= f.bottom && (clearOf(rectOf(b)) || !L!.o.avoid)) return label(id, lines, (b.l + b.r) / 2, (b.t + b.b) / 2, x, yt, on);
    }
    // no room: turned on its side above the structure; the first line only when very crowded, and then not all of them
    if (!on && gap <= lu * 0.9 && i % Math.max(1, Math.ceil((lu * 0.9) / Math.max(gap, 0.01))) !== 0) return null;
    const cols = gap > lines.length * lu * 1.15 ? lines : lines.slice(0, 1);
    const len = Math.max(...cols.map((t) => textW(t, lu)));
    const wide = cols.length * lu * 1.15;
    const foot = yt - lu * 0.4 - far;
    taken.push([x - wide / 2 - lu * 0.03, foot - len, x + wide / 2 - lu * 0.17, foot + lu * 0.1]);
    const plate = on || L!.o.back === 'box';
    return (
      <Movable id={id} off={[0, foot - len / 2 - yt]} w={wide} h={len} x={x} y={foot - len / 2} placing={L!.placing} name={lines[0]}>
        {plate && <rect x={x - wide / 2} y={foot - len - lu * 0.3} width={wide} height={len + lu * 0.6} rx={lu * 0.15} fill={on ? SELECTED : f.pal.paper} stroke={on ? SELECTED_EDGE : f.pal.axis} strokeWidth={lu * 0.07} />}
        {cols.map((t, j) => <text key={j} fontSize={lu} transform={`translate(${x + (j - (cols.length - 1) / 2) * lu * 1.15 + lu * 0.35} ${foot}) rotate(-90)`} fill={on ? SELECTED_EDGE : L!.ink ? 'var(--lbl)' : undefined}>{t}</text>)}
      </Movable>
    );
  };
  const spanLabel = (s: ProfileSpan) => {
    const text = o.lengths ? L!.span(s) : [];
    if (!text.length) return null;
    const id = keyOf('c', s.id);
    const m = midOf(s);
    const off = L!.moved(id);
    if (off) return label(id, [text.join(' · ')], m.x + off[0], m.y + off[1], m.x, m.y);
    const room = Math.min(f.right, sx(s.x0 + s.length)) - Math.max(f.left, sx(s.x0));
    if (m.x <= f.left || m.x >= f.right) return null;
    // the whole text, or its first part where only that fits
    for (const t of new Set([text.join(' · '), text[0]])) {
      const lw = textW(t, lu);
      if (room <= lw * 1.15 && L!.o.avoid) continue;
      const at = [0.7, 1.8, 2.9, 4].map((n) => Math.max(f.top + lu, m.y - f.u * n - far)).find((v) => free([m.x - lw / 2, v - lu * 0.9, m.x + lw / 2, v + lu * 0.1]) || !L!.o.avoid);
      if (at != null) return label(id, [t], m.x, at - lu * 0.375, m.x, m.y);
    }
    return null;
  };
  return (
    <g fontSize={f.u} fill={f.pal.text} style={L?.ink ? { '--lbl': L.ink } as React.CSSProperties : undefined}>
      <clipPath id={clip}><rect x={f.left} y={f.top} width={f.right - f.left} height={f.bottom - f.top} /></clipPath>
      <g clipPath={`url(#${clip})`} fill="none">
        {f.pal.fill !== 'none' && ground.length > 0 && (
          <path fill={f.pal.fill} d={`M${ground[0][0]},${f.bottom} L${path(ground)} L${ground[ground.length - 1][0]},${f.bottom} Z`} />
        )}
        {groundRuns(spans).map((r) => (
          <polyline
            key={r.x0} data-layer={CAD.ground} stroke={f.pal.ground} strokeWidth={w * 1.6} strokeDasharray={r.surveyed ? undefined : modelDash(f.u)}
            points={path(r.pts.map((q) => [sx(q.x), sy(q.ground)]))}
          />
        ))}
        {spans.map((s) => {
          const j = judged.get(s.id) ?? s;
          const low = j.minClear && j.minClear.clear < j.minClear.need;
          // the same place on the wire as it is drawn: every condition is sampled alike
          const worst = j.minClear && (s.pts[j.pts.indexOf(j.minClear)] ?? j.minClear);
          const runs = o.clearance ? needRuns(j) : [];
          const hot = low && f.pal.cond == null ? f.pal.bad : f.pal.cond ?? VOLTAGES[s.voltage].color;
          return (
            <g key={s.id} data-layer={CAD.wires}>
              {o.wires && s.wires.map((wire, i) => (
                <polyline key={i} stroke={wire.kind ? f.pal.gw : hot} strokeWidth={wire.kind ? w * 0.9 : w} opacity={wire.kind ? 1 : 0.75} points={path(s.pts.map((q, k) => [sx(q.x), sy(wire.z[k])]))} />
              ))}
              {!o.wires && s.gw.length > 0 && <polyline stroke={f.pal.gw} strokeWidth={w} points={path(s.gw.map((q) => [sx(q.x), sy(q.z)]))} />}
              {o.selected?.has(s.id) && <Glow w={w * 6} points={path(s.pts.map((q) => [sx(q.x), sy(q.cond)]))} />}
              <polyline stroke={hot} strokeWidth={w * 1.7} points={path(s.pts.map((q) => [sx(q.x), sy(q.cond)]))} />
              {runs.map((r, i) => {
                const from = runs[i - 1]?.[runs[i - 1].length - 1];
                return (
                  <g key={i} data-layer={CAD.clearance} stroke={f.pal.clear} strokeWidth={w * 0.9}>
                    <polyline points={path(r.map((q) => [sx(q.x), sy(q.cond - q.need)]))} />
                    {/* a dashed riser where the clearance to keep changes */}
                    {from && <line x1={sx(r[0].x)} x2={sx(r[0].x)} y1={sy(from.cond - from.need)} y2={sy(r[0].cond - r[0].need)} strokeDasharray={`${f.u * 0.25} ${f.u * 0.2}`} />}
                  </g>
                );
              })}
              {low && worst && <circle data-layer={CAD.crossings} fill={f.pal.bad} cx={sx(worst.x)} cy={sy(worst.cond)} r={f.u * 0.35} />}
            </g>
          );
        })}
      </g>
      {stations.map((st, i) => {
        const x = sx(st.x);
        const on = !!o.selected?.has(st.id);
        const tw = textW(st.tag, f.u);
        const gap = Math.min(i ? x - sx(stations[i - 1].x) : Infinity, i < stations.length - 1 ? sx(stations[i + 1].x) - x : Infinity);
        const nx = !o.keepIn ? x : Math.max(f.left + tw / 2, Math.min(f.right - tw / 2, x));
        const upright = gap - Math.abs(nx - x) > tw * 1.1;
        // turned names are half a line wide on each side
        const tx = !o.keepIn ? x : Math.max(f.left + f.u * 0.6, Math.min(f.right - f.u * 0.4, x));
        // very crowded: every other name only
        const name = on || gap > f.u * 0.9 || i % Math.max(1, Math.ceil((f.u * 0.9) / Math.max(gap, 0.01))) === 0;
        const yt = sy(st.top);
        const yb = sy(st.ground);
        if (!L && name) taken.push(upright ? [nx - tw / 2, yt - f.u * 1.3, nx + tw / 2, yt - f.u * 0.3] : [tx - f.u * 0.6, yt - f.u * 0.4 - tw, tx + f.u * 0.4, yt - f.u * 0.3]);
        return (
          <g key={stationKey(st)} data-layer={CAD.structures} data-st={o.onStation && st.id} className="pp-st" onClick={o.onStation && ((e) => { e.stopPropagation(); o.onStation!(st.id, e); })}>
            {on && <><line x1={x} x2={x} y1={yb} y2={yt} stroke={SELECTED_EDGE} strokeWidth={w * 10} strokeLinecap="round" opacity={0.55} /><line x1={x} x2={x} y1={yb} y2={yt} stroke={SELECTED} strokeWidth={w * 7} strokeLinecap="round" /></>}
            <line x1={x} x2={x} y1={yb} y2={yt} stroke={on ? SELECTED_EDGE : f.pal.tower} strokeWidth={w * (st.strain ? 3 : 1.8)} />
            <path d={`M${x} ${yb} l${f.u * 0.3} ${f.u * 0.8} h${-f.u * 0.6} Z`} fill={f.pal.paper} stroke={f.pal.muted} strokeWidth={w * 0.7} />
            {o.onStation && <rect x={x - 6} y={yt - 4} width={12} height={Math.max(8, yb - yt + 8)} fill="transparent" />}
            {L ? stationLabel(st, i, gap, on) : name && (upright
              ? <text x={nx} y={yt - f.u * 0.4} textAnchor="middle">{st.tag}</text>
              : <text transform={`translate(${tx + f.u * 0.35} ${yt - f.u * 0.4}) rotate(-90)`}>{st.tag}</text>)}
          </g>
        );
      })}
      {o.crossings.filter(near(f)).map((c) => <CrossingMark key={c.key} c={c} f={f} free={clearOf} at={o.at} onClick={o.onCrossing} />)}
      {spans.map((s) => {
        // only where the text fits between the two structures, on this sheet
        const a = Math.max(f.left, sx(s.x0));
        const b = Math.min(f.right, sx(s.x0 + s.length));
        const half = s.x0 + s.length / 2;
        const im = s.pts.reduce((best, q, i) => (Math.abs(q.x - half) < Math.abs(s.pts[best].x - half) ? i : best), 0);
        const mid = s.pts[im];
        const x = sx(s.x0 + s.length / 2);
        const len = s.length.toFixed(2);
        const top = Math.max(...s.wires.map((q) => q.z[im]), mid.cond);
        const lw = textW(len, f.u);
        // above the wires; a little higher when another label is already there
        const y = !L && o.lengths && x > f.left && x < f.right && b - a > lw * 1.15
          ? [0.7, 1.8, 2.9, 4].map((n) => Math.max(f.top + f.u, sy(top) - f.u * n)).find((v) => free([x - lw / 2, v - f.u * 0.9, x + lw / 2, v + f.u * 0.1]))
          : undefined;
        // each stretch of the clearance line says what it keeps
        const runs = o.clearance ? needRuns(judged.get(s.id) ?? s) : [];
        const marks = runs.flatMap((r) => {
          const [r0, r1] = [r[0].x, r[r.length - 1].x];
          const c = (r0 + r1) / 2;
          const q = r.reduce((best, v) => (Math.abs(v.x - c) < Math.abs(best.x - c) ? v : best));
          const cx = sx(c);
          const low = sy(q.cond - q.need);
          const room = Math.min(f.right, sx(r1)) - Math.max(f.left, sx(r0));
          // a short stretch of land use has no room for the word
          const t = [`${q.need} m clearance`, ...(runs.length > 1 ? [`${q.need} m`] : [])].find((v) => {
            const cw = textW(v, f.u * 0.9);
            return cx - cw / 2 > f.left && cx + cw / 2 < f.right && room > cw * 1.25 && low < f.bottom && free([cx - cw / 2, low - f.u * 1.2, cx + cw / 2, low - f.u * 0.35]);
          });
          return t ? [{ t, x: cx, y: low - f.u * 0.45 }] : [];
        });
        return (
          <g key={s.id} data-layer={CAD.wires} textAnchor="middle">
            {L ? spanLabel(s) : y != null && <text x={x} y={y}>{len}</text>}
            {marks.map((m) => <text key={m.x} data-layer={CAD.clearance} fontSize={f.u * 0.9} fill={f.pal.clear} x={m.x} y={m.y}>{m.t}</text>)}
          </g>
        );
      })}
      {/* last, so the labels above keep their usual places */}
      {o.notes && <NoteMarks f={f} p={p} notes={o.notes} min={o.objectGap} at={o.at} foot={o.foot ?? 0} clip={clip} free={clearOf} onNote={o.onNote} />}
      {!!o.coverage?.surveyed && <SpanCoverage f={f} spans={spans} coverage={o.coverage} free={clearOf} />}
    </g>
  );
}

/** The surveyed share of each span, under its ground. A part of its own, so it only takes room the other labels leave. */
function SpanCoverage({ f, spans, coverage, free }: { f: Frame; spans: ProfileSpan[]; coverage: SurveyCoverage; free: (r: Rect) => boolean }) {
  const sx = sxOf(f);
  const sy = syOf(f);
  const u = f.u * 0.9;
  return (
    <g data-layer={CAD.ground} fontSize={u} fill={f.pal.muted} textAnchor="middle">
      {spans.map((s) => {
        const t = `${pctText(coverage.spans.get(s.id) ?? { pct: 0 })} surveyed`;
        const [a, b] = [Math.max(f.left, sx(s.x0)), Math.min(f.right, sx(s.x0 + s.length))];
        const w = textW(t, u);
        if (b - a < w * 1.3) return null;
        const x = (a + b) / 2;
        // below the lowest ground over the width of the text
        const over = s.pts.filter((q) => Math.abs(sx(q.x) - x) <= w / 2 + f.u);
        const y = Math.max(...(over.length ? over : s.pts).map((q) => sy(q.ground))) + f.u * 1.3;
        return y < f.bottom - f.u * 0.3 && free([x - w / 2, y - u, x + w / 2, y + u * 0.2]) ? <text key={s.id} x={x} y={y}>{t}</text> : null;
      })}
    </g>
  );
}

/**
 * A crossing line: its wire as a dot, and the measured gaps to our earth wire and conductor.
 * Where no room is left for the text only the dot is drawn, with the values in its tooltip.
 */
function CrossingMark({ c, f, free, at, onClick }: { c: PlacedCrossing; f: Frame; free: (r: Rect) => boolean; at?: Condition; onClick?: (c: PlacedCrossing) => void }) {
  const x = sxOf(f)(c.x);
  const sy = syOf(f);
  const y = sy(c.z);
  const near = c.gw && (!c.cond || c.gw.gap === c.gap) ? c.gw : c.cond!;
  const y2 = sy(near.z);
  const up = y < y2; // the other line passes above
  const ink = c.low ? f.pal.bad : f.pal.text;
  const a = f.u * 0.22;
  const small = f.u * 0.9;
  const gaps = [c.gw && `OPGW ${c.gw.gap.toFixed(2)}`, c.cond && `Cond. ${c.cond.gap.toFixed(2)}`].filter(Boolean) as string[];
  const w = Math.max(textW(c.label, f.u), ...gaps.map((g) => textW(g, small)));
  const h = f.u * (gaps.length + 1);
  // beside the dot, else further out on the side away from our wires
  const tops = up ? [-h * 0.75, -h * 1.3, 0.1 * h, 0.5 * h, h, -h * 2] : [0, -h * 0.4, h * 0.7, -h];
  const spot = tops.flatMap((t) => [x + f.u * 0.6, x - f.u * 0.6 - w, x - w / 2].map((l) => [l, y + t] as const))
    .find(([l, t]) => t > f.top && (l !== x - w / 2 || t + h < y - f.u * 0.4) && free([l, t, l + w, t + h]));
  // text that had to move away from its dot is tied to it by a thin line
  const apart = spot && (spot[1] > y + f.u * 0.5 || spot[1] + h < y - f.u * 0.5);
  return (
    <g data-layer={CAD.crossings} className="pp-st" fill={ink} onClick={onClick && ((e) => { e.stopPropagation(); onClick(c); })}>
      <line x1={x} x2={x} y1={y} y2={y2} stroke={ink} strokeWidth={f.u * 0.07} />
      {Math.abs(y - y2) > a * 5 && <path d={`M${x} ${y2} l${a} ${up ? -a * 2.6 : a * 2.6} h${-2 * a} Z`} />}
      {apart && <line x1={x} y1={y} x2={spot[0] > x ? spot[0] : spot[0] + w} y2={spot[1] + f.u * 0.5} stroke={ink} strokeWidth={f.u * 0.05} strokeDasharray={`${f.u * 0.3} ${f.u * 0.2}`} />}
      <circle cx={x} cy={y} r={f.u * 0.4} fill={kvColor(c.kv)} />
      {spot && (
        <g stroke={f.pal.paper} strokeWidth={f.u * 0.25} paintOrder="stroke" strokeLinejoin="round">
          <text x={spot[0]} y={spot[1] + f.u * 0.85}>{c.label}</text>
          {gaps.map((g, i) => <text key={g} x={spot[0]} y={spot[1] + f.u * (i + 1.85)} fontSize={small}>{g}</text>)}
        </g>
      )}
      <title>{`${c.label} at ${c.z.toFixed(2)} m: gap ${gaps.join(', ')} m${at ? ` ${CONDITION_LABEL[at].toLowerCase()}` : ''}${c.min ? ` (minimum ${c.min} m)` : ''}`}</title>
    </g>
  );
}

// ------------------------------------------------------------------ structure data

interface Block { id: string; x: number; at: number; lane: number; lines: string[] }
export const BLOCK_ROWS = 7;

/** Text blocks of the structures shown, side by side in as few rows as needed; null = they don't fit. */
export function layoutBlocks(f: Frame, p: Profile, structures: Record<string, Structure>, crs: CrsId, maxLanes: number): { blocks: Block[]; lanes: number } | null {
  const sx = sxOf(f);
  const list = p.stations.filter(near(f));
  if (list.length > 60) return null;
  const items = list.map((s) => {
    const st = structures[s.id];
    const c = projectSt(st, crs);
    const lines = [
      s.tag, st.typeCode ?? DEF_BY_ID[st.defId].short, `sta=${s.x.toFixed(2)}`, `X=${c.easting.toFixed(2)}`, `Y=${c.northing.toFixed(2)}`,
      `ht=${structureHeight(st).toFixed(2)} ele=${hasElev(st) ? st.elev.toFixed(2) : '?'}`, ...(s.deflection == null ? [] : [`line angle=${dms(s.deflection)}`]),
    ];
    return { id: s.id, at: sx(s.x), lines, w: Math.max(...lines.map((l) => textW(l, f.u))) + f.u * 0.9 };
  });
  for (let lanes = 1; lanes <= maxLanes; lanes++) {
    const blocks: Block[] = [];
    let ok = true;
    for (let lane = 0; lane < lanes && ok; lane++) {
      const row = items.filter((_, i) => i % lanes === lane);
      const xs: number[] = [];
      let end = f.left;
      row.forEach((b, i) => { xs[i] = Math.max(b.at, end); end = xs[i] + b.w; });
      let lim = f.right + f.u * 4;
      for (let i = row.length - 1; i >= 0; i--) { xs[i] = Math.min(xs[i], lim - row[i].w); lim = xs[i]; }
      if (row.length && xs[0] < f.left - 0.01) ok = false;
      row.forEach((b, i) => blocks.push({ id: b.id, x: xs[i], at: b.at, lane, lines: b.lines }));
    }
    if (ok) return { blocks, lanes };
  }
  return null;
}

/** A line that comes back to where it starts has its first structure twice. */
export const stationKey = (s: { id: string; x: number }) => (s.x ? s.id : `${s.id}-start`);

export function StructureBlocks({ f, y, layout }: { f: Frame; y: number; layout: { blocks: Block[]; lanes: number } }) {
  const h = (BLOCK_ROWS + 0.6) * f.u;
  return (
    <g data-layer={CAD.structures} fontSize={f.u} fill={f.pal.text}>
      {layout.blocks.map((b, n) => (
        <g key={`${n}-${b.id}`}>
          {b.lines.map((l, i) => <text key={i} x={b.x + f.u * 0.3} y={y + b.lane * h + (i + 0.9) * f.u} fontWeight={i ? undefined : 600}>{l}</text>)}
          {b.lane === layout.lanes - 1 && <path d={`M${b.x + f.u * 0.3} ${f.top - f.u * 0.7} L${b.at} ${f.top}`} stroke={f.pal.muted} strokeWidth={f.u * 0.05} fill="none" />}
        </g>
      ))}
    </g>
  );
}
export const blocksHeight = (lanes: number, u: number) => lanes * (BLOCK_ROWS + 0.6) * u + u * 0.7;

/** The run of the line drawn straight, with every turn and span length written on it. */
export function StraightStrip({ f, y, p, onStation, labels: L, selected }: { f: Frame; y: number; p: Profile; onStation?: OnStation; labels?: ProfileLabels; selected?: Set<string> }) {
  const u = f.u * (L?.k ?? 1);
  const m = L ? L.o.symbolSize / 14 : 1;
  const lengths = !L || (L.o.spansInProfile && L.o.spanFields.includes('length'));
  const sx = sxOf(f);
  const clamp = (x: number) => Math.max(f.left, Math.min(f.right, sx(x)));
  return (
    <g fontSize={f.u} fill={f.pal.muted}>
      <text x={4} y={y + 4} fontWeight={700}>PLAN</text>
      {p.spans.filter(shown(f)).map((s) => (
        <g key={s.id}>
          {selected?.has(s.id) && <Glow w={8} points={`${clamp(s.x0)},${y} ${clamp(s.x0 + s.length)},${y}`} />}
          <line x1={clamp(s.x0)} x2={clamp(s.x0 + s.length)} y1={y} y2={y} stroke={VOLTAGES[s.voltage].color} strokeWidth={2.5} />
          {lengths && sx(s.x0 + s.length) - sx(s.x0) > 34 * (L?.k ?? 1) && near(f)({ x: s.x0 + s.length / 2 }) && <text x={sx(s.x0 + s.length / 2)} y={y - 6} fontSize={u} textAnchor="middle">{s.length.toFixed(s.length < 100 ? 1 : 0)} m</text>}
        </g>
      ))}
      {p.stations.filter(near(f)).map((st) => {
        const d = st.deflection;
        return (
          <g key={stationKey(st)} data-st={st.id} className="pp-st" onClick={(e) => { e.stopPropagation(); onStation?.(st.id, e); }}>
            {selected?.has(st.id) && <Ring x={sx(st.x)} y={y} r={8 * m} />}
            {L?.o.symbols === 'icons' ? <IconMark name={L.icon(st.id)} x={sx(st.x)} y={y} size={18 * m} ink={f.pal.text} halo={f.pal.paper} /> : st.strain
              ? <rect x={sx(st.x) - 4 * m} y={y - 4 * m} width={8 * m} height={8 * m} fill={f.pal.paper} stroke={f.pal.text} strokeWidth={1.3} />
              : <circle cx={sx(st.x)} cy={y} r={3 * m} fill={f.pal.paper} stroke={f.pal.text} strokeWidth={1.3} />}
            {d != null && Math.abs(d) >= 0.5 && (
              <text x={sx(st.x)} y={y + 17} textAnchor="middle" fill={Math.abs(d) > 30 ? 'var(--bad)' : f.pal.text}>{Math.abs(d).toFixed(1)}° {d > 0 ? 'R' : 'L'}</text>
            )}
          </g>
        );
      })}
    </g>
  );
}
