import { enuOffset } from '../../core/geo';
import type { Structure } from '../../core/types';
import { chainage, pointOnLine, Profile } from '../../network/profile';
import { textW } from '../profile/draw';
import type { SheetPart } from './plan';

// The whole line seen from above, north up, with the part on this sheet marked. Drawn from the
// project's own coordinates in a space of its own beside the tables, so it covers nothing.

type Pt = [x: number, y: number];
const U = 1.9;
/** Height it takes in the side panel (mm). */
export const KEY_H = 46;
/** Kept free on the right for the north arrow. */
const ARROW = 9;
const path = (pts: Pt[]) => pts.map((p) => p.map((n) => n.toFixed(2)).join()).join(' ');

export function KeyPlan({ x, y, w, p, structures, part }: { x: number; y: number; w: number; p: Profile; structures: Record<string, Structure>; part: SheetPart }) {
  const box = { x: x + 3, y: y + 6.5, w: w - ARROW - 6, h: KEY_H - 15 };
  const first = structures[p.stations[0].id];
  const flat = p.stations.map((s) => enuOffset(first, structures[s.id]));
  const [e0, e1] = [Math.min(...flat.map((q) => q[0])), Math.max(...flat.map((q) => q[0]))];
  const [n0, n1] = [Math.min(...flat.map((q) => q[1])), Math.max(...flat.map((q) => q[1]))];
  // room for the two names around the line itself
  const k = Math.min((box.w - 8) / (e1 - e0 || 1), (box.h - 6) / (n1 - n0 || 1));
  const to = ([e, n]: [number, number]): Pt => [box.x + box.w / 2 + (e - (e0 + e1) / 2) * k, box.y + box.h / 2 - (n - (n0 + n1) / 2) * k];
  const track = flat.map(to);
  const [a, b] = [Math.max(0, part.x0), Math.min(p.length, part.x1)];
  const at = (m: number) => to(enuOffset(first, pointOnLine(p, structures, m)));
  const here = [at(a), ...p.stations.flatMap((s, i) => (s.x > a && s.x < b ? [track[i]] : [])), at(b)];
  /** How far a text at this place stays from the line. */
  const clear = (l: number, base: number, tw: number) => Math.min(...track.map(([px, py]) => Math.hypot(Math.max(l - px, 0, px - l - tw), Math.max(base - U * 0.75 - py, 0, py - base))));
  const taken: { l: number; base: number; tw: number }[] = [];
  const names = [0, p.stations.length - 1].flatMap((i, n) => {
    if (n && p.stations[i].id === p.stations[0].id) return [];
    const tag = p.stations[i].tag;
    const tw = Math.min(textW(tag, U), box.w);
    const [px, py] = track[i];
    const spots = [[px + 1.6, py + U * 0.35], [px - 1.6 - tw, py + U * 0.35], [px - tw / 2, py - 1.6], [px - tw / 2, py + 1.6 + U * 0.75]].map(([l, base]) => ({
      l: Math.max(box.x, Math.min(box.x + box.w - tw, l)), base: Math.max(box.y + U * 0.75, Math.min(box.y + box.h, base)), tw,
    }));
    const free = spots.filter((s) => !taken.some((t) => Math.abs(t.base - s.base) < U && s.l < t.l + t.tw && t.l < s.l + tw));
    if (!free.length) return [];
    const best = free.reduce((q, r) => (clear(r.l, r.base, tw) > clear(q.l, q.base, tw) + 0.01 ? r : q));
    taken.push(best);
    return [{ ...best, tag }];
  });
  const north: Pt = [x + w - ARROW / 2, y + 12];
  return (
    <g fontSize={U} data-key-plan="">
      <text x={x} y={y + 4} fontSize={2.3} fontWeight={700}>KEY PLAN, NOT TO SCALE</text>
      <polyline points={path(track)} fill="none" stroke="#000" strokeWidth={0.18} />
      <polyline points={path(here)} fill="none" stroke="#e00000" strokeWidth={0.8} />
      {[0, track.length - 1].map((i) => <circle key={i} cx={track[i][0]} cy={track[i][1]} r={0.5} fill="#000" />)}
      {names.map((t) => <text key={t.tag} x={t.l} y={t.base}>{t.tag}</text>)}
      <path d={`M${north[0]} ${north[1] - 3} L${north[0] + 1.2} ${north[1] + 2} L${north[0]} ${north[1] + 1} L${north[0] - 1.2} ${north[1] + 2} Z`} fill="#000" />
      <text x={north[0]} y={north[1] + 4.6} textAnchor="middle" fontWeight={700}>N</text>
      <line x1={x} x2={x + 8} y1={y + KEY_H - 4} y2={y + KEY_H - 4} stroke="#e00000" strokeWidth={0.8} />
      <text x={x + 10} y={y + KEY_H - 3.3}>{`THIS SHEET, STATION ${chainage(a)} TO ${chainage(b)}`}</text>
    </g>
  );
}
