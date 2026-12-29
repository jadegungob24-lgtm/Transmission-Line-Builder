import { canExtend, DEF_BY_ID, defSupports, insulatorRange, STRUCTURE_DEFS, structureHeight } from '../../catalog/structures';
import { VOLTAGES } from '../../catalog/voltages';
import { conductorName } from '../../core/criteria';
import { CrsId, gridLine, projectSt } from '../../core/crs';
import { MAX_BODY, MAX_LEG, readLength } from '../../core/extensions';
import { DUTY_LABEL, hotKnown, type LineDesign, type TowerType } from '../../core/lineDesign';
import { roadId, roadsByStructure } from '../../core/roads';
import { MAX_NAME, structureTag, useStore } from '../../core/store';
import { detailsDraft, isNote, listPatch, MAX_HW, readDetails, readExtensionText, readInsulator, setHw, typePatch, unusedExtension } from '../../core/structureEdits';
import { HW_COLUMNS } from '../../core/structureList';
import { QTY_COLUMNS } from '../../core/takeoff';
import { hasElev, surveyedElev } from '../../core/terrain';
import type { Road, Span, Structure } from '../../core/types';
import { angleRemark, lineAngle, SpansAt, spansAt } from '../../network/connectivity';
import { negativeSpan, overWeight, towerKey, towerMatches, towerTypeOf, WeightCase } from '../../network/loadSpans';
import { chainage } from '../../network/profile';
import { angleText, OnLine, ScheduleData } from '../../network/scheduleData';
import { readNum } from '../readNum';

// The columns of the tower schedule: where each value comes from, and what may be typed in it.
// A column is either typed (kept in the project) or calculated from it, never both, except
// hardware counts, which the quantity rules fill in until a number is typed.

/** The spans at each structure, found once for a table: looking through all of them for every row is slow. */
const nears = new WeakMap<Shared, SpansAt>();
function near(r: Row) {
  let at = nears.get(r.all);
  if (!at) nears.set(r.all, (at = spansAt(r.all.spans)));
  return at.get(r.id) ?? [];
}

/** One structure, with what is needed to fill its row. Slow values are only worked out when a column asks. */
export class Row {
  private crsAt?: ReturnType<typeof projectSt>;
  private ang?: { v: number | null };
  constructor(readonly st: Structure, readonly on: OnLine | null, readonly lineName: string, /** On more than one line, and none chosen. */ readonly several: boolean, readonly all: Shared) {}
  get id() { return this.st.id; }
  get def() { return DEF_BY_ID[this.st.defId]; }
  get isLine() { return this.def.role === 'line'; }
  get place() { return (this.crsAt ??= projectSt(this.st, this.all.crs)); }
  /** Change of direction (°), without its side. */
  get angle() { return this.on?.load.angle != null ? Math.abs(this.on.load.angle) : this.on || this.several ? null : (this.ang ??= { v: lineAngle(this.st, this.all.structures, this.all.spans, near(this)) }).v; }
  get remark() { return towerTypeOf(this.st.typeCode, this.all.design.towers, this.st) ? null : angleRemark(this.st, lineAngle(this.st, this.all.structures, this.all.spans, near(this))); }
}
export interface Shared {
  structures: Record<string, Structure>;
  spans: Record<string, Span>;
  design: LineDesign;
  crs: CrsId;
  roads: ReturnType<typeof roadsByStructure>;
}

export type Value = string | number | null;
/** What a typed text changes: fields of the structure, a new place, or nothing because it is wrong. */
export type Read = { patch: Partial<Structure> } | { move: { e?: number; n?: number } } | { error: string };
export interface Col {
  id: string;
  group: string;
  label: string;
  /** What it is and where it comes from. */
  title: string;
  width: number;
  num?: boolean;
  value: (r: Row) => Value;
  /** As shown; the value itself if left out. */
  text?: (r: Row) => string;
  /** Why it is shown in red. */
  bad?: (r: Row) => string | null | undefined;
  /** Why the number does not stand for what the heading says. */
  doubt?: (r: Row) => string | undefined;
  /** Why it is empty. */
  blank?: (r: Row) => string | undefined;
  edit?: {
    /** The text to start from: only what was typed before. */
    from: (r: Row) => string;
    read: (st: Structure, text: string) => Read;
    /** Why this one cannot be typed. */
    off?: (r: Row) => string | undefined;
    options?: (r: Row) => { value: string; label: string }[];
    /** Shown while nothing is typed: the value comes from elsewhere. */
    auto?: (r: Row) => boolean;
  };
}

const fixed = (d: number) => {
  const f = new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  return (v: Value) => (typeof v === 'number' ? f.format(v) : v ?? '');
};
const show = (d: number, value: Col['value']): Pick<Col, 'value' | 'text' | 'num'> => { const f = fixed(d); return { value, text: (r) => f(value(r)), num: true }; };
const round = (v: number | null | undefined, d: number) => (v == null ? null : +v.toFixed(d));
/** Rounded once, for the screen only; sorting and filters go by the value itself, without the noise of its last digits. */
const measured = (d: number, value: (r: Row) => number | null | undefined): Pick<Col, 'value' | 'text' | 'num'> => ({ ...show(d, (r) => value(r) ?? null), value: (r) => round(value(r), 6) });
const calc = 'Calculated.';
const typed = 'Typed.';

const lineOnly = (r: Row) => (r.several ? 'It is on more than one line. Choose a line above the table to see its values there' : !r.on ? 'It is not on a line' : undefined);
const needsGround = (r: Row) => lineOnly(r) ?? (!r.on!.level ? 'Needs the ground elevations here and at the structures beside it' : undefined);

const detail = (key: 'typeCode' | 'heightM' | 'elev') => ({
  from: (r: Row) => detailsDraft(r.st)[key],
  read: (st: Structure, text: string): Read => {
    const { patch, errors } = readDetails(st, { ...detailsDraft(st), [key]: text });
    // the wire heights may be what no longer fits, so any error counts
    const why = errors[key] ?? Object.values(errors)[0] ?? (key === 'typeCode' && text.trim().length > MAX_NAME ? `Use up to ${MAX_NAME} characters` : undefined);
    return why ? { error: why } : { patch };
  },
});
const word = (key: 'soil' | 'remarks', max: number) => ({
  from: (r: Row) => r.st.list?.[key] ?? '',
  read: (st: Structure, text: string): Read => (text.trim().length > max ? { error: `Use up to ${max} characters` } : { patch: listPatch(st, { [key]: text.trim() || undefined }) }),
});
/** A body or leg extension: a text for the Structure List whose length raises the tower. */
const extension = (which: 'body' | 0 | 1 | 2 | 3): Pick<Col, 'value' | 'doubt' | 'edit'> => {
  const text = (r: Row) => (which === 'body' ? r.st.list?.body : r.st.list?.legs?.[which]) ?? '';
  return {
    value: (r) => text(r) || null,
    doubt: (r) => {
      // elsewhere it is a plain note
      if (!text(r) || !canExtend(r.st.defId)) return undefined;
      if (isNote(r.st, which)) return 'Not a length, so it does not change the height';
      if (r.st.ext || !readLength(text(r), which === 'body' ? MAX_BODY : MAX_LEG)) return undefined;
      return unusedExtension(r.st) ? 'Only a note so far, so it does not change the height. Properties has a button to use it'
        : 'It does not change the height while another extension of this tower is not a length';
    },
    edit: { from: text, read: (st, typed) => { const { patch, error } = readExtensionText(st, which, typed); return patch ? { patch } : { error: error! }; } },
  };
};

const choices = (st: Structure, towers: TowerType[]) => {
  const fits = towerMatches(st.typeCode, towers, st);
  if (fits.length < 2) return [];
  const some = (k: 'project' | 'duty') => fits.some((t) => t[k]);
  return fits.map((t) => ({
    value: towerKey(t),
    label: [t.project ?? (some('project') ? 'No project' : ''), t.kv ? VOLTAGES[t.kv].label : '', t.duty ? DUTY_LABEL[t.duty] : some('duty') ? 'Any duty' : ''].filter(Boolean).join(' · '),
  }));
};
/** The entries of the tower type table to choose from, where the type code fits several; else none. */
export const towerChoices = (r: Row) => choices(r.st, r.all.design.towers);
const CHOOSE = 'Choose…';
const chosen = (r: Row) => towerChoices(r).find((o) => o.value === r.st.towerId);
const place = (axis: 'e' | 'n') => ({
  from: (r: Row) => (axis === 'e' ? r.place.easting : r.place.northing).toFixed(3),
  read: (_: Structure, text: string): Read => {
    const v = readNum(text, -1e8, 1e8);
    if (v == null) return { error: `Enter ${axis === 'e' ? 'an easting' : 'a northing'} in metres` };
    return { move: { [axis]: v } };
  },
});

const weight = (when: WeightCase, wire: 'cond' | 'gw', label: string, title: string): Col => {
  const v = (r: Row) => r.on?.load[when][wire] ?? null;
  return {
    id: `w-${when}-${wire}`, group: 'Spans', label, width: 104, title: `${calc} ${title}`, ...show(2, (r) => round(v(r), 2)),
    bad: (r) => {
      const type = towerTypeOf(r.st.typeCode, r.all.design.towers, r.st);
      if (negativeSpan(v(r))) return 'Below zero: the wires pull upwards here';
      return overWeight(v(r), when, wire, type, r.all.design.weightAt) ? `Over the ${wire === 'gw' ? type?.weightGw : type?.weight} m limit of ${type?.code}` : null;
    },
    doubt: (r) => (when === 'hot' && v(r) != null && near(r).some((s) => !hotKnown(s.span, wire, r.all.design)) ? 'At everyday sag: a span beside it has no usable hot value' : undefined),
    blank: (r) => needsGround(r) ?? (v(r) == null ? 'No wire constants are entered for this condition' : undefined),
  };
};

const hardware: Col[] = [
  ...QTY_COLUMNS.map((c) => ({ ...c, group: c.group })),
  // the Structure List counts a few more
  ...HW_COLUMNS.filter((c) => !QTY_COLUMNS.some((q) => q.key === c.key)).map((c) => ({ ...c, group: undefined, auto: false })),
].map((c): Col => {
  // the counts of a span are left out where it belongs to another line, or is gone
  const own = (r: Row) => (c.span && !(r.on ? r.on.owns : r.several) ? undefined : r.st.list?.hw?.[c.key]);
  const auto = (r: Row) => (r.on?.take ? r.on.take.qty[c.key] ?? null : c.key === 'tension' ? r.on?.tension ?? null : null);
  return {
    id: `hw-${c.key}`, group: 'Hardware', label: c.label, width: 116, num: true,
    title: `${c.span ? 'For the span after the structure. ' : ''}Typed, or worked out by the quantity rules while empty (shown in grey).`,
    value: (r) => own(r) ?? auto(r),
    text: (r) => String(own(r) ?? auto(r) ?? ''),
    bad: (r) => (c.key === 'jumperSpacer' && r.on?.take?.spacerNoJumper ? 'Counted at a structure with no jumper strings' : null),
    edit: {
      from: (r) => String(own(r) ?? ''),
      auto: (r) => own(r) == null,
      off: (r) => (c.span && !r.several && (!r.on || r.on.ahead == null) ? 'There is no span after it'
        : c.span && r.on && !r.on.owns ? 'The counts typed here are for its span on another line' : undefined),
      read: (st, text) => {
        const n = readNum(text, 0, MAX_HW);
        if (n === null || (n !== undefined && !Number.isInteger(n))) return { error: `Enter a whole number from 0 to ${MAX_HW}` };
        return { patch: setHw(st, { [c.key]: n }) };
      },
    },
  };
});

export const COLS: Col[] = [
  {
    id: 'name', group: 'Structure', label: 'No.', width: 104, title: `${typed} Name or number. Empty = the automatic number`,
    value: (r) => structureTag(r.st),
    edit: {
      from: (r) => r.st.name ?? '', auto: (r) => !r.st.name,
      read: (_, text) => (text.trim().length > MAX_NAME ? { error: `Use up to ${MAX_NAME} characters` } : { patch: { name: text.trim() || undefined } }),
    },
  },
  {
    id: 'type', group: 'Structure', label: 'Structure', width: 150, title: `${typed} The structure drawn on the map`, value: (r) => r.def.short,
    edit: {
      from: (r) => r.st.defId,
      off: (r) => (r.isLine ? undefined : 'Stations keep their type'),
      options: (r) => STRUCTURE_DEFS.filter((d) => d.role === 'line' && defSupports(d, r.st.voltage)).map((d) => ({ value: d.id, label: d.short })),
      read: (st, text) => {
        const q = text.trim().toLowerCase();
        const def = STRUCTURE_DEFS.find((d) => d.role === 'line' && [d.id, d.short, d.name].some((n) => n.toLowerCase() === q));
        if (!def) return { error: `"${text}" is not one of the structures in the app` };
        const patch = typePatch(st, def.id);
        return patch ? { patch } : { error: `${def.short} is not available for ${VOLTAGES[st.voltage].label}` };
      },
    },
  },
  {
    id: 'typeCode', group: 'Structure', label: 'Tower type', width: 92, title: `${typed} Type code on the drawings. While empty, the type for the line angle is shown in grey`,
    value: (r) => r.st.typeCode ?? r.on?.take?.byAngle ?? null,
    bad: (r) => {
      const t = r.on?.take;
      if (!t) return null;
      if (t.aboveMax != null) return `The line angle is above the ${t.aboveMax}° limit of ${t.type}`;
      return t.typeNote === 'differs' ? `The line angle gives ${t.byAngle}` : t.typeNote === 'unknown' ? 'Not in the tower types, so it is not counted' : null;
    },
    edit: { ...detail('typeCode'), auto: (r) => !r.st.typeCode },
  },
  { id: 'line', group: 'Structure', label: 'Line', width: 150, title: 'The line it is on', value: (r) => r.lineName || null, blank: lineOnly },
  { id: 'station', group: 'Alignment', label: 'Station', width: 92, title: `${calc} Distance from the start of the line`, value: (r) => round(r.on?.station, 3), text: (r) => (r.on ? chainage(+r.on.station.toFixed(2), 2) : ''), num: true, blank: lineOnly },
  { id: 'easting', group: 'Position', label: 'Easting (m)', width: 104, title: `${typed} Moves the structure`, ...show(3, (r) => r.place.easting), edit: place('e') },
  { id: 'northing', group: 'Position', label: 'Northing (m)', width: 112, title: `${typed} Moves the structure`, ...show(3, (r) => r.place.northing), edit: place('n') },
  {
    id: 'elev', group: 'Position', label: 'Ground elev. (m)', width: 100, title: 'Surveyed elevation if typed, else read from the terrain (shown in grey)',
    ...show(2, (r) => (hasElev(r.st) ? round(surveyedElev(r.st) ?? r.st.elev, 2) : null)),
    blank: (r) => (hasElev(r.st) ? undefined : 'The ground elevation is not read yet'),
    edit: { ...detail('elev'), auto: (r) => surveyedElev(r.st) == null },
  },
  {
    id: 'height', group: 'Structure', label: 'Height (m)', width: 84, title: 'Total height above ground, extensions included. While empty, the standard height is shown in grey', ...show(1, (r) => structureHeight(r.st)),
    edit: { ...detail('heightM'), auto: (r) => r.st.heightM == null, off: (r) => (r.isLine ? undefined : 'Stations keep their height') },
  },
  { id: 'angle', group: 'Alignment', label: 'Line angle (°)', width: 92, title: `${calc} Change of direction of the line`, ...measured(2, (r) => r.angle), bad: (r) => r.remark, blank: (r) => (r.angle == null ? lineOnly(r) ?? 'The line ends here' : undefined) },
  { id: 'back', group: 'Spans', label: 'Back span (m)', width: 92, title: `${calc} Horizontal distance to the structure before it`, ...measured(2, (r) => r.on?.back), blank: (r) => lineOnly(r) ?? 'The line starts here' },
  { id: 'ahead', group: 'Spans', label: 'Ahead span (m)', width: 98, title: `${calc} Horizontal distance to the next structure`, ...measured(2, (r) => r.on?.ahead), blank: (r) => lineOnly(r) ?? 'The line ends here' },
  {
    id: 'wind', group: 'Spans', label: 'Wind span (m)', width: 92, title: `${calc} Half of the spans on both sides`, ...measured(2, (r) => r.on?.load.wind), blank: lineOnly,
    bad: (r) => r.on?.issues.find((t) => t.startsWith('Wind span')),
  },
  weight('hot', 'cond', 'Weight span, hot (m)', 'Conductor, lowest phase, at its most sag'),
  weight('cold', 'cond', 'Weight span, cold (m)', 'Conductor, lowest phase, cold and tight'),
  weight('windy', 'cond', 'Weight span, wind (m)', 'Conductor, lowest phase, with wind'),
  weight('hot', 'gw', 'OPGW weight, hot (m)', 'Highest OPGW, at its most sag'),
  weight('cold', 'gw', 'OPGW weight, cold (m)', 'Highest OPGW, cold and tight'),
  {
    id: 'ins', group: 'Structure', label: 'Insulator (m)', width: 88, title: 'Length of the insulator string. While empty, the standard length is shown in grey',
    ...show(2, (r) => r.st.insLen ?? insulatorRange(r.st.defId, r.st.voltage)?.std ?? null),
    edit: {
      from: (r) => (r.st.insLen == null ? '' : String(r.st.insLen)), auto: (r) => r.st.insLen == null,
      off: (r) => (insulatorRange(r.st.defId, r.st.voltage) ? undefined : 'This structure has no insulator strings'),
      read: (st, text) => { const { patch, error } = readInsulator(st, text); return error ? { error } : { patch: patch! }; },
    },
  },
  { id: 'voltage', group: 'Structure', label: 'Voltage', width: 78, title: 'Voltage class', value: (r) => (r.def.voltages === 'any' ? null : VOLTAGES[r.st.voltage].label) },
  { id: 'zone', group: 'Position', label: 'Zone', width: 70, title: 'Zone of the easting and northing', value: (r) => r.place.zone, bad: (r) => (r.place.outside ? `Outside the valid area of ${r.place.label}` : null) },
  { id: 'heading', group: 'Alignment', label: 'Heading (°)', width: 82, title: 'Direction it faces, clockwise from north', ...show(0, (r) => r.st.rotation) },
  {
    id: 'links', group: 'Structure', label: 'Connected to', width: 200, title: `${calc} The structures it is strung to, with the span lengths`,
    value: (r) => near(r).map((n) => r.all.structures[n.other]).filter(Boolean).sort((a, b) => (a.no ?? 0) - (b.no ?? 0))
      .map((o) => `${structureTag(o)} (${gridLine(r.st, o).length.toFixed(0)} m)`).join(', ') || null,
  },
  { id: 'roads', group: 'Structure', label: 'Access roads', width: 104, title: 'Access roads that reach it', value: (r) => (r.all.roads[r.st.id] ?? []).map((q: Road) => roadId(q)).join(', ') || null },
  {
    id: 'checks', group: 'Structure', label: 'Checks', width: 240, title: `${calc} Where it goes past the limits of its tower type`,
    value: (r) => [r.remark, ...(r.on?.issues ?? [])].filter(Boolean).join(' · ') || null, bad: (r) => [r.remark, ...(r.on?.issues ?? [])].filter(Boolean).join('\n') || null,
  },
  { id: 'remarks', group: 'Structure', label: 'Remarks', width: 180, title: `${typed} Your own notes, also in the Structure List`, value: (r) => r.st.list?.remarks ?? null, edit: word('remarks', 200) },

  // off at first
  { id: 'dms', group: 'Alignment', label: 'Deviation angle', width: 108, title: `${calc} The line angle in degrees, minutes and seconds`, num: true, value: (r) => round(r.angle, 6), text: (r) => (r.angle == null ? '' : angleText(r.angle)), blank: (r) => (r.angle == null ? lineOnly(r) ?? 'The line ends here' : undefined) },
  { id: 'byAngle', group: 'Alignment', label: 'Type for the angle', width: 104, title: `${calc} The tower type the quantity rules choose for the line angle`, value: (r) => r.on?.take?.byAngle ?? null, blank: (r) => lineOnly(r) ?? (r.all.design.takeoff ? undefined : 'Set the quantity rules first, in Quantities') },
  { id: 'lat', group: 'Position', label: 'Latitude', width: 92, title: `${calc} WGS84, degrees`, ...show(6, (r) => r.st.lat) },
  { id: 'lng', group: 'Position', label: 'Longitude', width: 96, title: `${calc} WGS84, degrees`, ...show(6, (r) => r.st.lng) },
  {
    id: 'limits', group: 'Structure', label: 'Limits from', width: 180, title: 'Which entry of the tower types counts, where the type code fits several',
    value: (r) => chosen(r)?.label ?? null,
    blank: (r) => (towerChoices(r).length ? 'The type code fits several tower types. Choose one, or its limits are not checked' : undefined),
    edit: {
      from: (r) => chosen(r)?.value ?? '',
      off: (r) => (towerChoices(r).length ? undefined : 'Nothing to choose: the type code does not fit several tower types'),
      options: (r) => [{ value: '', label: CHOOSE }, ...towerChoices(r)],
      read: (st, text) => {
        const q = text.trim().toLowerCase();
        if (!q || q === CHOOSE.toLowerCase()) return { patch: { towerId: undefined } };
        const o = choices(st, useStore.getState().design.towers).find((c) => c.value.toLowerCase() === q || c.label.toLowerCase() === q);
        return o ? { patch: { towerId: o.value } } : { error: `"${text.trim()}" is not one of the tower types to choose from` };
      },
    },
  },
  { id: 'body', group: 'Structure', label: 'Body extension', width: 104, title: `${typed} Raises a lattice tower and its wires by this length, such as 4.5. Other text is only a note`, ...extension('body') },
  ...[0, 1, 2, 3].map((i): Col => ({ id: `leg${i}`, group: 'Structure', label: `Leg ${'ABCD'[i]}`, width: 62, title: `${typed} Leg extension in metres. The shortest of the four legs raises a lattice tower and its wires`, ...extension(i as 0 | 1 | 2 | 3) })),
  { id: 'soil', group: 'Structure', label: 'Soil class', width: 82, title: typed, value: (r) => r.st.list?.soil ?? null, edit: word('soil', 20) },
  { id: 'conductor', group: 'Wires', label: 'Conductor', width: 170, title: 'The conductor chosen for its voltage in the wire library, or else the usual one of the class', value: (r) => (r.def.voltages === 'any' ? null : conductorName(r.all.design, r.st.voltage)) },
  ...hardware,
];
export const COL_BY_ID: Record<string, Col> = Object.fromEntries(COLS.map((c) => [c.id, c]));
export const GROUPS = [...new Set(COLS.map((c) => c.group))];

const STANDARD = COLS.slice(0, COLS.findIndex((c) => c.id === 'dms')).map((c) => c.id);
/** Ready-made sets of columns. */
export const SETS: { id: string; label: string; title: string; cols: string[] }[] = [
  { id: 'standard', label: 'Standard', title: 'What the schedule opens with', cols: STANDARD },
  {
    id: 'takeoff', label: 'Schedule and take-off', title: 'Station, spans, angle, type, coordinates and hardware counts, in the order of a tower schedule sheet',
    cols: ['name', 'station', 'ahead', 'wind', 'angle', 'dms', 'typeCode', 'height', 'easting', 'northing', 'elev', ...QTY_COLUMNS.map((c) => `hw-${c.key}`), 'remarks'],
  },
  {
    id: 'list', label: 'Structure list', title: 'What the Structure list says beside the drawing: extensions, soil class, hardware counts and remarks',
    cols: ['name', 'line', 'station', 'typeCode', 'body', 'leg0', 'leg1', 'leg2', 'leg3', 'soil', ...QTY_COLUMNS.map((c) => `hw-${c.key}`), 'remarks'],
  },
  { id: 'spans', label: 'Spans and limits', title: 'Wind and weight spans beside the checks', cols: ['name', 'typeCode', 'station', 'angle', 'back', 'ahead', 'wind', 'w-hot-cond', 'w-cold-cond', 'w-windy-cond', 'w-hot-gw', 'w-cold-gw', 'checks'] },
  { id: 'place', label: 'Coordinates', title: 'Position in every form', cols: ['name', 'line', 'station', 'easting', 'northing', 'zone', 'elev', 'lat', 'lng'] },
];

/** The rows: all structures by number, or one line in its own order. */
export function buildRows(structures: Record<string, Structure>, all: Shared, data: ScheduleData, line: number | null, nameOf: (k: number) => string): Row[] {
  if (line != null && data.lines[line]) {
    const route = [...new Set(data.lines[line].route)];
    return route.map((id) => new Row(structures[id], data.on.get(id)?.get(line) ?? null, nameOf(line), false, all));
  }
  return Object.values(structures).sort((a, b) => (a.no ?? 0) - (b.no ?? 0)).map((st) => {
    const on = data.on.get(st.id);
    const only = on?.size === 1 ? [...on][0] : null;
    return new Row(st, only?.[1] ?? null, on ? [...on.keys()].map(nameOf).join(', ') : '', !!on && on.size > 1, all);
  });
}

export const cellText = (c: Col, r: Row): string => (c.text ? c.text(r) : String(c.value(r) ?? ''));
/** For copying: numbers without thousands separators, so a spreadsheet takes them as numbers. */
export const copyText = (c: Col, r: Row): string => {
  const t = cellText(c, r);
  return c.num && typeof c.value(r) === 'number' && /^[-\d,.]+$/.test(t) ? t.replace(/,/g, '') : t.replace(/[\t\r\n]+/g, ' ');
};

// ------------------------------------------------------------------ sort and filter

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export function compare(a: Value, b: Value): number {
  if (a == null || b == null) return a == null ? (b == null ? 0 : 1) : -1; // empty ones last
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return order.compare(String(a), String(b));
}

export const FILTER_HELP = 'Text to find. For numbers also >300, <=5, 200-400. "blank" or "filled" for empty or not';
/** A filter as typed, or null when it cannot be read yet. */
export function readFilter(c: Col, text: string): ((r: Row) => boolean) | null {
  const q = text.trim().toLowerCase();
  if (!q) return null;
  if (q === 'blank') return (r) => cellText(c, r) === '';
  if (q === 'filled') return (r) => cellText(c, r) !== '';
  if (c.num) {
    const n = '(-?[\\d,]*\\.?\\d+)';
    const num = (s: string) => Number(s.replace(/,/g, ''));
    const val = (r: Row) => { const v = c.value(r); return typeof v === 'number' ? v : null; };
    const range = new RegExp(`^${n}\\s*(?:-|to|\\.\\.)\\s*${n}$`).exec(q);
    if (range) return (r) => { const v = val(r); return v != null && v >= num(range[1]) && v <= num(range[2]); };
    const rel = new RegExp(`^(>=|<=|>|<|=)\\s*${n}$`).exec(q);
    if (rel) {
      const x = num(rel[2]);
      const test = { '>': (v: number) => v > x, '<': (v: number) => v < x, '>=': (v: number) => v >= x, '<=': (v: number) => v <= x, '=': (v: number) => Math.abs(v - x) < 1e-6 }[rel[1]]!;
      return (r) => { const v = val(r); return v != null && test(v); };
    }
    if (/^[<>=]/.test(q)) return null;
  }
  return (r) => cellText(c, r).toLowerCase().includes(q) || copyText(c, r).toLowerCase().includes(q);
}
