import type { Map as MLMap } from 'maplibre-gl';
import type { Controller } from './controller';
import type { DrawTools } from './drawTools';
import { type Navigation, viewAngle } from './navigation';
import type { RoadTools } from './roadTools';
import type { SceneLayer } from './sceneLayer';

/** Live handles to the map systems, for UI code outside the React map component. */
export const runtime: { map?: MLMap; layer?: SceneLayer; ctrl?: Controller; nav?: Navigation; draw?: DrawTools; roads?: RoadTools;
  /** Opens the right-click menu for an object (an Explorer key), or for the place itself. Set by the interface. */
  menu?: (at: { x: number; y: number }, key: string | null, p: { lng: number; lat: number }) => void } = {};
if (import.meta.env.DEV) (window as unknown as { __rt: typeof runtime }).__rt = runtime;

export function flyTo(lng: number, lat: number, zoom: number) {
  const map = runtime.map;
  map?.flyTo({ center: [lng, lat], zoom, ...viewAngle(map), duration: 2500, essential: true });
}
