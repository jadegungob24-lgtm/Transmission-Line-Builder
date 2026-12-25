import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { DEF_BY_ID } from '../catalog/structures';
import { fillElevations, retryClearance, useClearanceRefresh, useTerrain } from '../core/elevations';
import { structureTag, useStore } from '../core/store';
import { Condition, CONDITION_LABEL, conditionSet, crossingName, gapSource, LAND_USE_LABEL, Zone } from '../core/lineDesign';
import { hasElev, loadTerrain, pointsBetween, sampleTerrain } from '../core/terrain';
import type { Selection } from '../core/types';
import { angleRemark, spansAt } from '../network/connectivity';
import { alongSpan, CrossPoint, findCrossings, nearestOnSpan, SNAP_M, spare } from '../network/crossings';
import { noteOnSpan, noteTitle, placeNotes } from '../network/lineNotes';
import { checkLimits, loadSpans, towerTypeOf, withoutWeights } from '../network/loadSpans';
import { chainage, computeProfile, lineRoute, Low, lowSpan } from '../network/profile';
import { findTowersInRow } from '../network/rowOverlap';
import { zonesOnSpans } from '../network/zones';
import { runtime } from '../map/runtime';
import { startDrag } from './dock/drag';
import { MenuButton, PanelTabs, tabMenu } from './dock/Head';
import { PANEL_NAME } from './dock/model';
import { Slot } from './dock/Slot';
import { letGo, useLeaving } from './dock/glide';
import { clampDock, DockTab, drawnTree, setLayout, showMap, toggleGroup, useLayout } from './layout';
import { moveLayers, useCovered, useIsLayer, useLayers } from './viewLayers';
import type { IconName } from './iconData';
import { Icon } from './Icons';

// The panels below and above the drawing (as the app opens: tower schedule, line quantities, plan and
// profile, and the design checks, below it), the view that fills the workspace when it is opened from
// the view tabs, and the design checks themselves.

/** The least height of the drawing, and of a panel squeezed by it (px): as in workspace.css. */
const STAGE_MIN = 90;
const DOCK_LEAST = 100;

export function Dock({ side }: { side: 'top' | 'bottom' }) {
  const s = useLayout();
  const { tabs, on, open: set } = drawnTree(s).places[side];
  // folded or put aside, it slides away first with what is in it
  const [open, going] = useLeaving(set && !s.max);
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (!going) letGo(box.current); }, [going]);
  const isLayer = useIsLayer();
  const covered = useCovered();
  if (!tabs.length || (s.max && !going)) return null;
  const key = side === 'top' ? 'topH' : 'dockH';
  const up = side === 'bottom' ? 1 : -1; // the way the edge moves to make it higher
  const height = s[key];
  const front = on ?? tabs[0];
  /** Its height now, and the way to change it: the drawing and the panel opposite keep their room. */
  const sizer = (grip: Element) => {
    const box = grip.parentElement!;
    const other = box.parentElement!.querySelector<HTMLElement>(side === 'top' ? '.bottom-dock' : '.top-dock');
    const h = other?.offsetHeight ?? 0;
    // on a low window the two are drawn lower than they are set
    if (other && !other.classList.contains('shut')) setLayout({ [side === 'top' ? 'dockH' : 'topH']: h });
    const room = box.parentElement!.offsetHeight - h - STAGE_MIN;
    return { h0: box.offsetHeight, set: (v: number) => setLayout({ [key]: Math.min(clampDock(v), h ? Math.max(DOCK_LEAST, room) : Infinity) }) };
  };
  const drag = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const y0 = e.clientY;
    const { h0, set } = sizer(e.currentTarget);
    const move = (ev: PointerEvent) => set(h0 + (y0 - ev.clientY) * up);
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const words = `the ${side} panel`;
  return (
    <section ref={box} className={`dock ${side}-dock${open ? '' : ' shut'}${going ? ' going' : ''}${covered ? ' covered' : ''}`} data-group={s.full ? undefined : side} style={open ? { height } : undefined} aria-label={side === 'top' ? 'Top panel' : 'Bottom panel'}>
      {open && (
        <div className="dock-grip" role="separator" aria-orientation="horizontal" aria-label="Resize the panel" tabIndex={0} onPointerDown={drag}
          onKeyDown={(e) => {
            const d = e.key === 'ArrowUp' ? 20 : e.key === 'ArrowDown' ? -20 : 0;
            if (d) { e.preventDefault(); e.stopPropagation(); const { h0, set } = sizer(e.currentTarget); set(h0 + d * up); }
          }} />
      )}
      <div className="dock-tabs" data-head onPointerDown={(e) => { if (!(e.target as Element).closest('button')) startDrag(e, tabs); }} onContextMenu={(e) => { if (!s.narrow) { e.preventDefault(); tabMenu(e, front); } }}>
        <PanelTabs tabs={tabs} on={set ? on : null} label={side === 'top' ? 'Top panel' : 'Bottom panel'} />
        <div>
          <MenuButton id={front} />
          <button className="dock-shut" onClick={() => toggleGroup(side, !set)} title={set ? 'Hide this panel' : 'Show this panel'} aria-label={`${set ? 'Hide' : 'Show'} ${words}`}><Icon name="chevron" turn={set === (side === 'bottom') ? 'down' : 'up'} /></button>
        </div>
      </div>
      {open && <Slot tabs={tabs.filter((id) => !isLayer(id))} on={covered || (on && isLayer(on)) ? null : on} tabbed />}
    </section>
  );
}

/** The panel that fills the workspace as a view, and for a moment the one it takes over from (ui/viewLayers.ts). */
export function FullView() {
  const layers = useLayers((s) => s.layers);
  const els = useRef(new Map<DockTab, HTMLElement>());
  useLayoutEffect(() => {
    // what is going, or lies under another layer, can no longer be clicked or reached by keyboard
    layers.forEach((q, i) => { const el = els.current.get(q.id); if (el) el.inert = q.out || layers.slice(i + 1).some((r) => !r.out); });
    moveLayers(els.current);
  }, [layers]);
  return <>{layers.map((q) => (
    <section key={q.id} ref={(el) => { if (el) els.current.set(q.id, el); else els.current.delete(q.id); }} className={`dock full${q.out ? ' out' : ''}`} aria-label={PANEL_NAME[q.id]}>
      <Slot tabs={[q.id]} on={q.id} />
    </section>
  ))}</>;
}

// ------------------------------------------------------------------ checks

/** What the checks found: for the panel, and the number on its tab. */
export const useCheckList = create<{ checks: CheckItem[]; pending: boolean }>()(() => ({ checks: [], pending: false }));
/** Runs the checks all the time, whether or not the panel is open. */
export function RunChecks() {
  const low = useLowSpans();
  const checks = useChecks(low);
  useEffect(() => useCheckList.setState({ checks, pending: !low }), [checks, low]);
  return null;
}

interface CheckItem {
  key: string;
  icon: IconName;
  what: string;
  detail: string;
  action: string;
  run: () => void;
}

/** Select something and bring it into view. */
export function showOnMap(sel: Selection) {
  const s = useStore.getState();
  const sp = sel.kind === 'span' ? s.spans[sel.id] : null;
  const a = sel.kind === 'structure' ? s.structures[sel.id] : sp && s.structures[sp.a];
  const b = sp ? s.structures[sp.b] : a;
  if (!a || !b) return;
  s.set({ selected: sel, multi: [] });
  runtime.nav?.interrupt();
  runtime.map?.easeTo({ center: [(a.lng + b.lng) / 2, (a.lat + b.lat) / 2], zoom: Math.max(runtime.map.getZoom(), 15.5), duration: 800 });
}

/** Null while a changed project is waiting for terrain or being checked. */
function useLowSpans(): Low[] | null {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const moving = useStore((s) => s.movingId != null);
  const zones = useStore((s) => s.zones);
  const survey = useStore((s) => s.ground);
  const request = useClearanceRefresh((s) => s.request);
  const input = useMemo(() => ({ structures, spans, zones, survey, moving, request }), [structures, spans, zones, survey, moving, request]);
  const [result, setResult] = useState<{ input: typeof input; rows: Low[] }>();
  useEffect(() => {
    if (input.moving) return;
    const { spans, structures, zones } = input;
    const list = Object.values(spans);
    if (!list.length) return;
    let live = true;
    const t = window.setTimeout(async () => {
      await loadTerrain(list.flatMap((sp) => structures[sp.a] && structures[sp.b] ? pointsBetween(structures[sp.a], structures[sp.b]) : []));
      if (!live) return;
      const map = zonesOnSpans(structures, spans, zones);
      setResult({ input, rows: list.flatMap((sp) => lowSpan(sp, structures, map, (lng, lat) => sampleTerrain({ lng, lat }))) });
      useClearanceRefresh.setState((s) => ({ completed: s.completed + 1 }));
    }, 500);
    return () => { live = false; window.clearTimeout(t); };
  }, [input]);
  if (result?.input === input) return result.rows;
  return Object.keys(spans).length ? null : [];
}

interface LowNote { id: string; label: string; gap: number; at: string; span: string }

/** Trees and buildings that come closer to the conductors than the project allows. */
function useLowNotes(): LowNote[] {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const notes = useStore((s) => s.notes);
  const min = useStore((s) => s.design.objectGap);
  const moving = useStore((s) => s.movingId != null);
  const [low, setLow] = useState<LowNote[]>([]);
  useEffect(() => {
    if (moving) return;
    if (min == null || !Object.values(notes).some((n) => n.height)) { setLow((l) => (l.length ? [] : l)); return; }
    let live = true;
    const t = window.setTimeout(async () => {
      const near = Object.values(spans).filter((sp) => structures[sp.a] && structures[sp.b] && hasElev(structures[sp.a]) && hasElev(structures[sp.b])
        && Object.values(notes).some((n) => noteOnSpan(structures[sp.a], structures[sp.b], n)));
      await loadTerrain(near.flatMap((sp) => pointsBetween(structures[sp.a], structures[sp.b])));
      if (!live) return;
      const worst = new Map<string, LowNote>();
      const seen = new Set<string>();
      for (const sp of near) {
        const route = lineRoute({ kind: 'span', id: sp.id }, structures, spans);
        if (!route || seen.has(route.join())) continue;
        seen.add(route.join());
        const p = computeProfile(route, structures, spans, (lng, lat) => sampleTerrain({ lng, lat }), new Map());
        for (const q of p ? placeNotes(p, structures, notes) : []) {
          if (q.gap == null || q.gap >= min) continue;
          const on = p!.spans.find((s) => q.at <= s.x0 + s.length) ?? p!.spans[0];
          const had = worst.get(q.note.id);
          if (!had || q.gap < had.gap) worst.set(q.note.id, { id: q.note.id, label: noteTitle(q.note), gap: q.gap, at: chainage(q.at), span: on.id });
        }
      }
      setLow([...worst.values()]);
    }, 500);
    return () => { live = false; window.clearTimeout(t); };
  }, [structures, spans, notes, min, moving]);
  return low;
}

function useChecks(low: Low[] | null): CheckItem[] {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const net = useStore((s) => s.network);
  const minM = useStore((s) => s.env.rowMinCenterM);
  const { failed, busy } = useTerrain();
  const crossings = useStore((s) => s.crossings);
  const design = useStore((s) => s.design); // holds the smallest gaps and the tower limits
  const zones = useStore((s) => s.zones);
  const notes = useStore((s) => s.notes);
  const lowNotes = useLowNotes();
  return useMemo(() => {
    const out: CheckItem[] = [];
    const flat = Object.values(structures).filter((s) => !hasElev(s));
    if (flat.length && !busy) {
      out.push({
        key: 'elev', icon: 'missing', what: `${flat.length} structure${flat.length === 1 ? ' has' : 's have'} no ground elevation`,
        detail: failed ? 'The terrain could not be loaded. Check your connection.' : `Starting with ${structureTag(flat[0])}.`,
        action: 'Load terrain', run: () => void fillElevations(),
      });
    }
    for (const l of low ?? []) {
      if (l.incomplete) {
        out.push({
          key: 'incomplete-' + l.span, icon: 'missing', what: l.label + ' · Ground clearance incomplete',
          detail: 'Missing ground or wire data. Any warnings for this span cover known points only.',
          action: 'Retry terrain', run: () => { void fillElevations(); retryClearance(); },
        });
        continue;
      }
      if (!spans[l.span]) continue;
      const sel: Selection = { kind: 'span', id: l.span };
      out.push({
        key: `low-${l.span}`, icon: 'clearance', what: `${l.label}: ${l.clear.toFixed(1)} m ground clearance`,
        detail: l.clear <= 0 ? `The conductor meets the ground, ${l.at} from the first tower. Target ${l.target} m.` : `Below the ${l.target} m target, ${l.at} from the first tower.`,
        action: 'Show in profile', run: () => { showOnMap(sel); useStore.getState().set({ profileOf: sel }); },
      });
    }
    for (const n of lowNotes) {
      const sel: Selection = { kind: 'span', id: n.span };
      if (!spans[n.span] || !notes[n.id]) continue;
      out.push({
        key: `note-${n.id}`, icon: 'clearance', what: n.gap <= 0 ? `${n.label}: reaches the conductor` : `${n.label}: ${n.gap.toFixed(1)} m below the conductor`,
        detail: n.gap <= 0 ? `${n.gap < -0.05 ? `Its top is ${(-n.gap).toFixed(1)} m above the lowest conductor` : "Its top touches the lowest conductor"}, at ${n.at}. Minimum ${design.objectGap} m.` : `Closer than the ${design.objectGap} m minimum, at ${n.at}.`,
        action: 'Show in profile', run: () => { showOnMap(sel); useStore.getState().set({ profileOf: sel }); },
      });
    }
    for (const n of Object.values(notes)) {
      const ends = n.st ? Object.values(spans).filter((sp) => sp.a === n.st || sp.b === n.st).length : 0;
      const lost = n.kind === 'underground' ? ends !== 1 || !structures[n.st!] : !Object.values(spans).some((sp) => structures[sp.a] && structures[sp.b] && noteOnSpan(structures[sp.a], structures[sp.b], n));
      if (!lost) continue;
      out.push({
        key: `notelost-${n.id}`, icon: 'warning', what: `${noteTitle(n)} is not on any line`,
        detail: n.kind === 'underground' ? 'It has to go on from the first or last structure of a line.' : `It is more than ${SNAP_M} m from every span, so it is not drawn.`,
        action: 'Remove', run: () => { if (confirm(`Remove "${noteTitle(n)}"?`)) useStore.getState().removeNote(n.id); },
      });
    }
    const pairs = new Set<string>();
    // a line above ours is nearest when our wires are cold and tight, one below when they are hot
    const cold = Object.values(spans).some((sp) => sp.coldC != null || conditionSet(sp.voltage, 'cold'));
    const worst = new Map<string, CrossPoint & { when: Condition }>();
    for (const when of cold ? (['hot', 'cold'] as const) : (['hot'] as const)) {
      for (const c of findCrossings(structures, spans, crossings, when)) {
        const had = worst.get(c.key);
        if (!had || spare(c) < spare(had)) worst.set(c.key, { ...c, when });
      }
    }
    for (const c of worst.values()) {
      if (!c.low) continue;
      if (c.manual === null) {
        // two lines of the project are found once from each side
        const pair = c.key.split('×').sort().join('×');
        if (pairs.has(pair)) continue;
        pairs.add(pair);
      }
      const sp = spans[c.span];
      const sel: Selection = { kind: 'span', id: c.span };
      out.push({
        key: `cross-${c.key}`, icon: 'crossing', what: `${structureTag(structures[sp.a])} – ${structureTag(structures[sp.b])}: ${c.gap.toFixed(2)} m from the ${c.comm ? 'communication line' : crossingName(c)}`,
        detail: `Below the ${c.min} m minimum${gapSource(c.minBy)}, ${chainage(alongSpan(c, sp, structures, sp.a))} from the first structure. Measured to the ${c.gw?.gap === c.gap ? 'OPGW' : 'conductor'}${c.toGw ? ' from the OPGW of the other line' : ''}${cold ? `, ${CONDITION_LABEL[c.when].toLowerCase()}` : ''}.`,
        action: 'Show in profile', run: () => { showOnMap(sel); useStore.getState().set({ profileOf: sel }); },
      });
    }
    const built = Object.values(spans).filter((sp) => structures[sp.a] && structures[sp.b]);
    for (const c of Object.values(crossings)) {
      if (built.some((sp) => nearestOnSpan(structures[sp.a], structures[sp.b], c).d <= SNAP_M)) continue;
      out.push({
        key: `off-${c.id}`, icon: 'warning', what: `${crossingName(c)} crossing is not on any line`,
        detail: `${c.note ? `${c.note}. ` : ''}It is more than ${SNAP_M} m from every span, so its gap is not checked.`,
        action: 'Remove', run: () => { if (confirm(`Remove the ${c.comm ? 'communication line' : crossingName(c)} crossing${c.note ? ` "${c.note}"` : ''}?`)) useStore.getState().removeCrossing(c.id); },
      });
    }
    for (const id of zonesOnSpans(structures, spans, zones).lost) {
      const z = zones[id];
      out.push({
        key: `zone-${id}`, icon: 'warning', what: `${LAND_USE_LABEL[z.use]} zone is not on any line`, detail: `${z.note ? `${z.note}. ` : ''}The line has moved away from it, so its clearance is not checked.`,
        action: 'Remove', run: () => { if (confirm('Remove this land use zone?')) useStore.getState().removeZone(id); },
      });
    }
    // uplift, and the wind, weight and angle limits of the tower types entered for this project
    const typed = new Set<string>();
    {
      const done = new Set<string>();
      const seen = new Set<string>();
      const at = spansAt(spans);
      for (const sp of Object.values(spans)) {
        if (seen.has(sp.id)) continue;
        const route = lineRoute({ kind: 'span', id: sp.id }, structures, spans, at);
        if (!route) continue;
        for (const q of Object.values(spans)) { const i = route.indexOf(q.a); if (i >= 0 && (route[i + 1] === q.b || route[i - 1] === q.b)) seen.add(q.id); }
        for (const [i, load] of loadSpans(route, structures, spans).entries()) {
          const l = route.slice(Math.max(0, i - 1), i + 2).every((id) => hasElev(structures[id])) ? load : withoutWeights(load);
          const st = structures[l.id];
          const type = towerTypeOf(st.typeCode, design.towers);
          if (done.has(l.id)) continue;
          done.add(l.id);
          if (type) typed.add(l.id);
          const over = checkLimits(l, type, design.weightAt);
          if (over.length) {
            out.push({
              key: `load-${l.id}`, icon: 'windSpan', what: `${structureTag(st)}: ${over.some((o) => o.keys.includes('suspension')) ? 'uplift on a suspension tower' : type ? `past the limits of type ${type.code}` : 'uplift'}`, detail: `${over.map((o) => o.text).join('. ')}.`,
              action: 'Show in profile', run: () => { const sel: Selection = { kind: 'structure', id: l.id }; showOnMap(sel); useStore.getState().set({ profileOf: sel }); },
            });
          }
        }
      }
    }
    for (const [id, a] of Object.entries(net.angleWarnings)) {
      const st = structures[id];
      // a structure of an entered tower type is judged by that type's own angle
      if (!st || typed.has(id)) continue;
      out.push({
        key: `ang-${id}`, icon: 'lineAngle', what: `${structureTag(st)}: line angle ${a.toFixed(1)}°`, detail: `${DEF_BY_ID[st.defId].short}. ${angleRemark(st, a) ?? ''}`,
        action: 'Show on map', run: () => { showMap(); showOnMap({ kind: 'structure', id }); },
      });
    }
    for (const h of findTowersInRow(spans, structures, minM)) {
      out.push({
        key: `row-${h.structure}`, icon: 'row', what: h.text, detail: minM > 0 ? `Tower centres must be at least ${minM} m from another line.` : "The tower stands inside the other line's right-of-way.",
        action: 'Show on map', run: () => { showMap(); showOnMap({ kind: 'structure', id: h.structure }); },
      });
    }
    return out;
  }, [structures, spans, crossings, zones, design, net, minM, low, lowNotes, notes, failed, busy]);
}

export function ChecksPanel() {
  const { checks, pending } = useCheckList();
  const empty = useStore((s) => !Object.keys(s.structures).length);
  if (!pending && !checks.length) {
    return <p className="dock-empty">{!empty && <Icon name="done" className="ok" />} {empty ? 'Nothing to check yet. Structures and spans are checked as you build.' : 'No problems found. Elevations, ground clearance, line crossings, line angles and right-of-way are checked as you build.'}</p>;
  }
  return (
    <div className="checks">
      {pending && <p className="waiting" role="status">Calculating ground clearance…</p>}
      {checks.map((c) => (
        <div key={c.key} className="check">
          <span className="check-mark"><Icon name={c.icon} /></span>
          <span className="check-what">{c.what}</span>
          <span className="muted">{c.detail}</span>
          <button onClick={c.run}>{c.action}</button>
        </div>
      ))}
      <p className="muted small">Clearance is checked with the hot constants in the line settings, or the everyday ones if no hot values are entered. Use it to spot problems, not to approve a design.</p>
    </div>
  );
}
