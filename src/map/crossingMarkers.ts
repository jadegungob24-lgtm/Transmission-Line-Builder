import maplibregl, { Map as MLMap } from 'maplibre-gl';
import { keyOf } from '../core/explorer';
import { crossingName } from '../core/lineDesign';
import { useStore } from '../core/store';
import { kvColor } from '../ui/profile/draw';
import '../ui/crossings.css';

// A dot and a label on the map at every line crossing entered by hand.

const MIN_ZOOM = 12;

/** The crossing marker under a screen point. */
export function crossingAt(map: MLMap, px: { x: number; y: number }): string | null {
  if (map.getZoom() < MIN_ZOOM) return null;
  const { crossings, explorer: { hidden } } = useStore.getState();
  // project() mirrors what is behind the camera, so only what is in view counts
  const view = map.getBounds();
  return Object.values(crossings).find((c) => {
    if (!view.contains([c.lng, c.lat])) return false;
    const q = map.project([c.lng, c.lat]);
    return !hidden[keyOf('x', c.id)] && Math.hypot(q.x - px.x, q.y - px.y) < 9;
  })?.id ?? null;
}

export function attachCrossingMarkers(map: MLMap): () => void {
  let markers: maplibregl.Marker[] = [];
  let raf = 0;

  const draw = () => {
    raf = 0;
    const { crossings, pick, picks, explorer: { hidden } } = useStore.getState();
    const list = map.getZoom() < MIN_ZOOM ? [] : Object.values(crossings).filter((c) => !hidden[keyOf('x', c.id)]);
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
      dot.classList.toggle('on', pick === keyOf('x', c.id) || picks.includes(keyOf('x', c.id)));
      dot.firstElementChild!.textContent = c.note || crossingName(c);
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
  const unsub = useStore.subscribe((s, p) => { if (s.crossings !== p.crossings || s.pick !== p.pick || s.picks !== p.picks || s.explorer.hidden !== p.explorer.hidden) redraw(); });
  redraw();
  return () => {
    map.off('zoom', onZoom);
    unsub();
    cancelAnimationFrame(raf);
    markers.forEach((m) => m.remove());
    markers = [];
  };
}
