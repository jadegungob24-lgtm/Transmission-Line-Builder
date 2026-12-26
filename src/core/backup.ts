import { EMPTY_SHEET } from './sheetInfo';
import type { LL } from './geo';

// What a backup file holds, in numbers. They are written into the file, and counted again from
// what the app read when the file is restored, so anything that did not come back is seen.

export const TOTALS = [
  ['structures', 'Structures'], ['spans', 'Spans'], ['lineM', 'Line length, all spans'], ['roads', 'Access roads'], ['crossings', 'Crossings entered by hand'],
  ['zones', 'Land-use zones'], ['notes', 'Notes along the lines'], ['ground', 'Surveyed ground levels'], ['drawings', 'Drawings'], ['shapes', 'Shapes in the drawings'],
  ['rulers', 'Ruler lines'], ['towers', 'Tower types'], ['wires', 'Wires in the library'], ['cases', 'Weather cases'], ['sag', 'Voltages with a sag calculation'],
  ['folders', 'Folders'], ['lineNames', 'Named lines'], ['sheet', 'Sheet details filled in'], ['logo', 'Client logo'],
] as const;
export type TotalKey = (typeof TOTALS)[number][0];
export type Totals = Record<TotalKey, number>;
export const BACKUP_FORMAT = 1;
export interface Contents { app: 'Transmission Line Builder'; format: number; saved: string; totals: Totals; /** Named revisions in the file; omitted = they were not asked for. */ revisions?: number }

type Place = LL & { id?: string };
/** Distance between two structures as the app shows it. */
export type Length = (a: Place, b: Place) => number;

const list = (v: any): any[] => (v && typeof v === 'object' ? Object.values(v) : []);

/** Count a project: the open one, or the lists of a file just as they are. */
export function totalsOf(d: any, length?: Length): Totals {
  const at = d?.structures ?? {};
  const lineM = length ? list(d?.spans).reduce((m, q) => m + (at[q?.a] && at[q?.b] ? length(at[q.a], at[q.b]) : 0), 0) : 0;
  const text = (k: string) => typeof d?.sheet?.[k] === 'string' && !!d.sheet[k].trim();
  return {
    structures: list(at).length, spans: list(d?.spans).length, lineM: Math.round(lineM * 1000) / 1000, roads: list(d?.roads).length, crossings: list(d?.crossings).length,
    zones: list(d?.zones).length, notes: list(d?.notes).length, ground: list(d?.ground).length,
    drawings: list(d?.overlays).length, shapes: list(d?.overlays).reduce((n, o) => n + list(o?.items).length, 0), rulers: list(d?.rulers).length,
    towers: list(d?.design?.towers).length, wires: list(d?.design?.library).length, cases: list(d?.design?.cases).length, sag: list(d?.design?.sag).length,
    folders: list(d?.explorer?.folders).length, lineNames: list(d?.explorer?.lines).filter((l) => l?.name).length,
    sheet: Object.keys(EMPTY_SHEET()).filter((k) => k !== 'clientLogo' && text(k)).length + list(d?.sheet?.revisions).length, logo: text('clientLogo') ? 1 : 0,
  };
}
export const contentsOf = (d: any, saved: Date, length: Length): Contents => ({ app: 'Transmission Line Builder', format: BACKUP_FORMAT, saved: saved.toISOString(), totals: totalsOf(d, length) });

// ------------------------------------------------------------------ what was lost on the way

const blank = (v: unknown): boolean => v == null || v === false || (typeof v === 'string' && !v.trim()) || (typeof v === 'object' && Object.values(v).every(blank));
/** Where values of a file are not the same in what was read from it. What the reader adds does not count. `counts` = the fields to look at. */
export function lostValues(raw: any, read: any, counts: (key: string) => boolean = () => true, path = ''): string[] {
  if (blank(raw)) return [];
  if (typeof raw !== 'object') return raw === read || (typeof raw === 'string' && typeof read === 'string' && raw.trim() === read.trim()) ? [] : [path];
  if (!read || typeof read !== 'object') return [path];
  // things with an id are found by it: the place in the list changes when one before it is left out
  const byId = Array.isArray(raw) && Array.isArray(read) && raw.every((q) => q && typeof q.id === 'string');
  return Object.entries<any>(raw).flatMap(([k, v]) => (Array.isArray(raw) || counts(k) ? lostValues(v, byId ? read.find((q: any) => q?.id === v.id) : read[k], counts, path ? `${path}.${k}` : k) : []));
}

export interface Report {
  file: string;
  /** When the backup was made (ISO), if it says so. */
  saved?: string;
  /** No totals in the file: its lists were counted instead. */
  older: boolean;
  /** Made by a newer version of the app, which may keep more. */
  newer: boolean;
  rows: { key: TotalKey; /** null = the file does not say. */ had: number | null; now: number; differs: boolean }[];
  /** Kinds the file does not have; the project kept its own. */
  absent: TotalKey[];
  /** Values the app could not use, by what they belong to. */
  lost: { what: string; n: number }[];
  /** The named revisions in the file. They are stored apart, after the project. */
  revisions?: RevisionReport;
}
export interface RevisionReport {
  had: number;
  /** Kept in this browser now; null = still being stored. */
  now: number | null;
  damaged: { name: string; why: string }[];
  /** Names that were taken here, and the ones used instead. */
  renamed: [string, string][];
  /** Why they could not be stored. */
  error?: string;
}
export const allBack = (r: Report) => !r.lost.length && !r.rows.some((q) => q.differs) && (!r.revisions || r.revisions.now === r.revisions.had);

export const DESIGN_LABEL: Record<string, string> = {
  standard: 'Clearance standard', wires: 'Clearances and sag constants', towers: 'Tower types', weightAt: 'Weight span conditions', surveyGap: 'Survey gap', sag: 'Sag calculation', objectGap: 'Gap to trees and buildings',
  crossMin: 'Crossing gaps', takeoff: 'Quantity rules', rowGap: 'Distance to other lines', basis: 'Sources and confirmations', cases: 'Weather cases', record: 'Project information', library: 'Wire library', wireOf: 'Chosen wires',
  corridor: 'Corridor widths', areas: 'Areas', accepted: 'Accepted findings', heightRule: 'Height to point out',
};
/** `builtAt` is set again on every load. The fields of the others are named: a place saved with more than its position is no loss. */
const kept = (k: string) => k !== 'builtAt';
const of = (...keys: string[]) => (k: string) => keys.includes(k);
const GROUPS: ['structures' | 'spans' | 'roads' | 'crossings' | 'zones' | 'notes', string, (k: string) => boolean][] = [
  ['structures', 'Structures', kept], ['spans', 'Spans', kept], ['roads', 'Access roads', of('no', 'name', 'widthM', 'pts', 'lng', 'lat', 'st', 'remarks', 'hidden')],
  ['crossings', 'Crossings', of('lng', 'lat', 'kv', 'comm', 'min', 'z', 'note', 'owner')], ['zones', 'Land-use zones', of('use', 'a', 'b', 'lng', 'lat', 'clearance', 'note')],
  ['notes', 'Notes', of('kind', 'a', 'b', 'lng', 'lat', 'st', 'length', 'height', 'text')],
];

/** Compare a backup file with the project the app made from it. */
export function compareBackup(file: any, read: any, name: string, length: Length): Report {
  const c = file.contents && typeof file.contents === 'object' ? file.contents : null;
  const said = c?.totals && typeof c.totals === 'object' ? c.totals : null;
  const raw = totalsOf(file);
  const now = totalsOf(read, length);
  const absent: TotalKey[] = [...(Array.isArray(file.overlays) ? [] : ['drawings', 'shapes'] as const), ...(Array.isArray(file.rulers) ? [] : ['rulers'] as const)];
  const rows = TOTALS.filter(([key]) => !absent.includes(key)).map(([key]) => {
    const told = typeof said?.[key] === 'number' && isFinite(said[key]) && said[key] >= 0 ? (said[key] as number) : null;
    const had = told ?? (key === 'lineM' ? null : raw[key]);
    // a list counted here may be shorter than what was read: the app adds what older files did not have yet
    const differs = had != null && (told == null ? now[key] < had : key === 'lineM' ? Math.abs(now[key] - had) > 0.01 : now[key] !== had);
    return { key, had, now: now[key], differs };
  });

  const lost: Report['lost'] = [];
  const add = (what: string, n: number) => { if (n) lost.push({ what, n }); };
  for (const [k, what, counts] of GROUPS) {
    // one that is gone altogether already shows in the numbers
    add(what, list(file[k]).reduce((n, q) => { const own = q && typeof q === 'object' ? read[k][q.id] : null; return n + (own ? lostValues(q, own, counts).length : 0); }, 0));
  }
  for (const [k, v] of Object.entries(file.design && typeof file.design === 'object' ? file.design : {})) add(DESIGN_LABEL[k] ?? 'Other design values', lostValues(v, read.design[k], undefined, k).length);
  // what is kept for a line whose span is gone means nothing any more
  const lines = Object.fromEntries(Object.entries(file.explorer?.lines && typeof file.explorer.lines === 'object' ? file.explorer.lines : {}).filter(([id]) => read.spans[id]));
  add('Line names and lengths', lostValues(lines, read.explorer?.lines ?? {}).length);
  add('Sheet details', lostValues(file.sheet, read.sheet).length);
  add('Coordinate system', lostValues(file.crs, read.crs, undefined, 'crs').length);
  return {
    file: name, older: !said, newer: typeof c?.format === 'number' && c.format > BACKUP_FORMAT, rows, absent, lost,
    ...(typeof c?.saved === 'string' && !isNaN(Date.parse(c.saved)) ? { saved: c.saved } : {}),
  };
}
