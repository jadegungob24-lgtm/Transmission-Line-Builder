import type { Map as MLMap } from 'maplibre-gl';
import { useStore } from '../core/store';
import { MapViewId, setLayout, showMap, useLayout } from '../ui/layout';
import { OBLIQUE_PITCH } from './navigation';
import { runtime } from './runtime';
import type { SceneLayer } from './sceneLayer';

// Plan view and 3D view are two cameras on the one map, so there is a single live scene.
// Each view remembers where it was and how it was turned: going back to a view brings its
// camera back. If you panned or zoomed in the meantime, the other view follows you to the
// same place at its own angle. Tilting the map by hand moves you to the matching tab.

interface Place { lng: number; lat: number; zoom: number }
interface Angle { bearing: number; pitch: number }

/** Tilted more than this (degrees) counts as 3D. */
const FLAT = 5;
/** Below this zoom there are no 3D models to see. */
const NEAR = 13;

const angle: Partial<Record<MapViewId, Angle>> = { plan: { bearing: 0, pitch: 0 } };
const place: Partial<Record<MapViewId, Place>> = {};
/** Where the current view's camera was when the view was opened. */
let arrived: Place | null = null;
/** On the way to a view that was just opened. */
let flying = false;
let switching = false;

const here = (map: MLMap): Place => {
  const c = map.getCenter();
  return { lng: c.lng, lat: c.lat, zoom: map.getZoom() };
};
const same = (a: Place, b: Place) => Math.abs(a.lng - b.lng) < 1e-5 && Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.zoom - b.zoom) < 0.01;
const moved = (map: MLMap) => !flying && !(arrived && same(arrived, here(map)));

/** Remember where a view is being left. */
function leave(map: MLMap, view: MapViewId) {
  // not moved by hand, it is where it was sent: also when it followed the other view there
  place[view] = moved(map) || !arrived ? here(map) : arrived;
}

function settle(map: MLMap) {
  const pitch = map.getPitch();
  const view: MapViewId = pitch > FLAT ? '3d' : 'plan';
  angle[view] = { bearing: map.getBearing(), pitch: view === 'plan' ? 0 : pitch };
  if (flying) {
    flying = false;
    arrived = here(map);
  }
  const from = useLayout.getState().mapView;
  if (view === from) return;
  leave(map, from);
  arrived = here(map);
  setLayout({ mapView: view });
}

function enter(to: MapViewId, cam: Place & Angle, duration: number) {
  const map = runtime.map;
  if (!map) return;
  runtime.nav?.interrupt();
  const { mapView: from, full } = useLayout.getState();
  // under another view nobody sees it fly: it is there when the view gives way
  if (full) duration = 0;
  if (from !== to) leave(map, from);
  arrived = { lng: cam.lng, lat: cam.lat, zoom: cam.zoom };
  setLayout({ mapView: to, full: null });
  switching = true; // the end of an earlier movement is not the end of this one
  map.easeTo({ center: [cam.lng, cam.lat], zoom: cam.zoom, bearing: cam.bearing, pitch: cam.pitch, duration });
  switching = false;
  flying = map.isEasing();
  if (!flying) settle(map);
}

/** From far out: close enough to see 3D models, at the selected tower or the nearest one on screen. */
function nearLine(map: MLMap, from: Place): Place {
  if (from.zoom >= NEAR) return from;
  const s = useStore.getState();
  const view = map.getBounds();
  const seen = Object.values(s.structures).filter((p) => view.contains([p.lng, p.lat]));
  if (!seen.length) return from;
  const off = (p: { lng: number; lat: number }) => (p.lng - from.lng) ** 2 + (p.lat - from.lat) ** 2;
  const sel = s.selected?.kind === 'structure' ? s.selected.id : null;
  const at = seen.find((p) => p.id === sel) ?? seen.reduce((a, p) => (off(p) < off(a) ? p : a));
  return { lng: at.lng, lat: at.lat, zoom: 15.5 };
}
/** Open the Plan view or 3D view tab, at a place if one is given. */
export function openMapView(to: MapViewId, at?: Place) {
  const map = runtime.map;
  if (!map || (useLayout.getState().mapView === to && !at)) return showMap();
  const follow = moved(map);
  const kept = follow ? undefined : place[to];
  let dest = at ?? kept ?? (flying && arrived ? arrived : here(map));
  if (to === '3d' && !kept && !at) dest = nearLine(map, dest);
  enter(to, { ...dest, ...(angle[to] ?? { bearing: map.getBearing() || -30, pitch: OBLIQUE_PITCH }) }, 600);
}

/** Top-down ↔ oblique about the screen centre, keeping the heading (the 2D / 3D button). */
export function toggleTilt() {
  const map = runtime.map;
  if (!map) return;
  const flat = map.getPitch() <= FLAT;
  enter(flat ? '3d' : 'plan', { ...here(map), bearing: map.getBearing(), pitch: flat ? OBLIQUE_PITCH : 0 }, 800);
}

export type ViewMode = 'top' | 'iso' | 'ground';

/** The camera buttons on the View tab, and keys 1, 2 and 3. */
export function setView(mode: ViewMode) {
  const map = runtime.map;
  if (!map) return;
  const at = here(map);
  const bearing = map.getBearing();
  if (mode === 'top') enter('plan', { ...at, bearing: 0, pitch: 0 }, 900);
  if (mode === 'iso') enter('3d', { ...at, zoom: Math.max(at.zoom, NEAR), bearing: bearing || -30, pitch: 55 }, 900);
  if (mode === 'ground') enter('3d', { ...at, zoom: Math.max(at.zoom, 16), bearing, pitch: 82 }, 1100);
}

/** Keep the tabs in step with the camera, and rest the 3D scene while another view covers it. */
export function attachViews(map: MLMap, layer: SceneLayer): () => void {
  arrived = here(map);
  const onEnd = () => { if (!switching) settle(map); };
  map.on('moveend', onEnd);
  const unsub = useLayout.subscribe((s, p) => {
    if (s.full !== p.full) layer.setPaused(s.full != null);
  });
  return () => {
    map.off('moveend', onEnd);
    unsub();
  };
}
