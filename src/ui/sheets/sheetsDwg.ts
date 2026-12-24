import { isoWidth } from '../../core/isocpeur';
import type { Prim, SvgTree } from '../../core/svgToDwg';
import type { Art } from '../../core/trace';
import { CAD } from '../profile/draw';
import { logoArt } from './logo';
import { DRAW } from './plan';

// The drawn sheets as an AutoCAD drawing. The CAD library is large, so it is only
// loaded when a DWG is asked for.

/** Paper size and the space between two sheets (mm). */
const PAPER_MM = { w: 420, h: 297, gap: 20 };
const NOTE = 'SATELLITE PICTURE NOT INCLUDED IN DWG';

export const loadCad = () => import('../../core/svgToDwg');
type Cad = Awaited<ReturnType<typeof loadCad>>;

const treeOf = (el: Element): SvgTree => ({
  tag: el.tagName,
  attrs: Object.fromEntries([...el.attributes].map((a) => [a.name, a.value])),
  kids: [...el.childNodes].flatMap((k): SvgTree['kids'] => (k instanceof Element ? [treeOf(k)] : k.nodeType === Node.TEXT_NODE ? [k.nodeValue ?? ''] : [])),
});

let ruler: CanvasRenderingContext2D | null = null;
function measure(s: string, size: number, bold: boolean, iso = false) {
  if (iso) return isoWidth(s, size);
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return s.length * size * 0.55;
  ruler.font = `${bold ? 'bold ' : ''}100px Arial, Helvetica, sans-serif`;
  return (ruler.measureText(s).width / 100) * size;
}

/** The logos of a drawn sheet as shapes, by their address. One that can't be read is left out. */
export async function readLogos(urls: string[]): Promise<Map<string, Art>> {
  const found = await Promise.all(urls.map(async (u) => [u, await logoArt(u).catch(() => null)] as const));
  return new Map(found.filter((f): f is [string, Art] => !!f[1]));
}

/** Where the logos stand: as large as their space allows, in the middle of it. */
function logosOf(svg: Element, arts: Map<string, Art>): Prim[] {
  return [...svg.querySelectorAll('image[data-logo]')].flatMap((el): Prim[] => {
    const art = arts.get(el.getAttribute('href') ?? '');
    if (!art) return [];
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((k) => Number(el.getAttribute(k)));
    const width = Math.min(w, h / art.h);
    return [{ k: 'art', art, at: [x + (w - width) / 2, y + (h - width * art.h) / 2], width, layer: `${CAD.title} Logo` }];
  });
}

/** The parts of one drawn sheet, with a note where the satellite picture would be. */
export function readSheet(cad: Cad, svg: Element, arts: Map<string, Art>): Prim[] {
  const size = 1.5;
  return [
    ...cad.sheetPrims(treeOf(svg), { layer: CAD.title, measure }),
    ...logosOf(svg, arts),
    { k: 'text', at: [DRAW.right - 0.8, DRAW.mapBottom - 0.8], s: NOTE, size, width: measure(NOTE, size, false), angle: 0, anchor: 'end', bold: false, layer: `${CAD.marksPlan} Text`, ink: 'fore' },
  ];
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/ +/g, ' ').trim();

/** Written by a worker, so the page stays usable; on the page itself where none can start. */
const write = (cad: Cad, sheets: Prim[][]) => new Promise<Uint8Array>((done, fail) => {
  const worker = new Worker(new URL('../../core/svgToDwg.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<Uint8Array>) => { worker.terminate(); done(e.data); };
  worker.onerror = () => { worker.terminate(); fail(new Error('worker')); };
  worker.postMessage([sheets, PAPER_MM]);
}).catch(() => cad.buildSheetsDwg(sheets, PAPER_MM));

/** The sheets as one file. */
export const sheetsFile = async (cad: Cad, sheets: Prim[][]) => new Blob([await write(cad, sheets) as BlobPart], { type: 'application/acad' });

export function saveFile(file: Blob, names: { project: string; from: string; to: string }) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safe(names.project) || 'Project'} - ${safe(names.from)} to ${safe(names.to)} - Plan and Profile.dwg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
