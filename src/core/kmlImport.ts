// Reading Google Earth files: a .kmz (zip with a .kml inside, usually deflated)
// or a plain .kml. Pins (Points) and paths (LineStrings) are pulled out with their
// names and any ExtendedData, including what our own .kmz export writes.

export interface KmlPin {
  name: string;
  /** Name of the folder the placemark sits in ('' at the top level). */
  folder: string;
  lng: number;
  lat: number;
  data: Record<string, string>;
}
export interface KmlPath {
  name: string;
  folder: string;
  coords: { lng: number; lat: number }[];
}
export interface KmlContent {
  name: string;
  pins: KmlPin[];
  paths: KmlPath[];
}

/** Read a .kmz or .kml file. Throws an Error with a readable message if it can't. */
export async function readKmlFile(file: File): Promise<KmlContent> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  const text = isZip ? await kmlFromKmz(buf) : new TextDecoder().decode(buf);
  return parseKml(text, file.name.replace(/\.(kmz|kml)$/i, ''));
}

async function kmlFromKmz(buf: Uint8Array): Promise<string> {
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

function coordsOf(el: Element | null): { lng: number; lat: number }[] {
  if (!el?.textContent) return [];
  return el.textContent
    .trim()
    .split(/\s+/)
    .map((t) => t.split(',').map(Number))
    .filter((c) => c.length >= 2 && isFinite(c[0]) && isFinite(c[1]))
    .map(([lng, lat]) => ({ lng, lat }));
}

const byTag = (root: Element | Document, tag: string) => Array.from(root.getElementsByTagNameNS('*', tag));
const firstText = (root: Element, tag: string) => byTag(root, tag)[0]?.textContent?.trim() ?? '';

export function parseKml(text: string, fallbackName = 'Imported'): KmlContent {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('The file is not valid KML');
  const pins: KmlPin[] = [];
  const paths: KmlPath[] = [];
  for (const pm of byTag(doc, 'Placemark')) {
    const name = (Array.from(pm.children).find((c) => c.localName === 'name')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    let f: Element | null = pm.parentElement;
    while (f && f.localName !== 'Folder' && f.localName !== 'Document') f = f.parentElement;
    const folder = f?.localName === 'Folder' ? (Array.from(f.children).find((c) => c.localName === 'name')?.textContent ?? '').replace(/\s+/g, ' ').trim() : '';
    const data: Record<string, string> = {};
    for (const d of byTag(pm, 'Data')) {
      const k = d.getAttribute('name');
      if (k) data[k] = firstText(d, 'value');
    }
    for (const pt of byTag(pm, 'Point')) {
      const c = coordsOf(byTag(pt, 'coordinates')[0])[0];
      if (c) pins.push({ name, folder, ...c, data });
    }
    for (const ls of byTag(pm, 'LineString')) {
      const coords = coordsOf(byTag(ls, 'coordinates')[0]);
      if (coords.length >= 2) paths.push({ name, folder, coords });
    }
  }
  const docName = byTag(doc, 'Document')[0];
  const name = (docName && Array.from(docName.children).find((c) => c.localName === 'name')?.textContent?.trim()) || fallbackName;
  if (!pins.length && !paths.length) throw new Error('No pins or paths found in this file');
  return { name, pins, paths };
}
