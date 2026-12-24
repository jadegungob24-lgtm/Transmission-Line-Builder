// What the Project Explorer keeps with a project: folders, which objects were put in them,
// names given to lines, and what is hidden. The objects themselves are not copied here; they
// are referred to by key, a letter and the object's own id, so renaming or moving one never
// breaks the link:
//   s: structure · c: span · r: access road · x: crossing · z: land use · n: note
//   o: drawing (imported file, or the shapes drawn here) · i: one item of a drawing · f: folder

import { LineInsulators, readInsulators } from './takeoff';

export interface Folder {
  id: string;
  name: string;
  /** The folder it is in; omitted = at the top. */
  parent?: string;
}

/**
 * Name and folder of a whole line, the length its wires are ordered for (m) and its own insulator
 * numbers, kept under one of its spans: lines have no record of their own.
 */
export interface LineMeta { name?: string; folder?: string; length?: number; insulators?: LineInsulators }
export const MAX_LINE_M = 1e6;
const lengthOk = (v: unknown): v is number => typeof v === 'number' && isFinite(v) && v > 0 && v <= MAX_LINE_M;

export interface ExplorerData {
  folders: Record<string, Folder>;
  /** Objects moved into a folder: object key → folder id. The others are in their usual group. */
  place: Record<string, string>;
  lines: Record<string, LineMeta>;
  /** Hidden structures, spans and crossings. Roads and drawings carry this themselves. */
  hidden: Record<string, true>;
  /** Labels moved by hand, by object key. Left out while there are none, so other projects are saved as before. */
  labels?: Record<string, LabelPlace>;
}

/** Where a label was put, from the top of its structure or the middle of its span (px), on the map and in the profile. */
export interface LabelPlace { map?: [number, number]; profile?: [number, number] }
/** A label is not kept farther away than this (px). */
export const MAX_LABEL_PX = 600;
const readPlace = (v: any): [number, number] | undefined =>
  (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && isFinite(n) && Math.abs(n) <= MAX_LABEL_PX) ? [v[0], v[1]] : undefined);

/** `e` with one label moved in one view; null = placed automatically again. */
export function moveLabel(e: ExplorerData, key: string, view: keyof LabelPlace, to: [number, number] | null): ExplorerData {
  const { labels = {}, ...rest } = e;
  const { [key]: was, ...others } = labels;
  const { [view]: _old, ...kept } = was ?? {};
  const lim = (n: number) => Math.round(Math.max(-MAX_LABEL_PX, Math.min(MAX_LABEL_PX, n)));
  const now: LabelPlace = to ? { ...kept, [view]: [lim(to[0]), lim(to[1])] } : kept;
  const next = Object.keys(now).length ? { ...others, [key]: now } : others;
  return Object.keys(next).length ? { ...rest, labels: next } : rest;
}

export const EMPTY_EXPLORER = (): ExplorerData => ({ folders: {}, place: {}, lines: {}, hidden: {} });
export const MAX_FOLDER_NAME = 60;
export const folderName = (v: string) => v.trim().slice(0, MAX_FOLDER_NAME);

export const keyOf = (kind: string, id: string) => `${kind}:${id}`;
export const splitKey = (key: string): [kind: string, id: string] => [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];

const text = (v: unknown) => (typeof v === 'string' ? folderName(v) : '');

/** Read a saved explorer. `has` tells whether an object still exists; what pointed at others is dropped. */
export function readExplorer(d: any, has: (key: string) => boolean): ExplorerData {
  const out = EMPTY_EXPLORER();
  if (!d || typeof d !== 'object') return out;
  for (const f of Object.values<any>(d.folders ?? {})) {
    if (f && typeof f.id === 'string' && text(f.name)) out.folders[f.id] = { id: f.id, name: text(f.name), ...(typeof f.parent === 'string' ? { parent: f.parent } : {}) };
  }
  // a folder inside itself, or in one that is gone, goes to the top
  for (const f of Object.values(out.folders)) {
    const seen = new Set([f.id]);
    for (let p = f.parent; p; p = out.folders[p].parent) {
      if (!out.folders[p] || seen.has(p)) { delete f.parent; break; }
      seen.add(p);
    }
  }
  for (const [k, id] of Object.entries(d.place ?? {})) if (typeof id === 'string' && out.folders[id] && has(k)) out.place[k] = id;
  for (const [id, l] of Object.entries<any>(d.lines ?? {})) {
    if (!has(keyOf('c', id)) || !l) continue;
    const name = text(l.name);
    const folder = typeof l.folder === 'string' && out.folders[l.folder] ? l.folder : undefined;
    const length = lengthOk(l.length) ? l.length : undefined;
    const insulators = readInsulators(l.insulators);
    if (name || folder || length || insulators) out.lines[id] = { ...(name ? { name } : {}), ...(folder ? { folder } : {}), ...(length ? { length } : {}), ...(insulators ? { insulators } : {}) };
  }
  for (const [k, v] of Object.entries(d.hidden ?? {})) if (v === true && has(k)) out.hidden[k] = true;
  for (const [k, v] of Object.entries<any>(d.labels ?? {})) {
    const map = readPlace(v?.map);
    const profile = readPlace(v?.profile);
    if ((map || profile) && (k[0] === 's' || k[0] === 'c') && has(k)) (out.labels ??= {})[k] = { ...(map ? { map } : {}), ...(profile ? { profile } : {}) };
  }
  return out;
}

/**
 * What is kept for a line. Joined lines may each have brought their own: the name and the folder
 * are then the first found along the line. `at` = the span the line goes by.
 */
export function lineMeta(own: string[], first: string, lines: Record<string, LineMeta>): LineMeta & { at: string; nameAt?: string; folderAt?: string; lengthAt?: string; insulatorsAt?: string } {
  const nameAt = own.find((id) => lines[id]?.name);
  const folderAt = own.find((id) => lines[id]?.folder);
  const lengthAt = own.find((id) => lines[id]?.length);
  const insulatorsAt = own.find((id) => lines[id]?.insulators);
  return { insulators: insulatorsAt ? lines[insulatorsAt].insulators : undefined, insulatorsAt, length: lengthAt ? lines[lengthAt].length : undefined, lengthAt, name: nameAt && lines[nameAt].name, folder: folderAt && lines[folderAt].folder, nameAt, folderAt, at: nameAt ?? folderAt ?? lengthAt ?? insulatorsAt ?? first };
}

/** `lines` with the name, folder, length or insulators of one line changed; what its other spans had of it goes. */
export function setLineMeta(lines: Record<string, LineMeta>, own: string[], at: string, p: LineMeta): Record<string, LineMeta> {
  const out = { ...lines };
  for (const id of new Set([...own, at])) {
    const l = { ...out[id] };
    for (const k of ['name', 'folder'] as const) if (k in p) { delete l[k]; if (id === at && p[k]) l[k] = p[k]; }
    if ('length' in p) { delete l.length; if (id === at && p.length) l.length = p.length; }
    if ('insulators' in p) { delete l.insulators; if (id === at && p.insulators) l.insulators = p.insulators; }
    if (l.name || l.folder || l.length || l.insulators) out[id] = l; else delete out[id];
  }
  return out;
}

/** Folder `id` and every folder inside it. */
export function foldersIn(e: ExplorerData, id: string): Set<string> {
  const out = new Set([id]);
  for (const at of out) for (const f of Object.values(e.folders)) if (f.parent === at) out.add(f.id);
  return out;
}

export const readOpen = (d: any): Record<string, boolean> =>
  Object.fromEntries(Object.entries(d && typeof d === 'object' ? d : {}).filter(([, v]) => typeof v === 'boolean').slice(0, 5000)) as Record<string, boolean>;
