import type { LL } from '../../core/geo';
import type { Condition } from '../../core/lineDesign';
import type { Structure } from '../../core/types';
import { LineNote, LineNotes, NOTE_KINDS, noteTitle, NoteKind, PlacedNote, tooClose } from '../../network/lineNotes';
import { chainage, pointOnLine, Profile } from '../../network/profile';
import { pointAt } from './at';
import { CAD, Frame, Palette, Rect, sxOf, syOf, textW } from './draw';

// Trees, buildings, roads, rivers and other things along a line, and the part of a
// circuit that goes on underground, on the profile and on the map strip under it.

const TREE = '#3a9d4a';
const RIVER = '#2b7fff';
/** Room an underground part needs below the ground of its end structure, in text heights. */
export const DEEP = 4.2;

type Pt = [x: number, y: number];
const path = (pts: Pt[]) => pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
const inkOf = (kind: NoteKind, pal: Palette) => (kind === 'tree' ? TREE : kind === 'river' ? RIVER : kind === 'road' ? pal.muted : pal.text);

/** The ground from one station to another, read between the samples at both ends. */
function groundAlong(p: Profile, a: number, b: number): { x: number; z: number }[] {
  const read = (x: number) => ({ x, z: pointAt(p, x).pt.ground });
  if (b <= a) return [read(a)];
  return [read(a), ...p.spans.flatMap((s) => s.pts).filter((q) => q.x > a && q.x < b).map((q) => ({ x: q.x, z: q.ground })), read(b)];
}

/** The tops of everything with a height between two stations, so the drawing leaves room for them. */
export const topsOf = (p: Profile, notes: PlacedNote[], x0: number, x1: number): number[] => notes.flatMap((q) => {
  const [a, b] = [Math.max(x0, q.x0), Math.min(x1, q.x1)];
  return q.note.height && a <= b ? groundAlong(p, a, b).map((g) => g.z + q.note.height!) : [];
});

/** The kinds on a line, in their usual order, for the legend. */
export const kindsOf = (notes: LineNotes | undefined): NoteKind[] =>
  NOTE_KINDS.filter((k) => (k === 'underground' ? notes?.ends.length : notes?.placed.some((q) => q.note.kind === k)));

export const undergroundText = (n: LineNote) => [noteTitle(n), `${+(n.length ?? 0).toFixed(2)} m, not to scale`];

// ------------------------------------------------------------------ symbols

/** Half the width of a tree that is `h` high on the drawing. */
const crown = (h: number, u: number) => Math.min(u * 0.9, Math.max(u * 0.4, h * 0.28));

function Tree({ x, base, top, u, ink }: { x: number; base: number; top: number; u: number; ink: string }) {
  const h = base - top;
  return (
    <g stroke={ink} strokeWidth={u * 0.12}>
      <line x1={x} x2={x} y1={base} y2={top + h * 0.7} />
      <ellipse cx={x} cy={top + h * 0.35} rx={crown(h, u)} ry={h * 0.35} fill={ink} fillOpacity={0.25} />
    </g>
  );
}

const diamond = (x: number, y: number, a: number) => `M${x} ${y - a} L${x + a} ${y} L${x} ${y + a} L${x - a} ${y} Z`;

/** The sign of one kind, for the legends. */
export function NoteSwatch({ kind, x, y, w, h, u, pal }: { kind: NoteKind; x: number; y: number; w: number; h: number; u: number; pal: Palette }) {
  const ink = inkOf(kind, pal);
  const [cx, cy] = [x + w / 2, y + h / 2];
  if (kind === 'tree') return <Tree x={cx} base={y + h} top={y} u={u} ink={ink} />;
  if (kind === 'building') return <rect x={cx - h * 0.6} y={y + h * 0.1} width={h * 1.2} height={h * 0.85} fill={ink} fillOpacity={0.12} stroke={ink} strokeWidth={u * 0.12} />;
  if (kind === 'other') return <path d={diamond(cx, cy, u * 0.4)} fill={ink} />;
  return <line x1={x} x2={x + w} y1={cy} y2={cy} stroke={ink} strokeWidth={u * (kind === 'underground' ? 0.16 : 0.35)} strokeDasharray={kind === 'underground' ? `${u * 0.6} ${u * 0.35}` : undefined} />;
}

// ------------------------------------------------------------------ profile

interface Shape {
  q: PlacedNote;
  /** Everything it covers on the drawing. */
  box: Rect;
  /** The ground under it, and how high it is drawn above that. */
  ground: Pt[];
  h: number;
  /** Where its label belongs. */
  x: number;
  base: number;
  /** The place with the smallest gap is on this drawing. */
  worst: boolean;
}

function shapesOf(f: Frame, p: Profile, placed: PlacedNote[]): Shape[] {
  const sx = sxOf(f);
  const sy = syOf(f);
  const u = f.u;
  const perM = (f.bottom - f.top) / (f.z1 - f.z0 || 1);
  return placed.filter((q) => q.x0 <= f.x1 && q.x1 >= f.x0).map((q) => {
    const [a, b] = [Math.max(q.x0, f.x0), Math.min(q.x1, f.x1)];
    const worst = q.at >= a && q.at <= b;
    const at = worst ? q.at : (a + b) / 2;
    const x = sx(at);
    const base = sy(pointAt(p, at).pt.ground);
    const { kind, height } = q.note;
    // without a height it is only a sign for what is there
    const h = height ? height * perM : kind === 'tree' ? u * 1.5 : kind === 'building' ? u : 0;
    let ground = groundAlong(p, a, b).map((g): Pt => [sx(g.x), sy(g.z)]);
    // a single place, or a narrow one, still has to be seen
    const least = kind === 'building' || kind === 'road' || kind === 'river' ? u * 0.6 : 0;
    const wide = ground[ground.length - 1][0] - ground[0][0];
    if (wide < least * 2) ground = [[Math.max(f.left, x - least), base], [Math.min(f.right, x + least), base]];
    const side = kind === 'tree' ? crown(h, u) : kind === 'other' ? u * 0.4 : 0;
    const ys = ground.map((g) => g[1]);
    const under = kind === 'road' || kind === 'river';
    return {
      q, ground, h, x, base, worst,
      box: [
        Math.min(ground[0][0], x) - side, Math.min(...ys, base) - h - (kind === 'other' ? side : 0),
        Math.max(ground[ground.length - 1][0], x) + side, Math.max(...ys, base) + (under ? u * 0.7 : kind === 'other' && !h ? side : 0),
      ],
    };
  });
}

interface Below { note: LineNote; dir: number; x: number; y: number; end: number; deep: number }

/** The underground parts whose end structure is on this drawing: down from its foot, then outward. */
function belowOf(f: Frame, p: Profile, notes: LineNotes, foot: number): Below[] {
  const sx = sxOf(f);
  const u = f.u;
  const had = { start: 0, end: 0 };
  return notes.ends.flatMap(({ note, end }): Below[] => {
    const st = p.stations[end === 'end' ? p.stations.length - 1 : 0];
    if (st.x < f.x0 - 1e-6 || st.x > f.x1 + 1e-6) return [];
    const dir = end === 'end' ? 1 : -1;
    const x = sx(st.x);
    const y = syOf(f)(st.ground);
    const room = Math.max(0, (dir > 0 ? f.right - x : x - f.left) - u * 0.4);
    const w = Math.max(...undergroundText(note).map((t) => textW(t, u)));
    const deep = Math.max(y, Math.min(y + u * (1.8 + 1.5 * had[end]++), f.bottom - foot - u * 0.3));
    return [{ note, dir, x, y, deep, end: x + dir * Math.min(room, Math.max(u * 5, w + u * 2)) }];
  });
}

/** Where the notes themselves are drawn, so no other label is written over them. */
export function noteRects(f: Frame, p: Profile, notes: LineNotes, foot: number): Rect[] {
  return [
    ...shapesOf(f, p, notes.placed).map((s) => s.box),
    ...belowOf(f, p, notes, foot).map((b): Rect => [Math.min(b.x, b.end), b.deep - f.u * 0.1, Math.max(b.x, b.end), b.deep + f.u * 0.1]),
  ];
}

export function NoteMarks({ f, p, notes, min, at, foot, clip, free, onNote }: {
  f: Frame; p: Profile; notes: LineNotes;
  /** Smallest gap to the conductors (m), if the project has one. */
  min?: number;
  /** Condition drawn, when it is not the hot one the gaps are for. */
  at?: Condition;
  /** Height at the foot taken by the land use band. */
  foot: number;
  clip: string;
  free: (r: Rect) => boolean;
  onNote?: (n: LineNote, q?: PlacedNote) => void;
}) {
  const sy = syOf(f);
  const u = f.u;
  /** The first of these corners where a text of this size has room. */
  const spotFor = (w: number, h: number, corners: Pt[]) => corners.find(([l, t]) => t > f.top && t + h < f.bottom && free([l, t, l + w, t + h]));
  const button = (about: string, edit: (() => void) | undefined) => edit && {
    className: 'pp-zone', role: 'button', tabIndex: 0, 'aria-label': `Edit note: ${about}`,
    onClick: (e: React.MouseEvent) => { e.stopPropagation(); edit(); },
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); edit(); } },
  };
  const write = (lines: string[], spot: Pt, ink: string) => (
    <g fill={ink} stroke={f.pal.paper} strokeWidth={u * 0.25} paintOrder="stroke" strokeLinejoin="round">
      {lines.map((t, i) => <text key={i} x={spot[0]} y={spot[1] + u * (i + 0.85)}>{t}</text>)}
    </g>
  );
  const width = (lines: string[]) => Math.max(...lines.map((t) => textW(t, u)));

  return (
    <g data-layer={CAD.notes} fontSize={u}>
      {shapesOf(f, p, notes.placed).map(({ q, box, ground, h, x, base, worst }) => {
        const { note } = q;
        const { kind, height } = note;
        const low = tooClose(q, min);
        const ink = low ? f.pal.bad : inkOf(kind, f.pal);
        const gap = q.gap == null ? '' : q.gap <= 0 ? 'reaches the conductor' : `gap ${q.gap.toFixed(2)} m${at ? ' hot' : ''}`;
        const lines = [noteTitle(note), ...(gap && worst ? [gap] : height && !gap ? [`${height} m high`] : [])];
        const under = kind === 'road' || kind === 'river';
        const top = base - h;
        const tw = width(lines);
        const th = lines.length * u;
        const [l, r] = [box[0] - u * 0.35 - tw, box[2] + u * 0.35];
        const mid = Math.max(f.left, Math.min(f.right - tw, x - tw / 2));
        const above = box[1] - th;
        const spot = spotFor(tw, th, under
          ? [[mid, box[3] + u * 0.15], [r, base - u * 0.2], [l, base - u * 0.2], [mid, above - u * 0.4], [mid, box[3] + u * 1.3], [r, base - u * 1.6], [l, base - u * 1.6], [mid, above - u * 1.8], [mid, above - u * 3.2]]
          : [[r, top - u * 0.1], [l, top - u * 0.1], [mid, above - u * 0.3], [r, top - th - u * 0.6], [l, top - th - u * 0.6], [r, top + u * 1.2], [l, top + u * 1.2], [mid, above - u * 1.6], [r, top - th - u * 2], [l, top - th - u * 2], [mid, above - u * 3.2]]);
        // a marker is always tied to its label; the others only when the text had to move away
        const from: Pt = [x, under ? base + u * 0.5 : Math.max(f.top, top)];
        const tie: Pt | undefined = spot && [spot[0] > x ? spot[0] : spot[0] + tw < x ? spot[0] + tw : x, spot[1] > from[1] ? spot[1] : spot[1] + th < from[1] ? spot[1] + th : spot[1] + th / 2];
        const tied = tie && (kind === 'other' || Math.max(box[0] - tie[0], tie[0] - box[2], box[1] - tie[1], tie[1] - box[3]) > u * 0.7);
        const where = q.x1 - q.x0 < 0.01 ? chainage(q.x0, 1) : `${chainage(q.x0, 1)} to ${chainage(q.x1, 1)}`;
        const about = [
          noteTitle(note), where, height && `${height} m high`, gap && `${gap}${q.gap! > 0 ? ' to the conductor' : ''}`, q.beside && height && 'beside the line, gap not worked out',
        ].filter(Boolean).join(', ') + (low ? ` (minimum ${min} m)` : '');
        const roof = ground.map(([gx, gy]): Pt => [gx, gy - h]);
        const [first, last] = [ground[0][0], ground[ground.length - 1][0]];
        // a row of trees is counted from the place with the smallest gap, so one always stands there
        const step = crown(h, u) * 2.2;
        const before = Math.floor((x - first) / step);
        const trees = kind === 'tree' ? Array.from({ length: before + Math.floor((last - x) / step) + 1 }, (_, i) => x + (i - before) * step) : [];
        const levelAt = (gx: number) => {
          const i = ground.findIndex((g) => g[0] >= gx);
          if (gx === x || i < 1) return base;
          const [a, b] = [ground[i - 1], ground[i]];
          return a[1] + ((b[1] - a[1]) * (gx - a[0])) / (b[0] - a[0] || 1);
        };
        const edit = onNote && (() => onNote(note, q));
        // easier to hit than a thin sign, without covering the structures a long stretch passes
        const [hl, hr] = under || box[2] - box[0] < u * 3 ? [Math.min(box[0], x - 8), Math.max(box[2], x + 8)] : [x - 8, x + 8];
        return (
          <g key={note.id} {...button(about, edit)}>
            <g clipPath={`url(#${clip})`} fill="none">
              {trees.map((gx, i) => { const g = levelAt(gx); return <Tree key={i} x={gx} base={g} top={g - h} u={u} ink={ink} />; })}
              {kind === 'building' && <polygon points={path([...ground, ...[...roof].reverse()])} fill={ink} fillOpacity={0.12} stroke={ink} strokeWidth={u * 0.12} />}
              {under && <polyline points={path(ground.map(([gx, gy]) => [gx, gy + u * 0.5]))} stroke={ink} strokeWidth={u * 0.35} />}
              {kind === 'other' && (
                <g stroke={ink} strokeWidth={u * 0.1}>
                  {h > 0 && <line x1={x} x2={x} y1={base} y2={top} />}
                  {last - first > u && <polyline points={path(roof)} />}
                  <path d={diamond(x, top, u * 0.35)} fill={ink} stroke="none" />
                </g>
              )}
              {low && worst && q.gap! > 0 && <line x1={x} x2={x} y1={top} y2={sy(q.top! + q.gap!)} stroke={ink} strokeWidth={u * 0.08} strokeDasharray={`${u * 0.3} ${u * 0.2}`} />}
            </g>
            {tied && <line x1={from[0]} y1={from[1]} x2={tie[0]} y2={tie[1]} stroke={ink} strokeWidth={u * 0.06} />}
            {spot && write(lines, spot, low || kind === 'river' ? ink : f.pal.text)}
            {edit && <rect x={hl} y={Math.min(box[1], box[3] - 16)} width={hr - hl} height={Math.max(16, box[3] - box[1])} fill="transparent" />}
            <title>{about}</title>
          </g>
        );
      })}
      {belowOf(f, p, notes, foot).map((b) => {
        const lines = undergroundText(b.note);
        const tw = width(lines);
        const th = lines.length * u;
        const bend = b.x + b.dir * Math.min(Math.abs(b.end - b.x), u * 1.5);
        const [out, inward] = b.dir > 0 ? [bend + u * 0.2, b.end - tw] : [bend - u * 0.2 - tw, b.end];
        // on the line, under it, or higher up beside the structure
        const spot = spotFor(tw, th, [[out, b.deep - th - u * 0.25], [inward, b.deep + u * 0.25], [out, b.deep - th - u * 1.7], [b.dir > 0 ? b.x - tw : b.x, b.deep + u * 0.25], [out, b.deep - th - u * 3.2]]);
        const about = `${lines.join(', ')}, going on from ${p.stations[b.dir > 0 ? p.stations.length - 1 : 0].tag}`;
        const edit = onNote && (() => onNote(b.note));
        const pts = path([[b.x, b.y], [bend, b.deep], [b.end, b.deep]]);
        return (
          <g key={b.note.id} {...button(about, edit)}>
            <polyline points={pts} fill="none" stroke={f.pal.text} strokeWidth={u * 0.16} strokeDasharray={`${u * 0.6} ${u * 0.35}`} />
            {edit && <polyline points={pts} fill="none" stroke="transparent" strokeWidth={14} />}
            {spot && write(lines, spot, f.pal.text)}
            <title>{about}</title>
          </g>
        );
      })}
    </g>
  );
}

// ------------------------------------------------------------------ map strip

export interface StripNote {
  note: LineNote;
  q?: PlacedNote;
  label: string;
  /** The stretch it covers. */
  line: LL[];
  /** The middle of what is seen of it. */
  at: LL;
  /** For an underground part: the structure next to the end one, which gives its direction. */
  dir?: LL;
}

export function stripNotes(f: Frame, p: Profile, structures: Record<string, Structure>, notes: LineNotes): StripNote[] {
  const placed = notes.placed.filter((q) => q.x0 <= f.x1 && q.x1 >= f.x0).map((q): StripNote => {
    const { a, b } = q.note;
    const base = { note: q.note, q, label: noteTitle(q.note) };
    if (!b) return { ...base, line: [], at: a! };
    // its own ends, which may stand beside the line, and the structures it passes between them
    const start = pointOnLine(p, structures, q.x0);
    const far = (c: LL) => Math.hypot(c.lat - start.lat, (c.lng - start.lng) * Math.cos((start.lat * Math.PI) / 180));
    const [lo, hi] = far(a!) <= far(b) ? [a!, b] : [b, a!];
    const pts = [{ x: q.x0, c: lo }, ...p.stations.filter((s) => s.x > q.x0 && s.x < q.x1).map((s) => ({ x: s.x, c: structures[s.id] as LL })), { x: q.x1, c: hi }];
    const mid = (Math.max(q.x0, f.x0) + Math.min(q.x1, f.x1)) / 2;
    const i = Math.max(1, pts.findIndex((s) => s.x >= mid));
    const [u, v] = [pts[i - 1], pts[i]];
    // one that lies straight across the line has a single station
    const t = v.x - u.x < 0.01 ? 0.5 : (mid - u.x) / (v.x - u.x);
    return { ...base, line: pts.map((s) => s.c), at: { lng: u.c.lng + (v.c.lng - u.c.lng) * t, lat: u.c.lat + (v.c.lat - u.c.lat) * t } };
  });
  const n = p.stations.length;
  const ends = notes.ends.map(({ note, end }): StripNote => ({
    note, label: noteTitle(note), line: [], at: structures[p.stations[end === 'end' ? n - 1 : 0].id], dir: structures[p.stations[end === 'end' ? n - 2 : 1].id],
  }));
  return [...placed, ...ends];
}

/** The marker on the satellite picture, in colours that show on it. */
export function NoteDot({ kind, at: [x, y], line, u }: { kind: NoteKind; at: Pt; line: Pt[]; u: number }) {
  const ink = kind === 'tree' ? '#7be08a' : kind === 'river' ? '#6fb4ff' : kind === 'road' ? '#d6d6d6' : '#ffd166';
  const edge = { fill: ink, stroke: '#000', strokeWidth: u * 0.08 };
  const a = u * 0.35;
  return (
    <g>
      {line.length > 1 && <polyline points={path(line)} fill="none" stroke={ink} strokeWidth={u * 0.2} strokeDasharray={kind === 'underground' ? `${u * 0.5} ${u * 0.3}` : undefined} />}
      {kind === 'tree' && <circle cx={x} cy={y} r={a} {...edge} />}
      {kind === 'building' && <rect x={x - a} y={y - a} width={a * 2} height={a * 2} {...edge} />}
      {(kind === 'road' || kind === 'river') && <rect x={x - a * 1.3} y={y - a * 0.6} width={a * 2.6} height={a * 1.2} {...edge} />}
      {kind === 'other' && <path d={diamond(x, y, a * 1.2)} {...edge} />}
    </g>
  );
}
