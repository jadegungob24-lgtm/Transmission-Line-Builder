import { DEF_BY_ID, insulatorRange, STRUCTURE_DEFS } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { bearingDeg, distanceM, enuOffset, inPhilippines, LL, offsetLL } from '../core/geo';
import type { KmlContent } from '../core/kmlImport';
import { MAX_NAME, structureTag, useStore } from '../core/store';
import { runtime } from './runtime';

// Turns a Google Earth file into structures and spans:
//  - every pin becomes a structure (type / voltage / insulator from the pin's data
//    when it came from our own export, otherwise the chosen defaults);
//  - every path can become a line: its vertices become towers (dead-ends at the
//    ends, angle towers at bends), optionally with suspension towers filled in
//    between at the ruling span, and they are strung together. Path vertices that
//    sit on a pin (or an existing structure) reuse it, so an exported network
//    comes back with its spans.

export interface ImportOptions {
  target: 'new' | 'current';
  projectName: string;
  defId: string;
  voltage: VoltageId;
  pins: boolean;
  paths: boolean;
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
  /** Type came from the file (our own export); paths never change it. */
  typed?: boolean;
  /** 0 suspension, 1 angle, 2 dead-end: a path can only strengthen an untyped node. */
  rank?: number;
}

const SNAP_M = 3;
const AUTO_TAG = /^(T|SS|PP)-\d+$/;
const GENERIC = /^(untitled|placemark|untitled placemark|point|pin)$/i;

function family(defId: string) {
  if (defId.startsWith('pole-')) return { susp: defId, angle: defId, end: defId };
  if (defId.startsWith('sc-')) return { susp: 'sc-suspension', angle: 'sc-deadend', end: 'sc-deadend' };
  return { susp: 'dc-suspension', angle: 'dc-angle', end: 'dc-deadend' };
}

function fitVoltage(defId: string, want: VoltageId): VoltageId {
  const vs = DEF_BY_ID[defId].voltages;
  return vs === 'any' || vs.includes(want) ? want : vs[vs.length - 1];
}

/** Ruling-span spacing used when filling suspension towers along a path (m). */
export function fillSpacing(defId: string, v: VoltageId) {
  const f = family(defId);
  return VOLTAGES[fitVoltage(f.susp, v)].maxSpan * DEF_BY_ID[f.susp].spanFactor * 0.82;
}

/** Work out the nodes and links without touching the map (also used for the preview counts). */
export function planImport(c: KmlContent, o: ImportOptions, existing = useStore.getState().structures) {
  const nodes: Node[] = [];
  const links: [number, number][] = [];
  const ex = o.target === 'current' ? Object.values(existing) : [];
  let reused = 0;

  const snap = (p: LL): number => {
    for (let i = 0; i < nodes.length; i++) if (distanceM(nodes[i], p) < SNAP_M) return i;
    return -1;
  };
  const snapExisting = (p: LL) => ex.find((s) => Math.abs(s.lat - p.lat) < 0.001 && distanceM(s, p) < SNAP_M);

  const add = (n: Node): number => {
    const i = snap(n);
    if (i >= 0) {
      const m = nodes[i];
      // a plain pin where a path ends or bends becomes the dead-end / angle tower there
      if (!m.typed && !m.existingId && n.rank != null && n.rank > (m.rank ?? 0)) {
        m.defId = n.defId;
        m.voltage = n.voltage;
        m.rank = n.rank;
      }
      return i;
    }
    const e = snapExisting(n);
    if (e) { reused++; nodes.push({ ...n, existingId: e.id }); return nodes.length - 1; }
    nodes.push(n);
    return nodes.length - 1;
  };

  if (o.pins) {
    for (const pin of c.pins) {
      const def = STRUCTURE_DEFS.find((d) => d.name === pin.data['Structure']) ?? DEF_BY_ID[o.defId];
      const vData = (Object.keys(VOLTAGES) as VoltageId[]).find((v) => VOLTAGES[v].label === pin.data['Voltage']);
      const voltage = fitVoltage(def.id, vData ?? o.voltage);
      const ins = parseFloat(pin.data['Insulator length'] ?? '');
      const heading = parseFloat(pin.data['Heading'] ?? '');
      const r = insulatorRange(def.id, voltage);
      // the standard length is stored as "not set", so it keeps following the voltage class
      const insLen = r && isFinite(ins) && ins >= r.min && ins <= r.max && Math.abs(ins - r.std) >= 0.005 ? ins : undefined;
      const typed = STRUCTURE_DEFS.some((d) => d.name === pin.data['Structure']);
      add({ lng: pin.lng, lat: pin.lat, defId: def.id, voltage, name: pin.name, insLen, rotation: isFinite(heading) ? heading : 0, typed, rank: 0 });
    }
  }

  // A file exported from PH Grid Builder already has a pin for every structure; its
  // paths (spans, centerlines) only say what connects to what, so they never add towers.
  const fromApp = o.pins && c.pins.some((p) => STRUCTURE_DEFS.some((d) => d.name === p.data['Structure']));

  if (o.paths && fromApp) {
    for (const path of c.paths) {
      const idx = path.coords.map((p) => snap(p));
      for (let k = 0; k < idx.length - 1; k++) {
        if (idx[k] >= 0 && idx[k + 1] >= 0 && idx[k] !== idx[k + 1]) links.push([idx[k], idx[k + 1]]);
      }
    }
  } else if (o.paths) {
    const fam = family(o.defId);
    const suspV = fitVoltage(fam.susp, o.voltage);
    const maxSusp = DEF_BY_ID[fam.susp].maxAngle ?? 3;
    for (const path of c.paths) {
      const pts = path.coords.filter((p, i, a) => i === 0 || distanceM(p, a[i - 1]) > 1);
      if (pts.length < 2) continue;
      const idx = pts.map((p, k) => {
        let defId = fam.susp;
        let rank = 0;
        if (k === 0 || k === pts.length - 1) { defId = fam.end; rank = 2; }
        else {
          let d = Math.abs(bearingDeg(p, pts[k + 1]) - bearingDeg(pts[k - 1], p));
          if (d > 180) d = 360 - d;
          if (d > 30) { defId = fam.end; rank = 2; }
          else if (d > maxSusp) { defId = fam.angle; rank = 1; }
        }
        return add({ ...p, defId, voltage: fitVoltage(defId, o.voltage), rotation: 0, rank });
      });
      for (let k = 0; k < idx.length - 1; k++) {
        const a = idx[k];
        const b = idx[k + 1];
        if (a === b) continue;
        const len = distanceM(nodes[a], nodes[b]);
        const n = o.fill ? Math.ceil(len / fillSpacing(o.defId, o.voltage)) : 1;
        let prev = a;
        if (n > 1) {
          const [e, nn] = enuOffset(nodes[a], nodes[b]);
          for (let i = 1; i < n; i++) {
            const p = offsetLL(nodes[a], (e * i) / n, (nn * i) / n);
            nodes.push({ ...p, defId: fam.susp, voltage: suspV, rotation: 0 });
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
  if (!keep.length) throw new Error('None of the points are inside the Philippines');

  if (o.target === 'new') useStore.getState().newProject(o.projectName);
  await showArea(keep);

  const map = runtime.map;
  const s = useStore.getState();
  const ids: (string | null)[] = [];
  const t0 = performance.now();
  const stagger = Math.min(40, 2500 / Math.max(1, keep.length));
  const taken = new Set(Object.values(useStore.getState().structures).map((st) => structureTag(st).toLowerCase()));
  let created = 0;
  plan.nodes.forEach((n, i) => {
    if (!inside[i]) return ids.push(null);
    if (n.existingId) return ids.push(n.existingId);
    let name: string | undefined;
    const raw = n.name?.trim().slice(0, MAX_NAME);
    if (raw && !AUTO_TAG.test(raw) && !GENERIC.test(raw)) {
      name = raw;
      for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${raw} (${k})`;
      taken.add(name.toLowerCase());
    }
    const elev = map?.queryTerrainElevation({ lng: n.lng, lat: n.lat }) ?? 0;
    ids.push(s.placeStructure({ defId: n.defId, voltage: n.voltage, lng: n.lng, lat: n.lat, rotation: n.rotation, manualRot: false, elev, insLen: n.insLen, name }, t0 + created * stagger));
    created++;
  });

  const failedLinks: string[] = [];
  let spans = 0;
  const done = new Set<string>();
  for (const [a, b] of plan.links) {
    const A = ids[a];
    const B = ids[b];
    if (!A || !B || A === B) continue;
    const key = A < B ? `${A}|${B}` : `${B}|${A}`;
    if (done.has(key)) continue;
    done.add(key);
    const err = useStore.getState().connect(A, B, t0 + created * stagger + 300);
    if (err) {
      if (err === 'Already connected') continue;
      const st = useStore.getState().structures;
      failedLinks.push(`${structureTag(st[A])} – ${structureTag(st[B])}: ${err}`);
    } else spans++;
  }
  useStore.getState().set({ selected: null, multi: [], tool: 'select' });
  return { structures: created, reused: plan.reused, spans, outside, failedLinks };
}
