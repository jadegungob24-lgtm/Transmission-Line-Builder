import type { GeoJSONSource, Map as MLMap } from 'maplibre-gl';
import { keyOf, splitKey } from '../core/explorer';
import { currentTree } from '../core/explorerTree';
import type { OverlayItem } from '../core/kmlImport';
import { useStore } from '../core/store';
import { moveTime } from '../ui/motion';
import { SELECTED, SELECTED_EDGE } from './selected';

// An outline on the map around what is selected: a ring at a structure, and a glow along a
// span, a line's route, an imported line or area, and the stretch of a land use or a note.
// Something hidden gets none. A new selection's outline closes in on it once, then stays still.

const SRC = 'picked';
/** Radius of the ring (px). */
const RING = 14;
type Pt = [number, number];

type Found = { it: OverlayItem; shown: boolean };

function shape(key: string, items: Map<string, Found>): GeoJSON.Geometry | null {
  const s = useStore.getState();
  const [kind, id] = splitKey(key);
  const ll = (p: { lng: number; lat: number }): Pt => [p.lng, p.lat];
  if (kind === 's') return s.structures[id] && !s.explorer.hidden[key] ? { type: 'Point', coordinates: ll(s.structures[id]) } : null;
  if (kind === 'c') {
    const sp = s.spans[id];
    const [A, B] = [s.structures[sp?.a], s.structures[sp?.b]];
    return A && B && !s.explorer.hidden[key] ? { type: 'LineString', coordinates: [ll(A), ll(B)] } : null;
  }
  if (kind === 'l') {
    const n = currentTree().byKey.get(key);
    const seen = n?.route?.some((q) => !s.explorer.hidden[keyOf('s', q)]) || n?.spans?.some((q) => !s.explorer.hidden[keyOf('c', q)]);
    const pts = seen ? n!.route!.flatMap((q) => (s.structures[q] ? [ll(s.structures[q])] : [])) : [];
    return pts.length > 1 ? { type: 'LineString', coordinates: pts } : null;
  }
  if (kind === 'i') {
    const f = items.get(id);
    if (!f?.shown || f.it.kind === 'pin') return null;
    return f.it.kind === 'line' ? { type: 'LineString', coordinates: f.it.coords as number[][] } : { type: 'MultiLineString', coordinates: f.it.coords as number[][][] };
  }
  const at = kind === 'z' ? s.zones[id] : kind === 'n' ? s.notes[id] : undefined;
  const a = at?.a ?? (at && 'st' in at && at.st ? s.structures[at.st] : undefined);
  if (!a) return null;
  return at!.b ? { type: 'LineString', coordinates: [ll(a), ll(at!.b)] } : { type: 'Point', coordinates: ll(a) };
}

/** What is selected and gets its outline here; a road's is drawn with the roads. */
function chosen(s: ReturnType<typeof useStore.getState>): string[] {
  if (s.picks.length) return s.picks;
  if (s.pick) return [s.pick];
  if (s.multi.length > 1) return s.multi.map((id) => keyOf('s', id));
  return s.selected ? [keyOf(s.selected.kind === 'span' ? 'c' : 's', s.selected.id)] : [];
}

export function attachSelection(map: MLMap): () => void {
  map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  // under what is drawn, so its own colour still shows
  const before = ['kmz-line', 'row-fill'].find((id) => map.getLayer(id));
  map.addLayer({
    id: 'picked-line-edge', type: 'line', source: SRC, filter: ['!=', ['geometry-type'], 'Point'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': SELECTED_EDGE, 'line-width': ['+', 11, ['get', 'w']], 'line-opacity': 0.55 },
  }, before);
  map.addLayer({
    id: 'picked-line', type: 'line', source: SRC, filter: ['!=', ['geometry-type'], 'Point'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': SELECTED, 'line-width': ['+', 7, ['get', 'w']], 'line-opacity': 0.85 },
  }, before);
  map.addLayer({
    id: 'picked-point-edge', type: 'circle', source: SRC, filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-radius': RING, 'circle-color': 'rgba(0, 0, 0, 0)', 'circle-stroke-color': SELECTED_EDGE, 'circle-stroke-width': 6, 'circle-stroke-opacity': 0.55 },
  }, before);
  map.addLayer({
    id: 'picked-point', type: 'circle', source: SRC, filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-radius': RING + 1.5, 'circle-color': 'rgba(0, 0, 0, 0)', 'circle-stroke-color': SELECTED, 'circle-stroke-width': 3 },
  }, before);

  let raf = 0;
  const pulse = () => {
    cancelAnimationFrame(raf);
    const ms = moveTime(220);
    const t0 = performance.now();
    const step = () => {
      if (!map.getLayer('picked-point')) return;
      const t = ms ? Math.min(1, (performance.now() - t0) / ms) : 1;
      const far = (1 - t) ** 3;
      map.setPaintProperty('picked-point', 'circle-radius', RING + 1.5 + 16 * far);
      map.setPaintProperty('picked-point-edge', 'circle-radius', RING + 16 * far);
      map.setPaintProperty('picked-line', 'line-width', ['+', 7 + 14 * far, ['get', 'w']]);
      map.setPaintProperty('picked-line', 'line-opacity', 0.85 - 0.5 * far);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    step();
  };
  const draw = () => {
    const s = useStore.getState();
    const keys = chosen(s);
    const items = new Map<string, Found>();
    if (keys.some((k) => k[0] === 'i')) for (const o of s.overlays) for (const it of o.items) items.set(it.id!, { it, shown: o.visible && !it.hidden });
    const features = keys.flatMap((k): GeoJSON.Feature[] => {
      const geometry = shape(k, items);
      // w = width of the drawn line under the glow (px)
      return geometry ? [{ type: 'Feature', properties: { w: items.get(k.slice(2))?.it.width ?? 2 }, geometry }] : [];
    });
    (map.getSource(SRC) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
  };
  draw();
  const unsub = useStore.subscribe((s, p) => {
    const other = s.pick !== p.pick || s.picks !== p.picks || s.selected !== p.selected || s.multi !== p.multi || s.roadSel !== p.roadSel;
    if (other || (chosen(s).length && (s.structures !== p.structures || s.spans !== p.spans || s.overlays !== p.overlays || s.zones !== p.zones || s.notes !== p.notes || s.explorer !== p.explorer))) draw();
    if (other && chosen(s).length) pulse();
  });
  return () => { unsub(); cancelAnimationFrame(raf); };
}
