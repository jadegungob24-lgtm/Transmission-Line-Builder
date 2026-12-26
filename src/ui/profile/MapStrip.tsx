import type { OnStation } from './draw';
import { Glow, IconMark, LabelText, ProfileLabels, Ring } from './labels';
import { useEffect, useId, useMemo, useState } from 'react';
import { VOLTAGES } from '../../catalog/voltages';
import { enuOffset, LL, mercScale, mercX, mercY } from '../../core/geo';
import { buildRowCorridorsGeo } from '../../core/row';
import type { Span, Structure } from '../../core/types';
import type { LineNote, LineNotes, PlacedNote } from '../../network/lineNotes';
import { pointOnLine, Profile } from '../../network/profile';
import { CAD, Frame, kvColor, PlacedCrossing, textW } from './draw';
import { stripNotes, NoteDot } from './notes';

// The satellite picture under the profile: the same stretch of the line, turned so it
// runs left to right. It is put together from map tiles on its own canvas, so the
// main map does not move.

export interface Box { x: number; y: number; w: number; h: number }
interface View { c: LL; cos: number; sin: number; /** metres per drawing unit */ m: number; box: Box }

const TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile';
const CREDIT = 'Imagery © Esri, Maxar, Earthstar Geographics';

export function viewOf(p: Profile, structures: Record<string, Structure>, x0: number, x1: number, box: Box): View {
  const a = Math.max(0, x0);
  const b = Math.min(p.length, x1);
  const at = [a, ...p.stations.filter((s) => s.x > a && s.x < b).map((s) => s.x), b].map((x) => pointOnLine(p, structures, x));
  const first = at[0];
  const pts = at.map((q) => enuOffset(first, q));
  const [ex, ny] = pts[pts.length - 1];
  const len = Math.hypot(ex, ny) || 1;
  // a line that comes back to where it starts has no direction of its own: north is up
  const cos = ex || ny ? ex / len : 1;
  const sin = ny / len;
  const rx = pts.map(([e, n]) => e * cos + n * sin);
  const ry = pts.map(([e, n]) => -e * sin + n * cos);
  const lo = [Math.min(...rx), Math.min(...ry)];
  const hi = [Math.max(...rx), Math.max(...ry)];
  // a sheet can start before the line or end after it: leave the same gap here as in the profile
  const mx = (lo[0] - (a - x0) + hi[0] + (x1 - b)) / 2;
  const my = (lo[1] + hi[1]) / 2;
  // same scale as the profile above, unless the line wanders too far sideways for the strip
  const m = Math.max((x1 - x0) / box.w, Math.max(mx - lo[0], hi[0] - mx) / (box.w * 0.49), (hi[1] - lo[1]) / (box.h * 0.72));
  const e = mx * cos - my * sin;
  const n = mx * sin + my * cos;
  const s = mercScale(first.lat);
  const X = mercX(first.lng) + e * s;
  const Y = mercY(first.lat) - n * s;
  const c = { lng: X * 360 - 180, lat: (360 / Math.PI) * Math.atan(Math.exp(((180 - Y * 360) * Math.PI) / 180)) - 90 };
  return { c, cos, sin, m, box };
}

export const place = (v: View) => (q: LL): [number, number] => {
  const [e, n] = enuOffset(v.c, q);
  return [v.box.x + v.box.w / 2 + (e * v.cos + n * v.sin) / v.m, v.box.y + v.box.h / 2 - (-e * v.sin + n * v.cos) / v.m];
};

/** The north arrow goes in the corner farthest from the line; `track` = its structures on the drawing. */
export function arrowAt(track: [number, number][], { x, y, w, h }: Box, u: number): [number, number] {
  const gap = (q: [number, number]) => Math.min(...track.slice(1).map((b, i) => {
    const a = track[i];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(a[0] + dx * t - q[0], a[1] + dy * t - q[1]);
  }));
  const corners: [number, number][] = [[x + w - u * 3, y + u * 3], [x + u * 3, y + u * 3], [x + u * 3, y + h - u * 3]];
  return corners.find((q) => gap(q) > u * 7) ?? corners.reduce((a, b) => (gap(b) > gap(a) ? b : a));
}

const tiles = new Map<string, Promise<HTMLImageElement | null>>();
function tile(z: number, x: number, y: number) {
  const url = `${TILES}/${z}/${y}/${x}`;
  let t = tiles.get(url);
  if (!t) {
    if (tiles.size > 400) tiles.delete(tiles.keys().next().value!);
    t = new Promise((done) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => done(img);
      img.onerror = () => { tiles.delete(url); done(null); };
      img.src = url;
    });
    tiles.set(url, t);
  }
  return t;
}

const pictures = new Map<string, string>();
const keyOf = (v: View, px: number) => [v.c.lng.toFixed(7), v.c.lat.toFixed(7), v.cos.toFixed(6), v.sin.toFixed(6), v.m.toFixed(5), v.box.w, v.box.h, px].join();

/**
 * Draw the picture at `px` pixels per drawing unit; null if no tile could be loaded.
 * While tiles are still on their way, `part` gets the picture as far as it has come.
 */
async function picture(v: View, px: number, part?: (url: string) => void): Promise<string | null> {
  const key = keyOf(v, px);
  const had = pictures.get(key);
  if (had) return had;
  const W = Math.round(v.box.w * px);
  const H = Math.round(v.box.h * px);
  const k = mercScale(v.c.lat); // map units (0–1) per metre
  const mpp = v.m / px;
  const cx = mercX(v.c.lng);
  const cy = mercY(v.c.lat);
  const hw = (W / 2) * mpp;
  const hh = (H / 2) * mpp;
  const ex = (hw * Math.abs(v.cos) + hh * Math.abs(v.sin)) * k;
  const ey = (hw * Math.abs(v.sin) + hh * Math.abs(v.cos)) * k;
  let z = Math.max(1, Math.min(18, Math.ceil(Math.log2(1 / (256 * mpp * k)) - 0.4)));
  const cover = () => { const n = 2 ** z; return [Math.floor((cx - ex) * n), Math.floor((cx + ex) * n), Math.floor((cy - ey) * n), Math.floor((cy + ey) * n)]; };
  let [x0, x1, y0, y1] = cover();
  while ((x1 - x0 + 1) * (y1 - y0 + 1) > 90 && z > 1) { z--; [x0, x1, y0, y1] = cover(); }
  const n = 2 ** z;
  type Got = { x: number; y: number; img: HTMLImageElement | null };
  const jobs: Promise<Got>[] = [];
  const got: Got[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push(tile(z, x, y).then((img) => { const q = { x, y, img }; got.push(q); return q; }));
  let shown = 0;
  const early = part && window.setInterval(() => {
    const now = got.filter((q) => q.img).length;
    if (now === shown) return;
    shown = now;
    const url = draw();
    if (url) part(url);
  }, 400);
  await Promise.all(jobs);
  window.clearInterval(early);
  if (!got.some((q) => q.img)) return null;
  const url = draw();
  // a missing tile may load next time, so only complete pictures are kept
  if (url && got.every((q) => q.img)) {
    if (pictures.size > 60) pictures.delete(pictures.keys().next().value!);
    pictures.set(key, url);
  }
  return url;

  function draw(): string | null {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.fillStyle = '#55604f';
    g.fillRect(0, 0, W, H);
    const s = 1 / (k * mpp); // pixels per map unit
    // map x runs east and map y runs south
    g.setTransform(v.cos, v.sin, -v.sin, v.cos, W / 2, H / 2);
    for (const { x, y, img } of got) if (img) g.drawImage(img, (x / n - cx) * s, (y / n - cy) * s, s / n + 0.6, s / n + 0.6);
    return canvas.toDataURL('image/jpeg', 0.86);
  }
}

export function MapStrip({ f, box, p, structures, spans, crossings, notes, px, onReady, onStation, onNote, labels: L, selected, keepIn }: {
  f: Frame; box: Box; p: Profile; structures: Record<string, Structure>; spans: Record<string, Span>; crossings: PlacedCrossing[];
  notes?: LineNotes;
  /** Picture pixels per drawing unit. */
  px: number;
  onReady?: (ok: boolean) => void;
  onStation?: OnStation;
  onNote?: (n: LineNote, q?: PlacedNote) => void;
  /** The label settings, and what is selected: on screen only. */
  labels?: ProfileLabels;
  selected?: Set<string>;
  /** Names stay inside the picture and off its credit. */
  keepIn?: boolean;
}) {
  const clip = useId();
  const v = useMemo(() => viewOf(p, structures, f.x0, f.x1, box), [p, structures, f.x0, f.x1, box.x, box.y, box.w, box.h]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = keyOf(v, px);
  const [pic, setPic] = useState<{ key: string; url: string | null } | null>(() => (pictures.has(key) ? { key, url: pictures.get(key)! } : null));
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      void picture(v, px, (url) => { if (live) setPic({ key, url }); }).catch(() => null).then((url) => {
        if (!live) return;
        setPic({ key, url });
        onReady?.(url != null);
      });
    }, pictures.has(key) ? 0 : 150);
    return () => { live = false; window.clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const to = place(v);
  // a line that comes back to where it starts has that structure once on the map
  const places = p.stations.length > 1 && p.stations[0].id === p.stations[p.stations.length - 1].id ? p.stations.slice(1) : p.stations;
  const line = (q: LL[]) => q.map((c) => to(c).map((n) => n.toFixed(2)).join()).join(' ');
  const mine = useMemo(() => new Set(p.stations.map((s) => s.id)), [p]);
  const corridors = useMemo(() => buildRowCorridorsGeo(structures, spans), [structures, spans]);
  const { x, y, w, h } = box;
  const u = f.u;
  const halo = { stroke: '#000', strokeWidth: u * 0.22, strokeOpacity: 0.65, paintOrder: 'stroke' as const, strokeLinejoin: 'round' as const };
  const inside = ([a, b]: [number, number]) => a > x && a < x + w && b > y && b < y + h;
  const north = (Math.atan2(v.sin, v.cos) * 180) / Math.PI;
  const taken: { x: number; y: number; w: number }[] = [];
  /** Width of the credit in the corner; the DWG has a longer note in its place. */
  const creditW = keepIn ? textW(CREDIT, u * 0.7) * 1.4 : 0;
  const free = (q: { x: number; y: number; w: number }) => {
    if (keepIn && (q.x < x + u * 0.2 || q.x + q.w * 1.1 > x + w - u * 0.2 || q.y - u < y || q.y + u * 0.3 > y + h || (q.x + q.w * 1.1 > x + w - creditW && q.y + u * 0.3 > y + h - u * 1.5))) return false;
    if (taken.some((t) => Math.abs(t.y - q.y) < u * 1.05 && q.x < t.x + t.w && t.x < q.x + q.w)) return false;
    taken.push(q);
    return true;
  };
  // crossings at one place share a dot, so its label names them all
  const dots: { key: string; at: [number, number]; kv: PlacedCrossing['kv']; labels: string[] }[] = [];
  for (const c of crossings) {
    const at = to(c);
    if (!inside(at)) continue;
    const same = dots.find((d) => Math.hypot(d.at[0] - at[0], d.at[1] - at[1]) < u * 0.5);
    if (!same) dots.push({ key: c.key, at, kv: c.kv, labels: [c.label] });
    else if (!same.labels.includes(c.label)) same.labels.push(c.label);
  }
  const arrow = arrowAt(p.stations.map((s) => to(structures[s.id])), box, u);
  /** A structure by the label settings: its symbol, and as much of its label as there is room for. */
  const stationMark = (s: Profile['stations'][number], at: [number, number]) => {
    const { o } = L!;
    const lu = u * L!.k;
    const m = o.symbolSize / 14;
    const all = L!.of(s);
    const gap = u * (0.6 + (o.gap - 6) / 12) + (m - 1) * u * 0.35;
    let mark: { lines: string[]; x: number; y: number; w: number } | undefined;
    for (const lines of all.length > 1 ? [all, all.slice(0, 1)] : all.length ? [all] : []) {
      const lw = Math.max(...lines.map((t) => textW(t, lu)));
      const tall = (lines.length - 1) * lu * 1.15;
      // the rows it takes, so another label on any of them counts
      const rows = (a: number, b: number) => Array.from({ length: Math.ceil((tall + lu) / u) }, (_, i) => ({ x: at[0] + a, y: at[1] + b + i * u, w: lw }));
      // several lines only where they are all on the picture
      const whole = (r: { y: number }[]) => lines.length === 1 || (r[0].y - lu > y && r[0].y + tall < y + h);
      const clear = (r: { x: number; y: number; w: number }[]) => !r.some((q) => taken.some((t) => Math.abs(t.y - q.y) < u * 1.05 && q.x < t.x + t.w && t.x < q.x + q.w));
      const spot = [[gap, -u * 0.5 - tall], [gap, u * 1.2 * L!.k], [-lw - gap, -u * 0.5 - tall], [-lw - gap, u * 1.2 * L!.k]].map(([a, b]) => rows(a, b)).find((r) => whole(r) && (clear(r) || !o.avoid));
      if (!spot) continue;
      taken.push(...spot);
      mark = { lines, x: spot[0].x + lw / 2, y: spot[0].y, w: lw };
      break;
    }
    const a = u * 0.35 * m;
    const edge = { fill: '#ff2fd0', stroke: '#fff', strokeWidth: u * 0.08 };
    return (
      <g key={s.id} data-layer={CAD.structuresPlan} data-st={onStation && s.id} className="pp-st" onClick={onStation && ((e) => { e.stopPropagation(); onStation(s.id, e); })}>
        {o.symbols === 'icons' ? <IconMark name={L!.icon(s.id)} x={at[0]} y={at[1]} size={u * 1.9 * m} ink="#fff" halo="#0b0f13" />
          : o.symbols === 'shapes' && !s.strain ? <circle cx={at[0]} cy={at[1]} r={a * 1.1} {...edge} />
            : <rect x={at[0] - a} y={at[1] - a} width={a * 2} height={a * 2} {...edge} />}
        {mark && <LabelText {...mark} u={lu} on={selected?.has(s.id)} fill={o.color ?? '#fff'} halo={o.color} back={o.back} pal={f.pal} />}
      </g>
    );
  };
  return (
    <g fontSize={u} data-layer={CAD.marksPlan}>
      <clipPath id={clip}><rect x={x} y={y} width={w} height={h} /></clipPath>
      <rect data-cad="skip" x={x} y={y} width={w} height={h} fill="#4d584a" />
      <g clipPath={`url(#${clip})`}>
        {pic?.key === key && pic.url && <image href={pic.url} x={x} y={y} width={w} height={h} preserveAspectRatio="none" />}
        {corridors.map((c, i) => (
          <g key={i} data-layer={CAD.corridor} fill="none" stroke="#35e0f0" strokeWidth={u * 0.1} strokeDasharray={`${u} ${u * 0.4}`}>
            <polyline points={line(c.left)} />
            <polyline points={line(c.right)} />
          </g>
        ))}
        {Object.values(spans).filter((s) => structures[s.a] && structures[s.b] && !(mine.has(s.a) && mine.has(s.b))).map((s) => (
          <polyline key={s.id} data-layer={CAD.route} fill="none" stroke={VOLTAGES[s.voltage].color} strokeWidth={u * 0.13} points={line([structures[s.a], structures[s.b]])} />
        ))}
        <polyline data-layer={CAD.route} fill="none" stroke="#ff2fd0" strokeWidth={u * 0.2} points={line(p.stations.map((s) => structures[s.id]))} />
        {selected && p.spans.filter((s) => selected.has(s.id)).map((s) => <Glow key={s.id} w={u * 0.7} points={line([structures[s.from], structures[s.to]])} />)}
        {selected && places.filter((s) => selected.has(s.id)).map((s) => { const [cx, cy] = to(structures[s.id]); return <Ring key={s.id} x={cx} y={cy} r={u * 0.95} />; })}
        {places.map((s) => {
          const at = to(structures[s.id]);
          if (!inside(at)) return null;
          if (L) return stationMark(s, at);
          const tw = textW(s.tag, u);
          const spot = [[u * 0.6, -u * 0.5], [u * 0.6, u * 1.2], [-tw - u * 0.6, -u * 0.5], [-tw - u * 0.6, u * 1.2]].map(([a, b]) => ({ x: at[0] + a, y: at[1] + b, w: tw })).find(free);
          return (
            <g key={s.id} data-layer={CAD.structuresPlan} data-st={onStation && s.id} className="pp-st" onClick={onStation && ((e) => { e.stopPropagation(); onStation(s.id, e); })}>
              <rect x={at[0] - u * 0.35} y={at[1] - u * 0.35} width={u * 0.7} height={u * 0.7} fill="#ff2fd0" stroke="#fff" strokeWidth={u * 0.08} />
              {spot && <text x={spot.x} y={spot.y} fill="#fff" {...halo}>{s.tag}</text>}
            </g>
          );
        })}
        {dots.map(({ key: id, at, kv, labels }) => {
          const label = labels.join(' / ');
          const tw = textW(label, u * 0.9);
          const spot = [[u * 0.7, u * 0.35], [-tw - u * 0.7, u * 0.35], [u * 0.5, u * 1.5], [u * 0.5, -u]].map(([a, b]) => ({ x: at[0] + a, y: at[1] + b, w: tw })).find(free);
          return (
            <g key={id} data-layer={CAD.crossingsPlan}>
              <circle cx={at[0]} cy={at[1]} r={u * 0.4} fill={kvColor(kv)} stroke="#fff" strokeWidth={u * 0.1} />
              {spot && <text x={spot.x} y={spot.y} fontSize={u * 0.9} fill="#fff" {...halo}>{label}</text>}
            </g>
          );
        })}
        {notes && stripNotes(f, p, structures, notes).map(({ note, q, label, line: along, at: c, dir }) => {
          let at = to(c);
          let pts = along.map(to);
          if (dir) {
            // an underground part goes on in the direction of the last span, not to scale
            const from = to(dir);
            const len = Math.hypot(at[0] - from[0], at[1] - from[1]) || 1;
            const end: [number, number] = [at[0] + ((at[0] - from[0]) / len) * u * 3, at[1] + ((at[1] - from[1]) / len) * u * 3];
            pts = [at, end];
            at = [(at[0] + end[0]) / 2, (at[1] + end[1]) / 2];
          }
          if (!inside(at)) return null;
          const tw = textW(label, u * 0.9);
          const spot = [[u * 0.7, u * 0.35], [-tw - u * 0.7, u * 0.35], [-tw / 2, u * 1.5], [-tw / 2, -u * 0.8], [u * 0.5, u * 2.4], [u * 0.5, -u * 1.9]]
            .map(([a, b]) => ({ x: at[0] + a, y: at[1] + b, w: tw })).filter((s) => s.x > x && s.x + tw < x + w && s.y - u * 0.8 > y && s.y < y + h).find(free);
          return (
            <g key={note.id} data-layer={CAD.crossingsPlan} className={onNote && 'pp-st'} onClick={onNote && ((e) => { e.stopPropagation(); onNote(note, q); })}>
              <NoteDot kind={note.kind} at={at} line={pts} u={u} />
              {spot && <text x={spot.x} y={spot.y} fontSize={u * 0.9} fill="#fff" {...halo}>{label}</text>}
              <title>{label}</title>
            </g>
          );
        })}
        {pic?.key === key && !pic.url && <text data-cad="skip" x={x + w / 2} y={y + u * 1.6} textAnchor="middle" fill="#fff" {...halo}>The satellite picture could not be loaded</text>}
        <g transform={`translate(${arrow[0]} ${arrow[1]}) rotate(${north})`} fill="#fff" {...halo}>
          <path d={`M0 ${-u * 1.2} L${u * 0.5} ${u * 0.9} L0 ${u * 0.5} L${-u * 0.5} ${u * 0.9} Z`} />
          <text y={u * 1.9} textAnchor="middle" fontWeight={700}>N</text>
        </g>
        <text data-cad="skip" x={x + w - u * 0.4} y={y + h - u * 0.4} textAnchor="end" fontSize={u * 0.7} fill="#fff" {...halo}>{CREDIT}</text>
      </g>
      <rect x={x} y={y} width={w} height={h} fill="none" stroke={f.pal.axis} strokeWidth={u * 0.08} />
    </g>
  );
}
