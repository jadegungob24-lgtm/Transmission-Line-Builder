import type { LL } from '../core/geo';
import type { Area } from '../core/planning';
import { structureTag } from '../core/store';
import type { CheckInput, CheckRecord, LineIndex } from './checks';
import { spansAt } from './connectivity';

/** Within this of an edge (degrees, about 3 mm: more than places lose on the way from the grid and back) a place counts as on it. */
const EDGE = 3e-8;

/** Whether a place lies in a ring of corners. On the edge counts as inside. */
export function inRing(p: LL, ring: LL[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[j], ring[i]];
    const [dx, dy] = [b.lng - a.lng, b.lat - a.lat];
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.lng - a.lng) * dx + (p.lat - a.lat) * dy) / l2)) : 0;
    if (Math.hypot(p.lng - a.lng - t * dx, p.lat - a.lat - t * dy) <= EDGE) return true;
    if (a.lat > p.lat !== b.lat > p.lat && p.lng < a.lng + ((p.lat - a.lat) / dy) * dx) inside = !inside;
  }
  return inside;
}

/** West, south, east and north of a ring. */
export type Box = [number, number, number, number];
export const ringBox = (ring: LL[]): Box => ring.reduce<Box>((b, p) => [Math.min(b[0], p.lng), Math.min(b[1], p.lat), Math.max(b[2], p.lng), Math.max(b[3], p.lat)], [Infinity, Infinity, -Infinity, -Infinity]);
const boxes = new WeakMap<LL[], Box>();
function boxOf(ring: LL[]): Box {
  let b = boxes.get(ring);
  if (!b) boxes.set(ring, (b = ringBox(ring)));
  return b;
}

/** The areas a place lies in, the ones without structures first. */
export function areasAt(p: LL, areas: Area[] | undefined): Area[] {
  const on = (areas ?? []).filter((a) => {
    const [w, s, e, n] = boxOf(a.ring);
    return p.lng >= w - EDGE && p.lng <= e + EDGE && p.lat >= s - EDGE && p.lat <= n + EDGE && inRing(p, a.ring);
  });
  return on.length > 1 ? [...on.filter((a) => a.kind === 'no'), ...on.filter((a) => a.kind !== 'no')] : on;
}

/** A place well inside a ring, for its label: the middle of the widest part at half its height. */
export function labelPoint(ring: LL[]): LL {
  const [, s, , n] = ringBox(ring);
  let best: { w: number; at: LL } | null = null;
  // a corner can lie exactly at half the height, so a few heights are tried
  for (const f of [0.5, 0.42, 0.58, 0.3, 0.7]) {
    const lat = s + (n - s) * f;
    const xs = ring.flatMap((b, i) => { const a = ring[(i || ring.length) - 1]; return a.lat > lat !== b.lat > lat ? [a.lng + ((lat - a.lat) / (b.lat - a.lat)) * (b.lng - a.lng)] : []; }).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i += 2) if (!best || xs[i] - xs[i - 1] > best.w * 1.2) best = { w: xs[i] - xs[i - 1], at: { lng: (xs[i] + xs[i - 1]) / 2, lat } };
  }
  return best?.at ?? ring[0];
}

/** Whether a ring runs across itself, so that inside and outside cannot be told. */
export function crossesItself(ring: LL[]): boolean {
  const n = ring.length;
  const side = (a: LL, b: LL, p: LL) => (b.lng - a.lng) * (p.lat - a.lat) - (b.lat - a.lat) * (p.lng - a.lng);
  for (let i = 0; i < n; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % n]];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const [c, d] = [ring[j], ring[(j + 1) % n]];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  }
  return false;
}

const CENTRE = 'Only the centre of the structure is tested, not its footing, its lot or its wires. A centre on the edge counts as inside.';
const SOURCE = 'Restricted areas of the project';

/** Structures in areas where none may stand, and areas that need one. */
export function areaChecks(p: Pick<CheckInput, 'structures' | 'spans' | 'design'>, idx: LineIndex): CheckRecord[] {
  const { areas } = p.design;
  if (!areas?.length) return [];
  const all = Object.values(p.structures);
  const used = new Set<string>();
  const out: CheckRecord[] = [];
  let at: ReturnType<typeof spansAt> | null = null;
  let broken = 0;
  for (const st of all) {
    for (const a of areasAt(st, areas)) {
      used.add(a.id);
      if (a.kind === 'must') continue;
      const no = a.kind === 'no';
      if (no) broken++;
      const tag = structureTag(st);
      const beside = (at ??= spansAt(p.spans)).get(st.id)?.[0]?.span.id;
      const key = `area-${a.id}-${st.id}`;
      const why = a.reason ? `Reason: ${a.reason}` : 'No reason is entered for this area.';
      const text = no ? `No structure may stand in "${a.name}". ${why}` : `A structure costs more in "${a.name}". ${why}`;
      out.push({
        key, type: 'area', status: no ? 'fail' : 'warn', name: tag, what: `${tag} stands in "${a.name}"${no ? ', where no structure may stand' : ', where it costs more'}`,
        detail: text, source: a.reason ?? SOURCE, sel: { kind: 'structure', id: st.id }, line: beside && idx.ofSpan.get(beside)?.key,
        place: { key, lng: st.lng, lat: st.lat, structure: st.id, label: no ? `No structures: ${a.name}` : `Extra cost: ${a.name}`, bad: no },
        steps: [`The centre of ${tag} was held against the ${a.ring.length} corners of "${a.name}": it is inside.`, CENTRE],
      });
    }
  }
  for (const a of areas) {
    if (a.kind !== 'must' || used.has(a.id)) continue;
    const key = `area-${a.id}`;
    out.push({
      key, type: 'area', status: 'warn', name: a.name, what: `"${a.name}" has no structure`, detail: `A structure is required there. ${a.reason ? `Reason: ${a.reason}` : 'No reason is entered for this area.'}`, source: a.reason ?? SOURCE,
      place: { key, ...labelPoint(a.ring), label: `Structure required: ${a.name}`, bad: false },
      steps: [`${all.length} structure${all.length === 1 ? ' was' : 's were'} held against the ${a.ring.length} corners of "${a.name}": none is inside.`, CENTRE],
    });
  }
  const no = areas.filter((a) => a.kind === 'no');
  // without structures nothing was checked
  if (no.length && !broken && all.length) {
    out.push({
      key: 'area', type: 'area', status: 'pass', what: 'No structure stands where none may stand', detail: `${all.length} structure${all.length === 1 ? '' : 's'} and ${no.length} area${no.length === 1 ? '' : 's'} without structures.`, source: SOURCE,
      steps: [`Areas: ${no.slice(0, 20).map((a) => `"${a.name}"`).join(', ')}${no.length > 20 ? ` and ${no.length - 20} more` : ''}.`, CENTRE],
    });
  }
  return out;
}
