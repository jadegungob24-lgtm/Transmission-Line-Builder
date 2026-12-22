import type { Map as MLMap } from 'maplibre-gl';

// Keep the camera on the ground during animated moves.
//
// With terrain on, MapLibre 5 works out the ground height for every frame of easeTo /
// flyTo, then overwrites it with the height from the start of the move, and stops
// following the ground afterwards. A tilted, close-up view then ends up aimed well
// above or below its target, or under the terrain. This passes the height on to the
// copy of the camera MapLibre applies, and lets it follow the ground again at the end.
// These are private members: if a later version renames them, this does nothing.

interface Internals {
  _updateElevation?: (k: number) => void;
  _requestedCameraState?: { setElevation(z: number): void };
  _elevationFreeze?: boolean;
  transform: { elevation: number };
}

export function keepCameraOnGround(map: MLMap) {
  const m = map as unknown as Internals;
  const update = m._updateElevation;
  if (typeof update !== 'function') return;
  m._updateElevation = function (this: Internals, k: number) {
    update.call(this, k);
    this._requestedCameraState?.setElevation(this.transform.elevation);
  };
  map.on('moveend', () => {
    if (map.isMoving()) return;
    m._elevationFreeze = false;
    map.triggerRepaint();
  });
}
