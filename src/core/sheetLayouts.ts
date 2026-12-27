import { cleanName, MAX_TEMPLATE_NAME } from './templates';
import { lostValues } from './backup';
import { CONTENT_LABEL, CONTENTS, EMPTY_SHEET, readSheetInfo, SheetInfo } from './sheetInfo';

// Saved sheet layouts: the paper, the scales, what is shown, and the title block texts that belong to a
// client. Drawing number, project title, project ID, location, people, revisions, the text of the side
// tables and the sheet sets belong to a project and are never kept. Layouts stay in this browser.

/** Texts of the title block a layout holds. */
export const LAYOUT_TEXTS = ['company', 'companyAddress', 'client', 'clientAddress', 'clientLogo', 'drawingTitle'] as const;
export type LayoutText = (typeof LAYOUT_TEXTS)[number];
export const TEXT_LABEL: Record<LayoutText, string> = {
  company: 'Company', companyAddress: 'Company address', client: 'Client', clientAddress: 'Client address', clientLogo: 'Client logo', drawingTitle: 'Drawing title',
};
export type LayoutValues = Pick<SheetInfo, LayoutText | 'scaleH' | 'scaleV' | 'paper' | 'hide'>;
export interface SheetLayout {
  id: string;
  name: string;
  /** ISO date. */
  saved: string;
  sheet: LayoutValues;
}

export const MAX_LAYOUTS = 30;
export const MAX_LAYOUT_NAME = MAX_TEMPLATE_NAME;
/** Characters all layouts may take together, so their logos leave room for the projects. */
export const MAX_SPACE = 1_500_000;
export const cleanLayoutName = cleanName;
let seq = 0;
const newId = () => `y${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function valuesOf(d: unknown): LayoutValues {
  const s = readSheetInfo(d);
  return {
    ...(Object.fromEntries(LAYOUT_TEXTS.map((k) => [k, s[k]])) as Pick<SheetInfo, LayoutText>), scaleH: s.scaleH, scaleV: s.scaleV,
    ...(s.paper ? { paper: s.paper } : {}), ...(s.hide ? { hide: s.hide } : {}),
  };
}

/** A saved layout, value by value; null when there is nothing usable in it. */
export function readLayout(d: any): SheetLayout | null {
  const name = cleanName(d?.name);
  if (!name || !isObj(d.sheet)) return null;
  return { id: typeof d.id === 'string' && d.id ? d.id.slice(0, 40) : newId(), name, saved: typeof d.saved === 'string' && !isNaN(Date.parse(d.saved)) ? new Date(d.saved).toISOString() : '', sheet: valuesOf(d.sheet) };
}
export const makeLayout = (name: string, sheet: SheetInfo): SheetLayout | null => readLayout(JSON.parse(JSON.stringify({ name, saved: new Date().toISOString(), sheet })));

/** The sheet details with the layout in place. What belongs to the project stays. */
export function applyLayout(l: SheetLayout, to: SheetInfo): SheetInfo {
  const { paper: _paper, hide: _hide, ...rest } = to;
  return { ...rest, ...l.sheet };
}
/** The filled-in texts of the project a layout would replace or empty. */
export const replacedTexts = (l: SheetLayout, now: SheetInfo): LayoutText[] => {
  const usual = EMPTY_SHEET();
  return LAYOUT_TEXTS.filter((k) => now[k].trim() && now[k] !== usual[k] && now[k].trim() !== l.sheet[k].trim());
};

/** What a layout holds, in a few words. */
export function describeLayout({ sheet: s }: SheetLayout): string {
  const scale = (n: number) => (n ? `1:${n.toLocaleString('en-US')}` : 'fit');
  const off = CONTENTS.filter((c) => s.hide?.includes(c)).map((c) => CONTENT_LABEL[c].toLowerCase());
  return [
    `${s.paper ?? 'A3'} landscape`, `horizontal ${scale(s.scaleH)}`, `vertical ${scale(s.scaleV)}`, off.length ? `without ${off.join(', ')}` : 'everything shown',
    s.client.trim() ? `client ${s.client.trim()}` : 'no client', ...(s.clientLogo ? ['with logo'] : []),
  ].join(' · ');
}

// ------------------------------------------------------------------ files

const TYPE = 'sheet-layout';
const VERSION = 1;
export const layoutFile = ({ id: _id, ...layout }: SheetLayout) => JSON.stringify({ app: 'Transmission Line Builder', type: TYPE, version: VERSION, layout }, null, 2);

/** Read a layout file. Nothing is taken from a damaged one. */
export function readLayoutFile(text: string, file: string): SheetLayout | string {
  let d: any;
  try { d = JSON.parse(text); } catch { d = null; }
  if (!isObj(d) || d.type !== TYPE || typeof d.version !== 'number') return `${file} is not a sheet layout file.`;
  if (d.version > VERSION) return `${file} was made by a newer version of this app.`;
  const raw: any = d.layout;
  const l = readLayout(isObj(raw) ? { ...raw, id: undefined } : null);
  const known = l && Object.fromEntries([...LAYOUT_TEXTS, 'scaleH', 'scaleV', 'paper', 'hide'].map((k) => [k, raw.sheet[k]]));
  return !l || lostValues(known, l.sheet).length ? `${file} is damaged: some of its values cannot be used. Nothing was imported.` : l;
}

// ------------------------------------------------------------------ kept in this browser

const KEY = 'phgrid.sheetLayouts.v1';
export interface KeptLayouts {
  list: SheetLayout[];
  /** Saved entries that could not be read. They stay as they are until the user removes them. */
  unread: unknown[];
  blocked?: true;
}
export function loadLayouts(): KeptLayouts {
  let raw: string | null;
  try { raw = localStorage.getItem(KEY); } catch { return { list: [], unread: [], blocked: true }; }
  if (!raw) return { list: [], unread: [] };
  let d: unknown;
  try { d = JSON.parse(raw); } catch { d = null; }
  if (!Array.isArray(d)) return { list: [], unread: [raw] };
  const list: SheetLayout[] = [];
  const unread: unknown[] = [];
  for (const q of d) {
    const l = readLayout(q);
    if (l && !list.some((o) => o.id === l.id)) list.push(l); else unread.push(q);
  }
  return { list, unread };
}
/** Change what is stored, starting from what is there now: another tab may have changed it. Returns what went wrong, or null. */
export function changeLayouts(change: (k: KeptLayouts) => Pick<KeptLayouts, 'list' | 'unread'>): string | null {
  const now = loadLayouts();
  if (now.blocked) return 'This browser does not let the app store anything, so layouts cannot be kept.';
  const { list, unread } = change(now);
  if (list.length > MAX_LAYOUTS && list.length > now.list.length) return `There is room for ${MAX_LAYOUTS} layouts. Delete one first.`;
  const text = JSON.stringify([...list, ...unread]);
  if (text.length > MAX_SPACE && text.length > JSON.stringify([...now.list, ...now.unread]).length) return 'The layouts would take too much of the browser storage, mostly for their logos. Delete a layout with a logo or use a smaller logo.';
  try {
    localStorage.setItem(KEY, text);
    return null;
  } catch {
    return 'The browser storage is full or blocked, so nothing was changed. Delete a layout with a logo or a project first.';
  }
}
/** Space a layout takes, for the list: "312 KB". */
export const sizeText = (l: SheetLayout) => `${Math.max(1, Math.round(JSON.stringify(l).length / 1000)).toLocaleString('en-US')} KB`;
/** The name, with a number after it when another layout already has it. */
export function freeLayoutName(name: string, list: SheetLayout[]): string {
  const used = new Set(list.map((l) => l.name.toLowerCase()));
  let out = name;
  for (let i = 2; used.has(out.toLowerCase()); i++) out = `${name.slice(0, MAX_LAYOUT_NAME - 5).trim()} (${i})`;
  return out;
}
