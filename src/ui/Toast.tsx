import { useEffect, useRef, useState } from 'react';
import { isBackground, structureTag, undo, useStore } from '../core/store';
import { runtime } from '../map/runtime';
import { useBusy } from './busy';
import { countWords } from './explorer/actions';

// Messages over the drawing: "Deleted T-005 · Undo" after something is hidden or deleted, however
// it was done, and what a long task is doing.

type State = ReturnType<typeof useStore.getState>;
const SHOWN_MS = 5000;
/** Changes this close together are one step to undo (see the undo steps in core/store.ts). */
const SAME_ACTION_MS = 250;

/** What a step to undo can hold. */
const PARTS = ['structures', 'spans', 'roads', 'overlays', 'crossings', 'zones', 'notes', 'explorer', 'crs', 'design', 'sheet', 'ground'] as const;
const KINDS = [['s', 'structures'], ['c', 'spans'], ['r', 'roads'], ['x', 'crossings'], ['z', 'zones'], ['n', 'notes']] as const;

const lost = (now: object, was: object) => (now === was ? [] : Object.keys(was).filter((id) => !(id in now)));
const itemsOf = (s: State) => new Map(s.overlays.flatMap((o) => o.items.map((it) => [it.id!, { name: it.name, off: !o.visible || !!it.hidden }] as const)));

const nameOf = (s: State, key: string, items: ReturnType<typeof itemsOf>) => {
  const id = key.slice(2);
  if (key[0] === 's') return structureTag(s.structures[id]);
  if (key[0] === 'r') return s.roads[id].name || undefined;
  if (key[0] === 'i') return items.get(id)?.name || undefined;
  return undefined;
};
const words = (s: State, keys: string[], items: ReturnType<typeof itemsOf>) => (keys.length === 1 && nameOf(s, keys[0], items)) || countWords(keys);

/** The message for a change, or null when nothing was hidden or deleted. */
export function messageFor(s: State, p: State): string | null {
  // everything is new: another project or a backup was opened
  if (s.projectId !== p.projectId || s.loads !== p.loads || (s.design !== p.design && s.explorer !== p.explorer && s.notes !== p.notes)) return null;
  const gone: string[] = [];
  let added = false;
  for (const [k, part] of KINDS) {
    if (s[part] === p[part]) continue;
    gone.push(...lost(s[part], p[part]).map((id) => `${k}:${id}`));
    added ||= lost(p[part], s[part]).length > 0;
  }
  const was = s.overlays === p.overlays ? null : itemsOf(p);
  const now = s.overlays === p.overlays ? null : itemsOf(s);
  if (was && now) {
    for (const id of was.keys()) if (!now.has(id)) gone.push(`i:${id}`);
    for (const id of now.keys()) if (!was.has(id)) added = true;
  }
  const old = was ?? new Map();
  if (gone.length && !added) {
    // wires go with their structures: only count them on their own
    const main = gone.some((k) => k[0] === 's') ? gone.filter((k) => k[0] !== 'c') : gone;
    return `Deleted ${words(p, main, old)}`;
  }
  if (gone.length || added) return null;
  const folders = s.explorer.folders === p.explorer.folders ? [] : lost(s.explorer.folders, p.explorer.folders);
  if (folders.length) return folders.length === 1 ? `Deleted the folder ${p.explorer.folders[folders[0]].name}` : `Deleted ${folders.length} folders`;

  const hid = s.explorer.hidden === p.explorer.hidden ? [] : lost(p.explorer.hidden, s.explorer.hidden);
  if (s.roads !== p.roads) for (const id in s.roads) if (s.roads[id].hidden && !p.roads[id]?.hidden) hid.push(`r:${id}`);
  if (was && now) for (const [id, it] of now) if (it.off && !was.get(id)!.off) hid.push(`i:${id}`);
  const main = hid.some((k) => k[0] === 's') ? hid.filter((k) => k[0] !== 'c') : hid;
  return main.length ? `Hid ${words(s, main, now ?? new Map())}` : null;
}

export function Toast() {
  const [msg, setMsg] = useState<{ text: string; at: number } | null>(null);
  const [stay, setStay] = useState(false);
  const at = useRef(0);
  const busy = useBusy((b) => b.label);

  useEffect(() => useStore.subscribe((s, p) => {
    // undone or redone some other way: this message is no longer about the last step
    if (s.history.redo > p.history.redo) return setMsg(null);
    if (isBackground() || s.movingId || !PARTS.some((k) => s[k] !== p[k])) return;
    const text = messageFor(s, p);
    const now = performance.now();
    if (text) { at.current = now; setStay(false); setMsg({ text, at: now }); }
    // another step came after it: Undo would take that one back instead
    else if (now - at.current > SAME_ACTION_MS) setMsg(null);
  }), []);
  useEffect(() => {
    if (!msg || stay) return;
    const t = window.setTimeout(() => setMsg(null), SHOWN_MS);
    return () => window.clearTimeout(t);
  }, [msg, stay]);

  return (
    <div className="toasts">
      <div role="status">
        {msg && !busy && (
          <div key={msg.at} className="toast" onPointerEnter={() => setStay(true)} onPointerLeave={() => setStay(false)} onFocus={() => setStay(true)} onBlur={() => setStay(false)}>
            <span>{msg.text}</span>
            <button onClick={() => { setMsg(null); if (undo()) runtime.ctrl?.refresh(); }} aria-label={`Undo: ${msg.text}`}>Undo</button>
          </div>
        )}
        {busy && <div className="toast busy"><span>{busy}…</span><i aria-hidden /></div>}
      </div>
    </div>
  );
}
