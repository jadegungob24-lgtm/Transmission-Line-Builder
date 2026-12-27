import { create } from 'zustand';
import { foldersIn, keyOf, splitKey } from '../../core/explorer';
import { currentTree, findItem, nodeBounds, objectsOf, TreeNode, walkTree } from '../../core/explorerTree';
import { MAX_NAME, nameProblem, useStore } from '../../core/store';
import { flyToBounds } from '../../map/navigation';
import { runtime } from '../../map/runtime';
import { isNarrow, setLayout, showMap, useLayout } from '../layout';

// What the Project Explorer's rows, menus and windows do. Everything works on tree nodes and
// ends in one store action, so it is one step to undo.

interface Ui {
  /** Open window: its kind and the nodes it is about. */
  dialog: { kind: 'delete' | 'move'; keys: string[] } | null;
  /** Row being renamed. */
  renaming: string | null;
}
export const useExplorerUi = create<Ui>()(() => ({ dialog: null, renaming: null }));


export const nodesOf = (keys: string[]) => keys.flatMap((k) => currentTree().byKey.get(k) ?? []);

export const isOpen = (n: TreeNode, open: Record<string, boolean>) => open[n.key] ?? (n.kind === 'folder' || n.key === 'g:lines');
export function setOpen(keys: string[], on: boolean) {
  const s = useStore.getState();
  const change = nodesOf(keys).filter((n) => n.children && isOpen(n, s.treeOpen) !== on);
  if (change.length) s.set({ treeOpen: { ...s.treeOpen, ...Object.fromEntries(change.map((n) => [n.key, on])) } });
}
/** Without what is inside another one of them, so a folder moves as a whole. */
export function outermost(nodes: TreeNode[]): TreeNode[] {
  const all = new Set(nodes);
  return nodes.filter((n) => { for (let p = n.parent; p; p = p.parent) if (all.has(p)) return false; return true; });
}
export function parentsOf(n: TreeNode): string[] {
  const out: string[] = [];
  for (let p = n.parent; p; p = p.parent) out.push(p.key);
  return out;
}

type Box = [number, number, number, number];
export function boundsOf(nodes: TreeNode[]): Box | null {
  const all = nodes.flatMap((n) => { const b = nodeBounds(n, useStore.getState()); return b ? [b] : []; });
  if (!all.length) return null;
  return all.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
}
/** Bring nodes to the middle of the map and fill it with them, keeping the 3D angle. */
export function zoomTo(nodes: TreeNode[]) {
  const b = boundsOf(nodes);
  if (!runtime.map || !b) return;
  showMap();
  runtime.nav?.interrupt();
  flyToBounds(runtime.map, ...b);
}
/** Select an object from the list. The map stays where it is: a double-click or "Zoom to" goes there. */
export const choose = (n: TreeNode) => useStore.getState().choose(n.key);

export type Shown = 'all' | 'some' | 'none';
export const shownOf = (nodes: TreeNode[]): Shown | null => {
  const total = nodes.reduce((a, n) => a + n.total, 0);
  const shown = nodes.reduce((a, n) => a + n.shown, 0);
  return total ? (shown === total ? 'all' : shown ? 'some' : 'none') : null;
};
/** Hide when everything shows; otherwise show everything. */
export const toggleShown = (nodes: TreeNode[]) => useStore.getState().setVisible([...new Set(nodes.flatMap(objectsOf))], shownOf(nodes) !== 'all');

export function openProperties(key: string) {
  useStore.getState().choose(key);
  setLayout({ right: true, ...(isNarrow() ? { left: false } : {}) });
}

// ------------------------------------------------------------------ names

/** Folders are made by the user; the usual groups and the folders of an imported file are not. */
export const canRename = (n: TreeNode) => n.kind !== 'group' && n.kind !== 'span';
/** The name to edit: without what the app adds to it. */
export function ownName(n: TreeNode): string {
  const s = useStore.getState();
  const [kind, id] = splitKey(n.key);
  switch (kind) {
    case 's': return s.structures[id]?.name ?? '';
    case 'r': return s.roads[id]?.name ?? '';
    case 'x': return s.crossings[id]?.note ?? '';
    case 'z': return s.zones[id]?.note ?? '';
    case 'n': return s.notes[id]?.text ?? '';
    case 'i': return findItem(s.overlays, id)?.it.name ?? '';
    case 'l': return s.explorer.lines[id]?.name ?? '';
    default: return n.name;
  }
}
export const maxName = (n: TreeNode) => (n.kind === 'structure' || n.kind === 'station' || n.kind === 'road' ? MAX_NAME : 60);
/** Why a name can't be used, or null. */
export const renameProblem = (n: TreeNode, name: string) =>
  (n.key[0] === 's' ? nameProblem(n.key.slice(2), name) : (n.key[0] === 'f' || n.key[0] === 'o') && !name.trim() ? 'Enter a name' : null);
export function rename(n: TreeNode, name: string) {
  const v = name.trim().slice(0, maxName(n));
  if (v === ownName(n) || renameProblem(n, v)) return;
  const s = useStore.getState();
  const [kind, id] = splitKey(n.key);
  const own = v || undefined;
  if (kind === 's') s.renameStructure(id, v);
  else if (kind === 'r') s.patchRoad(id, { name: own });
  else if (kind === 'x' && s.crossings[id]) s.putCrossing({ ...s.crossings[id], note: own });
  else if (kind === 'z' && s.zones[id]) s.putZone({ ...s.zones[id], note: own });
  else if (kind === 'n' && s.notes[id]) s.putNote({ ...s.notes[id], text: own });
  else if (kind === 'i') s.patchItem(id, { name: v });
  else if (kind === 'o') s.renameOverlay(id, v);
  else if (kind === 'l') s.nameLine(id, v);
  else if (kind === 'f' && s.explorer.folders[id]) s.putFolder({ ...s.explorer.folders[id], name: v });
}

/** Make a folder and start naming it. */
export function newFolder(parent?: string) {
  const s = useStore.getState();
  const key = keyOf('f', s.putFolder({ name: 'New folder', ...(parent ? { parent } : {}) }));
  if (parent) setOpen([keyOf('f', parent)], true);
  s.choose(key);
  useExplorerUi.setState({ renaming: key });
}

// ------------------------------------------------------------------ moving

export const canMove = (n: TreeNode) => n.kind !== 'group';
/** In a folder of its own choosing, so it can go back to its usual group. */
export function isPlaced(n: TreeNode): boolean {
  const ex = useStore.getState().explorer;
  const [kind, id] = splitKey(n.key);
  return !!(kind === 'f' ? ex.folders[id]?.parent : kind === 'l' ? ex.lines[id]?.folder : ex.place[n.key]);
}
/** Whether these can be put in a folder (null = back to their usual place). */
export function canDrop(keys: string[], folder: string | null): boolean {
  const ex = useStore.getState().explorer;
  return keys.length > 0 && keys.every((k) => k[0] !== 'f' || !folder || !foldersIn(ex, k.slice(2)).has(folder));
}

// ------------------------------------------------------------------ deleting

export const canDelete = (n: TreeNode) => n.kind !== 'group' || !!n.file;
const WORDS: Record<string, [string, string]> = {
  s: ['structure', 'structures'], c: ['span', 'spans'], r: ['access road', 'access roads'], x: ['line crossing', 'line crossings'],
  z: ['land use', 'land uses'], n: ['note', 'notes'], i: ['drawing item', 'drawing items'],
};
export function countWords(keys: string[]): string {
  const n: Record<string, number> = {};
  for (const k of keys) n[k[0]] = (n[k[0]] ?? 0) + 1;
  return Object.keys(WORDS).filter((k) => n[k]).map((k) => `${n[k].toLocaleString()} ${WORDS[k][n[k] === 1 ? 0 : 1]}`).join(', ');
}
/** What deleting these nodes takes away: the objects, the folders, and what follows from it. */
export function deletePlan(nodes: TreeNode[]) {
  const s = useStore.getState();
  const objects = new Set(nodes.flatMap(objectsOf));
  const folders: string[] = [];
  const inLines = new Set<string>();
  walkTree(nodes, (n) => {
    if (n.kind === 'folder') folders.push(n.key.slice(2));
    if (n.kind === 'line') objectsOf(n).forEach((k) => { if (k[0] === 's') inLines.add(k); });
  });
  // a tower that also carries another line stays with that line
  let kept = 0;
  const other = new Set<string>();
  for (const sp of Object.values(s.spans)) if (!objects.has(keyOf('c', sp.id))) { other.add(keyOf('s', sp.a)); other.add(keyOf('s', sp.b)); }
  for (const k of inLines) if (other.has(k)) { objects.delete(k); kept++; }
  const extra = Object.values(s.spans).filter((sp) => !objects.has(keyOf('c', sp.id)) && (objects.has(keyOf('s', sp.a)) || objects.has(keyOf('s', sp.b)))).length;
  return { objects: [...objects], folders, kept, extra };
}
/** One object goes at once: the message about it has Undo. A line, a folder or several objects are asked about first. */
export const goesAtOnce = (nodes: TreeNode[]) => { const o = outermost(nodes).filter(canDelete); return o.length === 1 && !o[0].children && o[0].kind !== 'group'; };
export function remove(nodes: TreeNode[]) {
  if (goesAtOnce(nodes)) useStore.getState().removeObjects(objectsOf(outermost(nodes).filter(canDelete)[0]), []);
  else ask('delete', nodes);
}
/** The dots say that a question comes first. */
export const deleteWord = (nodes: TreeNode[]) => (goesAtOnce(nodes) ? 'Delete' : 'Delete…');
export const ask = (kind: 'delete' | 'move', nodes: TreeNode[]) => {
  const keys = outermost(nodes).filter(kind === 'delete' ? canDelete : canMove).map((n) => n.key);
  if (keys.length) useExplorerUi.setState({ dialog: { kind, keys } });
};
