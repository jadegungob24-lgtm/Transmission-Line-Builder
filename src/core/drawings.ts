import type { OverlayItem } from './kmlImport';
import type { Overlay } from './types';

// The drawings of a backup file. A file can come from anyone, so only what a drawing can
// hold is taken from it, value by value; anything that cannot be drawn is left out.

type Pt = [number, number];
const num = (v: unknown, min: number, max: number, std: number) => (typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, v)) : std);
const color = (v: unknown, std: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : std);
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const point = (p: any): Pt[] => (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 360 && Math.abs(p[1]) <= 90 ? [[p[0], p[1]]] : []);
const points = (d: any, least: number): Pt[] | null => {
  const out = Array.isArray(d) ? d.flatMap(point) : [];
  return out.length >= least ? out : null;
};

function readItem(d: any, id: string): { it: OverlayItem; pts: Pt[] } | null {
  if (!d || typeof d !== 'object') return null;
  let coords: OverlayItem['coords'];
  let pts: Pt[];
  if (d.kind === 'pin') {
    pts = point(d.coords);
    if (!pts.length) return null;
    coords = pts[0];
  } else if (d.kind === 'line') {
    const line = points(d.coords, 2);
    if (!line) return null;
    coords = pts = line;
  } else if (d.kind === 'area') {
    const outer = Array.isArray(d.coords) ? points(d.coords[0], 3) : null;
    if (!outer) return null;
    pts = outer;
    coords = [outer, ...d.coords.slice(1).flatMap((r: unknown) => { const ring = points(r, 3); return ring ? [ring] : []; })];
  } else return null;
  return {
    pts,
    it: {
      id, kind: d.kind, name: text(d.name), folder: text(d.folder), coords,
      ...(Array.isArray(d.path) ? { path: d.path.filter((q: unknown) => typeof q === 'string') } : {}), ...(d.hidden === true ? { hidden: true } : {}),
      color: color(d.color, '#ffffff'), opacity: num(d.opacity, 0, 1, 1), width: num(d.width, 0, 50, 2),
      fillColor: color(d.fillColor, '#ffffff'), fillOpacity: num(d.fillOpacity, 0, 1, 0.4), fill: d.fill === true, outline: d.outline !== false,
      pinColor: color(d.pinColor, '#ffffff'), pinScale: num(d.pinScale, 0, 10, 1),
    },
  };
}

export function readOverlays(d: unknown): Overlay[] {
  if (!Array.isArray(d)) return [];
  const used = new Set<string>();
  const own = (v: unknown, std: string) => {
    let id = typeof v === 'string' && v ? v : std;
    while (used.has(id)) id += '-';
    used.add(id);
    return id;
  };
  return d.flatMap((o: any, n): Overlay[] => {
    if (!o || !Array.isArray(o.items)) return [];
    const oid = own(o.id, `o${n}`);
    const b: Overlay['bounds'] = [Infinity, Infinity, -Infinity, -Infinity];
    const items = o.items.flatMap((q: any, i: number) => {
      const r = readItem(q, own(q?.id, `${oid}-${i}`));
      if (!r) return [];
      for (const [x, y] of r.pts) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
      return [r.it];
    });
    return items.length ? [{ id: oid, name: text(o.name) || 'Drawing', visible: o.visible !== false, items, bounds: b, ...(o.drawn === true ? { drawn: true } : {}) }] : [];
  });
}
