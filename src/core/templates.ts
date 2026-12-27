import { STANDARDS } from '../catalog/clearances';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { lostValues } from './backup';
import type { Basis, CriterionId } from './criteria';
import { CrsId, crsTitle, isCrsId } from './crs';
import { EMPTY_DESIGN, LineDesign, readDesign, WireDesign, WIRE_KEYS } from './lineDesign';
import { EMPTY_SHEET, readSheetInfo, SheetInfo } from './sheetInfo';

// Project templates: the design basis of a project without the project itself. A template never
// holds structures, coordinates, survey, notes, crossings, the project record, or who confirmed
// or checked a value. Templates are kept in this browser, apart from the projects.

export const PARTS = ['criteria', 'wires', 'quantities', 'sheet', 'columns', 'crs'] as const;
export type Part = (typeof PARTS)[number];
export const PART_LABEL: Record<Part, string> = {
  criteria: 'Design criteria and tower types', wires: 'Wires and weather cases', quantities: 'Quantity rules',
  sheet: 'Sheet details', columns: 'Schedule columns', crs: 'Coordinate system',
};

/** What belongs to the company or client; the project's title, number, location, people and revisions do not. */
export const SHEET_KEYS = ['company', 'companyAddress', 'client', 'clientAddress', 'clientLogo', 'conductor', 'spotting', 'clearances', 'sag', 'scaleH', 'scaleV', 'paper', 'hide'] as const;
type SheetPart = Pick<SheetInfo, (typeof SHEET_KEYS)[number]>;
/** The tower schedule's columns: all in order, the ones that show, and their widths. */
export interface Columns { order: string[]; shown: string[]; width: Record<string, number> }

export interface Template {
  id: string;
  name: string;
  /** ISO date. */
  saved: string;
  parts: Part[];
  design?: LineDesign;
  sheet?: SheetPart;
  columns?: Columns;
  crs?: CrsId;
}
/** What a template is made from, and what a project gets from one. */
export interface Source { design: LineDesign; sheet: SheetInfo; crs: CrsId; columns: Columns }
export interface Start { design?: LineDesign; sheet?: SheetInfo; crs?: CrsId }

export const MAX_TEMPLATES = 30;
export const MAX_TEMPLATE_NAME = 60;
export const cleanName = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, MAX_TEMPLATE_NAME).trim() : '');
let seq = 0;
const newId = () => `t${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ------------------------------------------------------------------ parts of a design

type DesignPart = 'criteria' | 'wires' | 'quantities';
const DESIGN_PARTS: readonly Part[] = ['criteria', 'wires', 'quantities'];
/** `wires` (clearances and constants of each voltage) and `basis` are shared out below; `record` belongs to the project. */
const DESIGN_KEYS: Record<DesignPart, (keyof LineDesign)[]> = {
  criteria: ['standard', 'crossMin', 'objectGap', 'surveyGap', 'rowGap', 'towers', 'weightAt'],
  wires: ['sag', 'library', 'wireOf', 'cases'],
  quantities: ['takeoff'],
};
const CLEARANCE_KEYS = ['clearance', 'uses', 'circuits'] as const;
const partOf = (id: string): DesignPart => (id === 'cases' || id.startsWith('wires:') ? 'wires' : id === 'quantities' ? 'quantities' : 'criteria');
const pick = (o: object | undefined, keys: readonly string[]) => Object.fromEntries(Object.entries(o ?? {}).filter(([k, v]) => keys.includes(k) && v !== undefined));

/** `base` with these parts taken from another design, also where that one has nothing. */
function mergeDesign(base: LineDesign, from: LineDesign, parts: readonly Part[]): LineDesign {
  const has = (p: DesignPart) => parts.includes(p);
  const out: any = { ...base };
  for (const p of Object.keys(DESIGN_KEYS) as DesignPart[]) {
    if (!has(p)) continue;
    for (const k of DESIGN_KEYS[p]) { if (from[k] === undefined) delete out[k]; else out[k] = from[k]; }
  }
  out.wires = {};
  for (const v of Object.keys(VOLTAGES) as VoltageId[]) {
    const w = { ...pick((has('criteria') ? from : base).wires[v], CLEARANCE_KEYS), ...pick((has('wires') ? from : base).wires[v], WIRE_KEYS) } as WireDesign;
    if (Object.keys(w).length) out.wires[v] = w;
  }
  const basis = Object.fromEntries([
    ...Object.entries(base.basis ?? {}).filter(([id]) => !has(partOf(id))),
    ...Object.entries(from.basis ?? {}).filter(([id]) => has(partOf(id))),
  ]);
  if (Object.keys(basis).length) out.basis = basis; else delete out.basis;
  return out;
}

/** Only these parts of a design, with nobody's name and nothing confirmed. */
function designPart(d: LineDesign, parts: readonly Part[]): LineDesign {
  const blank: LineDesign = { ...EMPTY_DESIGN(), wires: {}, crossMin: {} };
  const out = mergeDesign(blank, d, parts);
  if (out.basis) {
    const basis: Partial<Record<CriterionId, Basis>> = {};
    for (const [id, b] of Object.entries(out.basis)) {
      const { ok: _ok, by: _by, ...rest } = b as Basis;
      if (Object.keys(rest).length) basis[id as CriterionId] = rest;
    }
    if (Object.keys(basis).length) out.basis = basis; else delete out.basis;
  }
  if (out.library) out.library = out.library.map(({ checkedBy: _by, ...w }) => w);
  return out;
}

// ------------------------------------------------------------------ making, reading and using

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function readColumns(d: any): Columns {
  const ids = (l: unknown): string[] => (Array.isArray(l) ? [...new Set(l.filter((q): q is string => typeof q === 'string' && q.length <= 40))].slice(0, 200) : []);
  const width = Object.fromEntries(Object.entries(isObj(d?.width) ? d.width : {}).filter(([k, w]) => k.length <= 40 && typeof w === 'number' && isFinite(w) && w > 0).slice(0, 200)) as Record<string, number>;
  return { order: ids(d?.order), shown: ids(d?.shown), width };
}

/** Whether the data of a part is there at all. */
const present = (d: any, p: Part) => (DESIGN_PARTS.includes(p) ? isObj(d.design) : p === 'crs' ? isCrsId(d.crs) : p === 'columns' ? isObj(d.columns) && Array.isArray(d.columns.shown) : isObj(d.sheet));

/** A saved template, value by value; null when there is nothing usable in it. */
export function readTemplate(d: any): Template | null {
  const name = cleanName(d?.name);
  if (!name || !Array.isArray(d.parts)) return null;
  const parts = PARTS.filter((p) => d.parts.includes(p) && present(d, p));
  if (!parts.length) return null;
  const out: Template = { id: typeof d.id === 'string' && d.id ? d.id.slice(0, 40) : newId(), name, saved: typeof d.saved === 'string' && !isNaN(Date.parse(d.saved)) ? new Date(d.saved).toISOString() : '', parts };
  // read twice: a text cut to its longest length can end in a space, which the next reading would take off
  if (parts.some((p) => DESIGN_PARTS.includes(p))) out.design = designPart(readDesign(readDesign(d.design)), parts);
  if (parts.includes('sheet')) out.sheet = pick(readSheetInfo(d.sheet), SHEET_KEYS) as SheetPart;
  if (parts.includes('columns')) out.columns = readColumns(d.columns);
  if (parts.includes('crs')) out.crs = d.crs;
  return out;
}

export function makeTemplate(name: string, parts: readonly Part[], from: Source): Template | null {
  // through the reader, so what is kept is just what comes back later
  return readTemplate(JSON.parse(JSON.stringify({ ...from, name, parts, saved: new Date().toISOString() })));
}

/** The project's values with the template's in their place. Only what the template has is returned. */
export function applyTemplate(t: Template, to: Pick<Source, 'design' | 'sheet' | 'crs'>): Start {
  // left out in the template means A3 and nothing hidden, not as the project has it
  const { paper: _paper, hide: _hide, ...sheet } = to.sheet;
  return {
    ...(t.design ? { design: mergeDesign(to.design, t.design, t.parts) } : {}),
    ...(t.sheet ? { sheet: { ...sheet, ...t.sheet } } : {}),
    ...(t.crs ? { crs: t.crs } : {}),
  };
}
/** What a new project starts with. */
export const startFrom = (t: Template): Start => applyTemplate(t, { design: EMPTY_DESIGN(), sheet: EMPTY_SHEET(), crs: 'auto' });

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** What a part of a template holds, in a few words. */
export function describePart(t: Template, p: Part): string {
  const d = t.design;
  if (p === 'criteria' && d) return `${d.standard ? `${STANDARDS[d.standard].label} clearances` : 'own clearances'}, ${many(d.towers.length, 'tower type')}`;
  if (p === 'wires' && d) {
    const volts = (Object.keys(VOLTAGES) as VoltageId[]).filter((v) => d.sag[v] || WIRE_KEYS.some((k) => d.wires[v]?.[k] != null)).map((v) => VOLTAGES[v].label);
    return `${many(d.library?.length ?? 0, 'wire')}, ${many(d.cases?.length ?? 0, 'weather case')}, ${volts.length ? `sag values for ${volts.join(', ')}` : 'no sag values'}`;
  }
  if (p === 'quantities') return d?.takeoff ? 'insulators, spacers, conductor and OPGW' : 'none set';
  if (p === 'sheet' && t.sheet) {
    const s = t.sheet;
    const tables = [s.conductor, s.spotting, s.clearances, s.sag].filter((q) => q.trim()).length;
    return [s.company.trim(), s.client.trim(), s.clientLogo && 'client logo', tables && many(tables, 'side table'), (s.scaleH || s.scaleV) && 'drawing scales', s.paper && s.paper !== 'A3' && `${s.paper} paper`, s.hide && 'parts left out of the sheets'].filter(Boolean).join(', ') || 'empty';
  }
  if (p === 'columns') return `${many(t.columns?.shown.length ?? 0, 'column')} shown`;
  return t.crs ? crsTitle(t.crs) : '';
}

// ------------------------------------------------------------------ files

const TYPE = 'project-template';
const VERSION = 1;
export const templateFile = ({ id: _id, ...template }: Template) => JSON.stringify({ app: 'Transmission Line Builder', type: TYPE, version: VERSION, template }, null, 2);

/** Read a template file. Nothing is taken from a damaged one: a value left out unseen could change a design. */
export function readTemplateFile(text: string, file: string): Template | string {
  let d: any;
  try { d = JSON.parse(text); } catch { d = null; }
  if (isObj(d) && d.structures && d.spans) return `${file} is a project backup, not a template. Load it with Restore.`;
  if (!isObj(d) || d.type !== TYPE || typeof d.version !== 'number') return `${file} is not a template file.`;
  if (d.version > VERSION) return `${file} was made by a newer version of this app.`;
  const raw: any = d.template;
  const t = readTemplate(isObj(raw) ? { ...raw, id: undefined } : null);
  const damaged = !t || raw.parts.length !== t.parts.length
    || (t.design && lostValues(raw.design, readDesign(raw.design)).length > 0)
    || (t.sheet && lostValues(raw.sheet, readSheetInfo(raw.sheet)).length > 0)
    || (t.columns && lostValues(raw.columns, t.columns).length > 0);
  return damaged ? `${file} is damaged: some of its values cannot be used. Nothing was imported.` : t;
}

// ------------------------------------------------------------------ kept in this browser

const KEY = 'phgrid.templates.v1';
export interface Kept {
  list: Template[];
  /** Saved entries that could not be read. They stay as they are until the user removes them. */
  unread: unknown[];
  blocked?: true;
}
export function loadTemplates(): Kept {
  let raw: string | null;
  try { raw = localStorage.getItem(KEY); } catch { return { list: [], unread: [], blocked: true }; }
  if (!raw) return { list: [], unread: [] };
  let d: unknown;
  try { d = JSON.parse(raw); } catch { d = null; }
  if (!Array.isArray(d)) return { list: [], unread: [raw] };
  const list: Template[] = [];
  const unread: unknown[] = [];
  for (const q of d) {
    const t = readTemplate(q);
    if (t && !list.some((o) => o.id === t.id)) list.push(t); else unread.push(q);
  }
  return { list, unread };
}
/** Change what is stored, starting from what is there now: another tab may have changed it. Returns what went wrong, or null. */
export function changeTemplates(change: (k: Kept) => Pick<Kept, 'list' | 'unread'>): string | null {
  const now = loadTemplates();
  if (now.blocked) return 'This browser does not let the app store anything, so templates cannot be kept.';
  const { list, unread } = change(now);
  if (list.length > MAX_TEMPLATES && list.length > now.list.length) return `There is room for ${MAX_TEMPLATES} templates. Delete one first.`;
  try {
    localStorage.setItem(KEY, JSON.stringify([...list, ...unread]));
    return null;
  } catch {
    return 'The browser storage is full or blocked, so nothing was changed. Leave out the sheet details if they have a logo, or delete a template or project first.';
  }
}
/** The name, with a number after it when another template already has it. */
export function freeName(name: string, list: Template[]): string {
  const used = new Set(list.map((t) => t.name.toLowerCase()));
  let out = name;
  for (let i = 2; used.has(out.toLowerCase()); i++) out = `${name.slice(0, MAX_TEMPLATE_NAME - 5).trim()} (${i})`;
  return out;
}
