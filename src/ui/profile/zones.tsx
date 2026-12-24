import { useId } from 'react';
import { LAND_USE_LABEL, LandUse } from '../../core/lineDesign';
import { chainage, Profile } from '../../network/profile';
import { CAD, Frame, Palette, sxOf, textW } from './draw';

// Land use along the foot of the profile, on screen and on the printed sheets: one
// patterned box for each zone, with its use and the clearance to keep there.

/** One zone of land use along the line, joined over the spans it runs through. */
export interface ZoneRun { id: string; use: LandUse; x0: number; x1: number; need: number; lane: number }

/** The zones of a line; ones that overlap go in separate rows, as far as `lanes` allows. */
export function zoneRuns(p: Profile, lanes: number): ZoneRun[] {
  const by = new Map<string, ZoneRun>();
  for (const z of p.spans.flatMap((s) => s.zones)) {
    const had = by.get(z.id);
    if (!had) { by.set(z.id, { ...z, lane: 0 }); continue; }
    had.x0 = Math.min(had.x0, z.x0);
    had.x1 = Math.max(had.x1, z.x1);
    had.need = Math.max(had.need, z.need);
  }
  const ends: number[] = [];
  const out = [...by.values()].sort((a, b) => a.x0 - b.x0 || b.x1 - a.x1);
  for (const z of out) {
    const at = ends.findIndex((x) => x <= z.x0 + 0.05);
    z.lane = Math.min(lanes - 1, at < 0 ? ends.length : at);
    ends[z.lane] = Math.max(ends[z.lane] ?? 0, z.x1);
  }
  return out;
}

const LANE = 1.6;
/** Height of the band, in text heights. */
export const bandRows = (runs: ZoneRun[]) => (runs.length ? (Math.max(...runs.map((z) => z.lane)) + 1) * LANE + 0.3 : 0);

const SHORT: Record<LandUse, string> = { rail: 'Rail', road: 'Road', rural: 'Rural road', farm: 'Farm', mountain: 'Mountain', pedestrian: 'Walk', water: 'Water', sail: 'Sailing', other: 'Other' };

/** The pattern of a land use, so uses can be told apart without colour or text. */
function UsePattern({ id, use, u, pal }: { id: string; use: LandUse; u: number; pal: Palette }) {
  const s = u * 0.8;
  const ink = { stroke: pal.muted, strokeWidth: u * 0.09, fill: 'none' };
  return (
    <pattern id={id} width={s} height={s} patternUnits="userSpaceOnUse">
      {use === 'rail' && <path d={`M${s / 2} 0 V${s} M0 ${s / 2} H${s}`} {...ink} />}
      {use === 'road' && <rect width={s} height={s} fill={pal.muted} opacity={0.4} />}
      {use === 'farm' && <path d={`M0 ${s} L${s} 0 M${-s / 4} ${s / 4} L${s / 4} ${-s / 4} M${s * 0.75} ${s * 1.25} L${s * 1.25} ${s * 0.75}`} {...ink} />}
      {use === 'rural' && <rect width={s} height={s} fill={pal.muted} opacity={0.18} />}
      {use === 'mountain' && <path d={`M0 ${s * 0.8} L${s / 2} ${s * 0.25} L${s} ${s * 0.8}`} {...ink} />}
      {use === 'water' && <path d={`M0 ${s / 2} H${s}`} {...ink} />}
      {use === 'sail' && <path d={`M0 ${s * 0.3} H${s} M0 ${s * 0.75} H${s}`} {...ink} />}
      {use === 'pedestrian' && <circle cx={s / 2} cy={s / 2} r={s * 0.17} fill={pal.muted} />}
    </pattern>
  );
}

/** A box in the pattern of a land use, for the legend. */
export function UseSwatch({ use, x, y, w, h, u, pal }: { use: LandUse; x: number; y: number; w: number; h: number; u: number; pal: Palette }) {
  const id = useId();
  return (
    <g>
      <UsePattern id={id} use={use} u={u} pal={pal} />
      <rect x={x} y={y} width={w} height={h} fill={`url(#${id})`} stroke={pal.muted} strokeWidth={u * 0.08} />
    </g>
  );
}

type Rect = [left: number, top: number, right: number, bottom: number];

export function ZoneBand({ f, runs, onZone }: { f: Frame; runs: ZoneRun[]; onZone?: (z: ZoneRun) => void }) {
  const id = useId();
  const sx = sxOf(f);
  const u = f.u;
  const small = u * 0.9;
  const h = u * (LANE - 0.3);
  // long ones first, so a short one is never hidden where two share a row
  const list = runs.filter((z) => z.x0 < f.x1 && z.x1 > f.x0).map((z) => {
    const l = Math.max(f.left, sx(z.x0));
    // a narrow road still has to be seen
    const r = Math.min(f.right, Math.max(l + u * 0.4, sx(z.x1)));
    return { z, l: Math.min(l, r - u * 0.4), r, y: f.bottom + u * 0.1 - (z.lane + 1) * LANE * u };
  }).sort((a, b) => (b.r - b.l) - (a.r - a.l));
  const taken: Rect[] = list.map((b) => [b.l, b.y, b.r, b.y + h]);
  const label = (i: number) => {
    const b = list[i];
    const hit = (r: Rect, own?: Rect) => taken.some((t) => t !== own && r[0] < t[2] && t[0] < r[2] && r[1] < t[3] && t[1] < r[3]);
    const texts = [`${LAND_USE_LABEL[b.z.use]}, ${b.z.need} m`, `${SHORT[b.z.use]} ${b.z.need} m`, SHORT[b.z.use]].map((t) => ({ t, w: textW(t, small) }));
    for (const { t, w } of texts) {
      const x = (b.l + b.r) / 2 - w / 2;
      if (b.r - b.l > w + u && !hit([x, b.y, x + w, b.y + h], taken[i])) return { t, w, x };
    }
    // no room inside: beside it, where the row is empty
    for (const { t, w } of texts) {
      for (const x of [b.r + u * 0.4, b.l - u * 0.4 - w]) {
        const r: Rect = [x, b.y, x + w, b.y + h];
        if (x < f.left || x + w > f.right || hit(r)) continue;
        taken.push(r);
        return { t, w, x };
      }
    }
    return null;
  };
  return (
    <g data-layer={CAD.zones} fontSize={small} fill={f.pal.text}>
      {[...new Set(list.map((b) => b.z.use))].map((use) => <UsePattern key={use} id={`${id}${use}`} use={use} u={u} pal={f.pal} />)}
      {list.map((b, i) => {
        const text = label(i);
        const about = `${LAND_USE_LABEL[b.z.use]}, ${chainage(b.z.x0, 1)} to ${chainage(b.z.x1, 1)}, needs ${b.z.need} m clearance`;
        const edit = onZone && (() => onZone(b.z));
        return (
          <g
            key={b.z.id} className={edit && 'pp-zone'} role={edit && 'button'} tabIndex={edit && 0} aria-label={edit && `Edit land use: ${about}`}
            onClick={edit && ((e) => { e.stopPropagation(); edit(); })}
            onKeyDown={edit && ((e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); edit(); } })}
          >
            <rect x={b.l} y={b.y} width={b.r - b.l} height={h} fill={f.pal.paper} />
            <rect x={b.l} y={b.y} width={b.r - b.l} height={h} fill={`url(#${id}${b.z.use})`} stroke={f.pal.muted} strokeWidth={u * 0.08} />
            {text && <rect x={text.x - u * 0.25} y={b.y + u * 0.1} width={text.w + u * 0.5} height={h - u * 0.2} fill={f.pal.paper} />}
            {text && <text x={text.x} y={b.y + u * 0.97}>{text.t}</text>}
            {/* easier to hit than a few pixels of road */}
            {edit && b.r - b.l < 16 && <rect x={(b.l + b.r) / 2 - 8} y={b.y - 3} width={16} height={h + 6} fill="transparent" />}
            <title>{about}</title>
          </g>
        );
      })}
    </g>
  );
}
