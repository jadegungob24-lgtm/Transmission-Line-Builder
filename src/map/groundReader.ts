import maplibregl, { type LngLat, type Map as MLMap } from 'maplibre-gl';

// Reading the height of the ground at many places at once.
//
// For every single place, MapLibre 5 first works out again which terrain tiles are in view, to know
// how detailed the ground is. That is the same answer for all places while the camera stands still,
// and takes nearly all of the time. Here it is worked out once, for the first place, and then used
// for the rest: the same heights, many times faster.
// The method used is not part of MapLibre's documented API: if a later version renames it, each
// place is asked for in the ordinary way.

interface Terrain { getElevationForLngLatZoom?: (at: LngLat, zoom: number) => number }

/** A reader for use straight away, before the camera moves. */
export function groundReader(map: MLMap): (lng: number, lat: number) => number {
  const slow = (lng: number, lat: number) => map.queryTerrainElevation([lng, lat]) ?? 0;
  const t = map.terrain as unknown as Terrain | null;
  const read = t?.getElevationForLngLatZoom;
  if (!t || typeof read !== 'function') return slow;
  let zoom: number | null = null;
  return (lng, lat) => {
    if (zoom != null) return read.call(t, new maplibregl.LngLat(lng, lat), zoom);
    // the first one the ordinary way, noting the detail it was read at
    t.getElevationForLngLatZoom = (at, z) => { zoom = z; return read.call(t, at, z); };
    try { return slow(lng, lat); } finally { delete t.getElevationForLngLatZoom; }
  };
}
