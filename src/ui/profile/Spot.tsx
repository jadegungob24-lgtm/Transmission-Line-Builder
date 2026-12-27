import { useEffect, useMemo, useRef, useState } from 'react';
import { keyOf } from '../../core/explorer';
import { structureTag, useStore } from '../../core/store';
import { loadTerrain, sampleTerrain } from '../../core/terrain';
import { DEF_BY_ID } from '../../catalog/structures';
import { runtime } from '../../map/runtime';
import { chainage, Profile } from '../../network/profile';
import {
  copyOf, costText, cutKeeper, foundIn, InsertTry, Like, Live, MoveTry, planInsert, repeatFrom, SpotOptions, stationList, stationsOfPlan, tryInsert, tryMove, typesFor, whyFixed,
} from '../../network/spotting';
import { Icon } from '../Icons';
import { readNum } from '../readNum';
import { applyNow } from '../StructureListDialog';
import { Frame, sxOf, syOf } from './draw';
import { applyInsert, unsaved } from './spotApply';
import './spot.css';

// Spot: placing structures on the profile. Structures are dragged along their line, added in a span or
// repeated at a distance, with what it means for the spans beside them shown meanwhile. The project
// changes only when something is dropped, clicked or placed, and each of those is one step to undo.

type Mode = 'move' | 'add' | 'repeat';
const MODES: { id: Mode; label: string; title: string }[] = [
  { id: 'move', label: 'Move', title: 'Drag a structure along the line' },
  { id: 'add', label: 'Add', title: 'Click in a span to put a structure there' },
  { id: 'repeat', label: 'Repeat', title: 'Put structures at a fixed distance, up to the next angle or the end of the line' },
];
/** `x0` = the station its stretch begins at, `x` = the station of the structure. */
type Shown = { x0: number; x: number } & ({ kind: 'move'; id: string; t: MoveTry } | { kind: 'add'; t: InsertTry });
interface Grip { id: string; pointer: number; at: number; off: number; moved: boolean }

const options = (): SpotOptions => {
  const s = useStore.getState();
  return { design: s.design, crs: s.crs, rowMinM: s.env.rowMinCenterM, orient: s.autoOrient, ground: (lng, lat) => sampleTerrain({ lng, lat }) };
};
const LATER = 'Crossings, trees and buildings are checked after it is placed.';
const NEW = 'The line changed meanwhile. Try again.';

export type Spotting = ReturnType<typeof useSpot>;

export function useSpot({ hot, route, shown, svg, tick }: { hot: Profile | null; route: string[] | null; shown: boolean; svg: React.RefObject<SVGSVGElement | null>; /** Counts up when more ground was read. */ tick: number }) {
  const [on, setOn] = useState(false);
  const [mode, setMode] = useState<Mode>('move');
  /** '' = as the structure before, 'copy' = like `copyId`, else a structure type. */
  const [type, setType] = useState('');
  const [copyId, setCopyId] = useState<string | null>(null);
  const [every, setEvery] = useState('');
  const [live, setLive] = useState<Shown | null>(null);
  // a message is about the project and the structure as they were: after an undo or another choice it is gone
  const [told, setTold] = useState<{ text: string; ok: boolean; of: unknown[] } | null>(null);
  const stamp = () => { const s = useStore.getState(); return [s.structures, s.spans, s.selected?.id]; };
  const setMsg = (m: { text: string; ok: boolean } | null) => setTold(m && { ...m, of: stamp() });
  const msg = told && stamp().every((q, i) => q === told.of[i]) ? told : null;
  const [busy, setBusy] = useState(false);
  const grip = useRef<Grip | null>(null);
  const ended = useRef(false);
  const frame = useRef(0);
  /** Where the arrow keys have got to, also before it is drawn. */
  const want = useRef<number | null>(null);
  const [keep] = useState(cutKeeper);
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const zones = useStore((s) => s.zones);
  const design = useStore((s) => s.design);
  const picked = useStore((s) => (s.selected?.kind === 'structure' && s.multi.length < 2 ? s.selected.id : null));
  const sel = picked && route?.includes(picked) ? picked : null;
  const active = on && shown && !!route && !!hot;
  const x = useMemo(() => new Map(hot?.stations.map((s) => [s.id, s.x])), [hot]);

  const cutFor = (i: number, j: number) => { const s = useStore.getState(); return keep(s, route!, i, j, s.zones); };
  const like = (): Like | null => {
    const v = hot?.spans[0]?.voltage;
    if (type === 'copy') return copyId && structures[copyId] ? copyOf(structures[copyId]) : null;
    return type && v ? { defId: type, voltage: v } : null;
  };

  /** What it means to have a structure of the line at a station. */
  const lookMove = (id: string, at: number): Shown | null => {
    const s = useStore.getState();
    const i = route!.indexOf(id);
    if (i < 1 || i > route!.length - 2 || route!.slice(i - 1, i + 2).some((q) => !s.structures[q])) return null;
    const x0 = x.get(route![i - 1]) ?? 0;
    const t = tryMove(s, cutFor(i - 1, i + 1), [route![i - 1], id, route![i + 1]], at - x0, options());
    return { kind: 'move', id, t, x0, x: x0 + t.d };
  };
  const lookAdd = (at: number): Shown | null => {
    const s = useStore.getState();
    const i = hot!.spans.findIndex((q) => at > q.x0 && at < q.x0 + q.length);
    const sp = hot!.spans[i];
    if (!sp || !s.spans[sp.id] || !s.structures[sp.from] || !s.structures[sp.to]) return null;
    const plan = planInsert(s, [{ span: sp.id, from: sp.from, d: [at - sp.x0] }], like(), options().ground);
    return { kind: 'add', t: tryInsert(s, cutFor(i, i + 1), [sp.from, sp.to], plan, options()), x0: sp.x0, x: at };
  };
  /** Only the last place asked for in a frame is worked out. */
  const soon = (look: () => Shown | null) => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => setLive(look()));
  };
  const drop = () => { cancelAnimationFrame(frame.current); grip.current = null; want.current = null; setLive(null); };

  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useEffect(() => { if (type === 'copy' && !(copyId && structures[copyId])) setType(''); }, [type, copyId, structures]);
  const routeKey = route?.join() ?? '';
  useEffect(() => { drop(); setMsg(null); }, [active, mode, type]);
  useEffect(drop, [routeKey]);
  // undo, another value or a ground level that came in: what waits to be applied is worked out again
  useEffect(() => {
    if (grip.current || busy || !live || !active) return;
    if (live.kind === 'move') { const { id, x: at } = live; soon(() => lookMove(id, at)); } else drop();
  }, [structures, spans, zones, design]); // eslint-disable-line react-hooks/exhaustive-deps
  // another structure was picked: what was not applied is dropped
  useEffect(() => { if (grip.current?.id !== sel) drop(); }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------------ taking it into the project

  const run = async (work: () => Promise<{ text: string; ok: boolean }>) => {
    if (busy) return;
    setBusy(true);
    try {
      if (useStore.getState().movingId) return setMsg({ text: 'Finish the move on the map first.', ok: false });
      setMsg(await work());
    } finally {
      setBusy(false);
      drop();
    }
  };
  const places = (ids: string[]) => { const s = useStore.getState(); return JSON.stringify([ids.map((id) => [s.structures[id]?.lng, s.structures[id]?.lat]), Object.keys(s.spans).length]); };

  const applyMove = (q: { id: string; x: number }) => run(async () => {
    const i = route!.indexOf(q.id);
    const three = route!.slice(i - 1, i + 2);
    const before = places(three);
    const first = lookMove(q.id, q.x);
    if (first?.kind !== 'move') return { text: NEW, ok: false };
    const tag = structureTag(first.t.moved);
    if (!runtime.ctrl) return { text: 'The map is not ready yet.', ok: false };
    // the map's own rules, with the ground read there
    const r = await runtime.ctrl.checkMoves({ [q.id]: first.t.to });
    if (places(three) !== before) return { text: NEW, ok: false };
    const t = lookMove(q.id, q.x);
    const why = r.problems[q.id] ?? (t ? t.t.problem : NEW);
    if (why || !r.patches[q.id]) return { text: `${tag} stays where it was. ${why ?? NEW}`, ok: false };
    applyNow({ [q.id]: r.patches[q.id] });
    return { text: `${tag} moved to ${chainage(first.x, 1)}. Undo puts it back. ${costText(first.t.cost)}`.trim(), ok: true };
  });

  const applyAdd = (at: number) => run(async () => {
    const open = unsaved();
    if (open) return { text: open, ok: false };
    const sp = hot!.spans.find((q) => at > q.x0 && at < q.x0 + q.length);
    const first = lookAdd(at);
    if (!sp || first?.kind !== 'add') return { text: 'Click between two structures.', ok: false };
    const before = places([sp.from, sp.to]);
    await loadTerrain(first.t.plan.flatMap((p) => p.items));
    if (places([sp.from, sp.to]) !== before) return { text: NEW, ok: false };
    const t = lookAdd(at);
    if (t?.kind !== 'add') return { text: NEW, ok: false };
    if (t.t.problem) return { text: `Not added. ${t.t.problem}`, ok: false };
    const no = applyInsert(t.t.plan);
    if (no) return { text: no, ok: false };
    const st = t.t.plan[0].items[0];
    useStore.getState().choose(keyOf('s', st.id));
    return { text: `${structureTag(st)} added at ${chainage(at, 1)}. Undo takes it out again. ${costText(t.t.cost)}`.trim(), ok: true };
  });

  // ------------------------------------------------------------------ repeat

  const step = readNum(every, 0.001, 100000);
  const lookRepeat = () => {
    if (!active || mode !== 'repeat' || !sel || !step) return null;
    const s = useStore.getState();
    const own = like();
    const r = repeatFrom(s, route!, sel, step, own);
    if (r.problem) return { r, t: null, problem: r.problem, x0: 0, xs: [] };
    const i = route!.indexOf(sel);
    const t = tryInsert(s, cutFor(i, i + r.stretch.length - 1), r.stretch, planInsert(s, r.at, own, options().ground), options());
    return { r, t, problem: t.problem, x0: x.get(sel) ?? 0, xs: stationsOfPlan(r.at, x) };
  };
  const repeat = useMemo(lookRepeat, [active, mode, sel, step, type, copyId, structures, spans, zones, design, tick, x]); // eslint-disable-line react-hooks/exhaustive-deps
  const applyRepeat = () => run(async () => {
    const open = unsaved();
    if (open) return { text: open, ok: false };
    if (!repeat?.t) return { text: NEW, ok: false };
    const before = places(repeat.r.stretch);
    await loadTerrain(repeat.t.plan.flatMap((p) => p.items));
    if (places(repeat.r.stretch) !== before) return { text: NEW, ok: false };
    const now = lookRepeat();
    if (!now?.t || now.problem) return { text: `Nothing was placed. ${now?.problem ?? NEW}`, ok: false };
    const no = applyInsert(now.t.plan);
    if (no) return { text: no, ok: false };
    return { text: `${now.r.count} structure${now.r.count === 1 ? '' : 's'} placed. Undo takes ${now.r.count === 1 ? 'it' : 'them'} out again. ${costText(now.t.cost, now.r.count)}`.trim(), ok: true };
  });

  // ------------------------------------------------------------------ keys

  const nudge = (by: number) => {
    if (!sel) return setMsg({ text: 'Select a structure of this line first.', ok: false });
    const why = unsaved() ?? whyFixed(route!, sel, useStore.getState().structures);
    if (why) return setMsg({ text: why, ok: false });
    setMsg(null);
    want.current = (want.current ?? (live?.kind === 'move' ? live.x : x.get(sel) ?? 0)) + by;
    const to = want.current;
    soon(() => { const l = lookMove(sel, to); want.current = l?.x ?? null; return l; });
  };
  const pending = live?.kind === 'move' && !grip.current;
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const s = useStore.getState();
    const el = e.target instanceof Element ? e.target : null;
    if (e.ctrlKey || e.metaKey || e.altKey || s.tool !== 'select' || s.movingId || document.querySelector('[aria-modal=true], .pp-show, [role=menu]')) return;
    const take = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'Escape') {
      take();
      if (grip.current || pending) { ended.current = !!grip.current; drop(); } else setOn(false);
      return;
    }
    // the arrow keys and Enter belong to fields, lists and tables elsewhere
    const free = !el || el === document.body || el.closest('.profile, .map');
    if (!free || el?.closest('input, select, textarea, [contenteditable=true]') || mode !== 'move' || busy || grip.current) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { take(); nudge((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)); }
    if (e.key === 'Enter' && live?.kind === 'move' && (el?.tagName !== 'BUTTON' || el.matches('.spot-bar .seg [aria-pressed=true]'))) { take(); void applyMove(live); }
  };
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [active]);

  // ------------------------------------------------------------------ the pointer; `at` = the station under it, also past the ends

  const down = (e: React.PointerEvent, at: number) => {
    ended.current = false;
    if (!active || e.button !== 0 || !e.isPrimary || busy) return;
    const id = (e.target as Element).closest<SVGElement>('[data-st]')?.dataset.st;
    if (!id || !route!.includes(id)) return;
    ended.current = true; // the click of this press is for the structure, also when it lands on the drawing
    svg.current?.focus({ preventScroll: true });
    const s = useStore.getState();
    if (sel !== id) s.choose(keyOf('s', id));
    setMsg(null);
    if (mode !== 'move') return;
    want.current = null;
    const why = unsaved() ?? whyFixed(route!, id, s.structures);
    if (why) return setMsg({ text: why, ok: false });
    grip.current = { id, pointer: e.pointerId, at: e.clientX, off: at - (live?.kind === 'move' && live.id === id ? live.x : x.get(id) ?? at), moved: false };
    svg.current?.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent, at: number) => {
    const g = grip.current;
    if (g) {
      if (e.pointerId !== g.pointer || (!g.moved && Math.abs(e.clientX - g.at) < 4)) return;
      g.moved = true;
      soon(() => lookMove(g.id, at - g.off));
    } else if (active && mode === 'add' && !busy && e.pointerType === 'mouse') {
      const over = (e.target as Element).closest('[data-st]');
      soon(() => (over ? null : lookAdd(at)));
    }
  };
  const up = (e: React.PointerEvent, at: number) => {
    const g = grip.current;
    if (!g || e.pointerId !== g.pointer) return;
    grip.current = null;
    if (!g.moved) return;
    ended.current = true; // the click that follows is the end of the drag
    cancelAnimationFrame(frame.current);
    const to = lookMove(g.id, at - g.off);
    setLive(to);
    if (to) void applyMove({ id: g.id, x: to.x });
  };
  const leave = () => { if (active && mode === 'add' && !busy) drop(); };
  /** True when the click was for this and means nothing else. */
  const click = (e: React.MouseEvent, at: number): boolean => {
    if (ended.current) { ended.current = false; return true; }
    if (!active) return false;
    if ((e.target as Element).closest('[data-st]')) return true;
    if (mode !== 'add') return false;
    if (e.detail < 2) void applyAdd(at);
    return true;
  };

  const toggle = (v: boolean) => { setOn(v); if (v) window.setTimeout(() => svg.current?.focus({ preventScroll: true })); };
  return {
    on: active, toggle, mode, setMode, type, copyId, every, setEvery: (v: string) => { setMsg(null); setEvery(v); }, stepBad: step === null, live, msg, busy, pending, repeat, sel, route,
    setType: (v: string) => { setType(v); if (v === 'copy') setCopyId(sel); }, voltage: hot?.spans[0]?.voltage,
    apply: () => { if (live?.kind === 'move') void applyMove(live); }, cancel: drop, applyRepeat, down, move, up, abort: drop, leave, click,
  };
}

/** The button in the toolbar. */
export const SpotButton = ({ s }: { s: Spotting }) => (
  <button className={`btn${s.on ? ' on' : ''}`} aria-pressed={s.on} onClick={() => s.toggle(!s.on)} title="Move and add structures on the profile"><Icon name="move" /> Spot</button>
);

export function SpotBar({ s }: { s: Spotting }) {
  const orient = useStore((q) => q.autoOrient);
  const structures = useStore((q) => q.structures);
  const tag = (id: string | null) => (id && structures[id] ? structureTag(structures[id]) : null);
  const canCopy = s.type === 'copy' ? s.copyId : s.sel;
  const copyable = !!canCopy && !!structures[canCopy] && DEF_BY_ID[structures[canCopy].defId].role === 'line';
  const r = s.repeat;
  const n = r?.r.count ?? 0;
  return (
    <div className="pp-adding spot-bar">
      <div className="seg" role="group" aria-label="Spot">
        {MODES.map((m) => <button key={m.id} className={s.mode === m.id ? 'on' : ''} aria-pressed={s.mode === m.id} title={m.title} onClick={() => s.setMode(m.id)}>{m.label}</button>)}
      </div>
      {s.mode === 'repeat' && (
        <label>Every <input inputMode="decimal" value={s.every} aria-invalid={s.stepBad} onChange={(e) => s.setEvery(e.target.value)} /> m</label>
      )}
      {s.mode !== 'move' && s.voltage && (
        <label>Type{' '}
          <select value={s.type} onChange={(e) => s.setType(e.target.value)}>
            <option value="">Same type as before, standard height</option>
            {copyable && <option value="copy">Copy of {tag(canCopy)}</option>}
            {typesFor(s.voltage).map((d) => <option key={d.id} value={d.id}>{d.short}</option>)}
          </select>
        </label>
      )}
      {s.pending && <><button className="btn" onClick={s.apply} disabled={s.busy}>Apply</button><button className="btn" onClick={s.cancel}>Cancel</button></>}
      {s.mode === 'repeat' && <button className="btn" onClick={s.applyRepeat} disabled={!r?.t || !!r.problem || s.busy}>{n ? `Place ${n} structure${n === 1 ? '' : 's'}` : 'Place'}</button>}
      <label className="rcheck" title="Structures that are placed or moved turn with the direction of the line"><input type="checkbox" checked={orient} onChange={(e) => useStore.getState().set({ autoOrient: e.target.checked })} /> Turn crossarms to the line</label>
      <span className="spot-say">
        {s.mode === 'move' && !s.msg && (s.pending ? 'Enter applies it, Esc puts it back.' : 'Drag a structure along the line, or select one and press the left or right arrow: 1 m, with Shift 10 m. Esc ends Spot.')}
        {s.mode === 'add' && !s.msg && 'Click in a span. It is split there, and both parts keep its voltage and wires. Esc ends Spot.'}
        {s.mode === 'repeat' && !s.msg && (!s.sel ? 'Select the structure to start from.' : s.stepBad ? <span className="bad">Enter a distance above 0 m.</span> : !r ? `Type the distance. Starts at ${tag(s.sel)}, up to the next angle or the end of the line.` : (
          <>
            {r.t && <>{n} at {stationList(r.xs)}. <Least t={r.t} /> {r.r.left > 0 && `${r.r.left} left out, too near to the structure after ${r.r.left === 1 ? 'it' : 'them'}. `}</>}
            {r.problem && <span className="bad">Can not be placed: {r.problem} </span>}
            {r.t && <Found t={r.t} n={n} />}
          </>
        ))}
        <span role="status" className={s.msg && !s.msg.ok ? 'bad' : ''}>{s.busy ? 'Reading the ground there…' : s.msg?.text}</span>
      </span>
    </div>
  );
}

const NOT_HOT = 'at everyday sag, hot not evaluated';
/** The least clearance of a stretch, never without saying what it does not cover. */
function Least({ t }: { t: Live }) {
  const mc = t.profile?.minClear;
  if (!mc) return <span className="pp-warn">Clearance not known. </span>;
  const s = t.spans[mc.span];
  const low = mc.pt.clear < mc.pt.need;
  const cool = t.spans.filter((q) => !q.hot).length;
  return (
    <>
      <span className={low ? 'bad' : cool || !mc.pt.surveyed || t.spans.some((q) => q.incomplete) ? 'pp-warn' : 'ok'}>Lowest clearance {mc.pt.clear.toFixed(low ? 2 : 1)} m, {low ? 'less than the' : 'needs'} {mc.pt.need} m</span>
      {cool > 0 && `, ${s.hot ? `hot not evaluated on ${cool} of ${t.spans.length} spans` : NOT_HOT}`}{t.spans.some((q) => q.incomplete) ? ', ground not known everywhere' : !mc.pt.surveyed && ', ground not surveyed there'}.{' '}
    </>
  );
}

/** The checks of all structures of a repeat: how many fail or are not evaluated, and the first of each. */
function Found({ t, n }: { t: Live; n: number }) {
  const { fails, open } = foundIn(t.checks);
  return (
    <>
      {fails.length > 0 && <span className="bad">{fails.length} failed: {fails.slice(0, 3).map((c) => `${c.what}. ${c.detail}`).join(' ')}{fails.length > 3 && ` And ${fails.length - 3} more.`} </span>}
      {open.length > 0 && <span className="pp-warn">{open.length} not evaluated, such as {open[0].what}. {open[0].detail} </span>}
      {t.cost.length > 0 && <span className="pp-warn">{costText(t.cost, n)} </span>}
      <span className="muted">{n === 1 ? LATER : LATER.replace('it is', 'they are')}</span>
    </>
  );
}

/** What the place under the pointer means. It lies over the drawing, so the drawing keeps its size while something is dragged. */
export function SpotFacts({ s, right, top }: { s: Spotting; right: boolean; /** Where the drawing starts (px), so the box stays off the bars above it. */ top: number }) {
  if (!s.on || !s.live) return null;
  const { t, x, kind } = s.live;
  const id = kind === 'move' ? s.live.id : s.live.t.plan[0].items[0].id;
  const load = t.loads.find((l) => l.id === id);
  const own = t.checks.filter((c) => c.sel?.id === id);
  const { fails } = foundIn([...own, ...t.checks.filter((c) => c.sel?.id !== id)]);
  const { open } = foundIn(own);
  const name = t.net.structures[id];
  return (
    <div className={`spot-facts panel ${right ? 'right' : 'left'}${s.pending ? ' still' : ''}`} style={{ maxHeight: `calc(100% - ${top + 10}px)` }} aria-label="At this place">
      <b>{name && structureTag(name)} at {chainage(x, 1)}</b>
      {t.problem && <span className="bad">Can not be placed: {t.problem}</span>}
      {t.cost.length > 0 && <span className="pp-warn">{costText(t.cost)}</span>}
      {t.spans.map((q, i) => {
        const low = q.clear != null && q.need != null && q.clear < q.need;
        return (
          <span key={q.id}>
            Span {i ? 'after' : 'before'} {q.length.toFixed(2)} m.{' '}
            {q.clear == null ? <span className="pp-warn">Clearance not known</span> : (
              <span className={low ? 'bad' : q.hot && !q.incomplete && q.surveyed ? 'ok' : 'pp-warn'}>Lowest clearance {q.clear.toFixed(low ? 2 : 1)} m, {low ? 'less than the' : 'needs'} {q.need} m{!q.hot && `, ${NOT_HOT}`}{q.incomplete ? ', ground not known everywhere' : !q.surveyed && ', ground not surveyed there'}</span>
            )}
          </span>
        );
      })}
      {load && <span>Wind span {load.wind.toFixed(1)} m{load.angle != null && `, line angle ${Math.abs(load.angle).toFixed(1)}°`}</span>}
      {fails.slice(0, 3).map((c) => <span key={c.key} className="bad">{c.what}. {c.detail}</span>)}
      {fails.length > 3 && <span className="bad">And {fails.length - 3} more</span>}
      {open.map((c) => <span key={c.key} className="pp-warn">{c.what}. {c.detail}</span>)}
      {/* before what is in order: on a low panel the end of this box is cut off */}
      <span className="muted">{LATER}</span>
      {own.length > 0 && !own.some((c) => c.status === 'fail') && own.some((c) => c.status === 'pass') && <span className="ok">{own.filter((c) => c.status === 'pass').map((c) => c.what.replace(/^.*?: /, '')).join(', ')}</span>}
    </div>
  );
}

/** The structures to grab, and what is being placed, over the profile. */
export function SpotDraw({ f, s, p }: { f: Frame; s: Spotting; p: Profile }) {
  if (!s.on) return null;
  const sx = sxOf(f);
  const sy = syOf(f);
  const t: Live | null = s.mode === 'repeat' ? s.repeat?.t ?? null : s.live?.t ?? null;
  const x0 = s.mode === 'repeat' ? s.repeat?.x0 ?? 0 : s.live?.x0 ?? 0;
  const fresh = new Set(s.mode !== 'repeat' && s.live?.kind === 'move' ? [s.live.id] : (t as InsertTry | null)?.plan?.flatMap((q) => q.items.map((i) => i.id)) ?? []);
  const line = (pts: { x: number }[], z: (i: number) => number) => pts.map((q, i) => `${sx(x0 + q.x).toFixed(1)},${sy(z(i)).toFixed(1)}`).join(' ');
  const ink = t?.problem ? 'var(--bad)' : 'var(--accent)';
  return (
    <g className="pp-hover">
      {p.stations.filter((q) => q.x >= f.x0 - 1e-6 && q.x <= f.x1 + 1e-6).map((q, i) => (
        <rect key={`${q.id}${i}`} data-st={q.id} className="spot-grab" x={sx(q.x) - 11} y={sy(q.top) - 8} width={22} height={Math.max(24, sy(q.ground) - sy(q.top) + 16)} fill="transparent">
          <title>{q.tag}</title>
        </rect>
      ))}
      {t?.profile && (
        <g pointerEvents="none" fill="none">
          {t.profile.spans.filter((q) => x0 + q.x0 < f.x1 && x0 + q.x0 + q.length > f.x0).map((q) => (
            <g key={q.id}>
              <polyline points={line(q.pts, (i) => q.pts[i].cond)} stroke={ink} strokeWidth={2} />
              <polyline points={line(q.pts, (i) => q.pts[i].cond - q.pts[i].need)} stroke={ink} strokeWidth={1} strokeDasharray="4 3" />
            </g>
          ))}
          {t.profile.stations.filter((q) => fresh.has(q.id) && x0 + q.x >= f.x0 && x0 + q.x <= f.x1).map((q) => (
            <g key={q.id} stroke={ink}>
              <line x1={sx(x0 + q.x)} x2={sx(x0 + q.x)} y1={sy(q.ground)} y2={sy(q.top)} strokeWidth={3} />
              <path d={`M${sx(x0 + q.x)} ${sy(q.ground)} l5 9 h-10 Z`} fill="var(--bg)" />
            </g>
          ))}
        </g>
      )}
    </g>
  );
}
