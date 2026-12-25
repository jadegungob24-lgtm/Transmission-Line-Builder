import maplibregl, { Map as MLMap } from 'maplibre-gl';
import { useStore } from '../core/store';
import { ICONS } from '../ui/iconData';
import { Mark, setMark, useMark } from '../ui/mark';
import '../ui/checks.css';

// The place a design check is about, marked on the map until it is cleared.

export function attachCheckMarker(map: MLMap): () => void {
  let marker: maplibregl.Marker | null = null;
  let ring: HTMLElement;
  let text: HTMLElement;

  const make = (m: Mark) => {
    // MapLibre positions the outer element with its own classes; what is seen is a child
    const outer = document.createElement('div');
    outer.className = 'check-pin';
    ring = document.createElement('div');
    const tag = document.createElement('div');
    tag.className = 'check-tag';
    tag.setAttribute('role', 'status');
    text = document.createElement('span');
    const close = document.createElement('button');
    close.type = 'button';
    close.title = 'Remove this mark';
    close.setAttribute('aria-label', 'Remove this mark');
    close.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS.close}</svg>`;
    close.addEventListener('click', (e) => { e.stopPropagation(); setMark(null); });
    // the map must not take the press for a click or a drag of its own
    for (const ev of ['pointerdown', 'mousedown', 'touchstart', 'dblclick'] as const) tag.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
    tag.append(text, close);
    ring.append(tag);
    outer.append(ring);
    return new maplibregl.Marker({ element: outer, anchor: 'center' }).setLngLat([m.lng, m.lat]).addTo(map);
  };
  const draw = (m: Mark | null) => {
    if (!m) { marker?.remove(); marker = null; return; }
    marker ??= make(m);
    marker.setLngLat([m.lng, m.lat]);
    ring.className = `check-ring${m.bad ? ' bad' : ''}`;
    text.textContent = m.label;
  };
  draw(useMark.getState().mark);
  const unmark = useMark.subscribe((s) => draw(s.mark));
  const unsub = useStore.subscribe((s, p) => {
    const { mark } = useMark.getState();
    if (!mark || (s.structures === p.structures && s.spans === p.spans)) return;
    if ((mark.span && !s.spans[mark.span]) || (mark.structure && !s.structures[mark.structure])) setMark(null);
  });
  return () => { unmark(); unsub(); marker?.remove(); marker = null; };
}
