import type { LL } from '../core/geo';
import type { OverlayItem } from '../core/kmlImport';
import type { Overlay, Span } from '../core/types';
import { crossesItself } from '../network/areas';
import { piecesOf, shapeOf, toLL, Track } from '../network/corridor';

// Where the ring of a restricted area comes from: a closed shape of the drawings, or a stretch of a line.

/** As many corners, and as many areas, as are read back from a saved project (core/planning.ts). */
export const MAX_CORNERS = 5000;
export const MAX_AREAS = 500;
export const NAME_MAX = 60;
export const REASON_MAX = 200;

export type RingRead = { ring: LL[] } | { error: string };

/** Without corners that repeat the one before, and without the first again at the end. */
function tidyRing(ring: LL[]): RingRead {
  const same = (a: LL, b: LL) => Math.abs(a.lng - b.lng) < 1e-9 && Math.abs(a.lat - b.lat) < 1e-9;
  const out = ring.filter((p, i) => !i || !same(p, ring[i - 1]));
  while (out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
  if (out.length < 3) return { error: 'It has fewer than 3 corners' };
  if (out.length > MAX_CORNERS) return { error: `It has ${out.length} corners, ${MAX_CORNERS} at most` };
  if (crossesItself(out)) return { error: 'Its outline crosses itself' };
  return { ring: out };
}

/** The outline of a drawn or imported shape; null when it is not a closed one. */
export function shapeRing(it: OverlayItem): RingRead | null {
  const pts = (it.kind === 'area' ? it.coords[0] : it.kind === 'line' ? it.coords : null) as number[][] | null;
  if (!pts) return null;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  if (it.kind === 'line' && (pts.length < 4 || a[0] !== b[0] || a[1] !== b[1])) return null;
  return tidyRing(pts.map(([lng, lat]) => ({ lng, lat })));
}

export interface ClosedShape { id: string; name: string; drawing: string; read: RingRead; /** It has openings, which are not kept. */ holes: boolean }
export const closedShapes = (overlays: Overlay[]): ClosedShape[] => overlays.flatMap((o) => o.items.flatMap((it): ClosedShape[] => {
  const read = shapeRing(it);
  return read && it.id ? [{ id: it.id, name: it.name.split(' — ')[0].trim() || 'Shape without a name', drawing: o.name, read, holes: it.kind === 'area' && it.coords.length > 1 }] : [];
}));

/** The ground along a stretch of a line, with a width to each side of it. */
export function stretchRing(t: Track, spans: Record<string, Span>, x0: number, x1: number, left: number, right: number): RingRead {
  if (!(left + right > 0)) return { error: 'Enter a width on at least one side' };
  const read = tidyRing(shapeOf(piecesOf(t, spans, [{ id: 'area', x0, x1, left, right }], x0, x1)).ring.map(toLL(t)));
  return 'error' in read && /crosses/.test(read.error) ? { error: 'The line turns too sharply for these widths. Use smaller ones, a shorter stretch, or draw the area' } : read;
}
