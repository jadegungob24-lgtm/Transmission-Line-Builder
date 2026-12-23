// Reading Google Earth files (.kmz, a zip with a .kml inside, usually deflated, or a
// plain .kml) as a drawing to show on the map exactly as it is in Google Earth: every
// pin, line and area with its name, folder and Google Earth colours. Nothing is turned
// into structures.

export type OverlayKind = 'pin' | 'line' | 'area';

/** One placemark of the file: what is drawn and how (colours already resolved from the KML styles). */
export interface OverlayItem {
  /** Set when it is added to a project; stays the same when it is renamed or moved. */
  id?: string;
  kind: OverlayKind;
  name: string;
  folder: string;
  /** All the folders it is in, the outermost first. */
  path?: string[];
  /** Hidden on the map by itself. */
  hidden?: boolean;
  /** pin: [lng, lat]; line: [[lng, lat] …]; area: rings [[[lng, lat] …] …] (outer first). */
  coords: number[] | number[][] | number[][][];
  /** Line / outline colour (#rrggbb) and opacity 0–1. */
  color: string;
  opacity: number;
  /** Line width in pixels. */
  width: number;
  /** Area fill (colour, opacity; fill false = outline only). */
  fillColor: string;
  fillOpacity: number;
  fill: boolean;
  outline: boolean;
  /** Pin colour (Google Earth icon tint) and size. */
  pinColor: string;
  pinScale: number;
}

export interface KmlDrawing {
  name: string;
  items: OverlayItem[];
}

/** Read a .kmz or .kml file. Throws an Error with a readable message if it can't. */
export async function readKmlDrawing(file: File): Promise<KmlDrawing> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  const text = isZip ? await kmlFromKmz(buf) : new TextDecoder().decode(buf);
  return parseKmlDrawing(text, file.name.replace(/\.(kmz|kml)$/i, ''));
}

export async function kmlFromKmz(buf: Uint8Array): Promise<string> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This .kmz is not a valid zip archive');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const entries: { name: string; method: number; csize: number; off: number }[] = [];
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true);
    const el = dv.getUint16(p + 30, true);
    const cl = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    entries.push({ name: new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nl)), method, csize, off });
    p += 46 + nl + el + cl;
  }
  const kmls = entries.filter((e) => /\.kml$/i.test(e.name));
  const entry = kmls.find((e) => /(^|\/)doc\.kml$/i.test(e.name)) ?? kmls[0];
  if (!entry) throw new Error('No .kml file found inside this .kmz');
  const lnl = dv.getUint16(entry.off + 26, true);
  const lel = dv.getUint16(entry.off + 28, true);
  const data = buf.subarray(entry.off + 30 + lnl + lel, entry.off + 30 + lnl + lel + entry.csize);
  if (entry.method === 0) return new TextDecoder().decode(data);
  if (entry.method !== 8) throw new Error('This .kmz uses an unsupported compression method');
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack .kmz files; export a .kml from Google Earth instead');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return await new Response(stream).text();
}

// ---------------------------------------------------------------- KML parsing

const kids = (el: Element, tag: string) => Array.from(el.children).filter((c) => c.localName === tag);
const kid = (el: Element | null | undefined, tag: string) => (el ? kids(el, tag)[0] : undefined);
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const all = (root: Element | Document, tag: string) => Array.from(root.getElementsByTagNameNS('*', tag));

function coordsOf(el: Element | undefined): number[][] {
  if (!el?.textContent) return [];
  return el.textContent
    .trim()
    .split(/\s+/)
    .map((t) => t.split(',').map(Number))
    .filter((c) => c.length >= 2 && isFinite(c[0]) && isFinite(c[1]))
    .map(([lng, lat]) => [lng, lat]);
}

/** KML "aabbggrr" → { color: "#rrggbb", opacity }. */
function kmlColor(v: string | undefined, fallback: { color: string; opacity: number }) {
  const h = (v ?? '').trim().replace(/^#/, '');
  if (!/^[0-9a-f]{8}$/i.test(h)) return fallback;
  return { color: `#${h.slice(6, 8)}${h.slice(4, 6)}${h.slice(2, 4)}`, opacity: parseInt(h.slice(0, 2), 16) / 255 };
}

interface StyleInfo {
  line: { color: string; opacity: number };
  width: number;
  poly: { color: string; opacity: number };
  fill: boolean;
  outline: boolean;
  pin: { color: string; opacity: number };
  pinScale: number;
}

// Google Earth's look when a placemark has no style
const DEFAULTS: StyleInfo = {
  line: { color: '#ffffff', opacity: 1 }, width: 1,
  poly: { color: '#ffffff', opacity: 1 }, fill: true, outline: true,
  pin: { color: '#ffd23d', opacity: 1 }, pinScale: 1,
};

function readStyle(st: Element | undefined, base: StyleInfo): StyleInfo {
  if (!st) return base;
  const s = { ...base };
  const ls = kid(st, 'LineStyle');
  if (ls) {
    s.line = kmlColor(text(kid(ls, 'color')), s.line);
    const w = parseFloat(text(kid(ls, 'width')));
    if (isFinite(w) && w > 0) s.width = w;
  }
  const ps = kid(st, 'PolyStyle');
  if (ps) {
    s.poly = kmlColor(text(kid(ps, 'color')), s.poly);
    if (kid(ps, 'fill')) s.fill = text(kid(ps, 'fill')) !== '0';
    if (kid(ps, 'outline')) s.outline = text(kid(ps, 'outline')) !== '0';
  }
  const is = kid(st, 'IconStyle');
  if (is) {
    s.pin = kmlColor(text(kid(is, 'color')), s.pin);
    const sc = parseFloat(text(kid(is, 'scale')));
    if (isFinite(sc) && sc > 0) s.pinScale = sc;
  }
  return s;
}

export function parseKmlDrawing(kml: string, fallbackName = 'Imported'): KmlDrawing {
  const doc = new DOMParser().parseFromString(kml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('The file is not valid KML');

  // shared styles: <Style id> and <StyleMap id> (whose "normal" pair is what Google Earth draws)
  const styles = new Map<string, Element>();
  for (const s of all(doc, 'Style')) if (s.getAttribute('id')) styles.set(s.getAttribute('id')!, s);
  const maps = new Map<string, string>();
  for (const m of all(doc, 'StyleMap')) {
    const id = m.getAttribute('id');
    const normal = kids(m, 'Pair').find((p) => text(kid(p, 'key')) === 'normal');
    if (id && normal) maps.set(id, text(kid(normal, 'styleUrl')));
  }
  const byUrl = (url: string, depth = 0): Element | undefined => {
    const id = url.split('#').pop() ?? '';
    if (maps.has(id) && depth < 4) return byUrl(maps.get(id)!, depth + 1);
    return styles.get(id);
  };

  const items: OverlayItem[] = [];
  for (const pm of all(doc, 'Placemark')) {
    const name = text(kid(pm, 'name'));
    let f: Element | null = pm.parentElement;
    while (f && f.localName !== 'Folder' && f.localName !== 'Document') f = f.parentElement;
    const folder = f?.localName === 'Folder' ? text(kid(f, 'name')) : '';
    const path: string[] = [];
    for (let q: Element | null = pm.parentElement; q; q = q.parentElement) if (q.localName === 'Folder') path.unshift(text(kid(q, 'name')));
    const url = text(kid(pm, 'styleUrl'));
    // shared style first, then the placemark's own inline style on top
    const st = readStyle(kid(pm, 'Style'), readStyle(url ? byUrl(url) : undefined, DEFAULTS));
    const base = {
      name, folder, ...(path.length > 1 ? { path } : {}), color: st.line.color, opacity: st.line.opacity, width: Math.min(12, Math.max(1, st.width)),
      fillColor: st.poly.color, fillOpacity: st.poly.opacity, fill: st.fill, outline: st.outline,
      pinColor: st.pin.color, pinScale: st.pinScale,
    };
    for (const pt of all(pm, 'Point')) {
      const c = coordsOf(kid(pt, 'coordinates'))[0];
      if (c) items.push({ ...base, kind: 'pin', coords: c });
    }
    for (const ls of all(pm, 'LineString')) {
      const c = coordsOf(kid(ls, 'coordinates'));
      if (c.length >= 2) items.push({ ...base, kind: 'line', coords: c });
    }
    for (const lr of all(pm, 'LinearRing')) {
      // rings that belong to a Polygon are handled with the polygon
      if (lr.parentElement && /Boundary/.test(lr.parentElement.localName)) continue;
      const c = coordsOf(kid(lr, 'coordinates'));
      if (c.length >= 2) items.push({ ...base, kind: 'line', coords: c });
    }
    for (const pg of all(pm, 'Polygon')) {
      const outer = coordsOf(kid(kid(kid(pg, 'outerBoundaryIs'), 'LinearRing'), 'coordinates'));
      if (outer.length < 3) continue;
      const inner = kids(pg, 'innerBoundaryIs').map((b) => coordsOf(kid(kid(b, 'LinearRing'), 'coordinates'))).filter((r) => r.length >= 3);
      items.push({ ...base, kind: 'area', coords: [outer, ...inner] });
    }
  }
  const docEl = all(doc, 'Document')[0];
  const name = (docEl && text(kid(docEl, 'name'))) || fallbackName;
  if (!items.length) throw new Error('No pins, lines or areas found in this file');
  return { name, items };
}

/** Bounding box [west, south, east, north] of some items. */
export function itemsBounds(items: OverlayItem[]): [number, number, number, number] | null {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const visit = (c: number[]) => { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); };
  for (const it of items) {
    if (it.kind === 'pin') visit(it.coords as number[]);
    else if (it.kind === 'line') (it.coords as number[][]).forEach(visit);
    else (it.coords as number[][][])[0].forEach(visit);
  }
  return isFinite(w) ? [w, s, e, n] : null;
}
