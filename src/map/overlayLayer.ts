import maplibregl, { GeoJSONSource, Map as MLMap } from 'maplibre-gl';
import type { OverlayItem } from '../core/kmlImport';
import { keyOf } from '../core/explorer';
import { useStore } from '../core/store';

// Imported Google Earth files drawn on the map as they look in Google Earth: lines
// and area outlines in their own colours and widths, areas filled with their own fill,
// and pins as markers with their names. They are a reference drawing only: nothing
// here is a structure or a span.

const SRC = 'kmz';

function features(items: OverlayItem[], overlayName: string): GeoJSON.Feature[] {
  return items.flatMap((it): GeoJSON.Feature[] => {
    const props = {
      id: it.id, name: it.name, folder: it.folder, file: overlayName,
      lc: it.color, lo: it.outline || it.kind === 'line' ? it.opacity : 0, lw: Math.max(1.5, it.width),
      fc: it.fillColor, fo: it.kind === 'area' && it.fill ? it.fillOpacity : 0,
    };
    if (it.kind === 'line') return [{ type: 'Feature' as const, properties: props, geometry: { type: 'LineString' as const, coordinates: it.coords as number[][] } }];
    if (it.kind === 'area') return [{ type: 'Feature' as const, properties: props, geometry: { type: 'Polygon' as const, coordinates: it.coords as number[][][] } }];
    return [];
  });
}

function pinMarker(it: OverlayItem) {
  const el = document.createElement('div');
  el.className = 'kmz-pin';
  const size = Math.round(22 * Math.min(1.6, Math.max(0.7, it.pinScale)));
  el.innerHTML =
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24"><path d="M12 23s-7-7.6-7-13a7 7 0 0 1 14 0c0 5.4-7 13-7 13z" fill="${it.pinColor}" stroke="#1a1a1a" stroke-width="1.2"/><circle cx="12" cy="10" r="2.6" fill="#1a1a1a" opacity="0.55"/></svg>` +
    (it.name ? `<span></span>` : '');
  const label = el.querySelector('span');
  if (label) label.textContent = it.name;
  return el;
}

function popupHtml(name: string, folder: string, file: string) {
  const box = document.createElement('div');
  box.className = 'kmz-pop';
  const b = document.createElement('b');
  b.textContent = name || '(unnamed)';
  box.appendChild(b);
  for (const t of [folder, file].filter(Boolean)) {
    const s = document.createElement('span');
    s.textContent = t;
    box.appendChild(s);
  }
  return box;
}

/** Add the imported-drawing layers to the map and keep them in step with the store. */
export function attachOverlays(map: MLMap): () => void {
  map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const before = map.getLayer('row-fill') ? 'row-fill' : undefined;
  map.addLayer({
    id: 'kmz-fill', type: 'fill', source: SRC, filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': ['get', 'fc'], 'fill-opacity': ['get', 'fo'] },
  }, before);
  map.addLayer({
    id: 'kmz-line', type: 'line', source: SRC,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'lc'], 'line-opacity': ['get', 'lo'], 'line-width': ['get', 'lw'] },
  }, before);

  let markers: maplibregl.Marker[] = [];
  const pins = new Map<string, HTMLElement>();
  /** Ring the selected pins. */
  const mark = () => { const { pick, picks } = useStore.getState(); const on = new Set(picks.length ? picks : [pick]); pins.forEach((el, key) => el.classList.toggle('on', on.has(key))); };
  const popup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: '280px', className: 'kmz-popup' });

  const sync = () => {
    const vis = useStore.getState().overlays.filter((o) => o.visible).map((o) => ({ ...o, items: o.items.filter((it) => !it.hidden) }));
    (map.getSource(SRC) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: vis.flatMap((o) => features(o.items, o.name)) });
    markers.forEach((m) => m.remove());
    markers = [];
    pins.clear();
    for (const o of vis) {
      for (const it of o.items) {
        if (it.kind !== 'pin') continue;
        const [lng, lat] = it.coords as number[];
        const el = pinMarker(it);
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          useStore.getState().choose(keyOf('i', it.id!));
          popup.setLngLat([lng, lat]).setDOMContent(popupHtml(it.name, it.folder, o.name)).addTo(map);
        });
        pins.set(keyOf('i', it.id!), el);
        markers.push(new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([lng, lat]).addTo(map));
      }
    }
    mark();
  };

  // click a drawn line or area to see its name (only with the Select tool, so building isn't disturbed)
  let taken: Event | null = null; // a line over an area takes the click for itself
  const onClick = (e: maplibregl.MapLayerMouseEvent) => {
    const s = useStore.getState();
    if (s.tool !== 'select' || !e.features?.length || e.originalEvent === taken) return;
    taken = e.originalEvent;
    const p = e.features[0].properties as { id: string; name: string; folder: string; file: string };
    // a structure, road or crossing under the pointer was selected first and stays selected
    if (!s.selected && !s.roadSel && !s.pick && !s.picks.length) s.choose(keyOf('i', p.id));
    popup.setLngLat(e.lngLat).setDOMContent(popupHtml(p.name, p.folder, p.file)).addTo(map);
  };
  map.on('click', 'kmz-line', onClick);
  map.on('click', 'kmz-fill', onClick);

  // likewise a pin only takes the click with the Select tool: a tower can be built, moved or
  // demolished right where a surveyed pin is
  const pinsClickable = () => map.getContainer().classList.toggle('pins-pass', useStore.getState().tool !== 'select');
  pinsClickable();
  sync();
  const unsub = useStore.subscribe((s, p) => {
    if (s.tool !== p.tool) pinsClickable();
    if (s.overlays !== p.overlays) sync();
    else if (s.pick !== p.pick || s.picks !== p.picks) mark();
  });
  return () => {
    unsub();
    markers.forEach((m) => m.remove());
    popup.remove();
    map.off('click', 'kmz-line', onClick);
    map.off('click', 'kmz-fill', onClick);
  };
}
