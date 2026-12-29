import { DEF_BY_ID } from '../catalog/structures';
import { VoltageId, VOLTAGES } from '../catalog/voltages';
import { layoutSpan } from '../conductors/spanWires';
import { towerMatches, towerTypeOf } from '../network/loadSpans';
import { Coverage, pctText } from '../network/surveyed';
import { basisState, chosenWire, CriterionId } from './criteria';
import { coldKnown, hotKnown, LineDesign } from './lineDesign';
import type { SheetInfo } from './sheetInfo';
import { hasElev } from './terrain';
import type { Span, Structure } from './types';

// The steps of a design with what is still open in each, worked out from the project. It is a list to
// find the way by: nothing waits for it, and "Done" says only that nothing is open in that step,
// never that the design is right.

export type StepState = 'done' | 'started' | 'open' | 'unknown';
export const STEP_STATE: Record<StepState, string> = { done: 'Done', started: 'Started', open: 'Open', unknown: 'Not known' };
export type StepId = 'record' | 'criteria' | 'survey' | 'route' | 'wires' | 'towers' | 'checks' | 'sheets' | 'issue';
export const STEP_NAME: Record<StepId, string> = {
  record: 'Project information', criteria: 'Design criteria confirmed', survey: 'Survey', route: 'Route and structures', wires: 'Wires', towers: 'Tower types',
  checks: 'Checks', sheets: 'Plan and profile sheets', issue: 'Revisions and reports',
};
/** `text` = exactly why it is in this state. */
export interface StepFact { state: StepState; text: string }
export interface DesignStep extends StepFact { id: StepId }

export interface StepInput {
  sheet: SheetInfo;
  design: LineDesign;
  structures: Record<string, Structure>;
  spans: Record<string, Span>;
  /** The groups of criteria the project uses (criteriaInUse). */
  criteria: CriterionId[];
  /** Open results of the checks (countOpen); null while they are being worked out. */
  checks: { fail: number; warn: number; none: number; pass: number; accepted: number } | null;
  /** How much of the ground under the lines is surveyed; null while it is being worked out. */
  coverage: Pick<Coverage, 'pct' | 'length'> | null;
  /** Kept outside of what is read here, so they are given when they are known. */
  sheets?: StepFact;
  issue?: StepFact;
}

const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-US')} ${k === 1 ? one : many}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const part = (done: number, all: number): StepState => (done >= all ? 'done' : done ? 'started' : 'open');
const none = (text: string): StepFact => ({ state: 'open', text });

/** What the project information can hold, apart from the addresses and the notes. */
const INFO: [string, (p: StepInput) => string | undefined][] = [
  ['line name', (p) => p.design.record?.line], ['stage', (p) => p.design.record?.stage], ['client', (p) => p.sheet.client], ['project title', (p) => p.sheet.projectTitle],
  ['location', (p) => p.sheet.location], ['drawing number', (p) => p.sheet.drawingNo], ['vertical datum', (p) => p.design.record?.levels],
  ['survey date', (p) => p.design.record?.surveyDate], ['survey by', (p) => p.design.record?.surveyBy],
];
function record(p: StepInput): StepFact {
  const open = INFO.filter(([, get]) => !get(p)?.trim()).map(([name]) => name);
  const had = INFO.length - open.length;
  return { state: part(had, INFO.length), text: `${had} of ${INFO.length} entered${open.length ? `. Missing: ${open.slice(0, 3).join(', ')}${open.length > 3 ? ` and ${open.length - 3} more` : ''}` : ''}` };
}

function criteria({ design, criteria: ids }: StepInput): StepFact {
  const states = ids.map((id) => basisState(design, id));
  const ok = states.filter((s) => s === 'confirmed').length;
  const changed = states.filter((s) => s === 'changed').length;
  return { state: ids.length ? (changed && !ok ? 'started' : part(ok, ids.length)) : 'open', text: `${ok} of ${ids.length} criteria confirmed${changed ? `, ${changed} changed since` : ''}` };
}

function survey({ structures, coverage }: StepInput, real: Span[]): StepFact {
  if (!real.length) return none('No spans yet to survey the ground under');
  if (!coverage) return { state: 'unknown', text: 'Working out how much of the ground is surveyed' };
  const flat = Object.values(structures).filter((s) => !hasElev(s)).length;
  const full = coverage.pct >= 100 - 1e-9;
  return {
    state: full && !flat ? 'done' : coverage.pct > 0 ? 'started' : 'open',
    text: `${coverage.pct > 0 ? `Ground ${pctText(coverage).replace('%', ' %')} surveyed` : 'None of the ground under the lines is surveyed'}${flat ? `, ${n(flat, 'structure has', 'structures have')} no ground elevation` : ''}`,
  };
}

function route({ structures }: StepInput, real: Span[]): StepFact {
  const all = Object.keys(structures);
  if (!all.length) return none('No structures yet');
  const joined = new Set(real.flatMap((s) => [s.a, s.b]));
  const loose = all.filter((id) => !joined.has(id)).length;
  return { state: loose ? 'started' : 'done', text: `${n(all.length, 'structure')} and ${n(real.length, 'span')}${loose ? `, ${n(loose, 'structure')} without a span` : ''}` };
}

function wires({ design, structures }: StepInput, real: Span[]): StepFact {
  if (!real.length) return none('No spans yet');
  const volts = (Object.keys(VOLTAGES) as VoltageId[]).filter((v) => real.some((s) => s.voltage === v));
  const label = (l: VoltageId[]) => l.map((v) => VOLTAGES[v].label).join(', ');
  const gw = new Map(real.map((s) => [s.id, layoutSpan(s, structures[s.a], structures[s.b]).wires.some((w) => w.kind === 1)]));
  const bare = volts.filter((v) => !chosenWire(design, v, 'cond'));
  const noGw = volts.filter((v) => !chosenWire(design, v, 'gw') && real.some((s) => s.voltage === v && gw.get(s.id)));
  const chosen = volts.flatMap((v) => [chosenWire(design, v, 'cond'), chosenWire(design, v, 'gw')]).flatMap((w) => (w ? [w] : []));
  const unread = [...new Set(chosen.filter((w) => !w.checkedBy).map((w) => w.name))];
  const lacks = (known: typeof hotKnown) => real.filter((s) => !known(s, 'cond', design) || (gw.get(s.id) && !known(s, 'gw', design))).length;
  const [hot, cold] = [lacks(hotKnown), lacks(coldKnown)];
  const open = [
    bare.length && `no conductor chosen for ${label(bare)}`,
    noGw.length && `no OPGW chosen for ${label(noGw)}`,
    unread.length && `${unread.join(', ')} not compared with the data sheet`,
    hot && `no usable hot sag value on ${n(hot, 'span')}`,
    cold && `no usable cold sag value on ${n(cold, 'span')}`,
  ].filter((t): t is string => !!t);
  if (!open.length) return { state: 'done', text: `Wires chosen and compared with their data sheets, hot and cold sag values on ${n(real.length, 'span')}` };
  return { state: chosen.length || hot < real.length || cold < real.length ? 'started' : 'open', text: cap(open.join('; ')) };
}

function towers({ design, structures }: StepInput, real: Span[]): StepFact {
  if (!design.towers.length) return none('No tower types entered');
  const all = Object.values(structures).filter((s) => DEF_BY_ID[s.defId].role === 'line');
  const typed = all.filter((s) => towerTypeOf(s.typeCode, design.towers, s)).length;
  const several = all.filter((s) => !towerTypeOf(s.typeCode, design.towers, s) && towerMatches(s.typeCode, design.towers, s).length > 1).length;
  // the limits the checks can not do without
  const gw = real.some((s) => layoutSpan(s, structures[s.a], structures[s.b]).wires.some((w) => w.kind === 1));
  const bare = design.towers.filter((t) => t.wind == null || t.weight == null || t.angleMax == null || (gw && t.weightGw == null)).length;
  const types = n(design.towers.length, 'tower type');
  if (!all.length) return { state: 'started', text: `${types} entered, no structures to use them yet` };
  return {
    state: typed === all.length && !bare ? 'done' : 'started',
    text: `${typed} of ${n(all.length, 'structure')} ${typed === 1 ? 'has' : 'have'} a type from the table${several ? `. ${several} ${several === 1 ? 'fits' : 'fit'} several entries: choose one in Properties` : ''}${bare ? `. ${bare} of ${types} without a wind span, weight span${gw ? ' (conductor and OPGW)' : ''} or angle limit` : ''}`,
  };
}

function checks({ checks: c, structures }: StepInput): StepFact {
  if (!Object.keys(structures).length) return none('Nothing to check yet');
  if (!c) return { state: 'unknown', text: 'The checks are still running' };
  const say = (l: [number, string][]) => l.filter(([k]) => k).map(([k, t]) => `${k.toLocaleString('en-US')} ${t}`).join(', ');
  const [open, closed] = [say([[c.fail, 'Fail'], [c.warn, 'Warning'], [c.none, 'Not evaluated']]), say([[c.pass, 'Pass'], [c.accepted, 'Accepted']])];
  if (!open && !closed) return none('No results yet');
  return open ? { state: closed ? 'started' : 'open', text: `${open}${c.accepted ? `, ${c.accepted} Accepted` : ''}` } : { state: 'done', text: `Nothing open: ${closed}` };
}

export function designSteps(p: StepInput): DesignStep[] {
  const real = Object.values(p.spans).filter((s) => p.structures[s.a] && p.structures[s.b]);
  const all: Record<StepId, StepFact> = {
    record: record(p), criteria: criteria(p), survey: survey(p, real), route: route(p, real), wires: wires(p, real), towers: towers(p, real), checks: checks(p),
    sheets: p.sheets ?? none('Not followed here. Open them to see where they are'),
    issue: p.issue ?? none('Not followed here. Open them to see what was issued'),
  };
  return (Object.keys(STEP_NAME) as StepId[]).map((id) => ({ id, ...all[id] }));
}
