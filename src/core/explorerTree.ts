import { DEF_BY_ID } from '../catalog/structures';
import { VOLTAGES } from '../catalog/voltages';
import { LineNote, noteTitle } from '../network/lineNotes';
import { traceLines } from '../network/lines';
import { ExplorerData, keyOf, lineMeta } from './explorer';
import type { OverlayItem } from './kmlImport';
import { itemsBounds } from './kmlImport';
import { Crossing, crossingName, LAND_USE_LABEL, Zone } from './lineDesign';
import { ROAD_STYLE } from './roads';
import { roadPath, roadTag, structureTag, useStore } from './store';
import type { Overlay, Road, RoadClass, Span, Structure } from './types';

// The Project Explorer's tree, worked out from the project each time it changes. An object is
// in the folder it was put in, else in its usual group: the line it is on, stations, access
// roads, crossings and so on.

export type NodeKind =
  | 'folder' | 'group' | 'line' | 'structure' | 'station' | 'span' | 'road' | 'crossing' | 'zone' | 'note' | 'drawing' | 'pin' | 'path' | 'area';

export interface TreeNode {
  key: string;
  kind: NodeKind;
  name: string;
  /** Small text after the name. */
  info?: string;
  color?: string;
  children?: TreeNode[];
  parent?: TreeNode;
  /** Objects under it that can be hidden, and how many of them show. */
  total: number;
  shown: number;
  /** Every object under it, folders and lines not counted. */
  count: number;
  /** A folder of an imported file. */
  file?: boolean;
  /** A line's structures in order, and the span its name is kept under. */
  route?: string[];
  spans?: string[];
}

export interface TreeSource {
  structures: Record<string, Structure>;
  spans: Record<string, Span>;
  roads: Record<string, Road>;
  roadVis: Record<RoadClass, boolean>;
  crossings: Record<string, Crossing>;
  zones: Record<string, Zone>;
  notes: Record<string, LineNote>;
  overlays: Overlay[];
  explorer: ExplorerData;
}

export interface Tree { top: TreeNode[]; byKey: Map<string, TreeNode> }

/** Kinds that are drawn on the map, so they can be hidden there. */
export const HIDEABLE = new Set<NodeKind>(['structure', 'station', 'span', 'road', 'crossing', 'pin', 'path', 'area']);

const itemKind = { pin: 'pin', line: 'path', area: 'area' } as const;

export function buildTree(p: TreeSource): Tree {
  const { structures, spans, explorer: ex } = p;
  const byKey = new Map<string, TreeNode>();
  const node = (key: string, kind: NodeKind, name: string, more: Partial<TreeNode> = {}): TreeNode => {
    const n: TreeNode = { key, kind, name, total: 0, shown: 0, count: 0, ...more };
    byKey.set(key, n);
    return n;
  };
  const leaf = (key: string, kind: NodeKind, name: string, visible: boolean, more: Partial<TreeNode> = {}) => {
    const can = HIDEABLE.has(kind);
    return node(key, kind, name, { count: 1, total: can ? 1 : 0, shown: can && visible ? 1 : 0, ...more });
  };

  const folders = new Map(Object.values(ex.folders).map((f) => [f.id, node(keyOf('f', f.id), 'folder', f.name, { children: [] })]));
  /** Put a node in the folder it was moved to, else in its usual group. */
  const put = (n: TreeNode, usual: TreeNode | null, folder = ex.place[n.key]) => {
    const to = (folder && folders.get(folder)) || usual;
    to?.children!.push(n);
  };
  const group = (id: string, name: string, more: Partial<TreeNode> = {}) => node(keyOf('g', id), 'group', name, { children: [], ...more });
  const top: TreeNode[] = [];

  // lines, with their structures and spans
  const lines = group('lines', 'Transmission lines');
  const stations = group('stations', 'Substations and plants');
  const loose = group('loose', 'Structures not on a line');
  const seen = new Set<string>();
  const byNo = (a: string, b: string) => (structures[a].no ?? 0) - (structures[b].no ?? 0);
  const structure = (id: string) => {
    const st = structures[id];
    const def = DEF_BY_ID[st.defId];
    const station = def.role !== 'line';
    return leaf(keyOf('s', id), station ? 'station' : 'structure', structureTag(st), !ex.hidden[keyOf('s', id)], { info: st.typeCode ?? def.short, color: station ? undefined : VOLTAGES[st.voltage].color });
  };
  for (const { route, spans: own, first } of traceLines(structures, spans)) {
    const meta = lineMeta(own, first, ex.lines);
    const anchor = meta.at;
    const from = structureTag(structures[route[0]]);
    const to = structureTag(structures[route[route.length - 1]]);
    const v = VOLTAGES[spans[own[0]].voltage];
    const line = node(keyOf('l', anchor), 'line', meta.name || `${from} – ${to}`, { info: v.label, color: v.color, children: [], route, spans: own });
    put(line, lines, meta.folder);
    const sts = group(`${anchor}/s`, 'Structures');
    const sps = group(`${anchor}/c`, 'Spans');
    for (const id of new Set(route)) {
      if (seen.has(id) || DEF_BY_ID[structures[id].defId].role !== 'line') continue;
      seen.add(id);
      put(structure(id), sts);
    }
    own.forEach((id, i) => put(leaf(keyOf('c', id), 'span', `${structureTag(structures[route[i]])} – ${structureTag(structures[route[i + 1]])}`, !ex.hidden[keyOf('c', id)], { color: VOLTAGES[spans[id].voltage].color }), sps));
    line.children = [sts, sps].filter((g) => g.children!.length);
  }
  for (const id of Object.keys(structures).sort(byNo)) {
    if (!seen.has(id)) put(structure(id), DEF_BY_ID[structures[id].defId].role === 'line' ? loose : stations);
  }

  const roads = group('roads', 'Access roads');
  for (const r of Object.values(p.roads).sort((a, b) => a.no - b.no)) {
    put(leaf(keyOf('r', r.id), 'road', roadTag(r), !r.hidden && p.roadVis[r.cls], { info: ROAD_STYLE[r.cls].label, color: ROAD_STYLE[r.cls].color }), roads);
  }
  const crossings = group('crossings', 'Line crossings');
  for (const c of Object.values(p.crossings)) put(leaf(keyOf('x', c.id), 'crossing', c.note || crossingName(c), !ex.hidden[keyOf('x', c.id)], { info: c.note ? (c.comm ? 'Communication' : `${c.kv} kV`) : undefined }), crossings);
  const zones = group('zones', 'Land use');
  for (const z of Object.values(p.zones)) put(leaf(keyOf('z', z.id), 'zone', z.note || LAND_USE_LABEL[z.use], true, { info: z.note ? LAND_USE_LABEL[z.use] : undefined }), zones);
  const notes = group('notes', 'Trees, roads and notes');
  for (const n of Object.values(p.notes)) put(leaf(keyOf('n', n.id), 'note', noteTitle(n), true), notes);

  const drawings = group('drawings', 'Drawings');
  for (const o of p.overlays) {
    const d = node(keyOf('o', o.id), 'drawing', o.name, { children: [] });
    for (const it of o.items) {
      const n = leaf(keyOf('i', it.id!), itemKind[it.kind], it.name || '(unnamed)', o.visible && !it.hidden, { color: it.kind === 'pin' ? it.pinColor : it.color });
      if (ex.place[n.key] && folders.has(ex.place[n.key])) { put(n, null); continue; }
      // the folders the file came with
      let parent = d;
      let path = o.id;
      for (const name of (Array.isArray(it.path) ? it.path : null) ?? (it.folder ? [it.folder] : [])) {
        path += `/${encodeURIComponent(name)}`;
        let g = byKey.get(keyOf('g', path));
        if (!g) { g = group(path, name || '(unnamed)', { file: true }); parent.children!.push(g); }
        parent = g;
      }
      parent.children!.push(n);
    }
    // everything in it was moved to folders
    if (d.children!.length) put(d, drawings); else byKey.delete(d.key);
  }

  for (const f of Object.values(ex.folders)) {
    const n = folders.get(f.id)!;
    const parent = f.parent && folders.get(f.parent);
    if (parent) parent.children!.push(n); else top.push(n);
  }
  // folders before the objects beside them
  for (const n of folders.values()) n.children!.sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder'));
  // a group that is empty says nothing
  top.push(...[lines, stations, loose, roads, crossings, zones, notes, drawings].filter((g) => g.children!.length));

  const sum = (n: TreeNode) => {
    for (const c of n.children ?? []) {
      c.parent = n;
      sum(c);
      n.total += c.total;
      n.shown += c.shown;
      n.count += c.count;
    }
  };
  top.forEach(sum);
  return { top, byKey };
}

let cache: { from: TreeSource & { projectId: string }; count: number; tree: Tree } | null = null;
/** The tree of the project as it is now. A structure on the move changes nothing in it, so it is not worked out at every step. */
export function currentTree(): Tree {
  const s = useStore.getState();
  const c = cache;
  const keys = ['structures', 'spans', 'roads', 'roadVis', 'crossings', 'zones', 'notes', 'overlays', 'explorer'] as const;
  const count = c && c.from.structures === s.structures ? c.count : Object.keys(s.structures).length;
  const moving = s.movingId && c?.from.projectId === s.projectId && c.count === count;
  if (c && keys.every((k) => c.from[k] === s[k] || (moving && (k === 'structures' || k === 'roads')))) return c.tree;
  cache = { from: s, count, tree: buildTree(s) };
  return cache.tree;
}

export function walkTree(nodes: TreeNode[], fn: (n: TreeNode) => void) {
  for (const n of nodes) { fn(n); if (n.children) walkTree(n.children, fn); }
}
/** The keys of the objects at or under a node. */
export function objectsOf(n: TreeNode): string[] {
  const out: string[] = [];
  walkTree([n], (m) => { if (m.count === 1 && !m.children) out.push(m.key); });
  return out;
}

/** The item of a drawing with this id, and the drawing. */
export function findItem(overlays: Overlay[], id: string): { o: Overlay; it: OverlayItem } | null {
  for (const o of overlays) { const it = o.items.find((q) => q.id === id); if (it) return { o, it }; }
  return null;
}

/** Where a node is on the map, as [west, south, east, north]; null when it is nowhere. */
export function nodeBounds(n: TreeNode, p: TreeSource): [number, number, number, number] | null {
  let w = Infinity, s = Infinity, e = -Infinity, no = -Infinity;
  const see = (q: { lng: number; lat: number } | undefined) => {
    if (!q) return;
    w = Math.min(w, q.lng); e = Math.max(e, q.lng); s = Math.min(s, q.lat); no = Math.max(no, q.lat);
  };
  const items = new Map(p.overlays.flatMap((o) => o.items.map((it) => [it.id!, it] as const)));
  n.route?.forEach((id) => see(p.structures[id]));
  for (const key of objectsOf(n)) {
    const id = key.slice(2);
    if (key[0] === 's') see(p.structures[id]);
    else if (key[0] === 'c') { see(p.structures[p.spans[id]?.a]); see(p.structures[p.spans[id]?.b]); }
    else if (key[0] === 'r' && p.roads[id]) roadPath(p.roads[id], p.structures).forEach(see);
    else if (key[0] === 'x') see(p.crossings[id]);
    else if (key[0] === 'z') { see(p.zones[id]?.a); see(p.zones[id]?.b); }
    else if (key[0] === 'n') { const q = p.notes[id]; see(q?.a); see(q?.b); if (q?.st) see(p.structures[q.st]); }
    else if (key[0] === 'i') { const it = items.get(id); const b = it && itemsBounds([it]); if (b) { see({ lng: b[0], lat: b[1] }); see({ lng: b[2], lat: b[3] }); } }
  }
  return isFinite(w) ? [w, s, e, no] : null;
}
