import { CrsId, CRS_LIST } from './crs';
import { Drawn, DrawnFile, MAX_CORNERS, MAX_DRAWING_MB, pacer } from './drawingRead';

// Reading shapefiles: the shapes (.shp), their table (.dbf, letters as the .cpg says) and the
// note of the coordinate system (.prj), as separate files or together in a .zip. The .shp mixes
// both byte orders: the lengths are big-endian, the shapes little-endian.

export interface Part { name: string; data: Uint8Array }

// ---------------------------------------------------------------- the zip

const MAX_UNPACKED = 200 * 1024 * 1024;
const BAD_ZIP = 'This .zip is damaged or cannot be read';
const WANTED = /\.(shp|dbf|prj|cpg|dxf)$/i;

/** The drawing files in a zip. The bytes are counted as they come: a small zip can unpack to gigabytes. */
export async function unzip(buf: Uint8Array): Promise<Part[]> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out: Part[] = [];
  let total = 0;
  try {
    let end = buf.length - 22;
    while (end >= Math.max(0, buf.length - 65557) && dv.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0 || dv.getUint32(end, true) !== 0x06054b50) throw new Error(BAD_ZIP);
    let p = dv.getUint32(end + 16, true);
    for (let i = dv.getUint16(end + 10, true); i > 0 && dv.getUint32(p, true) === 0x02014b50; i--) {
      const [flags, method, size] = [dv.getUint16(p + 8, true), dv.getUint16(p + 10, true), dv.getUint32(p + 20, true)];
      const nl = dv.getUint16(p + 28, true);
      const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nl)).replace(/\\/g, '/');
      const off = dv.getUint32(p + 42, true);
      p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
      if (!WANTED.test(name) || name.startsWith('__MACOSX/')) continue;
      if (flags & 1) throw new Error('This .zip is protected with a password. Unpack it first');
      const from = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      const packed = buf.subarray(from, from + size);
      const chunks: Uint8Array[] = [];
      if (method === 0) { chunks.push(packed); total += packed.length; }
      else if (method !== 8) throw new Error('This .zip uses a compression method that cannot be read. Unpack it first');
      else if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack .zip files. Unpack it first');
      else {
        const reader = new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        for (;;) {
          const step = await reader.read().catch(() => { throw new Error(BAD_ZIP); });
          if (step.done) break;
          total += step.value.length;
          if (total > MAX_UNPACKED) { void reader.cancel().catch(() => {}); break; }
          chunks.push(step.value);
        }
      }
      if (total > MAX_UNPACKED) throw new Error('This .zip is too large once unpacked');
      const data = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const c of chunks) { data.set(c, at); at += c.length; }
      out.push({ name, data });
    }
  } catch (e) {
    throw e instanceof RangeError ? new Error(BAD_ZIP) : e; // an offset pointed outside the file
  }
  return out;
}

// ---------------------------------------------------------------- the table (.dbf)

export interface Dbf {
  fields: { name: string; number: boolean }[];
  rows: number;
  /** A value as it is written, '' when it is empty or not there. */
  text: (row: number, field: number) => string;
  /** A number of a number field; '' when it is empty, the words when it is not a number. */
  value: (row: number, field: number) => number | string;
  /** The letters were read with another code page than the .cpg asks for. */
  guessed: string | null;
}

function letters(cpg: string | undefined): { coding: string; guessed: string | null } {
  const said = (cpg ?? '').trim();
  if (!said) return { coding: 'windows-1252', guessed: null };
  const n = /(\d{4,5})(?!.*\d)/.exec(said)?.[1];
  const tries = [said, ...(n === '65001' ? ['utf-8'] : n?.startsWith('8859') ? [] : n ? [`windows-${n}`] : [])];
  for (const t of tries) { try { return { coding: new TextDecoder(t).encoding, guessed: null }; } catch { /* another name for it */ } }
  return { coding: 'windows-1252', guessed: said.slice(0, 20) };
}

export function readDbf(buf: Uint8Array, cpg?: string): Dbf {
  const bad = new Error('The .dbf file is damaged, so its fields cannot be read');
  if (buf.length < 33) throw bad;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const [said, head, size] = [dv.getUint32(4, true), dv.getUint16(8, true), dv.getUint16(10, true)];
  if (head < 33 || size < 1 || head > buf.length) throw bad;
  const { coding, guessed } = letters(cpg);
  const decoder = new TextDecoder(coding);
  const fields: { name: string; number: boolean; at: number; len: number }[] = [];
  let at = 1; // after the mark of a deleted row
  for (let p = 32; p + 32 <= head && buf[p] !== 0x0d; p += 32) {
    const raw = buf.subarray(p, p + 11);
    const stop = raw.indexOf(0);
    const type = String.fromCharCode(buf[p + 11]).toUpperCase();
    const len = buf[p + 16];
    if (at + len > size) break;
    fields.push({ name: decoder.decode(stop < 0 ? raw : raw.subarray(0, stop)).trim() || `Field ${fields.length + 1}`, number: type === 'N' || type === 'F', at, len });
    at += len;
  }
  const rows = Math.min(said, Math.floor((buf.length - head) / size));
  const text = (row: number, field: number) => {
    const f = fields[field];
    if (!f || !(row >= 0 && row < rows)) return '';
    const from = head + row * size + f.at;
    return decoder.decode(buf.subarray(from, from + f.len)).replace(/[\s\u0000-\u001f]+/g, ' ').trim();
  };
  return {
    fields: fields.map(({ name, number }) => ({ name, number })), rows, text, guessed,
    value: (row, field) => {
      const s = text(row, field);
      return !s || /^\*+$/.test(s) ? '' : fields[field].number && isFinite(Number(s)) ? Number(s) : s;
    },
  };
}

// ---------------------------------------------------------------- the coordinate system (.prj)

export interface Prj {
  /** The name in the file. */
  name: string;
  /** The same system in the app; null = it has none that is the same. */
  id: CrsId | 'll' | null;
}

const PROJ = CRS_LIST.filter((c) => c.proj).map((c) => {
  const zone = Number(/\+zone=(\d+)/.exec(c.proj!)?.[1]);
  const utm = c.id.startsWith('utm-');
  return { id: c.id, datum: utm ? 'wgs' : c.id.startsWith('luzon') ? 'luzon' : 'prs92', lon: utm ? zone * 6 - 183 : Number(/\+lon_0=([\d.]+)/.exec(c.proj!)![1]), k: utm ? 0.9996 : 0.99995 };
});

/** The system a .prj describes, compared by its values and not by its name. */
export function readPrj(text: string): Prj | null {
  const wkt = text.replace(/^\ufeff/, '').trim().slice(0, 20000);
  const name = /^[A-Z_]+\s*\[\s*"([^"]*)"/i.exec(wkt)?.[1];
  if (name == null) return null;
  const plain = (s: string | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const datum = plain(/\b(?:DATUM|ENSEMBLE)\s*\[\s*"([^"]*)"/i.exec(wkt)?.[1]);
  const is = /luzon1911/.test(datum) ? 'luzon' : /prs1?9?92|philippinereferencesystem/.test(datum) ? 'prs92' : /^d?wgs(19)?84$|^worldgeodeticsystem1984(ensemble)?$/.test(datum) ? 'wgs' : '';
  const out: Prj = { name: name.slice(0, 80), id: null };
  if (/^GEOG(CS|CRS|RAPHICCRS)/i.test(wkt)) return { ...out, id: is === 'wgs' ? 'll' : null };
  if (!/^PROJ(CS|CRS|ECTEDCRS)/i.test(wkt) || !/transverse[_ ]mercator/i.test(wkt)) return out;
  const values = new Map<string, number>();
  for (const m of wkt.matchAll(/PARAMETER\s*\[\s*"([^"]*)"\s*,\s*([-+\d.eE]+)/gi)) values.set(plain(m[1]), Number(m[2]));
  const get = (...names: string[]) => names.map((n) => values.get(n)).find((v) => v != null);
  const lon = get('centralmeridian', 'longitudeofnaturalorigin');
  const k = get('scalefactor', 'scalefactoratnaturalorigin') ?? 1;
  // the last unit is the one of the eastings and northings
  const unit = [...wkt.matchAll(/\b(?:LENGTH)?UNIT\s*\[\s*"[^"]*"\s*,\s*([-+\d.eE]+)/gi)].pop()?.[1];
  const same = (a: number | undefined, b: number, by: number) => a != null && Math.abs(a - b) <= by;
  if (Number(unit) !== 1 || !same(get('falseeasting'), 500000, 0.001) || !same(get('falsenorthing') ?? 0, 0, 0.001) || !same(get('latitudeoforigin', 'latitudeofnaturalorigin') ?? 0, 0, 1e-9)) return out;
  return { ...out, id: PROJ.find((c) => c.datum === is && same(lon, c.lon, 1e-9) && same(k, c.k, 1e-9))?.id ?? null };
}

// ---------------------------------------------------------------- the shapes (.shp)

const KINDS = new Map<number, [kind: 'null' | 'point' | 'multi' | 'line' | 'area', z: boolean]>([
  [0, ['null', false]], [1, ['point', false]], [3, ['line', false]], [5, ['area', false]], [8, ['multi', false]],
  [11, ['point', true]], [13, ['line', true]], [15, ['area', true]], [18, ['multi', true]],
  [21, ['point', false]], [23, ['line', false]], [25, ['area', false]], [28, ['multi', false]],
]);
const DAMAGED = 'Shapes with damaged numbers';
/** Below this a value means "no data". */
const NONE = -1e38;

/** Twice the area of a ring; below zero = clockwise, which is an outer ring in a shapefile. */
function turn(r: number[]): number {
  let a = 0;
  // from the first corner, so that large coordinates do not eat the digits of a small ring
  for (let i = 3; i + 3 < r.length; i += 3) a += (r[i] - r[0]) * (r[i + 4] - r[1]) - (r[i + 3] - r[0]) * (r[i + 1] - r[1]);
  return a;
}
function inside(x: number, y: number, r: number[]): boolean {
  let on = false;
  for (let i = 0, j = r.length - 3; i < r.length; j = i, i += 3) if (r[i + 1] > y !== r[j + 1] > y && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) on = !on;
  return on;
}

/** Rings as areas: every hole with the smallest outer ring around it. A hole outside them all is an area of its own. */
function areas(rings: number[][]): number[][][] {
  const boxed = rings.map((r) => {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < r.length; i += 3) { b[0] = Math.min(b[0], r[i]); b[1] = Math.min(b[1], r[i + 1]); b[2] = Math.max(b[2], r[i]); b[3] = Math.max(b[3], r[i + 1]); }
    return { r, b, turn: turn(r), all: [r] };
  });
  const outer = boxed.filter((r) => r.turn <= 0);
  const holes = boxed.filter((r) => r.turn > 0);
  for (const h of holes) {
    let best: (typeof boxed)[number] | null = null;
    for (const o of outer) {
      if (o.b[0] > h.b[0] || o.b[1] > h.b[1] || o.b[2] < h.b[2] || o.b[3] < h.b[3] || (best && Math.abs(best.turn) <= Math.abs(o.turn))) continue;
      // a hole may touch its ring in a corner, so the middle of its first side is asked
      if (inside((h.r[0] + h.r[3]) / 2, (h.r[1] + h.r[4]) / 2, o.r)) best = o;
    }
    if (best) best.all.push(h.r); else outer.push(h);
  }
  return outer.map((o) => o.all);
}

/** Read the shapes of one .shp file. The layer is the file. */
export async function readShp(buf: Uint8Array, layer: string, color = '#ffd23d', pace = pacer()): Promise<DrawnFile> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length < 100 || dv.getInt32(0, false) !== 9994 || dv.getInt32(28, true) !== 1000) throw new Error(`${layer}.shp is damaged or is not a shapefile`);
  const objects: Drawn[] = [];
  const left = new Map<string, number>();
  const lose = (what: string) => left.set(what, (left.get(what) ?? 0) + 1);
  const notes: string[] = [];
  let corners = 0;
  let pieces = 0;
  let rec = -1;
  let p = 100;
  let cut = false;
  while (p < buf.length) {
    if (p + 8 > buf.length) { cut = true; break; }
    const size = dv.getInt32(p + 4, false) * 2;
    const from = p + 8;
    if (size < 4 || from + size > buf.length) { cut = true; break; }
    p = from + size;
    rec++;
    if (rec % 200 === 0) await pace();
    const type = dv.getInt32(from, true);
    const k = KINDS.get(type);
    if (!k) { lose(type === 31 ? 'MultiPatch (3D surfaces)' : `Shapes of an unknown kind (${type})`); continue; }
    const [kind, hasZ] = k;
    if (kind === 'null') { lose('Empty shapes'); continue; }
    const level = (at: number) => { const z = dv.getFloat64(at, true); return z > NONE && isFinite(z) ? z : NaN; };
    const put = (what: Drawn['kind'], parts: number[][]) => objects.push({ kind: what, layer, color, text: '', parts, rec });
    const good = (v: number[]) => { for (let i = 0; i < v.length; i += 3) if (!isFinite(v[i]) || !isFinite(v[i + 1]) || v[i] < NONE || v[i + 1] < NONE) return false; return true; };
    if (kind === 'point') {
      if (size < (hasZ ? 28 : 20)) { lose(DAMAGED); continue; }
      const v = [dv.getFloat64(from + 4, true), dv.getFloat64(from + 12, true), hasZ ? level(from + 20) : NaN];
      if (good(v)) { put('point', [v]); corners++; } else lose(DAMAGED);
    } else {
      const many = kind === 'multi' ? 0 : size >= 44 ? dv.getInt32(from + 36, true) : -1;
      const n = kind === 'multi' ? (size >= 40 ? dv.getInt32(from + 36, true) : -1) : size >= 44 ? dv.getInt32(from + 40, true) : -1;
      const xy = from + (kind === 'multi' ? 40 : 44 + many * 4);
      const zs = xy + n * 16 + 16; // after the smallest and largest level
      if (many < 0 || n < 0 || xy + n * 16 > p || (hasZ && zs + n * 8 > p)) { lose(DAMAGED); continue; }
      const read = (a: number, b: number) => {
        const v: number[] = [];
        for (let i = a; i < b; i++) v.push(dv.getFloat64(xy + i * 16, true), dv.getFloat64(xy + i * 16 + 8, true), hasZ ? level(zs + i * 8) : NaN);
        return v;
      };
      if (!n) { lose('Empty shapes'); continue; }
      corners += n;
      if (corners <= MAX_CORNERS) {
        if (kind === 'multi') {
          for (let i = 0; i < n; i++) { const v = read(i, i + 1); if (good(v)) put('point', [v]); else lose(DAMAGED); }
        } else {
          const rings: number[][] = [];
          let whole = true;
          for (let i = 0; i < many; i++) {
            const a = dv.getInt32(from + 44 + i * 4, true);
            const b = i + 1 < many ? dv.getInt32(from + 48 + i * 4, true) : n;
            if (a < 0 || b < a || b > n) { whole = false; break; }
            const v = read(a, b);
            if (!good(v)) { whole = false; break; }
            if (b - a >= (kind === 'area' ? 4 : 2)) rings.push(v); else lose('Parts with too few corners');
          }
          if (!whole) lose(DAMAGED);
          else if (kind === 'line') for (const r of rings) put('line', [r]);
          else {
            // sorting out holes takes every ring against every other one
            if ((pieces += rings.length ** 2) > 4e8) throw new Error(`${layer}.shp has polygons with too many rings to read`);
            for (const a of areas(rings)) put('area', a);
          }
        }
      }
    }
    if (corners > MAX_CORNERS) throw new Error(`${layer}.shp has more than ${MAX_CORNERS.toLocaleString('en')} points. Split it into smaller files`);
  }
  if (cut) notes.push(`${layer}.shp breaks off before its end or is damaged. Only the first ${(rec + 1).toLocaleString('en')} shapes were read.`);
  return { objects, layers: [{ name: layer, color }], unit: 'm', left: [...left].map(([what, n]) => ({ what, n })), notes };
}

// ---------------------------------------------------------------- the files together

export interface ShapeLayer { name: string; prj: Prj | null; /** A .prj is there but it cannot be read. */ oddPrj: boolean; table: Dbf | null }
export interface ShapeFiles extends DrawnFile { shapes: ShapeLayer[] }

const PALETTE = ['#ffd23d', '#4fc3f7', '#ff8a65', '#81c784', '#ba68c8', '#f06292'];
const words = (d: Uint8Array | undefined) => (d ? new TextDecoder().decode(d.subarray(0, 100000)).replace(/^\ufeff/, '') : undefined);

/** Every shapefile among these files, each as a layer, with the files of the same name beside it. */
export async function readShapes(files: Part[], pace = pacer()): Promise<ShapeFiles> {
  const key = (n: string) => n.replace(/\.[^./]*$/, '').toLowerCase();
  const find = (n: string, ext: string) => files.find((f) => key(f.name) === key(n) && f.name.toLowerCase().endsWith(ext))?.data;
  const main = files.filter((f) => /\.shp$/i.test(f.name));
  if (!main.length) throw new Error('There is no .shp file. Choose the .shp together with its .dbf and .prj, or a .zip with all of them');
  const out: ShapeFiles = { objects: [], layers: [], unit: 'm', left: [], notes: [], shapes: [] };
  let bytes = 0;
  let corners = 0;
  for (const [i, f] of main.entries()) {
    if ((bytes += f.data.length) > MAX_DRAWING_MB * 1024 * 1024) throw new Error(`These shapefiles are larger than ${MAX_DRAWING_MB} MB together`);
    const own = f.name.replace(/^.*\//, '').replace(/\.shp$/i, '') || 'Shapes';
    let name = own;
    for (let n = 2; out.layers.some((l) => l.name === name); n++) name = `${own} (${n})`;
    const got = await readShp(f.data, name, PALETTE[i % PALETTE.length], pace);
    for (const o of got.objects) { out.objects.push(o); for (const p of o.parts) corners += p.length / 3; }
    if (corners > MAX_CORNERS) throw new Error(`These shapefiles have more than ${MAX_CORNERS.toLocaleString('en')} points together. Import them one by one`);
    out.layers.push(...got.layers);
    out.notes.push(...got.notes);
    for (const l of got.left) { const had = out.left.find((q) => q.what === l.what); if (had) had.n += l.n; else out.left.push(l); }
    let table: Dbf | null = null;
    const dbf = find(f.name, '.dbf');
    if (!dbf) out.notes.push(`${name} has no .dbf file with it, so its shapes have no names or other fields.`);
    else {
      try {
        table = readDbf(dbf, words(find(f.name, '.cpg')));
        if (table.guessed) out.notes.push(`The letters of ${name}.dbf are in "${table.guessed}", which is not known here. Letters with accents may be wrong.`);
      } catch (e) { out.notes.push(`${name}: ${(e as Error).message}.`); }
    }
    const prj = words(find(f.name, '.prj'));
    const read = prj == null ? null : readPrj(prj);
    out.shapes.push({ name, prj: read, oddPrj: prj != null && !read, table });
  }
  return out;
}
