import type { LL } from './geo';
import type { LineDesign } from './lineDesign';

// What a project says about its surroundings and its review: corridor widths, areas to keep out of,
// findings that were accepted, and a height to report. All of it is part of the line design, so it is
// saved, undone and backed up with it. It belongs to one project and is never part of a template.

/** Widths of the corridor along a stretch of a line. */
export interface CorridorPart {
  id: string;
  /** Ends of the stretch, on the line. Left and right are as seen going from `a` to `b`. */
  a: LL;
  b: LL;
  /** A place inside the stretch: tells which way it runs where two lines share both ends, or on a ring. */
  mid?: LL;
  /** Distance from the centreline to the edge (m). */
  left: number;
  right: number;
  note?: string;
}

/** `no` = no structure may stand there, `cost` = it costs more, `must` = a structure has to stand there. */
export type AreaKind = 'no' | 'cost' | 'must';
export const AREA_LABEL: Record<AreaKind, string> = { no: 'No structures', cost: 'Extra cost', must: 'Structure required' };
export interface Area {
  id: string;
  kind: AreaKind;
  name: string;
  reason?: string;
  /** Corners, without repeating the first. */
  ring: LL[];
}

/** A finding of the checks that a reviewer accepted. It counts only while the finding stays the same. */
export interface Accepted {
  by: string;
  reason: string;
  /** Day it was accepted, as YYYY-MM-DD. */
  date: string;
  /** What was found when it was accepted (see `findingCode` in network/accepted.ts). */
  of: string;
}
/** Structures with their top above this height over the ground are pointed out in the position report. */
export interface HeightRule { m: number; source?: string }

const MAX = 500;
const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const num = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && isFinite(v) && v >= min && v <= max;
const place = (p: any): LL | null => (num(p?.lng, -180, 180) && num(p?.lat, -90, 90) ? { lng: p.lng, lat: p.lat } : null);
const tidy = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const unique = <T extends { id: string }>(l: T[]): T[] | undefined => { const seen = new Set<string>(); const out = l.filter((x) => !seen.has(x.id) && seen.add(x.id)); return out.length ? out : undefined; };

/** The parts of a saved design that are described here; what is damaged is left out. */
export function readPlanning(d: any): Pick<LineDesign, 'corridor' | 'areas' | 'accepted' | 'heightRule'> {
  const rows = (l: unknown): any[] => (Array.isArray(l) ? l.slice(0, MAX) : []);
  const corridor = unique(rows(d?.corridor).flatMap((c): CorridorPart[] => {
    const [id, a, b] = [text(c?.id, 40), place(c?.a), place(c?.b)];
    return id && a && b && num(c.left, 0, 500) && num(c.right, 0, 500) ? [tidy({ id, a, b, mid: place(c.mid) ?? undefined, left: c.left, right: c.right, note: text(c.note, 120) })] : [];
  }));
  const areas = unique(rows(d?.areas).flatMap((q): Area[] => {
    const [id, name] = [text(q?.id, 40), text(q?.name, 60)];
    const ring = (Array.isArray(q?.ring) ? (q.ring as unknown[]).slice(0, 5000) : []).map(place);
    return id && name && Object.keys(AREA_LABEL).includes(q.kind) && ring.length >= 3 && ring.every((c) => c) ? [tidy({ id, kind: q.kind as AreaKind, name, reason: text(q.reason, 200), ring: ring as LL[] })] : [];
  }));
  const accepted: Record<string, Accepted> = {};
  for (const [k, q] of Object.entries<any>(d?.accepted && typeof d.accepted === 'object' ? d.accepted : {}).slice(0, 5000)) {
    const [by, reason, of] = [text(q?.by, 60), text(q?.reason, 400), text(q?.of, 40)];
    if (k.length <= 160 && by && reason && of && /^\d{4}-\d\d-\d\d$/.test(q.date)) accepted[k] = { by, reason, of, date: q.date };
  }
  const h = d?.heightRule;
  return tidy({
    corridor, areas, accepted: Object.keys(accepted).length ? accepted : undefined,
    heightRule: num(h?.m, 1, 1000) ? tidy<HeightRule>({ m: h.m, source: text(h.source, 120) }) : undefined,
  });
}
