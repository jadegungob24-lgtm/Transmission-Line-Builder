import { useState } from 'react';
import { currentTree, objectsOf, TreeNode } from '../../core/explorerTree';
import { useStore } from '../../core/store';
import {
  ask, canDelete, canMove, canRename, deleteWord, isOpen, isPlaced, newFolder, nodesOf, openProperties, outermost, remove, setOpen, shownOf, toggleShown, useExplorerUi, zoomTo,
} from './actions';
import { walkTree } from '../../core/explorerTree';
import { MenuBox, MenuItem, Spot, tidyItems } from '../ContextMenu';
import { noProfile, showInMap, showInProfile, showInSchedule } from '../locate';

// The menu of a row. Only what works for that row is listed.

function itemsFor(nodes: TreeNode[]): MenuItem[] {
  const s = useStore.getState();
  if (!nodes.length) return [{ icon: 'newFolder', label: 'New folder', run: () => newFolder() }];
  const n = nodes[0];
  const one = nodes.length === 1;
  const shown = shownOf(nodes);
  const out: MenuItem[] = [];
  if (one && n.kind === 'folder') out.push({ icon: 'newFolder', label: 'New folder inside', run: () => newFolder(n.key.slice(2)) }, null);
  if (one && canRename(n)) out.push({ icon: 'edit', label: 'Rename', key: 'F2', run: () => useExplorerUi.setState({ renaming: n.key }) });
  if (one && n.key[0] === 'i') out.push({ icon: 'copy', label: 'Duplicate', run: () => { const id = s.copyItem(n.key.slice(2)); if (id) s.choose(`i:${id}`); } });
  if (nodes.every(canMove)) {
    out.push({ icon: 'moveToFolder', label: 'Move to folder…', run: () => ask('move', nodes) });
    if (nodes.some(isPlaced)) out.push({ icon: 'moveToFolder', label: n.kind === 'folder' ? 'Move to the top' : 'Take out of the folder', run: () => s.moveTo(outermost(nodes).map((q) => q.key), null) });
  }
  out.push(null);
  if (shown) out.push({ icon: shown === 'all' ? 'eyeOff' : 'eye', label: shown === 'all' ? 'Hide' : shown === 'some' ? 'Show all' : 'Show', key: 'Space', run: () => toggleShown(nodes) });
  if (shown === 'some') out.push({ icon: 'eyeOff', label: 'Hide all', run: () => s.setVisible(nodes.flatMap(objectsOf), false) });
  if (nodes.some((q) => q.count)) out.push({ icon: 'locate', label: 'Zoom to', run: () => zoomTo(nodes) });
  if (one && n.kind === 'line') out.push({ icon: 'profile', label: 'Plan and profile', run: () => showInProfile({ kind: 'span', id: n.spans![0] }) });
  if (one && (n.key[0] === 's' || n.key[0] === 'c')) {
    const id = n.key.slice(2);
    const st = n.key[0] === 's';
    out.push({ icon: 'view3d', label: 'Show in 3D', run: () => showInMap([n.key], '3d') });
    out.push({ icon: 'profile', label: 'Show in plan and profile', off: (st && noProfile(id)) || undefined, run: () => showInProfile({ kind: st ? 'structure' : 'span', id }) });
    out.push({ icon: 'schedule', label: 'Show in tower schedule', run: () => showInSchedule(st ? id : s.spans[id].a) });
  }
  if (one && n.children) {
    const sts = objectsOf(n).filter((k) => k[0] === 's').map((k) => k.slice(2));
    if (sts.length > 1) out.push({ icon: 'several', label: `Select its ${sts.length.toLocaleString()} structures`, run: () => { s.chooseMany(sts.map((id) => `s:${id}`)); } });
    const inner: string[] = [];
    walkTree([n], (q) => { if (q.children) inner.push(q.key); });
    if (inner.length > 1) {
      const all = nodesOf(inner).every((q) => isOpen(q, s.treeOpen));
      out.push({ icon: all ? 'minus' : 'plus', label: all ? 'Close all inside' : 'Open all inside', run: () => setOpen(inner, !all) });
    }
  }
  if (nodes.every(canDelete)) out.push(null, { icon: 'trash', label: deleteWord(nodes), key: 'Del', danger: true, run: () => remove(nodes) });
  if (!one) out.push(null, { icon: 'close', label: 'Clear the selection', key: 'Esc', run: () => s.choose(null) });
  if (one) out.push(null, { icon: 'properties', label: 'Properties', run: () => openProperties(n.key) });
  return out;
}

export const menuFor = (nodes: TreeNode[]) => tidyItems(itemsFor(nodes));

export function Menu({ at, keys, onClose }: { at: Spot; keys: string[]; onClose: (refocus: boolean) => void }) {
  const [items] = useState(() => menuFor(keys.flatMap((k) => currentTree().byKey.get(k) ?? [])));
  return <MenuBox at={at} items={items} onClose={onClose} />;
}
