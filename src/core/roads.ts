import type { LL } from './geo';
import type { Road, RoadClass, RoadPt, Structure } from './types';

// Access roads of a transmission line project: the three classifications, how each
// is drawn (map, legend, Google Earth, DWG), geodesic lengths and KML reading.

export interface RoadStyle {
  /** Legend / list label. */
  label: string;
  /** Plural, for folders and the legend. */
  plural: string;
  color: string;
  dash: boolean;
  /** Minimum on-screen width (px) when zoomed out. */
  minPx: number;
  /** Google Earth line width (px). */
  kmlWidth: number;
}

export const ROAD_STYLE: Record<RoadClass, RoadStyle> = {
  existing: { label: 'Existing access road', plural: 'Existing Access Roads', color: '#2fbf4a', dash: false, minPx: 2.5, kmlWidth: 3 },
  proposed: { label: 'Proposed access road', plural: 'Proposed Access Roads', color: '#ff8c1a', dash: true, minPx: 2.5, kmlWidth: 3 },
  public: { label: 'Existing public road', plural: 'Existing Public Roads', color: '#9a9a9a', dash: false, minPx: 3.5, kmlWidth: 4 },
};

export const ROAD_CLASSES: RoadClass[] = ['existing', 'proposed', 'public'];

/** Saved projects from before the three classifications: "temporary" roads were proposed ones. */
export function migrateRoadClass(c: unknown): RoadClass {
  if (c === 'existing' || c === 'proposed' || c === 'public') return c;
  if (c === 'temporary') return 'proposed';
  return 'proposed';
}

export const ROAD_WIDTH = { min: 1, max: 60, default: 4 };

/** Road ID (AR-01 …): fixed for the life of the road, independent of its name. */
export const roadId = (r: Road) => `AR-${String(r.no).padStart(2, '0')}`;

// ---------------------------------------------------------------- geodesic length

const WGS84_A = 6378137;
const WGS84_F = 1 / 298.257223563;
const WGS84_B = WGS84_A * (1 - WGS84_F);

/**
 * Distance (m) between two points on the WGS 84 ellipsoid (Vincenty's inverse
 * formula, sub-millimetre). Falls back to the spherical distance in the rare case it
 * does not converge (near-antipodal points, never the case for a road).
 */
export function geodesicM(p: LL, q: LL): number {
  const D = Math.PI / 180;
  const L = (q.lng - p.lng) * D;
  const U1 = Math.atan((1 - WGS84_F) * Math.tan(p.lat * D));
  const U2 = Math.atan((1 - WGS84_F) * Math.tan(q.lat * D));
  const sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
  let lambda = L;
  for (let i = 0; i < 100; i++) {
    const sL = Math.sin(lambda), cL = Math.cos(lambda);
    const sSigma = Math.hypot(cU2 * sL, cU1 * sU2 - sU1 * cU2 * cL);
    if (sSigma === 0) return 0;
    const cSigma = sU1 * sU2 + cU1 * cU2 * cL;
    const sigma = Math.atan2(sSigma, cSigma);
    const sAlpha = (cU1 * cU2 * sL) / sSigma;
    const c2Alpha = 1 - sAlpha * sAlpha;
    const c2SigmaM = c2Alpha ? cSigma - (2 * sU1 * sU2) / c2Alpha : 0;
    const C = (WGS84_F / 16) * c2Alpha * (4 + WGS84_F * (4 - 3 * c2Alpha));
    const prev = lambda;
    lambda = L + (1 - C) * WGS84_F * sAlpha * (sigma + C * sSigma * (c2SigmaM + C * cSigma * (-1 + 2 * c2SigmaM * c2SigmaM)));
    if (Math.abs(lambda - prev) < 1e-12) {
      const u2 = (c2Alpha * (WGS84_A * WGS84_A - WGS84_B * WGS84_B)) / (WGS84_B * WGS84_B);
      const A = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
      const B = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
      const dSigma = B * sSigma * (c2SigmaM + (B / 4) * (cSigma * (-1 + 2 * c2SigmaM * c2SigmaM) - (B / 6) * c2SigmaM * (-3 + 4 * sSigma * sSigma) * (-3 + 4 * c2SigmaM * c2SigmaM)));
      return WGS84_B * A * (sigma - dSigma);
    }
  }
  const dLat = (q.lat - p.lat) * D;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p.lat * D) * Math.cos(q.lat * D) * Math.sin(L / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Length (m) of a path along the ellipsoid. */
export function pathLengthM(pts: LL[]) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += geodesicM(pts[i - 1], pts[i]);
  return s;
}

export const fmtRoadLen = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(3)} km` : `${m.toFixed(1)} m`);

// ---------------------------------------------------------------- connections

/** The structures a road is attached to: its start, its end and any in between. */
export function roadConnections(r: Road, structures: Record<string, Structure>) {
  const at = (p: RoadPt | undefined) => (p?.st && structures[p.st] ? structures[p.st] : null);
  const all = r.pts.map((p) => at(p)).filter((s): s is Structure => !!s);
  return { start: at(r.pts[0]), end: at(r.pts[r.pts.length - 1]), all: [...new Map(all.map((s) => [s.id, s])).values()] };
}

/** Road IDs attached to each structure (for the Structure List). */
export function roadsByStructure(roads: Record<string, Road>): Record<string, Road[]> {
  const out: Record<string, Road[]> = {};
  for (const r of Object.values(roads).sort((a, b) => a.no - b.no)) {
    for (const id of new Set(r.pts.map((p) => p.st).filter(Boolean) as string[])) (out[id] ??= []).push(r);
  }
  return out;
}

// ---------------------------------------------------------------- KML / KMZ import

export interface ImportedRoad {
  name: string;
  folder: string;
  cls: RoadClass | null;
  widthM: number | null;
  remarks?: string;
  pts: LL[];
}

/** Which classification a folder / style / text names, if any. */
export function classFromText(s: string): RoadClass | null {
  const t = s.toLowerCase();
  if (/public|national|municipal|barangay|provincial|highway|brgy/.test(t)) return 'public';
  if (/propos|new road|to be constructed|planned/.test(t)) return 'proposed';
  if (/existing/.test(t)) return 'existing';
  return null;
}

/** Folders of this app's own Google Earth export that hold the transmission line, not roads. */
const LINE_FOLDERS = new Set(['Structures', 'Substation Areas', 'Centerline', 'Lines', 'ROW Corridor']);

/**
 * Every line in a KML document as a road candidate (with folder names and our own
 * ExtendedData). The transmission line folders of this app's own export are skipped.
 */
export function parseKmlRoads(kml: string): ImportedRoad[] {
  const doc = new DOMParser().parseFromString(kml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('This file is not valid KML.');
  const out: ImportedRoad[] = [];
  const text = (el: Element | null | undefined, tag: string) => el?.getElementsByTagName(tag)[0]?.textContent?.trim() ?? '';
  const placemarks = Array.from(doc.getElementsByTagName('Placemark'));
  for (const pm of placemarks) {
    const lines = Array.from(pm.getElementsByTagName('LineString'));
    if (!lines.length) continue;
    // folder path, innermost last
    const folders: string[] = [];
    for (let p = pm.parentElement; p; p = p.parentElement) {
      if (p.tagName === 'Folder') folders.unshift(Array.from(p.children).find((c) => c.tagName === 'name')?.textContent?.trim() ?? '');
    }
    if (folders.some((f) => LINE_FOLDERS.has(f))) continue;
    const data: Record<string, string> = {};
    for (const d of Array.from(pm.getElementsByTagName('Data'))) data[d.getAttribute('name') ?? ''] = text(d, 'value');
    // our own export: the name is in "Road name" (the placemark name also carries the ID)
    const name = 'Road name' in data ? data['Road name'] : Array.from(pm.children).find((c) => c.tagName === 'name')?.textContent?.trim() || 'Road';
    const desc = Array.from(pm.children).find((c) => c.tagName === 'description')?.textContent ?? '';
    const cls = classFromText(data['Classification'] ?? '') ?? classFromText(folders.join(' ')) ?? classFromText(`${name} ${desc}`);
    const w = parseFloat(data['Width (m)'] ?? '') || parseFloat((desc.match(/([\d.]+)\s*m wide/) ?? [])[1] ?? '');
    for (const ls of lines) {
      const pts = text(ls, 'coordinates').split(/\s+/).map((c) => c.split(',').map(Number)).filter((c) => c.length >= 2 && isFinite(c[0]) && isFinite(c[1])).map(([lng, lat]) => ({ lng, lat }));
      if (pts.length >= 2) out.push({ name, folder: folders.join(' / '), cls, widthM: w > 0 ? w : null, remarks: data['Remarks'] || undefined, pts });
    }
  }
  return out;
}
