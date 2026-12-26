import { gridLine } from '../core/crs';
import type { Accepted } from '../core/planning';
import { structureTag } from '../core/store';
import type { Span, Structure } from '../core/types';
import { openStatus, OpenStatus } from './accepted';
import type { CheckRecord, CheckType } from './checks';
import { wiresEnd } from './labelFacts';
import { traceLines } from './lines';
import type { Profile } from './profile';
import { lineSections } from './sections';

// The structures and spans of the map sorted into classes, each with a colour, a letter and a name:
// by what the checks found, by how much of a limit is used, by section or by tower type. Only
// what is worked out elsewhere is read here; map/resultLayer.ts draws it.

export type ColourBy = 'off' | 'status' | 'share' | 'section' | 'type';
export const COLOUR_BY: Record<ColourBy, string> = { off: 'Off', status: 'Check status', share: 'Share of limit used', section: 'Section', type: 'Tower type' };

export interface ResultClass {
  name: string;
  color: string;
  /** Letter beside the colour, so that the colour is not the only sign; none for what is in order. */
  mark: string;
  structures: number;
  spans: number;
}
export interface ResultColours {
  /** The ones to look at first come first. */
  classes: ResultClass[];
  /** Place in `classes`, by id. */
  structures: Map<string, number>;
  spans: Map<string, number>;
}
export interface ColourInput {
  structures: Record<string, Structure>;
  spans: Record<string, Span>;
  checks: CheckRecord[];
  accepted?: Record<string, Accepted>;
}

// Colours that stay apart for colour-blind people (Okabe and Ito), on a dark edge over any map.
const [RED, YELLOW, PURPLE, SKY, GREEN, ORANGE, BLUE, GREY, WHITE] = ['#d55e00', '#f0e442', '#cc79a7', '#56b4e9', '#009e73', '#e69f00', '#0072b2', '#b4bcc4', '#ffffff'];
/** Black or white, whichever reads better on a colour. */
export function inkOn(color: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(color.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#0b0f13' : '#ffffff';
}

// ------------------------------------------------------------------ by record

/** The structures and spans a record is about. A crossing of two lines of the project concerns a span of each. */
function objectsOf(r: CheckRecord): string[] {
  if (!r.sel) return [];
  const own = `${r.sel.kind === 'span' ? 'c' : 's'}:${r.sel.id}`;
  return r.other ? [own, `c:${r.other}`] : [own];
}

type Sorted = { classes: Omit<ResultClass, 'structures' | 'spans'>[]; of: (key: string) => number };

const STATUS_ORDER: (OpenStatus | 'nothing')[] = ['fail', 'warn', 'none', 'nothing', 'accepted', 'pass'];
const STATUS_CLASS: Sorted['classes'] = [
  { name: 'Fail', color: RED, mark: 'F' }, { name: 'Warning', color: YELLOW, mark: 'W' }, { name: 'Not evaluated', color: GREY, mark: 'N' },
  { name: 'No check result', color: WHITE, mark: '?' }, { name: 'Accepted', color: PURPLE, mark: 'A' }, { name: 'Pass', color: SKY, mark: '' },
];
function byStatus({ checks, accepted }: ColourInput): Sorted {
  const worst = new Map<string, number>();
  for (const r of checks) {
    const n = STATUS_ORDER.indexOf(openStatus(r, accepted));
    for (const key of objectsOf(r)) worst.set(key, Math.min(n, worst.get(key) ?? Infinity));
  }
  return { classes: STATUS_CLASS, of: (key) => worst.get(key) ?? STATUS_ORDER.indexOf('nothing') };
}

/** The checks that hold a measured value against a limit. */
const MEASURED: CheckType[] = ['ground', 'objects', 'crossing', 'limits', 'angle', 'uplift', 'row'];
/**
 * How much of its limit a record uses (1 = all of it, Infinity = the limit allows none at all).
 * null = there is a limit but it is not known how much is used; undefined = a share has no meaning here.
 */
export function shareUsed(r: CheckRecord): number | null | undefined {
  if (!MEASURED.includes(r.type)) return undefined;
  const share = ratio(r);
  // what the check says comes first: rounding must not put a pass over its limit, nor a fail under it
  if (r.status === 'fail') return Math.max(share ?? 0, 1 + 1e-6);
  if (r.status === 'none') return null;
  return share != null && r.status === 'pass' ? Math.min(share, 1) : share;
}
function ratio(r: CheckRecord): number | undefined {
  const limit = parseFloat(r.allowed ?? '');
  if (r.spare == null || !isFinite(limit)) return undefined;
  const over = (a: number, b: number) => (a <= 0 ? 0 : b <= 0 ? Infinity : a / b);
  // `spare` is exact, the texts are rounded, so the measured value comes from it
  const most = () => over(limit - r.spare!, limit);
  const least = () => (limit <= 0 ? undefined : over(limit, limit + r.spare!));
  switch (r.type) {
    // a distance to keep: more is better
    case 'ground': case 'objects': case 'crossing': case 'row': return least();
    // a smallest angle is given as "5° or more"
    case 'angle': return / or more$/.test(r.allowed!) ? least() : limit > 0 ? most() : undefined;
    // the limit is a length of uplift, a weight span below 0; the spare is the weight span and that together
    case 'uplift': return limit > 0 ? most() : undefined;
    // the record names the item with the least metres to spare; another can use a larger share of its own limit
    case 'limits': return r.used ?? most();
    default: return undefined;
  }
}
const SHARE_CLASS: Sorted['classes'] = [
  { name: 'Over 100 %', color: RED, mark: 'X' }, { name: '80 to 100 %', color: YELLOW, mark: 'H' }, { name: 'Not known', color: GREY, mark: 'N' }, { name: 'Up to 80 %', color: SKY, mark: '' },
];
/** The largest share. "Up to 80 %" only where every limit is known: one that is not can be used more. */
function byShare({ checks }: ColourInput): Sorted {
  const worst = new Map<string, number>();
  for (const r of checks) {
    const u = shareUsed(r);
    if (u === undefined) continue;
    const n = u === null ? 2 : u > 1 + 1e-9 ? 0 : u > 0.8 + 1e-9 ? 1 : 3;
    for (const key of objectsOf(r)) worst.set(key, Math.min(n, worst.get(key) ?? Infinity));
  }
  return { classes: SHARE_CLASS, of: (key) => worst.get(key) ?? 2 };
}

// ------------------------------------------------------------------ by what the line is

const letter = (i: number): string => (i < 26 ? '' : letter(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

/** Sections that follow each other differ; the colours come back after a few, the names in the legend do not. */
const SECTION = [SKY, ORANGE, GREEN, PURPLE, YELLOW];
function bySection({ structures, spans }: ColourInput): Sorted {
  const classes: Sorted['classes'] = [{ name: 'Between two sections, or at the end of one', color: WHITE, mark: '|' }, { name: 'Not on a line', color: GREY, mark: '?' }];
  const at = new Map<string, number>();
  // counted on over all lines, so that two lines that cross do not start alike
  let k = 0;
  for (const l of traceLines(structures, spans)) {
    // as much of a profile as the sections are read from
    const line = {
      stations: l.route.map((id) => ({ tag: structureTag(structures[id]), strain: wiresEnd(structures[id]) })),
      spans: l.spans.map((id, i) => ({ id, voltage: spans[id].voltage, length: gridLine(structures[l.route[i]], structures[l.route[i + 1]]).length })),
    } as unknown as Profile;
    const place = new Map(l.spans.map((id, i) => [id, i]));
    const found = [...new Set(line.spans.map((s) => s.voltage))].flatMap((v) => lineSections(line, v)).sort((a, b) => place.get(a.spans[0])! - place.get(b.spans[0])!);
    found.forEach((s) => {
      const n = classes.push({ name: `${s.from} to ${s.to}`, color: SECTION[k % SECTION.length], mark: letter(k % SECTION.length) }) - 1;
      k++;
      s.spans.forEach((id, i) => {
        at.set(`c:${id}`, n);
        if (i) at.set(`s:${l.route[place.get(id)!]}`, n);
      });
    });
    // a section runs from strain structure to strain structure: those belong to none
    for (const id of l.route) if (!at.has(`s:${id}`)) at.set(`s:${id}`, 0);
  }
  return { classes, of: (key) => at.get(key) ?? 1 };
}

const TYPE = [SKY, ORANGE, GREEN, PURPLE, YELLOW, RED, BLUE];
function byType({ structures }: ColourInput): Sorted {
  const count = new Map<string, number>();
  for (const s of Object.values(structures)) { const code = s.typeCode?.trim(); if (code) count.set(code, (count.get(code) ?? 0) + 1); }
  // by name, so that a colour does not change with every tower that is added
  const codes = [...count.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const at = new Map(codes.map((c, i) => [c, i]));
  return {
    classes: [...codes.map((name, i) => ({ name, color: TYPE[i % TYPE.length], mark: letter(i) })), { name: 'No type code', color: GREY, mark: '?' }],
    of: (key) => at.get(structures[key.slice(2)]?.typeCode?.trim() ?? '') ?? codes.length,
  };
}

// ------------------------------------------------------------------ all of them

const SORT: Record<Exclude<ColourBy, 'off'>, (p: ColourInput) => Sorted> = { status: byStatus, share: byShare, section: bySection, type: byType };
/** `hidden` = left out of the map, so also of the counts. */
export function resultColours(by: Exclude<ColourBy, 'off'>, p: ColourInput, hidden: (kind: 's' | 'c', id: string) => boolean = () => false): ResultColours {
  const { classes, of } = SORT[by](p);
  const out: ResultColours = { classes: classes.map((c) => ({ ...c, structures: 0, spans: 0 })), structures: new Map(), spans: new Map() };
  for (const id of Object.keys(p.structures)) {
    if (hidden('s', id)) continue;
    const n = of(`s:${id}`);
    out.structures.set(id, n);
    out.classes[n].structures++;
  }
  // a span has no tower type
  if (by !== 'type') {
    for (const { id, a, b } of Object.values(p.spans)) {
      if (hidden('c', id) || !p.structures[a] || !p.structures[b]) continue;
      const n = of(`c:${id}`);
      out.spans.set(id, n);
      out.classes[n].spans++;
    }
  }
  return out;
}
