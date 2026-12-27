import type { Accepted } from '../core/planning';
import type { CheckRecord, CheckStatus, CheckType } from './checks';

// Findings a reviewer accepted. The acceptance holds for what was found that day: when the
// numbers change, the finding counts again.

/** What these found is said completely by the numbers; the others can find several things, listed in the detail. */
const BY_NUMBERS: CheckType[] = ['ground', 'objects', 'crossing', 'row'];
/** A short code of what a check found: its status, the values that were compared and their source. */
export function findingCode(r: Pick<CheckRecord, 'type' | 'status' | 'actual' | 'allowed' | 'source' | 'governs' | 'what' | 'detail' | 'basis'>): string {
  const s = JSON.stringify([r.status, r.actual ?? r.what, r.allowed ?? '', r.source ?? '', r.governs ?? '', r.actual != null && BY_NUMBERS.includes(r.type) ? '' : r.detail, r.basis ?? '']);
  let a = 0x811c9dc5;
  let b = 5381;
  for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 0x01000193) >>> 0; b = (Math.imul(b, 33) + s.charCodeAt(i)) >>> 0; }
  return `${a.toString(36)}${b.toString(36)}`;
}
/** Only a Fail or a Warning can be accepted: what was not evaluated is still not known. */
export const canAccept = (r: Pick<CheckRecord, 'status'>) => r.status === 'fail' || r.status === 'warn';
/** The acceptance that holds for this finding, if any; `old` when the finding has changed since. */
export function acceptance(r: CheckRecord, accepted: Record<string, Accepted> | undefined): { now?: Accepted; old?: Accepted } {
  const q = canAccept(r) && accepted && Object.prototype.hasOwnProperty.call(accepted, r.key) ? accepted[r.key] : undefined;
  return !q ? {} : q.of === findingCode(r) ? { now: q } : { old: q };
}

/** A result as it counts: an accepted Fail or Warning is no longer open, but it is no pass either. */
export type OpenStatus = CheckStatus | 'accepted';
export const openStatus = (r: CheckRecord, accepted: Record<string, Accepted> | undefined): OpenStatus => (acceptance(r, accepted).now ? 'accepted' : r.status);
export function countOpen(records: CheckRecord[], accepted: Record<string, Accepted> | undefined): Record<OpenStatus, number> {
  const out = { fail: 0, warn: 0, none: 0, pass: 0, accepted: 0 };
  for (const r of records) out[openStatus(r, accepted)]++;
  return out;
}
