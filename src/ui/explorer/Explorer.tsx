import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { currentTree, TreeNode, walkTree } from '../../core/explorerTree';
import { useStore } from '../../core/store';
import { openKmlImport } from '../ImportDialog';
import { moveTime } from '../motion';
import {
  ask, canDelete, canDrop, canMove, canRename, choose, isOpen, maxName, newFolder, nodesOf, outermost, ownName, parentsOf, rename, renameProblem, setOpen,
  shownOf, toggleShown, useExplorerUi, zoomTo,
} from './actions';
import { Menu } from './Menu';
import { useSelectedNodes } from './Properties';
import { TreeIcon } from './TreeIcon';
import './explorer.css';
import { Icon } from '../Icons';

// The Project Explorer: the project's objects as a tree beside the map. Only the rows in
// sight are drawn, so thousands of structures scroll freely.

const ROW = window.matchMedia('(pointer: coarse)').matches ? 34 : 24;
const SPARE = 8;
/** What is being dragged. Kept here because the row it came from may scroll out of the page. */
let dragged: string[] = [];

export function Explorer() {
  const tree = useStore(() => currentTree());
  const open = useStore((s) => s.treeOpen);
  const chosen = useSelectedNodes();
  const renaming = useExplorerUi((s) => s.renaming);
  const [q, setQ] = useState('');
  const [finding, setFinding] = useState(false);
  /** Folders opened by the search only; they close again with it. */
  const [found, setFound] = useState<Set<string>>(new Set());
  const [hit, setHit] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; keys: string[] } | null>(null);
  const [drop, setDrop] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, h: 400 });

  const word = finding ? q.trim().toLowerCase() : '';
  const hits = useMemo(() => {
    const out: TreeNode[] = [];
    if (word) walkTree(tree.top, (n) => { if (n.name.toLowerCase().includes(word)) out.push(n); });
    return out;
  }, [tree, word]);
  const now = hits.length ? hits[Math.min(hit, hits.length - 1)] : null;

  const isOn = (n: TreeNode) => found.has(n.key) || isOpen(n, open);
  const rows = useMemo(() => {
    const out: { n: TreeNode; depth: number }[] = [];
    const add = (list: TreeNode[], depth: number) => list.forEach((n) => {
      out.push({ n, depth });
      if (n.children && isOn(n)) add(n.children, depth + 1);
    });
    add(tree.top, 0);
    return out;
  }, [tree, open, found]); // eslint-disable-line react-hooks/exhaustive-deps
  const picked = useMemo(() => new Set(chosen.map((n) => n.key)), [chosen]);
  const sel = chosen.length === 1 ? chosen[0].key : null;
  /** While a folder opens or closes: the folder whose rows fade in, or the rows fading out. */
  const [fade, setFade] = useState<{ under: string | null; gone: { n: TreeNode; depth: number; y: number }[] } | null>(null);
  const folding = useRef(0);
  useEffect(() => () => window.clearTimeout(folding.current), []);
  /** Every click adds or takes out, for touch screens and for picking many. */
  const [several, setSeveral] = useState(false);
  /** Where a Shift+click range starts. */
  const from = useRef<string | null>(null);

  // ---------------------------------------------------------------- keeping things in sight
  const [aim, setAim] = useState<string | null>(null);
  const reveal = (n: TreeNode) => { setOpen(parentsOf(n), true); setAim(n.key); };
  // picked on the map (or anywhere else): open its folders and bring its row into sight
  const last = chosen.length ? chosen[chosen.length - 1].key : null;
  const had = useRef(new Set<string>());
  useEffect(() => {
    const before = had.current;
    had.current = picked;
    // taking one out of the selection leaves the list where it is
    const n = last && !before.has(last) && currentTree().byKey.get(last);
    if (n) { reveal(n); setCursor(n.key); if (picked.size === 1) from.current = n.key; }
  }, [picked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (now) setAim(now.key); }, [now?.key]);
  useEffect(() => { if (renaming) { const n = currentTree().byKey.get(renaming); if (n) reveal(n); } }, [renaming]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!aim || !el || !el.clientHeight) return; // folded away: when it shows again
    const i = rows.findIndex((r) => r.n.key === aim);
    if (i < 0) return;
    const y = i * ROW;
    if (y < el.scrollTop) el.scrollTop = Math.max(0, y - ROW);
    else if (y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = y + 2 * ROW - el.clientHeight;
    setAim(null);
  }, [aim, rows, view.h]);
  useLayoutEffect(() => {
    const el = box.current!;
    const see = () => setView({ top: el.scrollTop, h: el.clientHeight });
    see();
    const ro = new ResizeObserver(see);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---------------------------------------------------------------- search
  useEffect(() => {
    setHit(0);
    setFound(new Set(hits.flatMap(parentsOf)));
  }, [word]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = (d: number) => {
    if (!hits.length) return;
    const i = (Math.min(hit, hits.length - 1) + d + hits.length) % hits.length;
    setHit(i);
    pick(hits[i]);
  };
  const stopFinding = () => { setFinding(false); setQ(''); setFound(new Set()); const n = nodesOf(sel ? [sel] : [])[0]; if (n) setAim(n.key); };

  // ---------------------------------------------------------------- rows
  const fold = (n: TreeNode, on = !isOn(n)) => {
    // the rows below slide; the ones of this folder fade in or out
    const i = shown.findIndex((r) => r.n.key === n.key);
    let end = i + 1;
    while (end < shown.length && shown[end].depth > shown[i].depth) end++;
    const ms = moveTime(180);
    if (ms) {
      window.clearTimeout(folding.current);
      setFade(on ? { under: n.key, gone: [] } : { under: null, gone: i < 0 ? [] : shown.slice(i + 1, end).map((r, j) => ({ ...r, y: (first + i + 1 + j) * ROW })) });
      folding.current = window.setTimeout(() => setFade(null), ms);
    }
    if (found.has(n.key)) { const f = new Set(found); f.delete(n.key); setFound(f); }
    setOpen([n.key], on);
  };
  const pick = (n: TreeNode) => { setCursor(n.key); from.current = n.key; choose(n); };
  const toggle = (n: TreeNode) => { setCursor(n.key); from.current = n.key; useStore.getState().toggleKey(n.key); };
  /** Select the rows from where the range started to this one; `add` keeps what was selected. */
  const range = (n: TreeNode, add = false) => {
    const at = rows.findIndex((r) => r.n.key === from.current);
    const to = rows.findIndex((r) => r.n === n);
    if (at < 0) return pick(n);
    const part = at <= to ? rows.slice(at, to + 1) : rows.slice(to, at + 1).reverse();
    // the headings between them are not objects
    const keys = part.filter((r) => r.n.kind !== 'group' || r.n.file).map((r) => r.n.key);
    setCursor(n.key);
    useStore.getState().chooseMany(add ? [...[...picked].filter((k) => !keys.includes(k)), ...keys] : keys);
  };
  const click = (n: TreeNode, e: React.MouseEvent) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.shiftKey) range(n, ctrl || several);
    else if (ctrl || several) toggle(n);
    else pick(n);
  };
  /** The nodes an action on a row is about: all the selected ones when it is one of them. */
  const about = (n: TreeNode) => (chosen.length > 1 && picked.has(n.key) ? chosen : [n]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.altKey || !rows.length) return;
    const i = rows.findIndex((r) => r.n.key === cursor);
    const n = rows[i]?.n;
    if (e.ctrlKey || e.metaKey) {
      const all = e.key.toLowerCase() === 'a';
      if (!all && (e.key !== ' ' || !n)) return;
      e.preventDefault();
      e.stopPropagation();
      // all the matches of a search, else every open row
      if (all) useStore.getState().chooseMany((word ? hits : rows.map((r) => r.n)).filter((q) => q.kind !== 'group' || q.file).map((q) => q.key));
      else toggle(n);
      return;
    }
    const go = (j: number) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, j))];
      if (e.shiftKey) { from.current ??= cursor; range(r.n); } else from.current = r.n.key;
      setCursor(r.n.key);
      setAim(r.n.key);
    };
    const page = Math.max(1, Math.floor(view.h / ROW) - 1);
    const act: Record<string, () => void> = {
      ArrowDown: () => go(i + 1),
      ArrowUp: () => go(i < 0 ? 0 : i - 1),
      PageDown: () => go(i + page),
      PageUp: () => go(i - page),
      Home: () => go(0),
      End: () => go(rows.length - 1),
      ArrowRight: () => { if (n?.children) { if (isOn(n)) go(i + 1); else fold(n, true); } },
      ArrowLeft: () => { if (n?.children && isOn(n)) fold(n, false); else if (n?.parent) { setCursor(n.parent.key); setAim(n.parent.key); } },
      Enter: () => { if (n) { if (picked.has(n.key)) zoomTo(about(n)); else pick(n); } },
      ' ': () => { if (n && n.total) toggleShown(about(n)); },
      F2: () => { if (n && canRename(n)) useExplorerUi.setState({ renaming: n.key }); },
      Delete: () => { if (n && about(n).every(canDelete)) ask('delete', about(n)); },
      ContextMenu: () => { if (n) openMenu(n); },
    };
    const run = e.key === 'F10' && e.shiftKey ? act.ContextMenu : act[e.key];
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };
  const openMenu = (n: TreeNode, at?: { x: number; y: number }) => {
    setCursor(n.key);
    const r = document.getElementById(rowId(n.key))?.getBoundingClientRect();
    setMenu({ ...(at ?? { x: (r?.left ?? 0) + 40, y: r?.bottom ?? 0 }), keys: about(n).map((m) => m.key) });
  };

  // ---------------------------------------------------------------- drag and drop
  /** Where a drop on this row would go: a folder id, null for the usual place, undefined for nowhere. */
  const target = (n: TreeNode | null): string | null | undefined => {
    let at = n;
    while (at && at.kind !== 'folder') at = at.parent ?? null;
    const to = at ? at.key.slice(2) : null;
    return canDrop(dragged, to) ? to : undefined;
  };
  const over = (e: React.DragEvent, n: TreeNode | null) => {
    if (!dragged.length) return;
    e.stopPropagation();
    const to = target(n);
    setDrop(to === undefined ? null : to ? `f:${to}` : 'top');
    if (to === undefined) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };
  const onDrop = (e: React.DragEvent, n: TreeNode | null) => {
    if (!dragged.length) return;
    e.preventDefault();
    e.stopPropagation();
    const to = target(n);
    if (to !== undefined) useStore.getState().moveTo(dragged, to);
    dragged = [];
    setDrop(null);
  };

  const first = Math.max(0, Math.floor(view.top / ROW) - SPARE);
  const shown = rows.slice(first, Math.ceil((view.top + view.h) / ROW) + SPARE);
  const selFolder = sel?.startsWith('f:') ? sel.slice(2) : undefined;

  return (
    <div className="xt" onContextMenu={(e) => { if (!(e.target as HTMLElement).closest('input')) e.preventDefault(); }}>
      <div className="xt-bar">
        {finding ? (
          <div className="xt-find" role="search">
            <input autoFocus value={q} placeholder="Find by name" aria-label="Find by name in the project" onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') { e.preventDefault(); if (now && !picked.has(now.key)) pick(now); else step(e.shiftKey ? -1 : 1); }
                if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
                if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
                if (e.key === 'Escape') { stopFinding(); box.current?.focus(); }
              }} />
            <span className="xt-n" role="status">{word ? (hits.length ? `${Math.min(hit, hits.length - 1) + 1}/${hits.length}` : 'None') : ''}</span>
            <button onClick={() => step(-1)} disabled={!hits.length} title="Previous match (↑)" aria-label="Previous match"><Icon name="chevron" turn="up" /></button>
            <button onClick={() => step(1)} disabled={!hits.length} title="Next match (↓)" aria-label="Next match"><Icon name="chevron" turn="down" /></button>
            <button onClick={stopFinding} title="Close the search (Esc)" aria-label="Close the search"><Icon name="close" /></button>
          </div>
        ) : (
          <>
            <button onClick={() => setFinding(true)} title="Find by name" aria-label="Find by name"><Icon name="search" /></button>
            <button onClick={() => newFolder(selFolder)} title={selFolder ? 'New folder inside the selected folder' : 'New folder'} aria-label="New folder"><Icon name="newFolder" /></button>
            <button onClick={openKmlImport} title="Import a Google Earth .kmz / .kml" aria-label="Import a Google Earth file"><Icon name="importFile" /></button>
            <button className="xt-several" aria-pressed={several} onClick={() => setSeveral(!several)} title={several ? 'Stop selecting several' : 'Select several: each click adds or takes out (or use Ctrl+click and Shift+click)'} aria-label="Select several"><Icon name="several" /></button>
          </>
        )}
      </div>
      <div
        ref={box} className={`xt-list${drop === 'top' ? ' drop' : ''}`} role="tree" aria-multiselectable aria-label="Project" tabIndex={0} aria-activedescendant={cursor && rows.some((r) => r.n.key === cursor) ? rowId(cursor) : undefined}
        onScroll={(e) => setView({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })}
        onKeyDown={onKey} onDragOver={(e) => over(e, null)} onDrop={(e) => onDrop(e, null)}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}
        onContextMenu={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).className === 'xt-rows') setMenu({ x: e.clientX, y: e.clientY, keys: [] }); }}
      >
        {!rows.length && <p className="muted small xt-empty">Nothing here yet. Structures, conductors, roads and drawings appear in this list as you add them.</p>}
        <div className="xt-rows" style={{ height: rows.length * ROW }}>
          {shown.map(({ n, depth }, i) => (
            <TreeRow
              key={n.key} n={n} depth={depth} y={(first + i) * ROW} open={isOn(n)} selected={picked.has(n.key)} cursor={cursor === n.key} word={word} now={now === n} fresh={!!fade?.under && parentsOf(n).includes(fade.under)}
              drop={drop === n.key} renaming={renaming === n.key}
              onFold={() => fold(n)}
              several={several} onPick={(e) => click(n, e)}
              onMenu={(at) => openMenu(n, at)}
              onEye={() => toggleShown(about(n))}
              onDrag={() => { const all = outermost(about(n)).filter(canMove); dragged = all.map((m) => m.key); return all.length; }}
              onDragEnd={() => { dragged = []; setDrop(null); }}
              onOver={(e) => over(e, n)} onDrop={(e) => onDrop(e, n)}
              onDone={() => { useExplorerUi.setState({ renaming: null }); box.current?.focus(); }}
            />
          ))}
          {fade?.gone.map(({ n, depth, y }) => (
            <div key={`gone-${n.key}`} className="xt-row gone" aria-hidden style={{ top: y, height: ROW, paddingLeft: 2 + depth * 13 }}><span className="xt-fold" /><TreeIcon kind={n.file ? 'folder' : n.kind} color={n.color} /><span className="xt-name">{n.name}</span></div>
          ))}
        </div>
      </div>
      {chosen.length > 1 && <SelectionBar nodes={chosen} onClear={() => { useStore.getState().choose(null); setSeveral(false); }} />}
      {menu && <Menu at={menu} keys={menu.keys} onClose={(back) => { setMenu(null); if (back) box.current?.focus(); }} />}
    </div>
  );
}

/** What can be done to everything selected, below the list. */
function SelectionBar({ nodes, onClear }: { nodes: TreeNode[]; onClear: () => void }) {
  const vis = shownOf(nodes);
  const eye = vis === 'all' ? 'Hide them on the map' : 'Show them on the map';
  return (
    <div className="xt-sel" role="toolbar" aria-label="Selected objects">
      <span role="status">{nodes.length.toLocaleString()} selected</span>
      {vis && <button onClick={() => toggleShown(nodes)} title={eye} aria-label={eye}><Eye vis={vis} /></button>}
      <button onClick={() => zoomTo(nodes)} title="Zoom to them" aria-label="Zoom to them"><Icon name="target" /></button>
      <button disabled={!nodes.every(canMove)} onClick={() => ask('move', nodes)} title="Move them to a folder" aria-label="Move them to a folder"><Icon name="moveToFolder" /></button>
      <button disabled={!nodes.every(canDelete)} onClick={() => ask('delete', nodes)} title="Delete them" aria-label="Delete them"><Icon name="trash" /></button>
      <button onClick={onClear} title="Clear the selection (Esc)" aria-label="Clear the selection"><Icon name="close" /></button>
    </div>
  );
}

const rowId = (key: string) => `xt-${key}`;
/** Open and crossed eye on top of each other: one fades into the other. */
const Eye = ({ vis }: { vis: 'all' | 'some' | 'none' }) => <span className={`eyes ${vis}`}><Icon name={vis === 'some' ? 'eyeSome' : 'eye'} /><Icon name="eyeOff" /></span>;
const EYE_TITLE = { all: 'Hide on the map', some: 'Some of it is hidden: show all', none: 'Show on the map' };

function TreeRow({ n, depth, y, open, selected, cursor, word, now, fresh, drop, renaming, several, onFold, onPick, onMenu, onEye, onDrag, onDragEnd, onOver, onDrop, onDone }: {
  n: TreeNode; depth: number; y: number; open: boolean; selected: boolean; cursor: boolean; word: string; now: boolean; fresh: boolean; drop: boolean; renaming: boolean;
  onFold: () => void; onPick: (e: React.MouseEvent) => void; onMenu: (at: { x: number; y: number }) => void; onEye: () => void; onDrag: () => number; several: boolean; onDragEnd: () => void;
  onOver: (e: React.DragEvent) => void; onDrop: (e: React.DragEvent) => void; onDone: () => void;
}) {
  const vis = shownOf([n]);
  const at = word ? n.name.toLowerCase().indexOf(word) : -1;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div
      id={rowId(n.key)} role="treeitem" aria-level={depth + 1} aria-selected={selected} aria-expanded={n.children ? open : undefined} aria-label={`${n.name}${vis === 'none' ? ', hidden' : vis === 'some' ? ', partly hidden' : ''}`}
      className={`xt-row${selected ? ' on' : ''}${cursor ? ' cursor' : ''}${drop ? ' drop' : ''}${vis === 'none' ? ' off' : ''}${depth ? '' : ' top'}${fresh ? ' fresh' : ''}`}
      style={{ top: y, height: ROW, paddingLeft: 2 + depth * 13, '--deep': `${depth * 13}px` } as React.CSSProperties}
      title={n.info ? `${n.name} · ${n.info}` : n.name}
      draggable={canMove(n) && !renaming}
      onClick={onPick} onDoubleClick={(e) => { if (!several && !e.ctrlKey && !e.metaKey && !e.shiftKey) zoomTo([n]); }}
      onContextMenu={(e) => { if (!renaming) onMenu({ x: e.clientX, y: e.clientY }); }}
      onDragStart={(e) => { const count = onDrag(); e.dataTransfer.setData('text/plain', count > 1 ? `${count} objects` : n.name); e.dataTransfer.effectAllowed = 'move'; }}
      onDragEnd={onDragEnd} onDragOver={onOver} onDrop={onDrop}
    >
      {n.children?.length
        ? <button className="xt-fold" tabIndex={-1} onClick={(e) => { stop(e); onFold(); }} onDoubleClick={stop} aria-label={open ? 'Close' : 'Open'}><Icon name="chevron" turn={open ? 'down' : undefined} /></button>
        : <span className="xt-fold" />}
      {several && <span className={`xt-check${selected ? ' on' : ''}`} aria-hidden>{selected && <Icon name="check" />}</span>}
      <TreeIcon kind={n.file ? 'folder' : n.kind} open={open} color={n.color} />
      {renaming ? <NameBox n={n} onDone={onDone} /> : (
        <span className="xt-name">{at < 0 ? n.name : <>{n.name.slice(0, at)}<mark className={now ? 'now' : ''}>{n.name.slice(at, at + word.length)}</mark>{n.name.slice(at + word.length)}</>}</span>
      )}
      {!renaming && n.children && <span className="xt-count">{n.count.toLocaleString()}</span>}
      {!renaming && (
        <span className="xt-tools">
          <button tabIndex={-1} className="xt-more" onClick={(e) => { stop(e); const r = e.currentTarget.getBoundingClientRect(); onMenu({ x: r.left, y: r.bottom }); }} onDoubleClick={stop} title="More" aria-label={`Actions for ${n.name}`}><Icon name="dots" /></button>
          {vis ? <button tabIndex={-1} className={`xt-eye ${vis}`} onClick={(e) => { stop(e); onEye(); }} onDoubleClick={stop} title={EYE_TITLE[vis]} aria-label={EYE_TITLE[vis]}><Eye vis={vis} /></button> : <span className="xt-eye" />}
        </span>
      )}
    </div>
  );
}

function NameBox({ n, onDone }: { n: TreeNode; onDone: () => void }) {
  const [v, setV] = useState(() => ownName(n));
  const done = useRef(false);
  const err = renameProblem(n, v);
  const end = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    if (keep) rename(n, v);
    onDone();
  };
  return (
    <input
      className="xt-rename" autoFocus value={v} maxLength={maxName(n)} placeholder={ownName(n) ? undefined : n.name} aria-label={`Name of ${n.name}`} aria-invalid={!!err} title={err ?? undefined}
      onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} onBlur={() => end(!err)}
      onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !err) { e.preventDefault(); end(true); }
        if (e.key === 'Escape') end(false);
      }}
    />
  );
}
