import { Drawn, DrawnFile, DrawnLayer, MAX_CORNERS, pacer, Unit } from './drawingRead';

// Reading an ASCII DXF drawing: pairs of lines, a number that says what follows and the value.
// Lines, polylines, arcs, circles, points, texts and the blocks they are in are read; anything
// else is counted by name. A damaged or cut off file gives what could be read before the damage.

const MAX_DEPTH = 10;
/** Blocks in blocks in blocks can grow without end from a small file. */
const MAX_INSERTS = 200_000;
/** Largest gap between an arc and the straight pieces drawn for it, in units of the drawing, and the steps it may take (°). */
const ARC_GAP = 0.02;
const ARC_STEP = [2, 10];

/** $INSUNITS of the units that can be chosen. */
const INSUNITS = new Map<number, Unit>([[1, 'in'], [2, 'ft'], [4, 'mm'], [5, 'cm'], [6, 'm'], [7, 'km'], [21, 'usft']]);

type Vec = [number, number, number];
/** Three rows of x, y, z and the shift. */
type Mat = number[];
const SAME: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
function mul(a: Mat, b: Mat): Mat {
  const out: Mat = [];
  for (let r = 0; r < 12; r += 4) for (let c = 0; c < 4; c++) out.push(a[r] * b[c] + a[r + 1] * b[c + 4] + a[r + 2] * b[c + 8] + (c === 3 ? a[r + 3] : 0));
  return out;
}
const shift = (x: number, y: number, z: number): Mat => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];

/** Flat objects are written in axes of their own, given by the direction they face (the "arbitrary axis" rule of the format). */
function facing([x, y, z]: Vec): Mat {
  const l = Math.hypot(x, y, z);
  if (!(l > 0) || !isFinite(l)) return SAME;
  const n: Vec = [x / l, y / l, z / l];
  const ax: Vec = Math.abs(n[0]) < 1 / 64 && Math.abs(n[1]) < 1 / 64 ? [n[2], 0, -n[0]] : [-n[1], n[0], 0];
  const k = Math.hypot(...ax);
  const u: Vec = [ax[0] / k, ax[1] / k, ax[2] / k];
  const v: Vec = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  return [u[0], v[0], n[0], 0, u[1], v[1], n[1], 0, u[2], v[2], n[2], 0];
}

interface Raw {
  type: 'line' | 'point' | 'text' | 'arc' | 'insert';
  layer: string;
  /** Colour number: 256 = as the layer, 0 = as the block. */
  aci: number;
  rgb?: string;
  /** x, y, z of each corner. */
  v: number[];
  bulge?: number[];
  closed?: boolean;
  arc?: { r: number; from: number; sweep: number };
  mat?: Mat;
  text?: string;
  insert?: { name: string; scale: Vec; turn: number; cols: number; rows: number; dx: number; dy: number };
}
interface Block { base: Vec; list: Raw[]; left: Map<string, number>; outside: boolean }
interface Rec { type: string; codes: number[]; vals: string[]; ended?: boolean }

const READ = new Set(['LINE', 'LWPOLYLINE', 'POLYLINE', 'VERTEX', 'POINT', 'TEXT', 'MTEXT', 'ATTRIB', 'CIRCLE', 'ARC', 'INSERT', 'BLOCK', 'LAYER']);
const num = (s: string | undefined) => (s == null || !s.trim() ? NaN : Number(s));
const hex = (n: number) => `#${(n & 0xffffff).toString(16).padStart(6, '0')}`;

const NINE = ['#ffffff', '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ffffff', '#808080', '#c0c0c0'];
const GREY = [51, 80, 105, 130, 190, 255];
/** The colour of an AutoCAD colour number. */
export function aciColor(n: number): string {
  if (!(n >= 1 && n <= 255)) return '#ffffff';
  if (n < 10) return NINE[n];
  if (n >= 250) return hex(GREY[n - 250] * 0x10101);
  const h = (Math.floor(n / 10) - 1) / 4; // in sixths of the circle
  const top = [255, 165, 127, 76, 38][Math.floor((n % 10) / 2)];
  const low = n % 2 ? top / 2 : 0;
  const part = (k: number) => { const q = (k + h) % 6; return Math.floor(low + (top - low) * Math.max(0, Math.min(1, Math.min(q, 4 - q)))); };
  return hex(part(2) * 65536 + part(0) * 256 + part(4));
}

const wide = (s: string) => s.replace(/\\U\+([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
const signs = (s: string) => s.replace(/%%([dpcuok]|\d{3}|%)/gi, (_, c: string) => {
  const k = c.toLowerCase();
  return k === 'd' ? '°' : k === 'p' ? '±' : k === 'c' ? 'Ø' : k === '%' ? '%' : /^\d/.test(k) ? String.fromCharCode(+k) : '';
});
const tidy = (s: string) => s.replace(/[\s\u0000-\u001f]+/g, ' ').trim().slice(0, 200);
export const plainText = (s: string) => tidy(signs(wide(s)));
/** The words of a formatted text, without the codes for fonts, colours, heights and stacked fractions. */
export function plainMtext(s: string): string {
  return tidy(signs(wide(s.slice(0, 20000)).replace(/\\([\\{}])|\\p[^;\\{}]*;|\\[P~N]|\\S([^;]*);|\\[ACcFfHQTW][^;\\{}]*;|\\[LlOoKk]|\^[IJM]|[{}]/g, (all: string, same?: string, stack?: string) =>
    (same ?? (stack != null ? stack.replace(/[#^]/g, '/').replace(/\s+/g, '') : /^\\[P~N]$|^\^/.test(all) ? ' ' : '')))));
}

/** Points of an arc after its start, up to and with its end. `scale` = how much the block it is in enlarges it. */
function arcTo(cx: number, cy: number, z: number, r: number, from: number, sweep: number, scale: number, out: number[]) {
  const size = Math.abs(r * scale);
  const step = Math.max(ARC_STEP[0], Math.min(ARC_STEP[1], (2 * Math.acos(Math.max(0, 1 - ARC_GAP / (size || 1))) * 180) / Math.PI));
  const n = Math.max(1, Math.ceil(((Math.abs(sweep) * 180) / Math.PI) / step - 1e-9));
  for (let i = 1; i <= n; i++) { const a = from + (sweep * i) / n; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a), z); }
}

function cornersOf(r: Raw, scale: number): number[] {
  const { v } = r;
  if (r.arc) {
    const { r: size, from, sweep } = r.arc;
    const out = [v[0] + size * Math.cos(from), v[1] + size * Math.sin(from), v[2]];
    arcTo(v[0], v[1], v[2], size, from, sweep, scale, out);
    return out;
  }
  if (!r.closed && !r.bulge) return v;
  const out = v.slice(0, 3);
  const n = v.length / 3;
  for (let i = 0; i < (r.closed ? n : n - 1); i++) {
    const [a, b] = [i * 3, ((i + 1) % n) * 3];
    const k = r.bulge?.[i] ?? 0;
    const [dx, dy] = [v[b] - v[a], v[b + 1] - v[a + 1]];
    if (k && Math.abs(k) < 1e4 && Math.abs(k) > 1e-9 && (dx || dy)) {
      const c = (1 - k * k) / (4 * k);
      const [cx, cy] = [(v[a] + v[b]) / 2 - dy * c, (v[a + 1] + v[b + 1]) / 2 + dx * c];
      arcTo(cx, cy, v[a + 2], Math.hypot(v[a] - cx, v[a + 1] - cy), Math.atan2(v[a + 1] - cy, v[a] - cx), 4 * Math.atan(k), scale, out);
      out.length -= 3; // the corner itself, exactly as it is in the file
      if (out.length > MAX_CORNERS * 3) return out; // too many already: said by the caller
    }
    out.push(v[b], v[b + 1], v[b + 2]);
  }
  return out;
}

const count = (m: Map<string, number>, what: string, n = 1) => m.set(what, (m.get(what) ?? 0) + n);
const SHEET = 'Objects on layout sheets (paper space)';
const DAMAGED = 'Objects with missing or damaged numbers';

/** Read the bytes of a .dxf file. Throws an Error with a readable message when nothing can be read. */
export async function readDxf(buf: Uint8Array, pace = pacer()): Promise<DrawnFile> {
  const start = String.fromCharCode(...buf.subarray(0, 22));
  if (start.startsWith('AutoCAD Binary DXF')) throw new Error('This is a binary DXF, which cannot be read. In AutoCAD use Save As, choose DXF, and under Tools, Options, DXF Options choose ASCII');
  if (/^AC10\d\d/.test(start)) throw new Error('This is a DWG drawing, which cannot be read. Open it in AutoCAD or another CAD program and save it as an ASCII DXF');

  const left = new Map<string, number>();
  const notes: string[] = [];
  const layers = new Map<string, DrawnLayer>();
  const blocks = new Map<string, Block>();
  const main: Raw[] = [];
  let block: Block | null = null;
  let poly: { raw: Raw | null; curve: boolean } | null = null;
  let section = '';
  let header = '';
  let insunits = NaN;
  let codepage = '';
  let corners = 0;
  let rec: Rec | null = null;
  let done = false;
  let sections = 0;

  // ---- records

  const all = (r: Rec, code: number) => r.vals.filter((_, i) => r.codes[i] === code);
  const one = (r: Rec, code: number) => { const i = r.codes.indexOf(code); return i < 0 ? undefined : r.vals[i]; };
  const val = (r: Rec, code: number, std: number) => { const s = one(r, code); return s == null ? std : num(s); };
  const at = (r: Rec, code: number): Vec => [val(r, code, NaN), val(r, code + 10, NaN), val(r, code + 20, 0)];

  const finish = (r: Rec) => {
    if (section === 'TABLES') {
      if (r.type !== 'LAYER') return;
      const name = wide(one(r, 2) ?? '').trim();
      const aci = val(r, 62, 7);
      const rgb = num(one(r, 420));
      if (name) layers.set(name.toUpperCase(), { name, color: isFinite(rgb) ? hex(rgb) : aciColor(Math.abs(aci)), ...(aci < 0 || val(r, 70, 0) & 1 ? { off: true } : {}) });
      return;
    }
    if (section !== 'ENTITIES' && section !== 'BLOCKS') return;
    if (r.type === 'BLOCK') {
      const base = at(r, 10);
      block = { base: base.every(isFinite) ? base : [0, 0, 0], list: [], left: new Map(), outside: !!(val(r, 70, 0) & 12) };
      const name = wide(one(r, 2) ?? '').trim().toUpperCase();
      if (name && !blocks.has(name)) blocks.set(name, block);
      return;
    }
    if (r.type === 'ENDBLK') { block = null; return; }
    if (section === 'BLOCKS' && !block) return;
    const list = block?.list ?? main;
    const lost = block?.left ?? left;

    if (r.type === 'SEQEND') { closePoly(); return; }
    if (r.type === 'VERTEX' && poly) {
      const p = poly.raw;
      const flags = val(r, 70, 0);
      if (!p || flags & 16) return; // the frame of a smoothed line is not drawn
      const v = at(r, 10);
      if (!v.every(isFinite)) { count(lost, DAMAGED); poly.raw = null; return; }
      if (!poly.curve) v[2] = p.mat || !v[2] ? poly2dLevel : v[2];
      p.v.push(...v);
      const k = val(r, 42, 0);
      (p.bulge ??= []).push(isFinite(k) ? k : 0);
      add(1);
      return;
    }
    closePoly();

    if (r.type === 'POLYLINE') poly = { raw: null, curve: false }; // its corners are left out with it, unless it is read below
    if (val(r, 67, 0) === 1) { count(lost, SHEET); return; }
    if (val(r, 60, 0) === 1) { count(lost, 'Hidden objects'); return; }
    if (!READ.has(r.type) || r.type === 'VERTEX') { count(lost, r.type.slice(0, 40)); return; }
    const rgb = num(one(r, 420));
    const aci = val(r, 62, 256);
    const raw: Raw = { type: 'line', layer: wide(one(r, 8) ?? '0').trim() || '0', aci: isFinite(aci) ? Math.abs(aci) : 256, ...(isFinite(rgb) ? { rgb: hex(rgb) } : {}), v: [] };
    if (one(r, 230) != null || one(r, 210) != null) {
      const n: Vec = [val(r, 210, 0), val(r, 220, 0), val(r, 230, 1)];
      if (n.every(isFinite) && (n[0] || n[1] || n[2] <= 0)) raw.mat = facing(n);
    }
    switch (r.type) {
      case 'LINE': raw.v = [...at(r, 10), ...at(r, 11)]; delete raw.mat; break;
      case 'POINT': raw.type = 'point'; raw.v = at(r, 10); delete raw.mat; break;
      case 'MTEXT': raw.type = 'text'; raw.v = at(r, 10); delete raw.mat; raw.text = plainMtext(all(r, 3).join('') + (one(r, 1) ?? '')); break;
      case 'ATTRIB':
        if (val(r, 70, 0) & 1) return; // set to be invisible in the drawing
      // falls through
      case 'TEXT': {
        raw.type = 'text';
        const set = (val(r, 72, 0) || val(r, 73, 0)) && one(r, 11) != null;
        raw.v = at(r, set ? 11 : 10);
        raw.text = plainText(one(r, 1) ?? '');
        break;
      }
      case 'CIRCLE': case 'ARC': {
        raw.type = 'arc';
        raw.v = at(r, 10);
        const size = val(r, 40, NaN);
        const [a, b] = r.type === 'ARC' ? [val(r, 50, NaN), val(r, 51, NaN)] : [0, 360];
        const sweep = r.type === 'ARC' ? (((b - a) % 360) + 360) % 360 || 360 : 360;
        if (!(size > 0) || !isFinite(size + sweep)) { count(lost, DAMAGED); return; }
        raw.arc = { r: size, from: ((a % 360) * Math.PI) / 180, sweep: (sweep * Math.PI) / 180 };
        break;
      }
      case 'LWPOLYLINE': {
        const z = val(r, 38, 0);
        raw.closed = !!(val(r, 70, 0) & 1);
        const bulge: number[] = [];
        for (let i = 0; i < r.codes.length; i++) {
          const v = num(r.vals[i]);
          if (r.codes[i] === 10) { raw.v.push(v, NaN, z); bulge.push(0); }
          else if (r.codes[i] === 20 && raw.v.length) raw.v[raw.v.length - 2] = v;
          else if (r.codes[i] === 42 && bulge.length && isFinite(v)) bulge[bulge.length - 1] = v;
        }
        if (bulge.some((k) => k)) raw.bulge = bulge;
        break;
      }
      case 'POLYLINE': {
        const flags = val(r, 70, 0);
        if (flags & 80) { count(lost, 'POLYLINE (mesh)'); return; }
        raw.closed = !!(flags & 1);
        const curve = !!(flags & 8);
        if (curve) delete raw.mat;
        const z = val(r, 30, 0);
        poly2dLevel = isFinite(z) ? z : 0;
        poly = { raw, curve };
        return;
      }
      case 'INSERT': {
        raw.type = 'insert';
        raw.v = at(r, 10);
        const whole = (code: number) => { const n = val(r, code, 1); return isFinite(n) ? Math.max(1, Math.min(MAX_INSERTS, Math.floor(n))) : 1; };
        raw.insert = {
          name: wide(one(r, 2) ?? '').trim().toUpperCase(), scale: [val(r, 41, 1), val(r, 42, 1), val(r, 43, 1)], turn: (val(r, 50, 0) * Math.PI) / 180,
          cols: whole(70), rows: whole(71), dx: val(r, 44, 0), dy: val(r, 45, 0),
        };
        if (![...raw.insert.scale, raw.insert.turn, raw.insert.dx, raw.insert.dy].every(isFinite)) { count(lost, DAMAGED); return; }
        break;
      }
      default: return;
    }
    if (!raw.v.length || !raw.v.every(isFinite)) { count(lost, DAMAGED); return; }
    if (raw.type === 'text' && !raw.text) { count(lost, 'Empty texts'); return; }
    if (raw.type === 'line' && raw.v.length < 6) { count(lost, 'Lines without length'); return; }
    add(raw.v.length / 3);
    list.push(raw);
  };
  let poly2dLevel = 0;
  const add = (n: number) => {
    corners += n;
    if (corners > MAX_CORNERS) throw new Error(`This drawing has more than ${MAX_CORNERS.toLocaleString('en')} points. Save only the layers you need to a new DXF`);
  };
  function closePoly() {
    const p = poly?.raw;
    poly = null;
    if (!p) return;
    if (p.v.length < 6) { count(block?.left ?? left, 'Lines without length'); return; }
    if (!p.bulge?.some((k) => k)) delete p.bulge;
    (block?.list ?? main).push(p);
  }

  const pair = (code: number, v: string) => {
    if (code === 0) {
      const type = v.trim().toUpperCase();
      if (rec) finish(rec);
      rec = null;
      if (type === 'EOF') { closePoly(); done = true; return; }
      if (type === 'ENDSEC') { closePoly(); block = null; section = ''; return; }
      if (type === 'SECTION') { closePoly(); block = null; section = '?'; sections++; return; }
      rec = { type, codes: [], vals: [] };
      return;
    }
    if (section === '?') { if (code === 2) section = v.trim().toUpperCase(); return; }
    if (section === 'HEADER') {
      if (code === 9) header = v.trim().toUpperCase();
      else if (header === '$INSUNITS' && code === 70) insunits = num(v);
      else if (header === '$DWGCODEPAGE' && code === 3) codepage = v.trim().toUpperCase();
      return;
    }
    if (!rec || rec.ended || code >= 1000) return; // notes other programs keep with an object
    if (code === 101) { rec.ended = true; return; } // an object inside the object, with numbers of its own
    if (READ.has(rec.type) || code === 8 || code === 60 || code === 67) { rec.codes.push(code); rec.vals.push(v); }
  };

  // ---- the lines of the file, a piece at a time

  const PIECE = 1 << 20;
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  let coding = 'utf-8';
  try {
    for (let i = 0; i < buf.length; i += PIECE) { utf8.decode(buf.subarray(i, i + PIECE), { stream: i + PIECE < buf.length }); await pace(); }
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    // a file that is cut off in the middle of a letter is still UTF-8
    try { new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, Math.max(0, buf.length - 3)), { stream: true }); } catch { coding = 'windows-1252'; }
  }
  const decoder = new TextDecoder(coding);
  let rest = '';
  let code: number | null = null;
  let line = 0;
  let damaged = 0;
  for (let i = 0; i < buf.length && !done && !damaged; i += PIECE) {
    const last = i + PIECE >= buf.length;
    const text = rest + decoder.decode(buf.subarray(i, i + PIECE), { stream: !last });
    let from = 0;
    while (!done) {
      let to = text.indexOf('\n', from);
      if (to < 0) { if (!last || from >= text.length) break; to = text.length; }
      const s = text.slice(from, text[to - 1] === '\r' && to > from ? to - 1 : to);
      from = to + 1;
      if (++line % 20000 === 0) await pace();
      if (code == null) {
        const t = s.trim();
        if (/^-?\d{1,5}$/.test(t)) code = Number(t);
        else if (t || !last || text.slice(to).trim()) { damaged = line; break; }
      } else { pair(code, s); code = null; }
    }
    rest = text.slice(from);
    await pace();
  }
  if (!sections) throw new Error('This file is damaged or is not an ASCII DXF drawing');
  if (!done) {
    // what was being read when the file broke off may miss its last numbers
    if (rec) count(left, DAMAGED);
    closePoly();
    notes.push(damaged ? `The file is damaged at line ${damaged.toLocaleString('en')}. Only what comes before it was read.` : 'The file breaks off before its end. Only what is there was read.');
  }
  if (coding !== 'utf-8' && codepage && codepage !== 'ANSI_1252') notes.push(`The texts are in the code page ${codepage.slice(0, 20)}, which is not known here. Letters with accents or in other scripts may be wrong.`);

  // ---- blocks put in their places

  const objects: Drawn[] = [];
  const used = new Map<string, DrawnLayer>();
  const layerOf = (name: string): DrawnLayer => {
    const key = name.toUpperCase();
    let l = used.get(key);
    if (!l) used.set(key, l = layers.get(key) ?? { name, color: '#ffffff' });
    return l;
  };
  let inserts = 0;
  let steps = 0;
  corners = 0;
  const open = new Set<Block>();
  const put = async (list: Raw[], m: Mat, scale: number, by: { layer: string; color: string } | null, depth: number): Promise<void> => {
    for (const r of list) {
      if (++steps % 500 === 0) await pace();
      const name = by && r.layer === '0' ? by.layer : r.layer;
      const color = () => r.rgb ?? (r.aci === 256 ? layerOf(name).color : r.aci === 0 ? by?.color ?? '#ffffff' : aciColor(r.aci));
      const to = r.mat ? mul(m, r.mat) : m;
      if (r.insert) {
        const { name: of, scale: k, turn, cols, rows, dx, dy } = r.insert;
        const b = blocks.get(of);
        if (!b) { count(left, 'Blocks that are not in the file'); continue; }
        if (b.outside) { count(left, 'External references'); continue; }
        if (open.has(b)) { count(left, 'Blocks that contain themselves'); continue; }
        if (depth >= MAX_DEPTH) { count(left, `Blocks nested more than ${MAX_DEPTH} deep`); continue; }
        const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
        const inner = mul([k[0], 0, 0, 0, 0, k[1], 0, 0, 0, 0, k[2], 0], shift(-b.base[0], -b.base[1], -b.base[2]));
        const as = { layer: name, color: color() };
        open.add(b);
        for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
          if (++inserts > MAX_INSERTS) throw new Error(`This drawing has more than ${MAX_INSERTS.toLocaleString('en')} blocks, or its blocks are damaged. Save only the layers you need to a new DXF`);
          if (inserts % 500 === 0) await pace();
          b.left.forEach((n, what) => count(left, what, n));
          if (!b.list.length) continue;
          const place = mul([cos, -sin, 0, r.v[0], sin, cos, 0, r.v[1], 0, 0, 1, r.v[2]], shift(col * dx, row * dy, 0));
          await put(b.list, mul(to, mul(place, inner)), scale * Math.max(Math.abs(k[0]), Math.abs(k[1])), as, depth + 1);
        }
        open.delete(b);
        continue;
      }
      const v = cornersOf(r, scale);
      add(v.length / 3);
      const out: number[] = [];
      for (let i = 0; i < v.length; i += 3) {
        const p = to === SAME ? [v[i], v[i + 1], v[i + 2]]
          : [0, 4, 8].map((q) => to[q] * v[i] + to[q + 1] * v[i + 1] + to[q + 2] * v[i + 2] + to[q + 3]);
        const n = out.length;
        if (r.type !== 'point' && r.type !== 'text' && n && out[n - 3] === p[0] && out[n - 2] === p[1] && out[n - 1] === p[2]) continue;
        out.push(p[0], p[1], p[2]);
      }
      const kind = r.type === 'point' || r.type === 'text' ? r.type : 'line';
      if (!out.every(isFinite)) { count(left, DAMAGED); continue; }
      if (kind === 'line' && out.length < 6) { count(left, 'Lines without length'); continue; }
      objects.push({ kind, layer: layerOf(name).name, color: color(), text: r.text ?? '', parts: [out] });
    }
  };
  await put(main, SAME, 1, null, 0);

  const there = new Set(objects.map((o) => o.layer));
  return {
    objects, layers: [...used.values()].filter((l) => there.has(l.name)), unit: INSUNITS.get(insunits) ?? null,
    left: [...left].map(([what, n]) => ({ what, n })).sort((a, b) => b.n - a.n), notes,
  };
}
