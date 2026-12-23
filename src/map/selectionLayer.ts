import type { GeoJSONSource, Map as MLMap } from 'maplibre-gl';
import { keyOf, splitKey } from '../core/explorer';
import { currentTree, findItem } from '../core/explorerTree';
import { useStore } from '../core/store';

// A glow on the map around what is selected in the Project Explorer when it is not drawn in
// 3D: a line's route, an imported line or area, and the stretch of a land use or a note.
// Something hidden gets no glow.

const SRC = 'picked';
type Pt = [number, number];

function shape(): GeoJSON.Geometry | null {
  const s = useStore.getState();
  if (!s.pick) return null;
  const [kind, id] = splitKey(s.pick);
  const ll = (p: { lng: number; lat: number }): Pt => [p.lng, p.lat];
  if (kind === 'l') {
    const n = currentTree().byKey.get(s.pick);
    const seen = n?.route?.some((q) => !s.explorer.hidden[keyOf('s', q)]) || n?.spans?.some((q) => !s.explorer.hidden[keyOf('c', q)]);
    const pts = seen ? n!.route!.flatMap((q) => (s.structures[q] ? [ll(s.structures[q])] : [])) : [];
    return pts.length > 1 ? { type: 'LineString', coordinates: pts } : null;
  }
  if (kind === 'i') {
    const f = findItem(s.overlays, id);
    if (!f || !f.o.visible || f.it.hidden || f.it.kind === 'pin') return null;
    return f.it.kind === 'line' ? { type: 'LineString', coordinates: f.it.coords as number[][] } : { type: 'MultiLineString', coordinates: f.it.coords as number[][][] };
  }
  const at = kind === 'z' ? s.zones[id] : kind === 'n' ? s.notes[id] : undefined;
  const a = at?.a ?? (at && 'st' in at && at.st ? s.structures[at.st] : undefined);
  if (!a) return null;
  return at!.b ? { type: 'LineString', coordinates: [ll(a), ll(at!.b)] } : { type: 'Point', coordinates: ll(a) };
}

/** Width of the drawn line under the glow (px). */
function width() {
  const s = useStore.getState();
  return s.pick?.startsWith('i:') ? findItem(s.overlays, s.pick.slice(2))?.it.width ?? 2 : 2;
}

export function attachSelection(map: MLMap): () => void {
  map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  // under what is drawn, so its own colour still shows
  const before = ['kmz-line', 'row-fill'].find((id) => map.getLayer(id));
  map.addLayer({
    id: 'picked-line', type: 'line', source: SRC, filter: ['!=', ['geometry-type'], 'Point'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#3dd6ff', 'line-width': ['+', 7, ['get', 'w']], 'line-opacity': 0.75 },
  }, before);
  map.addLayer({
    id: 'picked-point', type: 'circle', source: SRC, filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-radius': 12, 'circle-color': 'rgba(61, 214, 255, 0.35)', 'circle-stroke-color': '#3dd6ff', 'circle-stroke-width': 3 },
  }, before);
  const draw = () => {
    const g = shape();
    (map.getSource(SRC) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: g ? [{ type: 'Feature', properties: { w: width() }, geometry: g }] : [] });
  };
  draw();
  return useStore.subscribe((s, p) => {
    if (s.pick !== p.pick || (s.pick && (s.structures !== p.structures || s.spans !== p.spans || s.overlays !== p.overlays || s.zones !== p.zones || s.notes !== p.notes || s.explorer !== p.explorer))) draw();
  });
}
