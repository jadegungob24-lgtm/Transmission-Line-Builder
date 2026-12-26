import type { LL } from '../core/geo';
import type { CorridorPart } from '../core/planning';
import type { Structure } from '../core/types';
import { CorridorMap, midOf, overlapping, placeAt, Stretch, Track } from '../network/corridor';
import { chainage } from '../network/profile';
import { readStation } from './profile/at';
import { readNum } from './readNum';

// The stretches of the corridor while they are typed, and what has to be right before they are saved.

export const WIDTH_MAX = 500;
/** As many as are read back from a saved project (core/planning.ts). */
export const MAX_PARTS = 500;
/** Shortest stretch (m). */
const LEAST = 0.1;

export type StretchField = 'from' | 'to' | 'left' | 'right';
export interface StretchDraft extends Record<StretchField | 'note', string> {
  id: string;
  /** The line it is on, by its `first` span. */
  line: string;
  /** As it is saved: an end that is not changed stays exactly where it was. */
  was?: { part: CorridorPart; x0: number; x1: number; from: string; to: string; left: string; right: string; note: string };
}
export type StretchErrors = Partial<Record<StretchField, string>>;

export const stationText = (x: number) => chainage(x, 2);

export function draftRows(on: CorridorMap, parts: CorridorPart[], structures: Record<string, Structure>): StretchDraft[] {
  const used = new Set(parts.map((p) => p.id));
  return on.tracks.flatMap((t) => (on.on.get(t.first) ?? []).map((s, i, all): StretchDraft => {
    const text = { from: stationText(s.x0), to: stationText(s.x1), left: String(s.left), right: String(s.right), note: s.note ?? '' };
    let part = parts.find((p) => p.id === s.id)!;
    if (all.filter((q) => q.id === s.id).length > 1) {
      // it goes over the start of a ring: two stretches from here on, the later one with an id of its own
      let id = s.id;
      if (all.findIndex((q) => q.id === s.id) !== i) for (let n = 2; used.has(id); n++) id = `${s.id.slice(0, 34)}-${n}`;
      used.add(id);
      part = { id, a: placeAt(t, structures, s.x0), b: placeAt(t, structures, s.x1), mid: placeAt(t, structures, midOf(t, s.x0, s.x1)), left: s.left, right: s.right, ...(s.note ? { note: s.note } : {}) };
    }
    return { id: part.id, line: t.first, ...text, was: { part, x0: s.x0, x1: s.x1, ...text } };
  }));
}

/** The station typed as 1234.5, 1+234.5 or the name of a structure; null when it is not on the line. */
export function stationOf(text: string, t: Track, tag: (id: string) => string, end: 'from' | 'to'): number | null {
  const v = readStation(text);
  if (Number.isNaN(v)) {
    const want = text.trim().toLowerCase();
    const at = want ? t.route.flatMap((id, i) => (tag(id).toLowerCase() === want ? [t.x[i]] : [])) : [];
    // a ring has its first structure at both ends
    return at.length ? at[end === 'to' ? at.length - 1 : 0] : null;
  }
  // a station shown to the centimetre means the structure itself
  const st = t.x.find((x) => Math.abs(x - v) < 0.0051);
  return st ?? (v >= 0 && v <= t.length ? v : null);
}

export function readDraft(rows: StretchDraft[], t: Track, tag: (id: string) => string): { errors: Record<string, StretchErrors>; list: Stretch[]; overlap: [string, string] | null } {
  const errors: Record<string, StretchErrors> = {};
  const list: Stretch[] = [];
  const where = `Enter a station from 0 to ${t.length.toFixed(2)}, as 1234.5 or 1+234.5, or the name of a structure of this line`;
  for (const r of rows) {
    const e: StretchErrors = {};
    const end = (k: 'from' | 'to') => (r.was && r[k] === r.was[k] ? r.was[k === 'from' ? 'x0' : 'x1'] : stationOf(r[k], t, tag, k));
    const [x0, x1] = [end('from'), end('to')];
    if (x0 == null) e.from = where;
    if (x1 == null) e.to = where;
    else if (x0 != null && x1 - x0 < LEAST) e.to = 'The end has to come after the start';
    const [left, right] = [readNum(r.left, 0, WIDTH_MAX), readNum(r.right, 0, WIDTH_MAX)];
    if (left == null) e.left = `Enter 0 to ${WIDTH_MAX} m`;
    if (right == null) e.right = `Enter 0 to ${WIDTH_MAX} m`;
    if (Object.keys(e).length) errors[r.id] = e;
    else list.push({ id: r.id, x0: x0!, x1: x1!, left: left!, right: right!, ...(r.note.trim() ? { note: r.note.trim() } : {}) });
  }
  return { errors, list, overlap: overlapping(list) };
}

/** The stretches of a line as they are saved: from its first structure towards its last. */
export function partsOf(rows: StretchDraft[], list: Stretch[], t: Track, structures: Record<string, Structure>): CorridorPart[] {
  return list.map((s): CorridorPart => {
    const r = rows.find((q) => q.id === s.id)!;
    const { was } = r;
    if (was && (['from', 'to', 'left', 'right', 'note'] as const).every((k) => r[k] === was[k])) return was.part;
    const kept = (k: 'from' | 'to'): LL | undefined => {
      if (!was || r[k] !== was[k]) return undefined;
      // a line that was renumbered runs the other way, so its ends changed places
      const [a, b] = [placeAt(t, structures, was.x0), placeAt(t, structures, was.x1)];
      const d = (p: LL, q: LL) => Math.hypot(p.lng - q.lng, p.lat - q.lat);
      const turned = d(was.part.a, a) + d(was.part.b, b) > d(was.part.a, b) + d(was.part.b, a);
      return (k === 'from') === turned ? was.part.b : was.part.a;
    };
    return { id: s.id, a: kept('from') ?? placeAt(t, structures, s.x0), b: kept('to') ?? placeAt(t, structures, s.x1), mid: placeAt(t, structures, midOf(t, s.x0, s.x1)), left: s.left, right: s.right, ...(s.note ? { note: s.note } : {}) };
  });
}
