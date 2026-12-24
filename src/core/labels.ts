import { chainage } from '../network/profile';

// The labels of structures and spans: what they say, how they look and where they go. The map
// (plan and 3D) and the plan and profile view both use this, so a label says the same thing in
// each. Nothing here draws or reads the project: the values come in, the lines and places go out.

export const STRUCTURE_FIELDS = [
  { id: 'name', label: 'Structure number' },
  { id: 'code', label: 'Tower type' },
  { id: 'type', label: 'Structure' },
  { id: 'station', label: 'Station' },
  { id: 'elev', label: 'Ground elevation' },
  { id: 'height', label: 'Height' },
  { id: 'angle', label: 'Line angle' },
  { id: 'wind', label: 'Wind span' },
  { id: 'voltage', label: 'Voltage' },
  { id: 'place', label: 'Easting and northing' },
  { id: 'remarks', label: 'Remarks' },
] as const;
export const SPAN_FIELDS = [
  { id: 'length', label: 'Span length' },
  { id: 'voltage', label: 'Voltage' },
  { id: 'conductor', label: 'Conductor' },
] as const;
export type StructureField = (typeof STRUCTURE_FIELDS)[number]['id'];
export type SpanField = (typeof SPAN_FIELDS)[number]['id'];

/** Where a label goes, seen from the top of its structure or the middle of its span. */
export const SIDES = ['above', 'right', 'left', 'below'] as const;
export type Side = (typeof SIDES)[number];
/** How far a label was moved by hand: its middle, from the top of the structure or the middle of the span (px). */
export type Offset = [x: number, y: number];

export interface LabelSettings {
  fields: StructureField[];
  /** Structure labels in the plan and profile view. On the map the "Tower names" switch decides. */
  inProfile: boolean;
  spanFields: SpanField[];
  spansOnMap: boolean;
  spansInProfile: boolean;
  in3d: 'same' | 'name' | 'none';
  /** Text height on the map (px); the plan and profile view follows in proportion. */
  size: number;
  /** null = the standard colour of each view. */
  color: string | null;
  back: 'outline' | 'box' | 'none';
  /** `free` = the first side with room. */
  side: Side | 'free';
  /** Distance from the structure (px). */
  gap: number;
  /** Leave out a label that would cover another one. */
  avoid: boolean;
  /** Map zoom from which they show: the first line, the other lines, and the spans. */
  from: number;
  moreFrom: number;
  spansFrom: number;
  /** Structure symbols in the plan view. */
  symbols: 'none' | 'shapes' | 'icons';
  symbolSize: number;
  symbolsFrom: number;
}

export const LIMITS = { size: [8, 28], gap: [0, 60], from: [10.5, 18], moreFrom: [10.5, 18], spansFrom: [10.5, 18], symbolSize: [8, 32], symbolsFrom: [5, 18] } as const;
type Num = keyof typeof LIMITS;

export const STANDARD = (): LabelSettings => ({
  fields: ['name'], inProfile: true, spanFields: ['length'], spansOnMap: false, spansInProfile: true, in3d: 'same',
  size: 12, color: null, back: 'outline', side: 'above', gap: 6, avoid: true, from: 13.5, moreFrom: 14.5, spansFrom: 14.5,
  symbols: 'none', symbolSize: 14, symbolsFrom: 10,
});

/** Read saved settings. What is missing or wrong gets its standard value. */
export function readLabels(d: any): LabelSettings {
  const out = STANDARD();
  if (!d || typeof d !== 'object') return out;
  const list = <T extends string>(v: unknown, all: readonly { id: T }[], usual: T[]) => (Array.isArray(v) ? all.map((f) => f.id).filter((id) => v.includes(id)) : usual);
  out.fields = list(d.fields, STRUCTURE_FIELDS, out.fields);
  out.spanFields = list(d.spanFields, SPAN_FIELDS, out.spanFields);
  for (const k of ['inProfile', 'spansOnMap', 'spansInProfile', 'avoid'] as const) if (typeof d[k] === 'boolean') out[k] = d[k];
  for (const k of Object.keys(LIMITS) as Num[]) if (typeof d[k] === 'number' && isFinite(d[k])) out[k] = Math.max(LIMITS[k][0], Math.min(LIMITS[k][1], d[k]));
  if (typeof d.color === 'string' && /^#[0-9a-f]{6}$/i.test(d.color)) out.color = d.color;
  if (['same', 'name', 'none'].includes(d.in3d)) out.in3d = d.in3d;
  if (['outline', 'box', 'none'].includes(d.back)) out.back = d.back;
  if ([...SIDES, 'free'].includes(d.side)) out.side = d.side;
  if (['none', 'shapes', 'icons'].includes(d.symbols)) out.symbols = d.symbols;
  return out;
}

// ------------------------------------------------------------------ text

/** The values a label can show. null = the app does not have it here, so its line is left out. */
export interface StructureFacts {
  name: string;
  /** Type code on the drawings, or the structure's short name while none is typed. */
  code: string;
  type: string;
  station: number | null;
  elev: number | null;
  height: number | null;
  /** Change of direction (°), + to the right. */
  angle: number | null;
  wind: number | null;
  voltage: string | null;
  place: { e: number; n: number } | null;
  remarks: string | null;
}
export interface SpanFacts { length: number; voltage: string; conductor: string }

/** Line angle as the profile's plan strip writes it; none where the line goes straight on. */
export const turnText = (deg: number | null) => (deg == null || Math.abs(deg) < 0.5 ? null : `${Math.abs(deg).toFixed(1)}° ${deg > 0 ? 'R' : 'L'}`);
const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

/** The lines of a structure's label, always in the same order. */
export function structureLabel(f: StructureFacts, fields: readonly StructureField[]): string[] {
  const on = new Set(fields);
  const turn = turnText(f.angle);
  const lines: [StructureField, string | null | undefined | false][] = [
    ['name', f.name], ['code', f.code], ['type', !(on.has('code') && f.code === f.type) && f.type],
    ['station', f.station != null && `Sta. ${chainage(f.station, 2)}`],
    ['elev', f.elev != null && `Ground ${f.elev.toFixed(1)} m`],
    ['height', f.height != null && `Height ${f.height.toFixed(1)} m`],
    ['angle', turn && `Angle ${turn}`],
    ['wind', f.wind != null && `Wind span ${f.wind.toFixed(1)} m`],
    ['voltage', f.voltage],
    ['place', f.place && `E ${f.place.e.toFixed(2)}`], ['place', f.place && `N ${f.place.n.toFixed(2)}`],
    ['remarks', f.remarks?.trim() && cut(f.remarks.trim(), 40)],
  ];
  return lines.flatMap(([k, t]) => (on.has(k) && t ? [t] : []));
}
/** The lines of a span's label. `digits` = decimals of its length, `unit` as each view writes it. */
export function spanLabel(f: SpanFacts, fields: readonly SpanField[], digits = 1, unit = ' m'): string[] {
  return SPAN_FIELDS.filter((q) => fields.includes(q.id)).map(({ id }) => (id === 'length' ? `${f.length.toFixed(digits)}${unit}` : f[id]));
}

// ------------------------------------------------------------------ places

export interface Box { l: number; t: number; r: number; b: number }
const hits = (p: Box, q: Box) => p.l < q.r && p.r > q.l && p.t < q.b && p.b > q.t;

/** Room for lines of text on the map; the usual one-line label is 20 px high. */
export const labelSize = (lines: string[], size: number, box = false): { w: number; h: number } => {
  const k = size / 12;
  return { w: Math.max(0, ...lines.map((t) => t.length)) * 6.6 * k + (box ? 16 : 12), h: 5 + lines.length * 15 * k + (box ? 4 : 0) };
};

export function boxAt(side: Side, x: number, y: number, w: number, h: number, gap: number): Box {
  if (side === 'right') return { l: x + gap, r: x + gap + w, t: y - h / 2, b: y + h / 2 };
  if (side === 'left') return { l: x - gap - w, r: x - gap, t: y - h / 2, b: y + h / 2 };
  const t = side === 'above' ? y - gap - h : y + gap;
  return { l: x - w / 2, r: x + w / 2, t, b: t + h };
}
export const boxAround = (x: number, y: number, w: number, h: number): Box => ({ l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 });
export const sidesOf = (side: LabelSettings['side']): readonly Side[] => (side === 'free' ? SIDES : [side]);

export interface ToPlace {
  id: string;
  /** The point it belongs to. */
  x: number; y: number;
  w: number; h: number;
  /** Moved by hand: it stays there, and the others keep clear of it. */
  moved?: Offset;
  /** The one selected or on the move: shown whatever is in the way. */
  must?: boolean;
  /** One of several selected: it goes before the others. */
  first?: boolean;
  /** Only where the others leave room, as span labels do for those of structures. */
  after?: boolean;
}
export interface Placed { id: string; side: Side | 'hand'; box: Box }

/**
 * Choose which labels show and on which side, so that none covers another. The first in the list
 * win, after those placed by hand and those that must show. `before` = where each one was: a label
 * on show keeps its place while it can, so none blinks as the map moves.
 */
export function placeLabels(list: ToPlace[], o: { side: LabelSettings['side']; gap: number; avoid: boolean; max: number; before?: ReadonlyMap<string, Side | 'hand'> }): Placed[] {
  const CELL = 96;
  const grid = new Map<string, Box[]>();
  const cells = (b: Box) => {
    const out: string[] = [];
    for (let i = Math.floor(b.l / CELL); i <= Math.floor(b.r / CELL); i++) for (let j = Math.floor(b.t / CELL); j <= Math.floor(b.b / CELL); j++) out.push(`${i},${j}`);
    return out;
  };
  const free = (b: Box) => !cells(b).some((c) => grid.get(c)?.some((q) => hits(b, q)));
  const out: Placed[] = [];
  const put = (id: string, side: Side | 'hand', box: Box) => {
    for (const c of cells(box)) { const at = grid.get(c); if (at) at.push(box); else grid.set(c, [box]); }
    out.push({ id, side, box });
  };
  const sides = sidesOf(o.side);
  const rank = (q: ToPlace) => (q.moved ? 0 : q.must ? 1 : (q.first ? 2 : o.before?.has(q.id) ? 3 : 4) + (q.after ? 3 : 0));
  const ranked: ToPlace[][] = Array.from({ length: 8 }, () => []);
  for (const q of list) ranked[rank(q)].push(q);
  for (const q of ranked.flat()) {
    if (out.length >= o.max) break;
    if (q.moved) { put(q.id, 'hand', boxAround(q.x + q.moved[0], q.y + q.moved[1], q.w, q.h)); continue; }
    const was = o.before?.get(q.id);
    const order = was && was !== 'hand' && sides.includes(was) ? [was, ...sides.filter((s) => s !== was)] : sides;
    const at = order.find((s) => free(boxAt(s, q.x, q.y, q.w, q.h, o.gap)));
    const side = at ?? (q.must || !o.avoid ? order[0] : undefined);
    if (side) put(q.id, side, boxAt(side, q.x, q.y, q.w, q.h, o.gap));
  }
  return out;
}

/** Where a key puts a label that is moved by hand; null = back to automatic, undefined = not a key for it. */
export function nudge(key: string, far: boolean, at: Offset): Offset | null | undefined {
  if (key === 'Delete' || key === 'Backspace') return null;
  const d = far ? 16 : 4;
  const step = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[key];
  return step && [at[0] + step[0], at[1] + step[1]];
}

// ------------------------------------------------------------------ colours

/** How light a colour is, 0 to 1 (WCAG relative luminance). */
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Whether a text colour can be read on a background. */
export function readable(ink: string, paper: string): boolean {
  const [a, b] = [luminance(ink), luminance(paper)].sort((p, q) => q - p);
  return (a + 0.05) / (b + 0.05) >= 2.5;
}
/** What goes behind a text of this colour: something dark behind a light one, and the other way round. */
export const isLight = (ink: string | null) => ink == null || luminance(ink) > 0.18;
