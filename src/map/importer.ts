import { DEF_BY_ID, defSupports, insulatorRange, STRUCTURE_DEFS } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { bearingDeg, distanceM, enuOffset, inPhilippines, LL, offsetLL } from '../core/geo';
import type { KmlContent, KmlPath, KmlPin } from '../core/kmlImport';
import { MAX_NAME, structureTag, useStore } from '../core/store';
import { runtime } from './runtime';

// Turns a Google Earth file into structures and spans:
//  - the chosen pins become structures (type / voltage / insulator from the pin's
//    data when it came from our own export; substations / solar plants recognised by
//    name; otherwise the chosen default type);
//  - the chosen paths become lines: the drawing is simplified (Google Earth paths are
//    often digitised every few metres), the vertices become towers (dead-ends at the
//    ends, angle towers at bends), suspension towers are filled in at the ruling
//    span, and everything is strung together. Path ends close to a pin (a substation)
//    connect to it, and vertices on existing structures reuse them.

export interface ImportOptions {
  target: 'new' | 'current';
  projectName: string;
  defId: string;
  voltage: VoltageId;
  /** Which pins / paths of the file to import (same order as in the file). */
  pinSel: boolean[];
  pathSel: boolean[];
  fill: boolean;
}
export interface ImportResult {
  structures: number;
  reused: number;
  spans: number;
  outside: number;
  failedLinks: string[];
}

interface Node extends LL {
  defId: string;
  voltage: VoltageId;
  name?: string;
  insLen?: number;
  rotation: number;
  existingId?: string;
  /** Type fixed by the file (our export) or a station: paths never change it. */
  typed?: boolean;
  /** 0 suspension, 1 angle, 2 dead-end: a path can only strengthen an untyped node. */
  rank?: number;
  pin?: boolean;
}

const SNAP_M = 3;
/** A path end this close to a pin ends on that pin (a line terminating at a substation). */
const END_SNAP_M = 150;
const SIMPLIFY_M = 5;
const MAX_DEFAULT_KM = 30;
const AUTO_TAG = /^(T|SS|PP)-\d+$/;
const GENERIC = /^(untitled|placemark|untitled placemark|point|pin)$/i;

// ---------------------------------------------------------------- classification

export function pathLengthM(p: KmlPath) {
  let s = 0;
  for (let i = 1; i < p.coords.length; i++) s += distanceM(p.coords[i - 1], p.coords[i]);
  return s;
}

const NOT_A_NEW_LINE = /road|access|exist|exisiting|\brow\b|right[- ]of[- ]way|boundary|ifma|block|river|creek|fence|lot\b|parcel/i;
const LOOKS_LIKE_LINE = /\btl\b|transmission|tranmission|\bline\b|cut-?in|bus-?in|\d+\s*kv|alignment|centerline|route/i;

/** Which paths to tick by default: proposed lines, not roads, ROW edges, boundaries or existing lines. */
export function defaultPathSel(paths: KmlPath[]): boolean[] {
  const label = (p: KmlPath) => `${p.folder} ${p.name}`;
  const ok = paths.map((p) => !NOT_A_NEW_LINE.test(label(p)) && pathLengthM(p) <= MAX_DEFAULT_KM * 1000);
  const liney = paths.map((p, i) => ok[i] && LOOKS_LIKE_LINE.test(label(p)));
  return liney.some(Boolean) ? liney : ok;
}

function stationFor(v: VoltageId): string {
  const kv = VOLTAGES[v].kv;
  const id = kv >= 500 ? 'substation-500' : kv >= 230 ? 'substation-230' : kv >= 115 ? 'substation-138' : kv >= 69 ? 'substation-69' : 'substation';
  return DEF_BY_ID[id] ? id : 'substation';
}

/** Structure type for a pin without our export data, guessed from its name. */
function pinDef(pin: KmlPin, o: ImportOptions): string {
  const n = `${pin.name} ${pin.folder}`;
  if (/substation|switchyard|\bs\/?s\b|collector/i.test(pin.name)) return stationFor(o.voltage);
  if (/solar|\bspp\b|pv plant/i.test(pin.name)) return 'solar-farm';
  if (/power plant|\bgen(erating)? station|\bplant\b/i.test(n) && !/tower|pole/i.test(pin.name)) return 'power-plant';
  return o.defId;
}

function family(defId: string) {
  if (defId.startsWith('pole-')) return { susp: defId, angle: defId, end: defId };
  if (defId.startsWith('sc-')) return { susp: 'sc-suspension', angle: 'sc-deadend', end: 'sc-deadend' };
  return { susp: 'dc-suspension', angle: 'dc-angle', end: 'dc-deadend' };
}

function fitVoltage(defId: string, want: VoltageId): VoltageId {
  const def = DEF_BY_ID[defId];
  if (defSupports(def, want)) return want;
  return def.voltages === 'any' ? want : def.voltages[def.voltages.length - 1];
}

/** Ruling-span spacing used when filling suspension towers along a path (m). */
export function fillSpacing(defId: string, v: VoltageId) {
  const f = family(defId);
  return VOLTAGES[fitVoltage(f.susp, v)].maxSpan * DEF_BY_ID[f.susp].spanFactor * 0.82;
}

/** Douglas–Peucker in local metres: drops the extra points of a densely digitised path. */
function simplify(pts: LL[], tol: number): LL[] {
  if (pts.length <= 2) return pts;
  const o = pts[0];
  const xy = pts.map((p) => enuOffset(o, p));
  const keep = new Array(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = xy[a];
    const [bx, by] = xy[b];
    const L = Math.hypot(bx - ax, by - ay) || 1e-9;
    let worst = -1;
    let wd = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - xy[i][1]) - (ax - xy[i][0]) * (by - ay)) / L;
      if (d > wd) { wd = d; worst = i; }
    }
    if (worst >= 0) {
      keep[worst] = true;
      stack.push([a, worst], [worst, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

// ---------------------------------------------------------------- planning

/** Work out the nodes and links without touching the map (also used for the preview counts). */
export function planImport(c: KmlContent, o: ImportOptions, existing = useStore.getState().structures) {
  const nodes: Node[] = [];
  const links: [number, number][] = [];
  const ex = o.target === 'current' ? Object.values(existing) : [];
  let reused = 0;

  const snap = (p: LL, tol = SNAP_M, pinsOnly = false): number => {
    let best = -1;
    let bd = tol;
    for (let i = 0; i < nodes.length; i++) {
      if (pinsOnly && !nodes[i].pin) continue;
      const d = distanceM(nodes[i], p);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  };
  const snapExisting = (p: LL, tol = SNAP_M) => ex.find((s) => Math.abs(s.lat - p.lat) < 0.002 && distanceM(s, p) < tol);

  const add = (n: Node, endTol = SNAP_M): number => {
    const i = endTol > SNAP_M ? snap(n, endTol, true) : -1;
    const j = i >= 0 ? i : snap(n);
    if (j >= 0) {
      const m = nodes[j];
      // a plain pin where a path ends or bends becomes the dead-end / angle tower there
      if (!m.typed && !m.existingId && n.rank != null && n.rank > (m.rank ?? 0)) {
        m.defId = n.defId;
        m.voltage = n.voltage;
        m.rank = n.rank;
      }
      return j;
    }
    const e = snapExisting(n, endTol);
    if (e) { reused++; nodes.push({ ...n, existingId: e.id, typed: true }); return nodes.length - 1; }
    nodes.push(n);
    return nodes.length - 1;
  };

  // pins
  let fromApp = false;
  c.pins.forEach((pin, i) => {
    if (!o.pinSel[i]) return;
    const fileDef = STRUCTURE_DEFS.find((d) => d.name === pin.data['Structure']);
    if (fileDef) fromApp = true;
    const def = fileDef ?? DEF_BY_ID[pinDef(pin, o)];
    const vData = (Object.keys(VOLTAGES) as VoltageId[]).find((v) => VOLTAGES[v].label === pin.data['Voltage']);
    const voltage = fitVoltage(def.id, vData ?? o.voltage);
    const ins = parseFloat(pin.data['Insulator length'] ?? '');
    const heading = parseFloat(pin.data['Heading'] ?? '');
    const r = insulatorRange(def.id, voltage);
    // the standard length is stored as "not set", so it keeps following the voltage class
    const insLen = r && isFinite(ins) && ins >= r.min && ins <= r.max && Math.abs(ins - r.std) >= 0.005 ? ins : undefined;
    add({
      lng: pin.lng, lat: pin.lat, defId: def.id, voltage, name: pin.name, insLen, rotation: isFinite(heading) ? heading : 0,
      typed: !!fileDef || def.role !== 'line', rank: 0, pin: true,
    });
  });

  const paths = c.paths.filter((_, i) => o.pathSel[i]);
  if (fromApp) {
    // A file exported from PH Grid Builder has a pin for every structure; its paths
    // (spans, centerlines) only say what connects to what, so they never add towers.
    for (const path of paths) {
      const idx = path.coords.map((p) => snap(p));
      for (let k = 0; k < idx.length - 1; k++) if (idx[k] >= 0 && idx[k + 1] >= 0 && idx[k] !== idx[k + 1]) links.push([idx[k], idx[k + 1]]);
    }
  } else {
    const fam = family(o.defId);
    const suspV = fitVoltage(fam.susp, o.voltage);
    const maxSusp = DEF_BY_ID[fam.susp].maxAngle ?? 3;
    const minSpan = VOLTAGES[suspV].minSpan;
    const spacing = fillSpacing(o.defId, o.voltage);
    for (const path of paths) {
      let pts = simplify(path.coords.filter((p, i, a) => i === 0 || distanceM(p, a[i - 1]) > 1), SIMPLIFY_M);
      // no two towers closer than the minimum span (keep the ends)
      const kept: LL[] = [pts[0]];
      for (let k = 1; k < pts.length - 1; k++) if (distanceM(pts[k], kept[kept.length - 1]) >= minSpan && distanceM(pts[k], pts[pts.length - 1]) >= minSpan) kept.push(pts[k]);
      kept.push(pts[pts.length - 1]);
      pts = kept;
      if (pts.length < 2 || distanceM(pts[0], pts[pts.length - 1]) < 1) continue;

      const idx = pts.map((p, k) => {
        const end = k === 0 || k === pts.length - 1;
        let defId = fam.susp;
        let rank = 0;
        if (end) { defId = fam.end; rank = 2; }
        else {
          let d = Math.abs(bearingDeg(p, pts[k + 1]) - bearingDeg(pts[k - 1], p));
          if (d > 180) d = 360 - d;
          if (d > 30) { defId = fam.end; rank = 2; }
          else if (d > maxSusp) { defId = fam.angle; rank = 1; }
        }
        return add({ ...p, defId, voltage: fitVoltage(defId, o.voltage), rotation: 0, rank }, end ? END_SNAP_M : SNAP_M);
      });
      for (let k = 0; k < idx.length - 1; k++) {
        const a = idx[k];
        const b = idx[k + 1];
        if (a === b) continue;
        const len = distanceM(nodes[a], nodes[b]);
        const n = o.fill ? Math.ceil(len / spacing) : 1;
        let prev = a;
        if (n > 1) {
          const [e, nn] = enuOffset(nodes[a], nodes[b]);
          for (let i = 1; i < n; i++) {
            const p = offsetLL(nodes[a], (e * i) / n, (nn * i) / n);
            nodes.push({ ...p, defId: fam.susp, voltage: suspV, rotation: 0, rank: 0 });
            links.push([prev, nodes.length - 1]);
            prev = nodes.length - 1;
          }
        }
        links.push([prev, b]);
      }
    }
  }

  // the same pair can be linked by several paths (span lines and a centerline)
  const seen = new Set<string>();
  const unique = links.filter(([a, b]) => {
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { nodes, links: unique, reused };
}

// ---------------------------------------------------------------- running

/** Bring the area into view and wait until its terrain is loaded (or a few seconds pass). */
async function showArea(pts: LL[]) {
  const map = runtime.map;
  if (!map || !pts.length) return;
  const lngs = pts.map((p) => p.lng);
  const lats = pts.map((p) => p.lat);
  runtime.nav?.interrupt();
  await new Promise<void>((done) => {
    const timer = window.setTimeout(done, 9000);
    const finish = () => { window.clearTimeout(timer); done(); };
    map.once('moveend', () => (map.areTilesLoaded() ? finish() : map.once('idle', finish)));
    map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 120, maxZoom: 16, duration: 1000 });
  });
}

export async function runImport(c: KmlContent, o: ImportOptions): Promise<ImportResult> {
  const plan = planImport(c, o);
  const inside = plan.nodes.map((n) => inPhilippines(n.lng, n.lat));
  const outside = inside.filter((x) => !x).length;
  const keep = plan.nodes.filter((_, i) => inside[i]);
  if (!keep.length) throw new Error(plan.nodes.length ? 'None of the points are inside the Philippines' : 'Nothing selected to import');

  if (o.target === 'new') useStore.getState().newProject(o.projectName);
  await showArea(keep);

  const map = runtime.map;
  const taken = new Set(Object.values(useStore.getState().structures).map((st) => structureTag(st).toLowerCase()));
  const t0 = performance.now();
  const fresh = plan.nodes.filter((n, i) => inside[i] && !n.existingId).length;
  const stagger = Math.min(40, 2500 / Math.max(1, fresh));

  // node index → item index (new structure) or existing id
  const ref: (number | string | null)[] = [];
  const items: { s: Parameters<ReturnType<typeof useStore.getState>['placeStructure']>[0]; builtAt: number }[] = [];
  plan.nodes.forEach((n, i) => {
    if (!inside[i]) return ref.push(null);
    if (n.existingId) return ref.push(n.existingId);
    let name: string | undefined;
    const raw = n.name?.trim().slice(0, MAX_NAME);
    if (raw && !AUTO_TAG.test(raw) && !GENERIC.test(raw)) {
      name = raw;
      for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${raw} (${k})`;
      taken.add(name.toLowerCase());
    }
    const elev = map?.queryTerrainElevation({ lng: n.lng, lat: n.lat }) ?? 0;
    ref.push(items.length);
    items.push({
      s: { defId: n.defId, voltage: n.voltage, lng: n.lng, lat: n.lat, rotation: n.rotation, manualRot: false, elev, insLen: n.insLen, name },
      builtAt: t0 + items.length * stagger,
    });
  });
  const links = plan.links
    .map(([a, b]) => ({ a: ref[a], b: ref[b] }))
    .filter((l): l is { a: number | string; b: number | string } => l.a != null && l.b != null)
    .map((l) => ({ ...l, builtAt: t0 + items.length * stagger + 300 }));

  const res = useStore.getState().addNetwork(items, links);
  const st = useStore.getState().structures;
  const failedLinks = res.failed.map((f) => `${structureTag(st[f.a])} – ${structureTag(st[f.b])}: ${f.reason}`);
  useStore.getState().set({ selected: null, multi: [], tool: 'select' });
  return { structures: items.length, reused: plan.reused, spans: res.spans, outside, failedLinks };
}
