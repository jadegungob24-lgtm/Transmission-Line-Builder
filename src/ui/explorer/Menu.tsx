import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { currentTree, objectsOf, TreeNode } from '../../core/explorerTree';
import { useStore } from '../../core/store';
import {
  ask, canDelete, canMove, canRename, isOpen, isPlaced, newFolder, nodesOf, openProperties, outermost, setOpen, shownOf, toggleShown, useExplorerUi, zoomTo,
} from './actions';
import { walkTree } from '../../core/explorerTree';
import type { IconName } from '../iconData';
import { Icon } from '../Icons';

// The menu of a row. Only what works for that row is listed.

type Item = { icon: IconName; label: string; key?: string; danger?: boolean; run: () => void } | null;

function itemsFor(nodes: TreeNode[]): Item[] {
  const s = useStore.getState();
  if (!nodes.length) return [{ icon: 'newFolder', label: 'New folder', run: () => newFolder() }];
  const n = nodes[0];
  const one = nodes.length === 1;
  const shown = shownOf(nodes);
  const out: Item[] = [];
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
  if (nodes.some((q) => q.count)) out.push({ icon: 'target', label: 'Zoom to', run: () => zoomTo(nodes) });
  if (one && n.kind === 'line') out.push({ icon: 'profile', label: 'Plan and profile', run: () => s.set({ profileOf: { kind: 'span', id: n.spans![0] } }) });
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
  if (nodes.every(canDelete)) out.push(null, { icon: 'trash', label: 'Delete…', key: 'Del', danger: true, run: () => ask('delete', nodes) });
  if (!one) out.push(null, { icon: 'close', label: 'Clear the selection', key: 'Esc', run: () => s.choose(null) });
  if (one) out.push(null, { icon: 'properties', label: 'Properties', run: () => openProperties(n.key) });
  // no line at the ends, or two in a row
  return out.filter((it, i) => it || (i > 0 && i < out.length - 1 && out[i - 1]));
}

export function Menu({ at, keys, onClose }: { at: { x: number; y: number }; keys: string[]; onClose: (refocus: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  const [items] = useState(() => itemsFor(keys.flatMap((k) => currentTree().byKey.get(k) ?? [])));
  useLayoutEffect(() => {
    const r = box.current!.getBoundingClientRect();
    setPos({ x: Math.max(4, Math.min(at.x, window.innerWidth - r.width - 4)), y: Math.max(4, Math.min(at.y, window.innerHeight - r.height - 4)) });
    box.current!.querySelector('button')?.focus();
  }, [at]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) close.current(false); };
    const gone = () => close.current(false);
    window.addEventListener('pointerdown', out, true);
    window.addEventListener('wheel', out, true);
    window.addEventListener('blur', gone);
    window.addEventListener('resize', gone);
    return () => {
      window.removeEventListener('pointerdown', out, true);
      window.removeEventListener('wheel', out, true);
      window.removeEventListener('blur', gone);
      window.removeEventListener('resize', gone);
    };
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    const all = [...box.current!.querySelectorAll('button')];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    const go = (j: number) => { e.preventDefault(); all[(j + all.length) % all.length].focus(); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); onClose(true); }
  };
  return (
    <div ref={box} className="xt-menu panel" role="menu" aria-label="Actions" style={{ left: pos.x, top: pos.y }} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) => (it ? (
        <button key={i} role="menuitem" tabIndex={-1} className={it.danger ? 'danger' : ''} onClick={() => { onClose(true); it.run(); }}>
          <Icon name={it.icon} /><span>{it.label}</span>{it.key && <kbd>{it.key}</kbd>}
        </button>
      ) : <hr key={i} />))}
    </div>
  );
}
