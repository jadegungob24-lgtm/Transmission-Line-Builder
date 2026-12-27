import { VOLTAGES } from '../catalog/voltages';
import { layoutSpan, wireHeightAt } from '../conductors/spanWires';
import type { CheckRecord } from '../network/checks';
import { alongSpan, CrossPoint, findCrossings } from '../network/crossings';
import { computeProfile } from '../network/profile';
import { LL, trueBearing, trueOffset } from './geo';
import { Condition, Crossing, crossingName } from './lineDesign';
import { Block, Cell, Col, crossedSpans, CrossingItem, entered, findingsOf, frame, Finding, NOT_ENTERED, num, ProfileSketch, quantity, Report, ReportInput, ReportOptions, scopeOf, Scope, statusText } from './reports';
import { structureTag } from './store';
import { stationsOf } from './structureList';
import type { Span } from './types';

// The crossing report: a page for each crossing, from the records of the design checks. Status, gap,
// minimum and condition are those of the record; the wires in the sketch are those of the profile.

/** Angle between two spans in plan, 0 to 90°. */
export function crossingAngle(a: [LL, LL], b: [LL, LL]): number {
  const d = Math.abs(trueBearing(...a) - trueBearing(...b)) % 180;
  return Math.min(d, 180 - d);
}

const CONDITIONS: Condition[] = ['hot', 'cold', 'everyday'];

function itemOf(f: Finding, p: ReportInput, s: Scope, stations: Map<string, number[]>): { item: CrossingItem; row: Cell[] } | null {
  const { structures, spans, crossings } = p;
  const { r } = f;
  const sp = r.sel && spans[r.sel.id];
  const place = r.place;
  if (!sp || !place || place.t == null) return null;
  const { t } = place;
  const pair = crossedSpans(r, spans);
  const manual: Crossing | undefined = pair ? undefined : crossings[r.key.slice('cross-'.length)];
  const other: Span | null = pair ? spans[pair[1]] : null;
  const line = s.idx.ofSpan.get(sp.id);
  const theirLine = other && s.idx.ofSpan.get(other.id);
  const [A, B] = [structures[sp.a], structures[sp.b]];
  // the profile and the station run the way the line does
  const i = line ? line.spans.indexOf(sp.id) : -1;
  const back = i >= 0 && line!.route[i] !== sp.a;
  const [P, Q] = back ? [B, A] : [A, B];
  const along = alongSpan({ t } as CrossPoint, sp, structures, P.id);
  if (line && !stations.has(line.key)) stations.set(line.key, stationsOf(line.route, structures));
  const station = i >= 0 ? stations.get(line!.key)![i] + along : null;

  // one line hot and the other cold is no single condition: its heights are read the way the check does
  const mixed = other && /^Our line (hot|cold)/.exec(r.governs ?? '');
  let z = place.z;
  let at: Condition | null = null;
  if (mixed) {
    at = mixed[1] as Condition;
    const c = findCrossings(structures, { [sp.id]: sp, [other.id]: other }, {}, at, at === 'hot' ? 'cold' : 'hot').find((q) => q.span === sp.id);
    const ours = c && (c.gw?.gap === c.gap ? c.gw : c.cond);
    z = c && ours ? [ours.z, c.z] : undefined;
  } else if (z) {
    // the condition that puts our wire where the record has it
    at = CONDITIONS.find((k) => layoutSpan(sp, A, B, k).wires.some((w) => Math.abs(A.elev + wireHeightAt(w, t) - z![0]) < 0.005)) ?? null;
  }

  const crossed = other ? VOLTAGES[other.voltage].label : manual ? (manual.comm ? 'Communication line' : `${manual.kv} kV`) : NOT_ENTERED;
  const label = other ? crossingName({ kv: VOLTAGES[other.voltage].kv }) : manual ? crossingName(manual) : 'Other line';
  const angle: Cell = other ? num(crossingAngle([A, B], [structures[other.a], structures[other.b]]), 1, '°') : NOT_ENTERED;
  const span = `${structureTag(P)} – ${structureTag(Q)}`;
  const owner = other ? `Line of this project: ${theirLine?.name ?? ''}` : entered(manual?.owner);
  const ours: Cell = z ? num(z[0], 2, ' m') : 'Not known';
  const theirs: Cell = z ? num(z[1], 2, ' m') : manual ? num(manual.z, 2, ' m') : 'Not known';
  const gap = quantity(r.actual, 'Not known');
  const min = quantity(r.allowed, r.actual ? NOT_ENTERED : 'Not worked out');
  const margin = quantity(r.margin, 'Not worked out');
  const governs = r.governs ?? 'Not worked out';
  const source = r.source ?? (r.allowed ? NOT_ENTERED : '–');
  const q = f.now ?? f.old;
  const accepted = q ? `${f.now ? '' : 'Before, and changed since. '}${q.by}, ${q.date}: ${q.reason}` : null;
  const how = other ? 'Another line of this project' : 'Entered by hand';

  return {
    row: [
      statusText(f), manual?.note ?? label, crossed, owner, line?.name ?? '–', span, station == null ? '–' : num(station, 2), angle, ours, theirs, gap, min, margin, source, governs, r.detail,
    ],
    item: {
      key: r.key, title: `${manual?.note ?? label} at ${span}`, tone: r.status === 'pass' ? undefined : r.status, steps: r.steps,
      facts: [
        ['Status', statusText(f)], ['Result', r.detail], ...(accepted ? [['Accepted by', accepted] as [string, Cell]] : []),
        ['Line crossed', crossed], ['Name or label', other ? theirLine?.name ?? NOT_ENTERED : entered(manual?.note)], ['Owner', owner], ['How it is known', how],
        ...(s.line && line && line !== s.line ? [['How to read this page', `The crossing is described from ${line.name}, called our line here. ${s.line.name} is the line crossed.`] as [string, Cell]] : []),
        ['Our line', line?.name ?? '–'], ['Our span', `${span}, ${VOLTAGES[sp.voltage].label}`], ['Distance along our line', station == null ? '–' : num(station, 2, ' m')], [`Distance from ${structureTag(P)}`, num(along, 2, ' m')],
        ['Crossing angle', angle], ['Our wire, above sea level', ours], ['Their wire, above sea level', theirs],
        ['Gap', gap], ['Smallest gap to keep', min], ['Source of the smallest gap', source], ['Margin', margin], ['Governed by', governs],
      ],
      profile: profileOf(),
      plan: {
        ours: { from: structureTag(A), to: structureTag(B), line: [[0, 0], trueOffset(A, B)] },
        theirs: other && { from: structureTag(structures[other.a]), to: structureTag(structures[other.b]), line: [trueOffset(A, structures[other.a]), trueOffset(A, structures[other.b])] },
        at: trueOffset(A, place), label,
      },
    },
  };

  function profileOf(): ProfileSketch | string {
    if (!z || !at) return 'The heights at this crossing are not known, so no profile is drawn.';
    const prof = computeProfile([P.id, Q.id], structures, { [sp!.id]: sp! }, p.ground, new Map(), { at })?.spans[0];
    if (!prof) return 'The profile of this span could not be worked out.';
    // the wires of one phase lie almost on each other: one of them is enough
    const seen = new Set<string>();
    const mid = Math.floor(prof.pts.length / 2);
    const wires = prof.wires.filter((w) => { const k = `${w.kind}|${Math.round(w.z[0])}|${Math.round(w.z[mid])}|${Math.round(w.z[w.z.length - 1])}`; return !seen.has(k) && !!seen.add(k); });
    return {
      from: structureTag(P), to: structureTag(Q), length: prof.length, at: mixed ? `our line ${at}, the other line ${at === 'hot' ? 'cold' : 'hot'}` : governs.split(',')[0].toLowerCase(),
      ground: prof.pts.map((q) => ({ x: q.x, z: q.known ? q.ground : null })),
      wires: wires.map((w) => ({ gw: w.kind === 1, pts: w.z.map((v, k) => ({ x: prof.pts[k].x, z: v })) })),
      cross: { x: along, ours: z[0], theirs: z[1], label },
    };
  }
}

const FULL: Col[] = [
  { label: 'Status', width: 20 }, { label: 'Crossing', width: 26 }, { label: 'Line crossed', width: 20 }, { label: 'Owner', width: 28 }, { label: 'Our line', width: 26 }, { label: 'Our span', width: 20 },
  { label: 'Distance along our line (m)', right: true, width: 14 }, { label: 'Crossing angle', right: true, width: 12 }, { label: 'Our wire, above sea level', right: true, width: 14 }, { label: 'Their wire, above sea level', right: true, width: 14 },
  { label: 'Gap', right: true, width: 12 }, { label: 'Smallest gap', right: true, width: 12 }, { label: 'Margin', right: true, width: 18 }, { label: 'Source of the smallest gap', width: 28 }, { label: 'Governed by', width: 34 }, { label: 'Result', width: 60 },
];
/** Columns of the list on the first page. */
const SHORT = [0, 1, 2, 5, 10, 11, 12];

export function crossingsReport(p: ReportInput, o: ReportOptions): Report {
  const s = scopeOf(p, o.line);
  const all = findingsOf(s.checks, p.design.accepted);
  const stations = new Map<string, number[]>();
  const found = all.filter((f) => f.r.type === 'crossing');
  const made = found.map((f) => ({ f, got: itemOf(f, p, s, stations) }));
  const items = made.flatMap(({ got }) => got ?? []);
  const lost = all.map((f) => f.r).filter((r: CheckRecord) => r.type === 'place' && r.key.startsWith('off-') && crossings(p, r));
  const rows = items.map(({ item, row }) => ({ tone: item.tone, cells: row }));
  const gone = made.length - items.length;
  const blocks: Block[] = [
    { kind: 'table', sheet: 'Crossings', only: 'paper', title: 'Crossings', cols: SHORT.map((k) => FULL[k]), rows: rows.map((r) => ({ ...r, cells: SHORT.map((k) => r.cells[k]) })), empty: 'No crossing with another line was found or entered.' },
    { kind: 'table', sheet: 'Crossings', only: 'xlsx', title: 'Crossings', cols: FULL, rows, empty: 'No crossing with another line was found or entered.' },
    ...(gone ? [{ kind: 'text' as const, sheet: 'Crossings', lines: [`${gone} of the crossings could not be shown.`] }] : []),
    ...(lost.length ? [{
      kind: 'table' as const, sheet: 'Crossings', title: 'Entered crossings that are not on any line', empty: '', note: 'Their gap is not evaluated.',
      cols: [{ label: 'Crossing', width: 26 }, { label: 'Owner', width: 28 }, { label: 'Why', width: 60 }],
      rows: lost.map((r) => ({ tone: 'none' as const, cells: [r.what, entered(crossings(p, r)!.owner), r.detail] })),
    }] : []),
    ...items.map(({ item }): Block => ({ kind: 'crossing', sheet: 'Crossings', only: 'paper', item })),
  ];
  return frame('crossings', p, o, s, all, blocks);
}
const crossings = (p: ReportInput, r: CheckRecord): Crossing | undefined => p.crossings[r.key.slice('off-'.length)];
