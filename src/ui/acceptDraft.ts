import type { LineDesign } from '../core/lineDesign';
import type { Accepted } from '../core/planning';
import { acceptance, canAccept, findingCode } from '../network/accepted';
import { CheckGroup, CheckRecord, CheckRow, CheckType, CHECK_TYPES, groupChecks } from '../network/checks';

// Accepting findings of the checks: what is typed, and the design with it. Only values in and
// out: nothing here reads the project or the screen.

/** As much as a saved project keeps (core/planning.ts). */
export const ACCEPT_MAX = { by: 60, reason: 400, entries: 5000 };
export interface AcceptDraft { by: string; reason: string }

/** The day here, as YYYY-MM-DD. */
export const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** The name of the last acceptance; they are kept in the order they were made. */
export const lastName = (d: Pick<LineDesign, 'accepted'>): string => Object.values(d.accepted ?? {}).pop()?.by ?? '';

export function acceptErrors(q: AcceptDraft): Partial<Record<keyof AcceptDraft, string>> {
  return { ...(q.by.trim() ? {} : { by: 'Enter the name of who accepts it' }), ...(q.reason.trim() ? {} : { reason: 'Enter the reason' }) };
}

/** The design with these findings accepted, each under its own key; null when there is nothing to accept or something is missing. */
export function acceptFindings(d: LineDesign, records: CheckRecord[], q: AcceptDraft, date: string): LineDesign | null {
  const of = records.filter(canAccept);
  if (!of.length || Object.keys(acceptErrors(q)).length) return null;
  const accepted = { ...d.accepted };
  for (const r of of) {
    delete accepted[r.key]; // to the end, see lastName
    accepted[r.key] = { by: q.by.trim().slice(0, ACCEPT_MAX.by), reason: q.reason.trim().slice(0, ACCEPT_MAX.reason), date, of: findingCode(r) };
  }
  return Object.keys(accepted).length > ACCEPT_MAX.entries ? null : { ...d, accepted };
}

export function takeBack(d: LineDesign, keys: string[]): LineDesign {
  const { accepted: was, ...rest } = d;
  const gone = new Set(keys);
  const left = Object.entries(was ?? {}).filter(([k]) => !gone.has(k));
  return left.length ? { ...rest, accepted: Object.fromEntries(left) } : rest;
}

/** Acceptances of findings that no longer exist: the object was removed, or the check no longer applies. */
export function lostAcceptances(accepted: Record<string, Accepted> | undefined, checks: CheckRecord[]): string[] {
  if (!accepted) return [];
  const there = new Set(checks.map((r) => r.key));
  return Object.keys(accepted).filter((k) => !there.has(k));
}

/** As groupChecks, with what was accepted in rows of its own: together only what was accepted together. */
export function groupOpen(records: CheckRecord[], accepted: Record<string, Accepted> | undefined): (CheckGroup & { accepted: number })[] {
  const open: CheckRecord[] = [];
  const done: CheckRecord[] = [];
  for (const r of records) (acceptance(r, accepted).now ? done : open).push(r);
  const [a, b] = [groupChecks(open), groupChecks(done)].map((l) => new Map(l.map((g) => [g.type, g])));
  return (Object.keys(CHECK_TYPES) as CheckType[]).flatMap((type) => {
    const [g, h] = [a.get(type), b.get(type)];
    if (!g && !h) return [];
    const rows = (h?.rows ?? []).flatMap((row): CheckRow[] => {
      const by = new Map<string, CheckRow>();
      for (const r of row.records) {
        const q = accepted![r.key];
        const key = `ok|${row.key}|${q.by}|${q.date}|${q.reason}`;
        const had = by.get(key);
        if (had) had.records.push(r); else by.set(key, { key, records: [r] });
      }
      return [...by.values()];
    });
    return [{ type, count: g?.count ?? { fail: 0, warn: 0, none: 0, pass: 0 }, accepted: h ? h.rows.reduce((n, q) => n + q.records.length, 0) : 0, rows: [...(g?.rows ?? []), ...rows] }];
  });
}

let last: { from: LineDesign; now: LineDesign } | null = null;
/**
 * The design as the checks see it: the same object while only acceptances change. They have no
 * part in what is found, so accepting something does not run every check again.
 */
export function checkedDesign(d: LineDesign): LineDesign {
  if (last?.from === d) return last.now;
  const values = (q: LineDesign) => Object.entries(q).filter(([k]) => k !== 'accepted');
  const [a, b] = [last && values(last.now), values(d)];
  const same = !!a && a.length === b.length && b.every(([k, v]) => last!.now[k as keyof LineDesign] === v && k in last!.now);
  last = { from: d, now: same ? last!.now : d };
  return last.now;
}
