import maplibregl, { Map as MLMap } from 'maplibre-gl';
import { useStore } from '../core/store';
import { kvColor } from '../ui/profile/draw';
import '../ui/crossings.css';

// A dot and a label on the map at every line crossing entered by hand.

const MIN_ZOOM = 12;

export function attachCrossingMarkers(map: MLMap): () => void {
  let markers: maplibregl.Marker[] = [];
  let raf = 0;

  const draw = () => {
    raf = 0;
    const list = map.getZoom() < MIN_ZOOM ? [] : Object.values(useStore.getState().crossings);
    while (markers.length > list.length) markers.pop()!.remove();
    list.forEach((c, i) => {
      let m = markers[i];
      if (!m) {
        // MapLibre positions the outer element with its own classes; the dot is a child
        const outer = document.createElement('div');
        outer.className = 'cross-marker';
        const dot = document.createElement('div');
        dot.className = 'cross-dot';
        dot.appendChild(document.createElement('span'));
        outer.appendChild(dot);
        m = new maplibregl.Marker({ element: outer, anchor: 'center' }).setLngLat([c.lng, c.lat]).addTo(map);
        markers.push(m);
      }
      const dot = m.getElement().firstElementChild as HTMLDivElement;
      dot.style.background = kvColor(c.kv);
      dot.firstElementChild!.textContent = c.note || `${c.kv} kV line`;
      m.setLngLat([c.lng, c.lat]);
    });
  };
  const redraw = () => { if (!raf) raf = requestAnimationFrame(draw); };

  let near = map.getZoom() >= MIN_ZOOM;
  const onZoom = () => {
    const now = map.getZoom() >= MIN_ZOOM;
    if (now !== near) redraw();
    near = now;
  };
  map.on('zoom', onZoom);
  const unsub = useStore.subscribe((s, p) => { if (s.crossings !== p.crossings) redraw(); });
  redraw();
  return () => {
    map.off('zoom', onZoom);
    unsub();
    cancelAnimationFrame(raf);
    markers.forEach((m) => m.remove());
    markers = [];
  };
}
