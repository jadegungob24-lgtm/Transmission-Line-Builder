import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { currentTree } from '../../core/explorerTree';
import { keyOf } from '../../core/explorer';
import { crsTitle } from '../../core/crs';
import { roadsByStructure } from '../../core/roads';
import { selectedKeys, structureTag, useStore } from '../../core/store';
import { LineCache, scheduleData } from '../../network/scheduleData';
import { say, runExport } from '../actions';
import { MenuItem, openMenu } from '../ContextMenu';
import { Icon } from '../Icons';
import { showInMap, useAim } from '../locate';
import { objectItems } from '../objectMenu';
import { CrsSelect } from '../Ribbon';
import { buildRows, cellText, Col, COL_BY_ID, compare, copyText, FILTER_HELP, readFilter, Row, Shared } from './columns';
import { ColumnsMenu } from './ColumnsMenu';
import { Edit, planEdits, savePlan } from './edits';
import { viewToCsv, viewToXlsx } from './files';
import { FileDialog } from './FileDialog';
import { clampW, moveCol, setView, showCol, useView } from './view';
import './schedule.css';

// The tower schedule as a spreadsheet: every structure of the project, with what is typed for it
// and what is calculated. The rows are the project itself, so an edit here is an edit everywhere,
// and Ctrl+Z takes it back. The selected rows are the selection of the whole app.

const RH = 26;
const GUTTER = 40;
const SPARE = 6;
/** Room for a heading on two lines. */
const HEAD = 36;

interface Cell { id: string; col: string }
interface Editing extends Cell { text: string; /** Typing started it: arrows move on, as in a spreadsheet. */ quick: boolean }
type Sort = { col: string; down: boolean } | null;
const at = (c: Cell) => `${c.id}|${c.col}`;

/** A project of its own starts with its own filters, sorting and marks. */
export function SchedulePanel() {
  const loads = useStore((s) => s.loads);
  return <Schedule key={loads} />;
}

function Schedule() {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const design = useStore((s) => s.design);
  const crs = useStore((s) => s.crs);
  const roads = useStore((s) => s.roads);
  const meta = useStore((s) => s.explorer.lines);
  const moving = useStore((s) => s.movingId);
  const view = useView();
  const cache = useRef<LineCache>(new Map());

  // ---------------------------------------------------------------- rows
  // a structure being dragged on the map changes many times a second: the table follows when there is time
  const live = useMemo(() => ({ structures, spans, design, crs, roads, meta }), [structures, spans, design, crs, roads, meta]);
  const now = useDeferredValue(live);
  const data = useMemo(() => scheduleData(now.structures, now.spans, now.design, now.meta, now.crs, cache.current), [now]);
  const [lineKey, setLineKey] = useState<string | null>(null);
  const line = useMemo(() => { const i = lineKey ? data.lines.findIndex((l) => l.spans.includes(lineKey)) : -1; return i < 0 ? null : i; }, [data, lineKey]);
  const names = useMemo(() => {
    const by = new Map<string, string>();
    for (const n of currentTree().byKey.values()) if (n.kind === 'line') n.spans!.forEach((id) => by.set(id, n.name));
    return data.lines.map((l) => by.get(l.spans[0]) ?? `${structureTag(now.structures[l.route[0]])} – ${structureTag(now.structures[l.route[l.route.length - 1]])}`);
  }, [data, now]);
  const all = useMemo(() => {
    const shared: Shared = { structures: now.structures, spans: now.spans, design: now.design, crs: now.crs, roads: roadsByStructure(now.roads) };
    return buildRows(now.structures, shared, data, line, (k) => names[k]);
  }, [now, data, line, names]);

  const [sort, setSort] = useState<Sort>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const rows = useMemo(() => {
    const tests = Object.entries(filters).flatMap(([id, text]) => (COL_BY_ID[id] && readFilter(COL_BY_ID[id], text)) ?? []);
    let out = tests.length ? all.filter((r) => tests.every((t) => t(r))) : all;
    const c = sort && COL_BY_ID[sort.col];
    if (c) {
      const v = new Map(out.map((r) => [r, c.value(r)]));
      out = [...out].sort((a, b) => {
        const [x, y] = [v.get(a)!, v.get(b)!];
        // empty ones stay last both ways
        return x == null || y == null || !sort.down ? compare(x, y) : compare(y, x);
      });
    }
    return out;
  }, [all, filters, sort]);
  const rowAt = useMemo(() => new Map(rows.map((r, i) => [r.id, i])), [rows]);

  // ---------------------------------------------------------------- columns
  const cols = useMemo(() => view.order.filter((id) => view.shown[id]).map((id) => COL_BY_ID[id]), [view.order, view.shown]);
  const colAt = useMemo(() => new Map(cols.map((c, i) => [c.id, i])), [cols]);
  const width = (c: Col) => view.width[c.id] ?? c.width;
  const widths = cols.map(width);
  const lefts: number[] = [];
  let total = GUTTER;
  for (const w of widths) { lefts.push(total); total += w; }

  // ---------------------------------------------------------------- the part on the screen
  const box = useRef<HTMLDivElement>(null);
  const [port, setPort] = useState({ top: 0, h: 300 });
  const top = HEAD + (view.filters ? RH : 0);
  const some = Object.keys(structures).length > 0;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const see = () => { if (el.clientHeight) setPort({ top: el.scrollTop, h: el.clientHeight }); };
    see();
    const ro = new ResizeObserver(() => flushSync(see)); // before it is painted: no rows missing at the foot
    ro.observe(el);
    return () => ro.disconnect();
  }, [some]);
  const first = Math.max(0, Math.floor(port.top / RH) - SPARE);
  const shown = rows.slice(first, Math.ceil((port.top + port.h) / RH) + SPARE);

  // ---------------------------------------------------------------- the marked cells
  /** The cell the keyboard is on, and the opposite corner of the marked block. */
  const [mark, setMark] = useState<{ a: Cell; b: Cell } | null>(null);
  const block = useMemo(() => {
    if (!mark) return null;
    const [r0, r1, c0, c1] = [rowAt.get(mark.a.id), rowAt.get(mark.b.id), colAt.get(mark.a.col), colAt.get(mark.b.col)];
    if (r0 == null || r1 == null || c0 == null || c1 == null) return null;
    return { r0: Math.min(r0, r1), r1: Math.max(r0, r1), c0: Math.min(c0, c1), c1: Math.max(c0, c1), ar: r0, ac: c0, br: r1, bc: c1 };
  }, [mark, rowAt, colAt]);

  const into = useCallback((r: number, c?: number) => {
    const el = box.current;
    if (!el) return;
    const y = r * RH;
    const seen = el.clientHeight - top;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + RH > el.scrollTop + seen) el.scrollTop = y + RH - seen;
    if (c == null || c < 1) return;
    const x = lefts[c];
    const frozen = GUTTER + widths[0];
    if (x - frozen < el.scrollLeft) el.scrollLeft = x - frozen;
    else if (x + widths[c] > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.min(x - frozen, x + widths[c] - el.clientWidth);
  }, [top, total]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- one selection for the whole app
  const selKeys = useStore((s) => selectedKeys(s).join('\n'));
  const picked = useMemo(() => new Set(selKeys.split('\n').filter((k) => k[0] === 's').map((k) => k.slice(2))), [selKeys]);
  /** A selected span is marked at the structure it starts from. */
  const pickedSpans = useMemo(() => {
    const ids = new Set(selKeys.split('\n').filter((k) => k[0] === 'c').map((k) => k.slice(2)));
    const out = new Set<string>();
    if (ids.size) data.lines.forEach((l) => l.spans.forEach((id, i) => { if (ids.has(id)) out.add(l.route[i]); }));
    return out;
  }, [selKeys, data]);
  /** What this table selected itself, so it does not answer its own change. */
  const mine = useRef('');
  const select = (r0: number, r1: number) => {
    const part = rows.slice(Math.min(r0, r1), Math.max(r0, r1) + 1).map((r) => keyOf('s', r.id));
    // the one the block started from is the main one
    if (r1 < r0) part.reverse();
    const s = useStore.getState();
    const was = selectedKeys(s);
    if (was.length === part.length && part.every((k) => was.includes(k))) return;
    if (s.movingId) return;
    s.chooseMany(part);
    mine.current = selectedKeys(useStore.getState()).join('\n');
  };
  const last = selKeys.split('\n').pop() ?? '';
  const lastId = last[0] === 's' ? last.slice(2) : last[0] === 'c' ? [...pickedSpans][0] : undefined;
  useEffect(() => {
    if (!lastId || selKeys === mine.current) return;
    const r = rowAt.get(lastId);
    if (r == null) return;
    const col = last[0] === 'c' && colAt.has('ahead') ? 'ahead' : mark && colAt.has(mark.a.col) ? mark.a.col : 'name';
    setMark({ a: { id: lastId, col }, b: { id: lastId, col } });
    into(r);
  }, [selKeys]); // eslint-disable-line react-hooks/exhaustive-deps
  const outOfList = lastId && !rowAt.has(lastId) && structures[lastId] ? structures[lastId] : null;
  const showAll = () => { setFilters({}); if (lastId && line != null && !data.on.get(lastId)?.has(line)) setLineKey(null); if (lastId) setSeek(lastId); };

  // asked for from another view
  const aim = useAim((s) => s.schedule);
  const [seek, setSeek] = useState<string | null>(null);
  useEffect(() => {
    if (!aim) return;
    if (!rowAt.has(aim.id)) { setFilters({}); setLineKey(null); }
    useStore.getState().choose(keyOf('s', aim.id));
    setSeek(aim.id);
  }, [aim]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const r = seek != null ? rowAt.get(seek) : undefined;
    if (r == null || port.h < RH) return;
    into(r);
    setSeek(null);
    box.current?.focus({ preventScroll: true });
  }, [seek, rowAt, port.h, into]);

  const go = (r: number, c: number, grow = false) => {
    if (!rows.length) return;
    r = Math.max(0, Math.min(rows.length - 1, r));
    c = Math.max(0, Math.min(cols.length - 1, c));
    const cell = { id: rows[r].id, col: cols[c].id };
    setMark(grow && block ? { a: mark!.a, b: cell } : { a: cell, b: cell });
    into(r, c);
    select(grow && block ? block.ar : r, r);
  };

  // ---------------------------------------------------------------- editing
  const [editing, setEditing] = useState<Editing | null>(null);
  const [refused, setRefused] = useState<Map<string, string>>(new Map());
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (edits: Edit[], left = 0) => {
    if (busy) return;
    if (useStore.getState().movingId) return setNote({ text: 'Finish or cancel the move on the map first', ok: false });
    setBusy(true);
    try {
      const p = await planEdits(edits);
      savePlan(p);
      setRefused(new Map(p.refused.map((q) => [at(q), q.why])));
      const q = p.refused[0];
      const st = q && useStore.getState().structures[q.id];
      const parts = [
        p.changed > 1 ? `${p.changed.toLocaleString()} cells changed. Ctrl+Z takes it back.` : '',
        left ? `${left.toLocaleString()} calculated cell${left === 1 ? ' was' : 's were'} left alone.` : '',
        q ? `${p.refused.length > 1 ? `${p.refused.length.toLocaleString()} not accepted, the first: ` : ''}${st ? structureTag(st) : ''}, ${COL_BY_ID[q.col].label}: ${q.why}.` : '',
      ].filter(Boolean);
      setNote(parts.length ? { text: parts.join(' '), ok: !q } : null);
    } finally {
      setBusy(false);
    }
  };
  const begin = (r: number, c: number, text?: string) => {
    const row = rows[r];
    const col = cols[c];
    if (!row || !col) return;
    const why = !col.edit ? 'This is calculated, so it cannot be typed' : col.edit.off?.(row);
    if (why) return setNote({ text: `${structureTag(row.st)}, ${col.label}: ${why}.`, ok: false });
    setNote(null);
    into(r, c);
    setEditing({ id: row.id, col: col.id, text: text ?? col.edit!.from(row), quick: text != null });
  };
  /** Take the typed text. `fill` = into every marked cell of the column. */
  const commit = (text: string, step: [number, number] | null, fill = false) => {
    const e = editing;
    if (!e) return;
    setEditing(null);
    const r = rowAt.get(e.id);
    const c = colAt.get(e.col);
    const col = COL_BY_ID[e.col];
    if (fill && block) void run(rows.slice(block.r0, block.r1 + 1).filter((q) => !col.edit!.off?.(q)).map((q) => ({ id: q.id, col: e.col, text })));
    else if (r != null && text !== col.edit!.from(rows[r])) void run([{ id: e.id, col: e.col, text }]);
    if (step && r != null && c != null) go(r + step[0], c + step[1]);
    if (step || fill) box.current?.focus({ preventScroll: true });
  };
  const cancel = () => { setEditing(null); box.current?.focus({ preventScroll: true }); };

  const cells = function* (b = block) {
    if (!b) return;
    for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) yield { row: rows[r], col: cols[c], r, c };
  };
  const typable = (row: Row, col: Col) => !!col.edit && !col.edit.off?.(row);
  const clear = (b = block) => {
    const edits: Edit[] = [];
    let left = 0;
    for (const { row, col } of cells(b)) {
      // a structure always has a type and a place
      if (!typable(row, col) || col.edit!.options || col.id === 'easting' || col.id === 'northing') left++;
      else if (col.edit!.from(row) !== '') edits.push({ id: row.id, col: col.id, text: '' });
    }
    void run(edits, edits.length ? 0 : left);
  };
  const text = (b = block) => {
    if (!b) return '';
    return rows.slice(b.r0, b.r1 + 1).map((r) => cols.slice(b.c0, b.c1 + 1).map((c) => copyText(c, r)).join('\t')).join('\r\n');
  };
  const paste = (raw: string) => {
    if (!block) return;
    const table = fromClipboard(raw);
    if (!table.length) return;
    const edits: Edit[] = [];
    let left = 0;
    const one = table.length === 1 && table[0].length === 1;
    const put = (r: number, c: number, v: string) => {
      if (!rows[r] || !cols[c]) { left++; return; }
      if (typable(rows[r], cols[c])) edits.push({ id: rows[r].id, col: cols[c].id, text: v }); else left++;
    };
    if (one) for (const { r, c } of cells()) put(r, c, table[0][0]);
    else {
      table.forEach((l, i) => l.forEach((v, j) => put(block.r0 + i, block.c0 + j, v)));
      const [r, c] = [Math.min(rows.length, block.r0 + table.length) - 1, Math.min(cols.length, block.c0 + Math.max(...table.map((l) => l.length))) - 1];
      setMark({ a: { id: rows[block.r0].id, col: cols[block.c0].id }, b: { id: rows[r].id, col: cols[c].id } });
      select(block.r0, r);
    }
    void run(edits, left);
  };
  /** The top row of the block into the rows under it. */
  const fillDown = () => {
    if (!block || block.r0 === block.r1) return setNote({ text: 'Mark the cell to copy and the ones below it first', ok: false });
    const edits: Edit[] = [];
    let left = 0;
    for (const { row, col, r } of cells()) {
      if (r === block.r0) continue;
      if (!typable(row, col) || col.id === 'name' || col.id === 'easting' || col.id === 'northing') left++;
      else edits.push({ id: row.id, col: col.id, text: col.edit!.from(rows[block.r0]) });
    }
    void run(edits, left);
  };

  // ---------------------------------------------------------------- finding
  const find = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const hits = useMemo(() => {
    const w = q.trim().toLowerCase();
    if (!w) return [];
    const out: { r: number; c: number }[] = [];
    rows.forEach((r, i) => cols.forEach((c, j) => { if (cellText(c, r).toLowerCase().includes(w)) out.push({ r: i, c: j }); }));
    return out;
  }, [q, rows, cols]);
  const [hit, setHit] = useState(0);
  const jump = (d: number) => {
    if (!hits.length) return;
    const i = (hit + d + hits.length) % hits.length;
    setHit(i);
    go(hits[i].r, hits[i].c);
  };
  useEffect(() => { setHit(0); if (hits.length) go(hits[0].r, hits[0].c); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- keyboard
  const page = Math.max(1, Math.floor((port.h - top) / RH) - 1);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== box.current || e.altKey) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (ctrl) {
      const low = k.toLowerCase();
      if (low === 'a') { done(); if (rows.length) { setMark({ a: { id: rows[0].id, col: cols[0].id }, b: { id: rows[rows.length - 1].id, col: cols[cols.length - 1].id } }); select(0, rows.length - 1); } }
      else if (low === 'd') { done(); fillDown(); }
      else if (low === 'f') { done(); find.current?.focus(); find.current?.select(); }
      else if (k === 'Home') { done(); go(0, 0, e.shiftKey); }
      else if (k === 'End') { done(); go(rows.length - 1, cols.length - 1, e.shiftKey); }
      else if (k === 'ArrowDown' && block) { done(); go(rows.length - 1, block.bc, e.shiftKey); }
      else if (k === 'ArrowUp' && block) { done(); go(0, block.bc, e.shiftKey); }
      return; // the rest (undo, copy, paste) is not for here
    }
    const b = block;
    if (!b) { if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(k)) { done(); go(0, 0); } return; }
    const step = (dr: number, dc: number) => { done(); if (e.shiftKey) go(b.br + dr, b.bc + dc, true); else go(b.ar + dr, b.ac + dc); };
    switch (k) {
      case 'ArrowDown': return step(1, 0);
      case 'ArrowUp': return step(-1, 0);
      case 'ArrowLeft': return step(0, -1);
      case 'ArrowRight': return step(0, 1);
      case 'PageDown': return step(page, 0);
      case 'PageUp': return step(-page, 0);
      case 'Home': done(); return go(e.shiftKey ? b.br : b.ar, 0, e.shiftKey);
      case 'End': done(); return go(e.shiftKey ? b.br : b.ar, cols.length - 1, e.shiftKey);
      case 'Tab':
        // out of the table at its ends, so the keyboard is never caught in it
        if (e.shiftKey ? b.ac === 0 && b.ar === 0 : b.ac === cols.length - 1 && b.ar === rows.length - 1) return;
        done();
        if (e.shiftKey) return b.ac === 0 ? go(b.ar - 1, cols.length - 1) : go(b.ar, b.ac - 1);
        return b.ac === cols.length - 1 ? go(b.ar + 1, 0) : go(b.ar, b.ac + 1);
      case 'Enter': done(); return go(b.ar + (e.shiftKey ? -1 : 1), b.ac);
      case 'F2': done(); return begin(b.ar, b.ac);
      case 'Delete': case 'Backspace': done(); return clear();
      case 'Escape':
        if (refused.size || note) { done(); setRefused(new Map()); setNote(null); } else if (b.r0 !== b.r1 || b.c0 !== b.c1) { done(); go(b.ar, b.ac); }
        return;
      case 'ContextMenu': done(); return menuAt(b.ar, b.ac);
      case 'F10': if (e.shiftKey) { done(); menuAt(b.ar, b.ac); } return;
    }
    if (k.length === 1) { done(); begin(b.ar, b.ac, k); }
  };

  // ---------------------------------------------------------------- mouse
  const cellOf = (t: EventTarget | null) => {
    const el = t instanceof Element ? t.closest<HTMLElement>('[data-r]') : null;
    return el && { r: Number(el.dataset.r), c: Number(el.dataset.c) };
  };
  const onDown = (e: React.PointerEvent) => {
    const c = cellOf(e.target);
    if (!c || e.button !== 0 || (e.target as Element).closest('.sg-edit')) return;
    if (e.ctrlKey || e.metaKey) { useStore.getState().toggleKey(keyOf('s', rows[c.r].id)); mine.current = selectedKeys(useStore.getState()).join('\n'); return; }
    const row = c.c < 0; // the number at the side takes the whole row
    const from = e.shiftKey && block ? mark!.a : { id: rows[c.r].id, col: cols[row ? 0 : c.c].id };
    const startRow = e.shiftKey && block ? block.ar : c.r;
    let end = c.r;
    const grow = (r: number, col: number) => { end = r; setMark({ a: from, b: { id: rows[r].id, col: cols[row ? cols.length - 1 : Math.max(0, col)].id } }); };
    // a finger that moves is scrolling: only a tap marks
    const touch = e.pointerType === 'touch';
    if (!touch) grow(c.r, c.c);
    const el = box.current!;
    const pt = { x: e.clientX, y: e.clientY };
    // near an edge the table scrolls along
    const timer = touch ? 0 : window.setInterval(() => {
      const b = el.getBoundingClientRect();
      const dy = pt.y > b.bottom - 12 ? RH : pt.y < b.top + top ? -RH : 0;
      if (dy) { el.scrollTop += dy; over(); }
    }, 60);
    const over = () => { const t = cellOf(document.elementFromPoint(pt.x, pt.y)); if (t && rows[t.r]) grow(t.r, t.c); };
    const move = (ev: PointerEvent) => { pt.x = ev.clientX; pt.y = ev.clientY; over(); };
    const up = (ev: PointerEvent) => {
      window.clearInterval(timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (touch) { if (ev.type === 'pointercancel') return; grow(c.r, c.c); }
      select(startRow, end);
    };
    if (!touch) window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const onDouble = (e: React.MouseEvent) => {
    const c = cellOf(e.target);
    if (!c || (e.target as Element).closest('.sg-edit')) return;
    if (c.c >= 0 && typable(rows[c.r], cols[c.c])) begin(c.r, c.c);
    else showInMap([keyOf('s', rows[c.r].id)]);
  };
  const menuAt = (r: number, c: number, spot?: { x: number; y: number }) => {
    const row = rows[r];
    const inside = block && r >= block.r0 && r <= block.r1 && (c < 0 ? block.c0 === 0 && block.c1 === cols.length - 1 : c >= block.c0 && c <= block.c1);
    // elsewhere it is for that cell, or for the whole row from the number at the side
    const [c0, c1] = c < 0 ? [0, cols.length - 1] : [c, c];
    const own = inside ? block : { r0: r, r1: r, c0, c1, ar: r, ac: c0, br: r, bc: c1 };
    if (!inside) { setMark({ a: { id: row.id, col: cols[c0].id }, b: { id: row.id, col: cols[c1].id } }); if (!picked.has(row.id)) select(r, r); }
    const col = cols[Math.max(0, c)];
    const el = box.current!.querySelector(`[data-r="${r}"][data-c="${Math.max(0, c)}"]`)?.getBoundingClientRect();
    const items: MenuItem[] = [
      { icon: 'edit', label: `Edit ${col.label}`, key: 'F2', off: typable(row, col) ? undefined : col.edit?.off?.(row) ?? 'This is calculated', run: () => begin(r, Math.max(0, c)) },
      { icon: 'copy', label: 'Copy the cells', key: 'Ctrl+C', run: () => { void navigator.clipboard.writeText(text(own)).then(() => say('Copied'), () => say('The browser did not allow copying', false)); } },
      { icon: 'moveToFolder', label: 'Fill down', key: 'Ctrl+D', off: inside && block.r0 !== block.r1 ? undefined : 'Mark the cell to copy and the ones below it first', run: fillDown },
      { icon: 'close', label: 'Clear what was typed', key: 'Del', run: () => clear(own) },
      null,
      ...objectItems(keyOf('s', row.id), 'schedule'),
    ];
    openMenu(spot ?? { x: el?.left ?? 0, y: el?.bottom ?? 0 }, items);
  };

  // ---------------------------------------------------------------- headings
  const flip = (id: string) => setSort(sort?.col !== id ? { col: id, down: false } : sort.down ? null : { col: id, down: true });
  const resize = (e: React.PointerEvent, c: Col) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const w0 = width(c);
    const move = (ev: PointerEvent) => setView({ width: { ...useView.getState().width, [c.id]: clampW(w0 + ev.clientX - x0) } });
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  /** As wide as its longest text. */
  const fit = (c: Col) => {
    const g = document.createElement('canvas').getContext('2d')!;
    g.font = getComputedStyle(box.current!).font;
    const w = rows.reduce((m, r) => Math.max(m, g.measureText(cellText(c, r)).width), g.measureText(c.label).width + 14);
    setView({ width: { ...useView.getState().width, [c.id]: clampW(w + 18) } });
  };
  const [drop, setDrop] = useState<string | null>(null);
  const dragged = useRef<string | null>(null);
  const headMenu = (e: React.MouseEvent, c: Col) => {
    e.preventDefault();
    openMenu({ x: e.clientX, y: e.clientY }, [
      { icon: 'sort', label: 'Sort, smallest first', on: sort?.col === c.id && !sort.down, run: () => setSort({ col: c.id, down: false }) },
      { icon: 'sort', label: 'Sort, largest first', on: sort?.col === c.id && sort.down, run: () => setSort({ col: c.id, down: true }) },
      { icon: 'filter', label: 'Filter this column', run: () => { setView({ filters: true }); window.setTimeout(() => box.current?.querySelector<HTMLInputElement>(`[data-filter="${c.id}"]`)?.focus()); } },
      null,
      { icon: 'columns', label: 'Fit the width', run: () => fit(c) },
      { icon: 'eyeOff', label: 'Hide this column', off: c.id === 'name' ? 'The number always shows' : undefined, run: () => showCol(c.id, false) },
    ]);
  };

  // ---------------------------------------------------------------- the bar and the foot
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const [file, setFile] = useState(false);
  const outside = useMemo(() => all.filter((r) => r.place.outside).length, [all]);
  const flagged = useMemo(() => all.filter((r) => r.remark || r.on?.issues.length).length, [all]);
  const active = Object.values(filters).filter((t) => t.trim()).length;
  const sums = useMemo(() => {
    if (!block || (block.r0 === block.r1 && block.c0 === block.c1)) return null;
    let n = 0;
    let sum = 0;
    let filled = 0;
    for (let r = block.r0; r <= block.r1; r++) for (let c = block.c0; c <= block.c1; c++) {
      const v = cols[c].value(rows[r]);
      if (v != null && v !== '') filled++;
      if (cols[c].num && typeof v === 'number') { n++; sum += v; }
    }
    const f = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 3 });
    return { filled, text: n > 1 && block.c0 === block.c1 ? `Sum ${f(sum)} · Average ${f(sum / n)}` : '' };
  }, [block, rows, cols]);
  const exportMenu = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    const out = (run: () => unknown) => () => { try { void run(); } catch { say('Export failed. Please try again.', false); } };
    const none = rows.length ? undefined : 'No row is showing';
    openMenu({ x: r.left, y: r.bottom + 2 }, [
      { icon: 'excel', label: 'Tower schedule with formulas (Excel)', run: () => void runExport('xlsx') },
      { icon: 'structureList', label: 'Structure List (Excel)', run: () => void runExport('list') },
      { icon: 'googleEarth', label: 'Google Earth', run: () => void runExport('kmz') },
      { icon: 'autocad', label: 'AutoCAD', run: () => void runExport('dwg') },
      null,
      { icon: 'schedule', label: 'These rows and columns (Excel)', off: none, run: out(() => viewToXlsx(cols, rows)) },
      { icon: 'schedule', label: 'These rows and columns (CSV)', off: none, run: out(() => viewToCsv(cols, rows)) },
    ]);
  };

  if (!some) return <p className="dock-empty">No structures yet. Every tower, pole and station you plot is listed here with its coordinates.</p>;
  return (
    <div className="schedule sg-panel">
      <div className="dock-bar sg-bar">
        {data.lines.length > 1 && (
          <select className="crs-select" value={line == null ? '' : lineKey!} onChange={(e) => { setLineKey(e.target.value || null); setSort(null); }} aria-label="Line" title="All structures by number, or one line in its own order">
            <option value="">All structures</option>
            {data.lines.map((l, i) => <option key={l.key} value={l.key}>{names[i]}</option>)}
          </select>
        )}
        <span className="sg-find">
          <Icon name="search" />
          <input
            ref={find} value={q} placeholder="Find" aria-label="Find in the schedule" onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); jump(e.shiftKey ? -1 : 1); }
              if (e.key === 'Escape') { e.stopPropagation(); setQ(''); box.current?.focus({ preventScroll: true }); }
            }}
          />
          {q.trim() && <small className={hits.length ? 'muted' : 'bad'} role="status">{hits.length ? `${hit + 1} of ${hits.length.toLocaleString()}` : 'None'}</small>}
        </span>
        <button className={`btn${view.filters ? ' on' : ''}`} aria-pressed={view.filters} onClick={() => setView({ filters: !view.filters })} title="Show a filter box under each heading"><Icon name="filter" /> Filter{active ? ` (${active})` : ''}</button>
        <button className={`btn${menu ? ' on' : ''}`} aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget.getBoundingClientRect())} title="Choose the columns and their order"><Icon name="columns" /> Columns</button>
        <span className="tb-gap" />
        <label className="crs-pick"><span className="muted">Coordinates</span><CrsSelect value={crs} /></label>
        <button className="btn" onClick={() => setFile(true)} title="Bring typed values back from an Excel or CSV file"><Icon name="importFile" /> Update from file</button>
        <button className="btn" onClick={exportMenu} aria-haspopup="menu" title="Save the schedule as a file"><Icon name="excel" /> Export</button>
      </div>
      {outside > 0 && (
        <p className="crs-warn small">
          <Icon name="warning" /> {outside} {outside === 1 ? 'structure is' : 'structures are'} outside the valid area of {crs === 'auto' ? (outside === 1 ? 'the PTM zone used for its line' : 'the PTM zone used for their lines') : crsTitle(crs)}.
          {' Easting / Northing are still exact, but distortion grows outside the zone'}{crs === 'auto' ? '. A line keeps one zone, so its coordinates do not jump.' : '; pick the zone that covers the project.'}
        </p>
      )}
      <div
        ref={box} className="sg" role="grid" tabIndex={0} aria-label="Tower schedule" aria-rowcount={rows.length + 1} aria-colcount={cols.length + 1} aria-multiselectable aria-busy={busy}
        aria-activedescendant={block && !editing ? `sg-${rows[block.ar].id}-${cols[block.ac].id}` : undefined}
        onScroll={(e) => setPort({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })}
        onKeyDown={onKey} onPointerDown={onDown} onDoubleClick={onDouble}
        onContextMenu={(e) => { if ((e.target as Element).closest('input, select')) return; e.preventDefault(); const c = cellOf(e.target); if (c) menuAt(c.r, c.c, { x: e.clientX, y: e.clientY }); }}
        onCopy={(e) => { if (e.target !== box.current || !block) return; e.preventDefault(); e.clipboardData.setData('text/plain', text()); }}
        onPaste={(e) => { if (e.target !== box.current) return; e.preventDefault(); paste(e.clipboardData.getData('text/plain')); }}
      >
        <div className="sg-top" style={{ width: total }}>
          <div className="sg-head" role="row" aria-rowindex={1} style={{ height: HEAD }}>
            <span className="sg-c sg-n" style={{ width: GUTTER }} role="columnheader" aria-label="Row" />
            {cols.map((c, i) => (
              <span
                key={c.id} role="columnheader" aria-colindex={i + 2} aria-sort={sort?.col === c.id ? (sort.down ? 'descending' : 'ascending') : undefined}
                className={`sg-c sg-h${c.num ? ' r' : ''}${i ? '' : ' froz'}${drop === c.id ? ` drop${colAt.get(dragged.current ?? '')! < i ? ' after' : ''}` : ''}`} style={{ width: widths[i], left: i ? undefined : GUTTER }} title={`${c.title}. Click to sort, drag to move`}
                draggable={i > 0} onClick={() => flip(c.id)} onContextMenu={(e) => { e.stopPropagation(); headMenu(e, c); }}
                onDragStart={(e) => { dragged.current = c.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.label); }}
                onDragEnd={() => { dragged.current = null; setDrop(null); }}
                onDragOver={(e) => { if (!dragged.current || !i) return; e.preventDefault(); if (drop !== c.id) setDrop(c.id); }}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = dragged.current;
                  if (id && i) moveCol(id, colAt.get(id)! < i ? cols[i + 1]?.id ?? null : c.id);
                  dragged.current = null;
                  setDrop(null);
                }}
              >
                <b>{c.label}</b>{sort?.col === c.id && <Icon name="sort" className={sort.down ? 'desc' : 'asc'} />}
                <i className="sg-grip" onPointerDown={(e) => resize(e, c)} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => { e.stopPropagation(); fit(c); }} draggable onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }} title="Drag to resize, double-click to fit" />
              </span>
            ))}
          </div>
          {view.filters && (
            <div className="sg-head sg-filters" style={{ height: RH }}>
              <span className="sg-c sg-n" style={{ width: GUTTER }}>{active > 0 && <button onClick={() => setFilters({})} title="Clear all filters" aria-label="Clear all filters"><Icon name="close" /></button>}</span>
              {cols.map((c, i) => (
                <span key={c.id} className={`sg-c${i ? '' : ' froz'}`} style={{ width: widths[i], left: i ? undefined : GUTTER }}>
                  <input
                    data-filter={c.id} value={filters[c.id] ?? ''} placeholder={c.num ? '>300' : ''} aria-label={`Filter ${c.label}`} title={FILTER_HELP}
                    className={filters[c.id]?.trim() && !readFilter(c, filters[c.id]) ? 'wrong' : ''}
                    onChange={(e) => setFilters({ ...filters, [c.id]: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setFilters({ ...filters, [c.id]: '' }); } if (e.key === 'ArrowDown') { e.preventDefault(); box.current?.focus({ preventScroll: true }); if (!block) go(0, i); } }}
                  />
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="sg-body" style={{ height: rows.length * RH, width: total }}>
          {shown.map((r, i) => {
            const n = first + i;
            const inBlock = block && n >= block.r0 && n <= block.r1;
            const bad = refused.size ? cols.map((c) => refused.get(at({ id: r.id, col: c.id })) ?? '').join('\n') : '';
            return (
              <RowView
                key={r.id} r={r} n={n} y={n * RH} cols={cols} widths={widths.join()} c0={inBlock ? block.c0 : -1} c1={inBlock ? block.c1 : -1} ac={block?.ar === n ? block.ac : -1}
                on={picked.has(r.id)} span={pickedSpans.has(r.id)} moving={moving === r.id} refused={bad.trim() ? bad : ''}
                edit={editing?.id === r.id ? editing : null} commit={editing?.id === r.id ? commit : undefined} cancel={editing?.id === r.id ? cancel : undefined}
              />
            );
          })}
        </div>
      </div>
      <div className="sg-foot muted" role="status">
        <span>{rows.length === all.length ? `${all.length.toLocaleString()} structure${all.length === 1 ? '' : 's'}` : `${rows.length.toLocaleString()} of ${all.length.toLocaleString()} structures`}</span>
        {rows.length < all.length && <button className="link" onClick={() => setFilters({})}>Show all</button>}
        {picked.size > 1 && <span>{picked.size.toLocaleString()} selected</span>}
        {flagged > 0 && !note && <span className="bad">{flagged.toLocaleString()} over a limit</span>}
        {outOfList && <span>{structureTag(outOfList)} is selected but not in this list. <button className="link" onClick={showAll}>Show it</button></span>}
        {busy ? <span>Checking…</span> : note && <span className={note.ok ? '' : 'bad'}>{note.text}</span>}
        <span className="tb-gap" />
        {sums && <span>{sums.filled.toLocaleString()} cells{sums.text && ` · ${sums.text}`}</span>}
        <span className="sg-key"><i className="k-type" />Typed<i className="k-auto" />Standard<i className="k-calc" />Calculated</span>
      </div>
      {menu && <ColumnsMenu under={menu} onClose={() => setMenu(null)} />}
      {file && <FileDialog rows={all} onClose={() => setFile(false)} onDone={(t) => setNote({ text: t, ok: true })} />}
    </div>
  );
}

/** Cells as Excel puts them on the clipboard: tabs, lines, and quotes around cells with either in them. */
export function fromClipboard(raw: string): string[][] {
  const out: string[][] = [[]];
  let cell = '';
  let quoted = false;
  let started = false;
  const s = raw.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (!s && !raw) return [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) { if (ch !== '"') cell += ch; else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (ch === '"' && !started) { quoted = true; started = true; }
    else if (ch === '\t' || ch === '\n') { out[out.length - 1].push(cell); cell = ''; started = false; if (ch === '\n') out.push([]); }
    else { cell += ch; started = true; }
  }
  out[out.length - 1].push(cell);
  return out.map((l) => l.map((t) => t.replace(/\n/g, ' ')));
}

const RowView = memo(function RowView({ r, n, y, cols, widths, c0, c1, ac, on, span, moving, refused, edit, commit, cancel }: {
  r: Row; n: number; y: number; cols: Col[]; widths: string; c0: number; c1: number; ac: number; on: boolean; span: boolean; moving: boolean;
  /** Why each cell was not accepted, one line per column. */
  refused: string; edit: Editing | null;
  commit?: (text: string, step: [number, number] | null, fill?: boolean) => void; cancel?: () => void;
}) {
  const w = widths.split(',').map(Number);
  const no = refused ? refused.split('\n') : [];
  return (
    <div className={`sg-row${on ? ' on' : ''}${span ? ' ahead' : ''}${moving ? ' moving' : ''}`} role="row" aria-rowindex={n + 2} aria-selected={on} style={{ transform: `translateY(${y}px)` }}>
      <span className="sg-c sg-n" style={{ width: GUTTER }} data-r={n} data-c={-1} role="rowheader">{n + 1}</span>
      {cols.map((c, i) => {
        const text = cellText(c, r);
        const off = c.edit?.off?.(r);
        const auto = !!c.edit?.auto?.(r);
        const bad = c.bad?.(r);
        const why = no[i];
        const kind = !c.edit || off ? 'calc' : auto ? 'auto' : 'type';
        const doubt = !bad && c.doubt?.(r);
        const tip = why || bad || doubt || (text === '' ? c.blank?.(r) ?? off : undefined);
        return (
          <span
            key={c.id} id={`sg-${r.id}-${c.id}`} role="gridcell" aria-colindex={i + 2} aria-readonly={kind === 'calc'} aria-invalid={!!why || undefined} data-r={n} data-c={i} title={tip || (text.length * 7 > w[i] ? text : undefined)}
            className={`sg-c ${kind}${c.num ? ' r' : ''}${i ? '' : ' froz'}${i >= c0 && i <= c1 ? ' in' : ''}${i === ac ? ' at' : ''}${bad ? ' bad' : doubt ? ' doubt' : ''}${why ? ' no' : ''}${span && c.id === 'ahead' ? ' span' : ''}`}
            style={{ width: w[i], left: i ? undefined : GUTTER }}
          >
            {edit?.col === c.id && commit && cancel ? <CellEdit c={c} r={r} start={edit} commit={commit} cancel={cancel} /> : text || (tip && !why ? <em>–</em> : '')}
          </span>
        );
      })}
    </div>
  );
});

function CellEdit({ c, r, start, commit, cancel }: { c: Col; r: Row; start: Editing; commit: (text: string, step: [number, number] | null, fill?: boolean) => void; cancel: () => void }) {
  const [text, setText] = useState(start.text);
  const over = useRef(false);
  /** Where the reason fits: under the cell, or above and to the left of it near an edge of the table. */
  const tip = useRef<HTMLSpanElement>(null);
  const [side, setSide] = useState('');
  const end = (run: () => void) => { if (over.current) return; over.current = true; run(); };
  const options = c.edit!.options?.(r);
  const wrong = useMemo(() => {
    if (options || text === c.edit!.from(r)) return null;
    const q = c.edit!.read(r.st, c.num ? text.replace(/,(?=\d{3})/g, '') : text);
    return 'error' in q ? q.error : null;
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = tip.current;
    const grid = el?.closest('.sg');
    if (!el || !grid) return;
    const [cell, b] = [el.parentElement!.getBoundingClientRect(), grid.getBoundingClientRect()];
    setSide(`${cell.bottom + el.offsetHeight > b.top + grid.clientHeight ? ' up' : ''}${cell.left + el.offsetWidth > b.left + grid.clientWidth ? ' left' : ''}`);
  }, [wrong]);
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    const step: Record<string, [number, number]> = { Enter: [e.shiftKey ? -1 : 1, 0], Tab: [0, e.shiftKey ? -1 : 1], ...(start.quick && !options ? { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } : {}) };
    if (e.key === 'Escape') { e.preventDefault(); end(cancel); }
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); end(() => commit(text, null, true)); }
    else if (step[e.key]) { e.preventDefault(); end(() => commit(text, step[e.key])); }
  };
  if (options) {
    return (
      <select className="sg-edit" autoFocus value={text.length > 1 ? text : r.st.defId} aria-label={c.label} onKeyDown={key} onBlur={() => end(cancel)} onChange={(e) => { const v = e.target.value; end(() => commit(v, [0, 0])); }}>
        {options.map((q) => <option key={q.value} value={q.value}>{q.label}</option>)}
      </select>
    );
  }
  return (
    <>
      <input
        className="sg-edit" autoFocus value={text} inputMode={c.num ? 'decimal' : 'text'} aria-label={`${c.label}, ${structureTag(r.st)}`} aria-invalid={!!wrong}
        placeholder={c.edit!.auto?.(r) ? cellText(c, r) : undefined}
        onFocus={(e) => { if (!start.quick) e.target.select(); }} onChange={(e) => setText(e.target.value)} onKeyDown={key} onBlur={() => end(() => commit(text, null))}
      />
      {wrong && <span ref={tip} className={`sg-tip${side}`} role="alert">{wrong}</span>}
    </>
  );
}
