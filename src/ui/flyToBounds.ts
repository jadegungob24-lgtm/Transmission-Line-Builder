import { runtime } from '../map/runtime';
import { showMap } from './layout';

/** Fly to a drawing, a road or a ruler line (or part of it). */
export function flyToBounds(b: [number, number, number, number] | null, padding: number | { top: number; bottom: number; left: number; right: number } = 90) {
  const map = runtime.map;
  if (!map || !b) return;
  showMap();
  runtime.nav?.interrupt();
  const pad = b[0] === b[2] && b[1] === b[3] ? 0.01 : 0;
  map.fitBounds([[b[0] - pad, b[1] - pad], [b[2] + pad, b[3] + pad]], { padding, maxZoom: 16, duration: 1000 });
}
