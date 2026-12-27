import maplibregl, { GeoJSONSource, Map as MLMap } from 'maplibre-gl';
import { Area, AREA_LABEL, AreaKind } from '../core/planning';
import { useStore } from '../core/store';
import { labelPoint, ringBox } from '../network/areas';
import '../ui/land.css';

// The restricted areas on the map, in plan and lying on the ground in 3D. Each kind has a hatch, an
// outline and a label of its own, so they can be told apart without the colour.

const SRC = 'land-areas';
const LOOK: Record<AreaKind, { color: string; dash?: number[]; on: (x: number, y: number) => boolean }> = {
  // crossed lines, full outline
  no: { color: '#ff5a5f', on: (x, y) => (x + y) % 16 < 2 || (x - y + SIZE) % 16 < 2 },
  // slanted lines, dashed outline
  cost: { color: '#ffb13d', dash: [4, 2], on: (x, y) => (x + y) % 16 < 3 },
  // dots, dotted outline
  must: { color: '#4fd1ff', dash: [1, 1.5], on: (x, y) => Math.hypot((x % 16) - 7.5, (y % 16) - 7.5) < 2.6 },
};
const KINDS = Object.keys(LOOK) as AreaKind[];
const SIZE = 32;
/** An area narrower than this on the screen (px) has no label. */
const LEAST = 36;

function hatch(kind: AreaKind) {
  const { color, on } = LOOK[kind];
  const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) data.set([...rgb, on(x, y) ? 205 : 36], (y * SIZE + x) * 4);
  return { width: SIZE, height: SIZE, data };
}

export function attachLand(map: MLMap): () => void {
  map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  // under the corridors and the 3D models: layers after those are not laid on the ground
  const before = ['row-fill', 'grid-3d'].find((id) => map.getLayer(id));
  for (const kind of KINDS) {
    const { color, dash } = LOOK[kind];
    const filter: maplibregl.FilterSpecification = ['==', ['get', 'kind'], kind];
    map.addImage(`land-${kind}`, hatch(kind), { pixelRatio: 2 });
    map.addLayer({ id: `land-${kind}`, type: 'fill', source: SRC, filter, paint: { 'fill-pattern': `land-${kind}`, 'fill-opacity': 0.6 } }, before);
    map.addLayer({ id: `land-${kind}-case`, type: 'line', source: SRC, filter, paint: { 'line-color': '#000000', 'line-opacity': 0.45, 'line-width': 4 } }, before);
    map.addLayer({ id: `land-${kind}-line`, type: 'line', source: SRC, filter, paint: { 'line-color': color, 'line-width': 2, ...(dash ? { 'line-dasharray': dash } : {}) } }, before);
  }

  let tags: { el: HTMLElement; box: ReturnType<typeof ringBox>; m: maplibregl.Marker }[] = [];
  /** Only where the area is large enough on the screen to hold one. */
  const fit = () => {
    for (const { el, box: [w, s, e, n] } of tags) {
      const [a, b] = [map.project([w, s]), map.project([e, n])];
      el.hidden = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) < LEAST;
    }
  };
  const tag = (a: Area) => {
    // MapLibre positions the outer element with its own classes; what is seen is a child
    const outer = document.createElement('div');
    outer.className = 'land-pin';
    const el = document.createElement('div');
    el.className = `land-tag ${a.kind}`;
    const kind = document.createElement('b');
    kind.textContent = AREA_LABEL[a.kind];
    el.append(kind, a.name);
    outer.append(el);
    return { el, box: ringBox(a.ring), m: new maplibregl.Marker({ element: outer, anchor: 'center' }).setLngLat(labelPoint(a.ring)).addTo(map) };
  };
  const draw = () => {
    const areas = useStore.getState().design.areas ?? [];
    (map.getSource(SRC) as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: areas.map((a) => ({ type: 'Feature', properties: { kind: a.kind }, geometry: { type: 'Polygon', coordinates: [[...a.ring, a.ring[0]].map((p) => [p.lng, p.lat])] } })),
    });
    tags.forEach((t) => t.m.remove());
    tags = areas.map(tag);
    fit();
  };
  draw();
  map.on('moveend', fit);
  const unsub = useStore.subscribe((s, p) => { if (s.design.areas !== p.design.areas) draw(); });
  return () => { unsub(); map.off('moveend', fit); tags.forEach((t) => t.m.remove()); tags = []; };
}
