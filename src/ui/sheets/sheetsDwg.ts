import { isoWidth } from '../../core/isocpeur';
import type { Prim, SvgTree } from '../../core/svgToDwg';
import type { Art } from '../../core/trace';
import { CAD } from '../profile/draw';
import { logoArt } from './logo';
import type { Page } from './plan';

// The drawn sheets as an AutoCAD drawing. The CAD library is large, so it is only
// loaded when a DWG is asked for.

/** Paper size and the space between two sheets (mm). */
const paperOf = (page: Page) => ({ w: page.w, h: page.h, gap: 20 });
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
export function readSheet(cad: Cad, svg: Element, arts: Map<string, Art>, page: Page, right: number): Prim[] {
  const size = 1.5;
  return [
    ...cad.sheetPrims(treeOf(svg), { layer: CAD.title, measure }),
    ...logosOf(svg, arts),
    ...(page.shows('map') ? [{ k: 'text' as const, at: [right - 0.8, page.draw.mapBottom - 0.8] as [number, number], s: NOTE, size, width: measure(NOTE, size, false), angle: 0, anchor: 'end', bold: false, layer: `${CAD.marksPlan} Text`, ink: 'fore' as const }] : []),
  ];
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/ +/g, ' ').trim();

/** Written by a worker, so the page stays usable; on the page itself where none can start. */
const write = (cad: Cad, sheets: Prim[][], paper: ReturnType<typeof paperOf>) => new Promise<Uint8Array>((done, fail) => {
  const worker = new Worker(new URL('../../core/svgToDwg.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<Uint8Array>) => { worker.terminate(); done(e.data); };
  worker.onerror = () => { worker.terminate(); fail(new Error('worker')); };
  worker.postMessage([sheets, paper]);
}).catch(() => cad.buildSheetsDwg(sheets, paper));

/** The sheets as one file. */
export const sheetsFile = async (cad: Cad, sheets: Prim[][], page: Page) => new Blob([await write(cad, sheets, paperOf(page)) as BlobPart], { type: 'application/acad' });

/** Name of a file with the sheets; the paper is named when it is not A3. */
export const fileName = (names: { project: string; from: string; to: string }, page: Pick<Page, 'id'>) =>
  `${safe(names.project) || 'Project'} - ${safe(names.from)} to ${safe(names.to)} - Plan and Profile${page.id === 'A3' ? '' : ` ${page.id}`}`;

export function saveFile(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}.dwg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
