import type { LL } from './geo';
import type { Structure } from './types';

// Ground elevation read straight from the terrain tiles (the same Terrarium tiles the
// map draws), so a structure's elevation does not depend on where the camera is, how
// far it is zoomed in, or the terrain exaggeration. Everything here is in true metres.

export const DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

/** About 9 m per pixel over the Philippines, finer than the ~30 m survey behind it. */
const Z = 14;
const SIZE = 256;
/** Tiles kept in memory (256 KB each). */
const MAX_TILES = 300;
const PARALLEL = 8;

const tiles = new Map<string, Float32Array>();
const pending = new Map<string, Promise<boolean>>();

/** The surveyed elevation, while the structure still stands where it was taken. */
export const surveyedElev = (st: Structure): number | null =>
  (st.survey && Math.abs(st.survey.lng - st.lng) < 1e-7 && Math.abs(st.survey.lat - st.lat) < 1e-7 ? st.survey.z || 0.001 : null);

/** A stored elevation of exactly 0 means "not read yet". */
export const hasElev = (st: Structure) => st.elev !== 0;

/**
 * Where a structure's ground was surveyed, the terrain model beside it can be metres off.
 * This is what to add to the terrain between two structures so it meets the surveyed ground
 * at both ends; 0 when neither was surveyed. `demA` / `demB` = the terrain at the ends.
 */
export function surveyShift(A: Structure, B: Structure, demA: number | null, demB: number | null): (t: number) => number {
  const zA = surveyedElev(A);
  const zB = surveyedElev(B);
  const a = zA != null && demA != null ? zA - demA : 0;
  const b = zB != null && demB != null ? zB - demB : 0;
  return (t) => a + (b - a) * t;
}

/** Position in tile pixels at zoom Z. */
function pixel(p: LL): [number, number] {
  const n = 2 ** Z * SIZE;
  const s = Math.sin((p.lat * Math.PI) / 180);
  return [((p.lng + 180) / 360) * n - 0.5, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - 0.5];
}

const keyAt = (px: number, py: number) => `${Math.floor(px / SIZE)}/${Math.floor(py / SIZE)}`;

function at(px: number, py: number): number | null {
  const t = tiles.get(keyAt(px, py));
  return t ? t[(((py % SIZE) + SIZE) % SIZE) * SIZE + (((px % SIZE) + SIZE) % SIZE)] : null;
}

/** Ground elevation (m), or null while that tile is not loaded. */
export function sampleTerrain(p: LL): number | null {
  const [x, y] = pixel(p);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const a = at(x0, y0);
  const b = at(x0 + 1, y0);
  const c = at(x0, y0 + 1);
  const d = at(x0 + 1, y0 + 1);
  if (a == null || b == null || c == null || d == null) return null;
  const fx = x - x0;
  const fy = y - y0;
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

async function fetchTile(key: string): Promise<boolean> {
  try {
    const [x, y] = key.split('/');
    const res = await fetch(DEM_URL.replace('{z}', String(Z)).replace('{x}', x).replace('{y}', y));
    if (!res.ok) return false;
    const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = document.createElement('canvas');
    c.width = c.height = SIZE;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
    const out = new Float32Array(SIZE * SIZE);
    for (let i = 0; i < out.length; i++) out[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
    tiles.set(key, out);
    while (tiles.size > MAX_TILES) tiles.delete(tiles.keys().next().value!);
    return true;
  } catch {
    return false; // offline or blocked: the caller sees no elevation, never a made-up one
  }
}

function loadTile(key: string): Promise<boolean> {
  if (tiles.has(key)) return Promise.resolve(true);
  let p = pending.get(key);
  if (!p) {
    p = fetchTile(key).finally(() => pending.delete(key));
    pending.set(key, p);
  }
  return p;
}

/** Load the terrain under these points. Resolves to false if any of it could not be loaded. */
export async function loadTerrain(points: LL[]): Promise<boolean> {
  const need = new Set<string>();
  for (const p of points) {
    const [x, y] = pixel(p);
    for (const dx of [0, 1]) for (const dy of [0, 1]) need.add(keyAt(Math.floor(x) + dx, Math.floor(y) + dy));
  }
  const keys = [...need].filter((k) => !tiles.has(k));
  let ok = true;
  const worker = async () => {
    for (let k = keys.pop(); k; k = keys.pop()) if (!(await loadTile(k))) ok = false;
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return ok;
}

/** Points every ~100 m between two places (enough to touch every tile on the way). */
export function pointsBetween(a: LL, b: LL): LL[] {
  const n = Math.max(1, Math.ceil(Math.hypot(a.lng - b.lng, a.lat - b.lat) / 0.001));
  return Array.from({ length: n + 1 }, (_, i) => ({ lng: a.lng + ((b.lng - a.lng) * i) / n, lat: a.lat + ((b.lat - a.lat) * i) / n }));
}
