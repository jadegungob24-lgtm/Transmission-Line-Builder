import { distanceM, LL } from './geo';
import type { RoadClass } from './types';

// Access roads: the classes, how each is drawn (map and Google Earth), and lengths.

export const ROAD_STYLE: Record<RoadClass, { label: string; color: string; dash: boolean }> = {
  existing: { label: 'Existing road', color: '#d9d9d9', dash: false },
  proposed: { label: 'Proposed access road', color: '#ff9f1a', dash: false },
  temporary: { label: 'Temporary access road', color: '#ff5ad1', dash: true },
};

export const ROAD_CLASSES = Object.keys(ROAD_STYLE) as RoadClass[];

export const ROAD_WIDTH = { min: 1, max: 50, default: 4 };

export function pathLengthM(pts: LL[]) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += distanceM(pts[i - 1], pts[i]);
  return s;
}
