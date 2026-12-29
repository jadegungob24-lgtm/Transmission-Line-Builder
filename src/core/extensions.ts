import type { Structure } from './types';

// Body and leg extensions as numbers. They raise everything above them by their own length and
// leave the spacing between the wires alone. What the drawings call them ("BTB+4.5BE") stays as
// text in the Structure List; a text that cannot be read as a length is a note and raises nothing.

export interface Extension {
  /** Body extension (m). */
  body: number;
  /** Leg extensions A to D beyond the basic leg (m). */
  legs: [number, number, number, number];
}

export const MAX_BODY = 60;
export const MAX_LEG = 20;
const NO_LEGS: Extension['legs'] = [0, 0, 0, 0];
const mm = (v: number) => Math.round(v * 1000) / 1000;

/** How far the tower stands above its basic height (m). Unequal legs count by the shortest, which gives the lowest wires. */
export const riseOf = (e: Extension | undefined | null): number => (e ? mm(e.body + Math.min(...e.legs)) : 0);

/** A length as it is written on schedules: "4.5", "+4.5", "4.5 m", "BTB+4.5BE", "+1.5 LE", "BTB" (none). Null = not a length. */
export function readLength(text: string | undefined, max: number): number | null {
  const s = (text ?? '').toUpperCase().replace(/\s+/g, '');
  if (!s || s === '-' || /^(BTB|BB|BL|BASIC|NONE)$/.test(s)) return 0;
  const m = /^(?:(?:BTB|BB|BL)\+|\+)?(\d{1,3}(?:\.\d{1,3})?)M?(?:BE|LE|B\.E\.?|L\.E\.?)?$/.exec(s);
  const v = m ? Number(m[1]) : NaN;
  return v <= max ? v : null;
}

/** The extensions the Structure List texts stand for. Null = one of them cannot be read; undefined = none. */
export function extensionOfTexts(list: Pick<NonNullable<Structure['list']>, 'body' | 'legs'> | undefined): Extension | null | undefined {
  const body = readLength(list?.body, MAX_BODY);
  const legs = NO_LEGS.map((_, i) => readLength(list?.legs?.[i], MAX_LEG));
  if (body == null || legs.some((v) => v == null)) return null;
  return body || legs.some(Boolean) ? { body, legs: legs as Extension['legs'] } : undefined;
}

/** From a saved project: only sensible values, and nothing at all when there is no extension. */
export function readExtension(e: any): Extension | undefined {
  const n = (v: unknown, max: number) => (typeof v === 'number' && isFinite(v) && v > 0 && v <= max ? mm(v) : 0);
  if (!e || typeof e !== 'object') return undefined;
  const out: Extension = { body: n(e.body, MAX_BODY), legs: NO_LEGS.map((_, i) => n(e.legs?.[i], MAX_LEG)) as Extension['legs'] };
  return out.body || out.legs.some(Boolean) ? out : undefined;
}

/** "Body 4.5 m, legs 1.5 / 1.5 / 3 / 3 m" */
export function extensionText(e: Extension): string {
  const legs = e.legs.every((v) => v === e.legs[0]) ? (e.legs[0] ? `legs ${e.legs[0]} m` : '') : `legs ${e.legs.join(' / ')} m`;
  return [e.body ? `body ${e.body} m` : '', legs].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase());
}
