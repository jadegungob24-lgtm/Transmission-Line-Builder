import proj4 from 'proj4';
import { PRS92_TOWGS84, PTM_ZONES, ptmZone } from './prs92';

// Project coordinate reference systems (CRS) for the Structure List, the info panel
// and the exports. Structures are always stored in WGS 84 (what the map and terrain
// use); Easting / Northing are computed from that with proj4 in the CRS the project
// uses, so changing the CRS re-projects every structure without moving it.
//
//  · PRS92 / PTM Zones I–V   EPSG:3121–3125  Transverse Mercator, Clarke 1866,
//                            k 0.99995, FE 500 000, PRS92 → WGS 84 (EPSG:15708)
//  · Luzon 1911 / PTM I–V    EPSG:25391–25395 same projection, Luzon 1911 datum
//                            (→ WGS 84 -133, -77, -51 m, EPSG:1161)
//  · WGS 84 / UTM 50N–52N    EPSG:32650–32652
//  · "auto"                  PRS92 / PTM in the zone most of each line falls in

export type CrsId =
  | 'auto'
  | 'prs92-1' | 'prs92-2' | 'prs92-3' | 'prs92-4' | 'prs92-5'
  | 'luzon-1' | 'luzon-2' | 'luzon-3' | 'luzon-4' | 'luzon-5'
  | 'utm-50' | 'utm-51' | 'utm-52';

export interface CrsDef {
  id: CrsId;
  /** Full name, e.g. "PRS92 / PTM Zone V (EPSG:3125)". */
  name: string;
  /** Group for the picker. */
  group: string;
  epsg?: number;
  /** Longitude band the projection is meant for (validation). */
  lonMin: number;
  lonMax: number;
  proj?: string;
}

const LUZON_TOWGS84 = '-133,-77,-51,0,0,0,0';
const ptm = (lon0: number, towgs84: string) =>
  `+proj=tmerc +lat_0=0 +lon_0=${lon0} +k=0.99995 +x_0=500000 +y_0=0 +ellps=clrk66 +towgs84=${towgs84} +units=m +no_defs`;

// PTM zones are 2° wide; the outer zones reach the edges of the country.
const ptmBand = (zone: number, lon0: number) => ({ lonMin: zone === 1 ? 114 : lon0 - 1, lonMax: zone === 5 ? 127 : lon0 + 1 });

export const CRS_LIST: CrsDef[] = [
  { id: 'auto', name: 'PRS92 / PTM – zone by location (auto)', group: 'PRS92', lonMin: 114, lonMax: 127 },
  ...PTM_ZONES.map((z) => ({
    id: `prs92-${z.zone}` as CrsId, name: `PRS92 / PTM Zone ${z.roman} (EPSG:${z.epsg})`, group: 'PRS92', epsg: z.epsg,
    ...ptmBand(z.zone, z.centralMeridian), proj: ptm(z.centralMeridian, PRS92_TOWGS84),
  })),
  ...PTM_ZONES.map((z) => ({
    id: `luzon-${z.zone}` as CrsId, name: `Luzon 1911 / PTM Zone ${z.roman} (EPSG:${25390 + z.zone})`, group: 'Luzon 1911', epsg: 25390 + z.zone,
    ...ptmBand(z.zone, z.centralMeridian), proj: ptm(z.centralMeridian, LUZON_TOWGS84),
  })),
  ...[50, 51, 52].map((u) => ({
    id: `utm-${u}` as CrsId, name: `WGS 84 / UTM Zone ${u}N (EPSG:${32600 + u})`, group: 'WGS 84', epsg: 32600 + u,
    lonMin: u * 6 - 186, lonMax: u * 6 - 180, proj: `+proj=utm +zone=${u} +datum=WGS84 +units=m +no_defs`,
  })),
];

export const CRS_BY_ID = Object.fromEntries(CRS_LIST.map((c) => [c.id, c])) as Record<CrsId, CrsDef>;
export const isCrsId = (v: unknown): v is CrsId => typeof v === 'string' && v in CRS_BY_ID;

const converters = new Map<string, proj4.Converter>();
function conv(proj: string) {
  let c = converters.get(proj);
  if (!c) {
    c = proj4('EPSG:4326', proj);
    converters.set(proj, c);
  }
  return c;
}

/** The fixed CRS for a structure at `lng` (auto → its PRS92 PTM zone). */
export function resolveCrs(crs: CrsId, lng: number): CrsDef {
  return crs === 'auto' ? CRS_BY_ID[`prs92-${ptmZone(lng).zone}` as CrsId] : CRS_BY_ID[crs];
}

export interface ProjectedCoord {
  crs: CrsDef;
  easting: number;
  northing: number;
  /** Short zone label for tables: "V", "51N". */
  zone: string;
  /** e.g. "PRS92 · PTM Zone V". */
  label: string;
  /** True when the point is outside the projection's intended area. */
  outside: boolean;
}

const zoneShort = (c: CrsDef) => (c.id.startsWith('utm-') ? `${c.id.slice(4)}N` : PTM_ZONES[+c.id.split('-')[1] - 1].roman);
export const crsLabel = (c: CrsDef) =>
  c.id.startsWith('utm-') ? `WGS 84 · UTM ${zoneShort(c)}` : `${c.group} · PTM Zone ${zoneShort(c)}`;

/** WGS 84 lng/lat → Easting / Northing in the project CRS. */
export function projectLL(lng: number, lat: number, crs: CrsId = activeCrs): ProjectedCoord {
  const c = resolveCrs(crs, lng);
  const [easting, northing] = conv(c.proj!).forward([lng, lat]);
  const outside = lng < c.lonMin - 0.05 || lng > c.lonMax + 0.05 || lat < 3.5 || lat > 22;
  return { crs: c, easting, northing, zone: zoneShort(c), label: crsLabel(c), outside };
}

// In "auto" a whole connected line keeps one PTM zone, the one most of its structures are in.
// Otherwise its coordinates would jump where it passes from one zone to the next.
interface Net {
  structures: Record<string, { id: string; lng: number }>;
  spans: Record<string, { a: string; b: string }>;
}
let net: () => Net = () => ({ structures: {}, spans: {} });
/** Where the project's structures and spans are read from (set by the store). */
export function setNet(f: () => Net) {
  net = f;
}

/** The zone most of these longitudes are in; the western one when two have as many. */
export function commonZone(lngs: number[]): CrsId {
  const n = [0, 0, 0, 0, 0, 0];
  for (const lng of lngs) n[ptmZone(lng).zone]++;
  return `prs92-${n.indexOf(Math.max(...n.slice(1)), 1)}` as CrsId;
}

let zones: { structures: Net['structures']; spans: Net['spans']; of: Map<string, CrsId> } | null = null;
function lineZones(): Map<string, CrsId> {
  const { structures, spans } = net();
  if (zones?.structures === structures && zones.spans === spans) return zones.of;
  const of = new Map<string, CrsId>();
  const list = Object.values(structures);
  if (new Set(list.map((s) => ptmZone(s.lng).zone)).size > 1) {
    const next = new Map<string, string[]>(list.map((s) => [s.id, []]));
    for (const { a, b } of Object.values(spans)) {
      if (!next.has(a) || !next.has(b)) continue;
      next.get(a)!.push(b);
      next.get(b)!.push(a);
    }
    for (const s of list) {
      if (of.has(s.id)) continue;
      const line = new Set([s.id]);
      for (const id of line) for (const o of next.get(id)!) line.add(o);
      const zone = commonZone([...line].map((id) => structures[id].lng));
      for (const id of line) of.set(id, zone);
    }
  }
  zones = { structures, spans, of };
  return of;
}

/** Easting / Northing of a structure: like `projectLL`, but in the zone of its whole line when the zone is automatic. */
export function projectSt(st: { id?: string; lng: number; lat: number }, crs: CrsId = activeCrs): ProjectedCoord {
  return projectLL(st.lng, st.lat, (crs === 'auto' && st.id && lineZones().get(st.id)) || crs);
}

/**
 * Length (m) and bearing (°) between two places from their coordinates in the project's system,
 * so stations, spans and line angles agree with the eastings and northings printed beside them.
 */
export function gridLine(a: { id?: string; lng: number; lat: number }, b: { lng: number; lat: number }): { length: number; bearing: number } {
  const p = projectSt(a);
  const q = projectLL(b.lng, b.lat, p.crs.id);
  const e = q.easting - p.easting;
  const n = q.northing - p.northing;
  return { length: Math.hypot(e, n), bearing: ((Math.atan2(e, n) * 180) / Math.PI + 360) % 360 };
}

/** Easting / Northing in a fixed CRS (not auto) → WGS 84 lng/lat, as other software converts it. */
export function unprojectEN(crsId: CrsId, easting: number, northing: number): { lng: number; lat: number } {
  const c = CRS_BY_ID[crsId === 'auto' ? 'prs92-3' : crsId];
  const [lng, lat] = conv(c.proj!).inverse([easting, northing]);
  return { lng, lat };
}

/**
 * The place of a structure from its easting and northing, so that `projectLL` gives the same numbers back.
 * The usual way back through the PRS92 and Luzon 1911 shift is 1 to 2 mm off, enough to show another last
 * digit than was typed, so what is left over is taken off again.
 */
export function placeEN(crsId: CrsId, easting: number, northing: number): { lng: number; lat: number } {
  const crs = crsId === 'auto' ? 'prs92-3' : crsId;
  let p = unprojectEN(crs, easting, northing);
  let [x, y] = [easting, northing];
  for (let i = 0; i < 2; i++) {
    const at = projectLL(p.lng, p.lat, crs);
    const [e, n] = [easting - at.easting, northing - at.northing];
    // far outside its area a system does not lead back to the same place
    if (!(Math.hypot(e, n) < 1)) break;
    x += e;
    y += n;
    p = unprojectEN(crs, x, y);
  }
  return p;
}

/** Plausible Easting / Northing for the Philippines in any of the CRSs above. */
export function enProblem(e: number, n: number): string | null {
  if (!isFinite(e) || !isFinite(n)) return 'Enter numbers for Easting and Northing';
  if (e < 100000 || e > 900000 || n < 300000 || n > 2500000) return 'Those coordinates are outside the range of the selected coordinate system';
  return null;
}

/** The fixed CRSs a user can type coordinates in, for a project CRS. */
export function inputCrsOptions(crs: CrsId): CrsDef[] {
  return crs === 'auto' ? CRS_LIST.filter((c) => c.id.startsWith('prs92-')) : [CRS_BY_ID[crs]];
}

// The current project's CRS (kept in step by the store), used by the exports.
let activeCrs: CrsId = 'auto';
export function setActiveCrs(c: CrsId) {
  activeCrs = c;
}
export function getActiveCrs(): CrsId {
  return activeCrs;
}

/** Name of the project CRS for headers: "PRS92 / PTM (zone by location)" etc. */
export function crsTitle(crs: CrsId = activeCrs) {
  return crs === 'auto' ? 'PRS92 / PTM' : CRS_BY_ID[crs].name.replace(/ \(EPSG:\d+\)$/, '');
}
