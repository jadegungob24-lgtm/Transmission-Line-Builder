import { TOWER_LIMITS, TowerType } from '../core/lineDesign';
import { plain } from '../network/loadSpans';
import { readNum } from './readNum';

// What is typed in the table of tower types, and how it is read.

export type TowerKey = 'code' | 'config' | 'use' | (typeof TOWER_LIMITS)[number];
/** What is typed in a row; empty = no limit. */
export type TowerDraft = Record<TowerKey, string> & { id: number };
export type TowerErrors = Partial<Record<TowerKey, string>>;

export const MAX_TOWERS = 40;
/** `max` = longest text; columns without it are numbers. */
export const TOWER_COLS: { key: TowerKey; label: string; title: string; max?: number }[] = [
  { key: 'code', label: 'Code', title: 'Start of the type codes it covers', max: 20 },
  { key: 'config', label: 'Configuration', title: 'Configuration', max: 30 },
  { key: 'use', label: 'Use', title: 'Use', max: 30 },
  { key: 'over', label: 'Chosen above (°)', title: 'For the line quantities: chosen by itself where the line angle is above this (°)' },
  { key: 'angleMin', label: 'Angle min (°)', title: 'Smallest line angle (°)' },
  { key: 'angleMax', label: 'Angle max (°)', title: 'Largest line angle (°)' },
  { key: 'wind', label: 'Wind span (m)', title: 'Largest wind span (m)' },
  { key: 'weight', label: 'Weight, cond. (m)', title: 'Largest weight span, conductor (m)' },
  { key: 'weightGw', label: 'Weight, OPGW (m)', title: 'Largest weight span, OPGW (m)' },
  { key: 'uplift', label: 'Uplift, cond. (m)', title: 'Largest uplift, conductor (m, without a minus sign)' },
  { key: 'upliftGw', label: 'Uplift, OPGW (m)', title: 'Largest uplift, OPGW (m, without a minus sign)' },
];

let lastId = 0;
export const towerDraft = (t?: TowerType): TowerDraft =>
  ({ id: ++lastId, ...(Object.fromEntries(TOWER_COLS.map((c) => [c.key, String(t?.[c.key] ?? '')])) as Record<TowerKey, string>) });
export const towerDrafts = (towers: TowerType[]) => towers.map((t) => towerDraft(t));

const isBlank = (r: TowerDraft) => TOWER_COLS.every((c) => !r[c.key].trim());

/** Check the rows. A row left wholly empty is dropped. */
export function readTowers(now: TowerType[], rows: TowerDraft[]): { towers: TowerType[]; errors: Record<number, TowerErrors>; changed: boolean } {
  const errors: Record<number, TowerErrors> = {};
  const towers: TowerType[] = [];
  const kept = rows.filter((r) => !isBlank(r));
  const used = new Map<string, number>();
  for (const r of kept) used.set(plain(r.code), (used.get(plain(r.code)) ?? 0) + 1);
  for (const r of kept) {
    const err: TowerErrors = {};
    const t: TowerType = { code: r.code.trim() };
    if (!t.code) err.code = 'Enter a code';
    else if (!plain(t.code)) err.code = 'Use letters A to Z or numbers';
    else if (used.get(plain(t.code))! > 1) err.code = `"${t.code}" is in the table more than once`;
    for (const k of ['config', 'use'] as const) if (r[k].trim()) t[k] = r[k].trim();
    for (const k of TOWER_LIMITS) {
      const n = readNum(r[k], 0, 10000);
      if (n === null) err[k] = 'Enter 0 to 10000';
      else if (n !== undefined) t[k] = n;
    }
    if (t.angleMin != null && t.angleMax != null && t.angleMin > t.angleMax) err.angleMin = 'Must not be more than the largest angle';
    if (Object.keys(err).length) errors[r.id] = err;
    towers.push(t);
  }
  const text = (list: TowerDraft[]) => JSON.stringify(list.map((r) => TOWER_COLS.map((c) => r[c.key].trim())));
  return { towers, errors, changed: text(kept) !== text(towerDrafts(now)) };
}
