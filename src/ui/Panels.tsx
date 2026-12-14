import { useEffect, useMemo, useRef, useState } from 'react';
import { DEF_BY_ID, defSupports, insulatorRange, modelOf, STRUCTURE_DEFS } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { layoutSpan, wireHeightAt } from '../conductors/spanWires';
import { makeCatenary, wireLength } from '../conductors/catenary';
import { bearingDeg, distanceM } from '../core/geo';
import { CrsId, enProblem, inputCrsOptions, projectLL, unprojectEN } from '../core/crs';
import { autoTag, editDirty, MAX_NAME, nameProblem, redo, structureTag, undo, useHud, useStore } from '../core/store';
import type { Structure } from '../core/types';
import { angleRemark, lineAngle, neighbours } from '../network/connectivity';
import { findTowersInRow } from '../network/rowOverlap';
import { SUN } from '../map/environment';
import { flyTo, runtime, setView } from '../map/runtime';
import { StructureIcon, ToolIcon } from './Icons';
import { isStringingActive, startStringingTool, STRINGING_TOOL_IDS, STRINGING_TOOLS } from './stringingTools';
import { flyToBounds, openKmlImport } from './ImportDialog';
import { ProjectMenu } from './Projects';
import { Search } from './Search';

// ------------------------------------------------------------------ top bar

export function TopBar({ onSettings, onHelp, onSchedule, scheduleOpen }: { onSettings: () => void; onHelp: () => void; onSchedule: () => void; scheduleOpen: boolean }) {
  const net = useStore((s) => s.network);
  const env = useStore((s) => s.env);
  const setEnv = useStore((s) => s.setEnv);
  const nStruct = useStore((s) => Object.keys(s.structures).length);
  // Solar output under the fixed daytime sun (less under rain clouds)
  const solarNow = net.solarMW * Math.sin((SUN.elevation * Math.PI) / 180) * (env.rain ? 0.35 : 1);
  const gen = net.capacityMW - net.solarMW + solarNow;
  const ckm = Object.values(net.circuitKm).reduce((a, b) => a + b, 0);
  const served = net.loadMW > 0 ? Math.min(1, Math.min(gen, net.servedMW) / net.loadMW) : 0;

  return (
    <div className="topbar panel">
      <div className="brand">
        <span className="bolt">⚡</span>
        <div>
          <b>PH Grid Builder</b>
          <span className="muted">Philippine transmission sandbox</span>
        </div>
      </div>
      <ProjectMenu />
      <div className="stats">
        <Stat label="Generation" value={`${gen.toFixed(0)} MW`} color="#ffd23d" />
        <Stat label="Load served" value={net.loadMW ? `${(served * 100).toFixed(0)}%` : '—'} color={served >= 0.999 ? '#39c98a' : served > 0 ? '#ffa63d' : '#9aa7b4'} />
        <Stat label="Circuit-km" value={ckm.toFixed(1)} />
        <Stat label="Structures" value={String(nStruct)} />
        <Stat label="Energised grids" value={`${net.energizedIslands}/${net.islands}`} />
      </div>
      <Search />
      <div className="weather">
        <button className={`chip chip-text ${env.row ? 'on' : ''}`} onClick={() => setEnv({ row: !env.row })} title="Toggle NGCP Right-of-Way (ROW) corridor overlay">ROW</button>
        <button className={`chip ${env.rain ? 'on' : ''}`} onClick={() => setEnv({ rain: !env.rain })} title="Rain and storm wind">🌧</button>
        <button className={`chip ${env.clouds ? 'on' : ''}`} onClick={() => setEnv({ clouds: !env.clouds })} title="Clouds">☁</button>
      </div>
      <div className="top-actions">
        <button className={`icon-btn ${scheduleOpen ? 'on' : ''}`} onClick={onSchedule} title="Tower schedule & Excel export"><ToolIcon name="table" /></button>
        <button className="icon-btn" onClick={onHelp} title="Help"><ToolIcon name="help" /></button>
        <button className="icon-btn" onClick={onSettings} title="Settings"><ToolIcon name="settings" /></button>
      </div>
    </div>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="stat">
      <span className="muted">{label}</span>
      <b style={{ color }}>{value}</b>
    </div>
  );
}

// ------------------------------------------------------------------ left tool column

export function SideTools() {
  const hist = useStore((s) => s.history);
  const tool = useStore((s) => s.tool);
  const setTool = useStore((s) => s.setTool);
  const stringing = STRINGING_TOOL_IDS.includes(tool);
  type Btn = { id: 'select' | 'move' | 'bulldoze' | 'stringing' | 'ruler' | 'draw' | 'road'; label: string; key: string };
  const tools: Btn[] = [
    { id: 'select', label: 'Select / inspect', key: 'V' },
    { id: 'move', label: 'Move structure', key: 'M' },
    { id: 'bulldoze', label: 'Bulldozer', key: 'X' },
    { id: 'stringing', label: 'Stringing: string conductors, unstring spans, auto-route a line', key: 'C' },
    { id: 'road', label: 'Access roads: draw, edit and remove', key: 'G' },
    { id: 'ruler', label: 'Ruler: measure distances', key: 'L' },
    { id: 'draw', label: 'Draw lines and shapes', key: 'P' },
  ];
  const on = (id: Btn['id']) => (id === 'stringing' ? stringing : tool === id);
  const click = (id: Btn['id']) => {
    if (id === 'stringing') return stringing ? setTool('select') : startStringingTool(STRINGING_TOOLS[0]);
    setTool(tool === id && id !== 'select' ? 'select' : id);
  };
  return (
    <div className="side">
      <div className="panel col">
        {tools.map((t) => (
          <button key={t.id} className={`icon-btn ${on(t.id) ? 'on' : ''} ${t.id === 'bulldoze' ? 'danger' : ''}`} onClick={() => click(t.id)} title={`${t.label} (${t.key})`}>
            <ToolIcon name={t.id} />
          </button>
        ))}
      </div>
      <div className="panel col">
        <button className="icon-btn" onClick={() => setView('top')} title="Top-down view (1)"><ToolIcon name="top" /></button>
        <button className="icon-btn" onClick={() => setView('iso')} title="Isometric view (2)"><ToolIcon name="iso" /></button>
        <button className="icon-btn" onClick={() => setView('ground')} title="Ground-level view (3)"><ToolIcon name="ground" /></button>
      </div>
      <div className="panel col">
        <button className="icon-btn undo-btn" disabled={!hist.undo} onClick={() => { if (undo()) runtime.ctrl?.refresh(); }} title={`Undo (Ctrl+Z)${hist.undo ? ` · ${hist.undo} step${hist.undo > 1 ? 's' : ''}` : ' · nothing to undo'}`}>↶</button>
        <button className="icon-btn undo-btn" disabled={!hist.redo} onClick={() => { if (redo()) runtime.ctrl?.refresh(); }} title={`Redo (Ctrl+Y)${hist.redo ? ` · ${hist.redo} step${hist.redo > 1 ? 's' : ''}` : ' · nothing to redo'}`}>↷</button>
      </div>
      {stringing && <StringingFlyout />}
    </div>
  );
}

/** Stringing tools, shown next to the tool panel while one of them is active. */
function StringingFlyout() {
  const tool = useStore((s) => s.tool);
  const buildDefId = useStore((s) => s.buildDefId);
  const voltage = useStore((s) => s.voltage);
  const V = VOLTAGES[voltage];
  return (
    <div className="side-flyout panel">
      <div className="flyout-head">
        <b>Stringing</b>
        <button className="x" onClick={() => useStore.getState().setTool('select')} title="Close (Esc)">×</button>
      </div>
      {STRINGING_TOOLS.map((t, i) => (
        <div key={t.id}>
          {i === 2 && <div className="flyout-sep">Auto route (places structures and strings them)</div>}
          <button className={`flyout-item ${isStringingActive(tool, buildDefId, t) ? 'on' : ''}`} onClick={() => startStringingTool(t)} title={t.desc}>
            <span className="flyout-icon">{t.icon === 'unstring' ? <ToolIcon name="unstring" /> : <StructureIcon icon={t.icon} />}</span>
            <span className="flyout-name">{t.name}</span>
            {t.key && <kbd>{t.key}</kbd>}
          </button>
        </div>
      ))}
      <div className="flyout-spec">
        <b>{V.label} conductor</b>
        <span>{V.conductor}</span>
        <span>{V.groundWires} × OPGW / ground wire · ruling span ≈ {Math.round(V.maxSpan * 0.82)} m</span>
        <span>ROW ±{V.rowHalfWidthM} m from CL ({V.rowHalfWidthM * 2} m) · change voltage in the bottom bar</span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ info panel

export function InfoPanel() {
  const selected = useStore((s) => s.selected);
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const net = useStore((s) => s.network);
  const movingId = useStore((s) => s.movingId);
  const multiCount = useStore((s) => s.multi.length);
  const dirty = useStore((s) => editDirty(s));
  const set = useStore((s) => s.set);
  if (multiCount > 1 && !movingId) return <MultiPanel />;
  // While a structure is being moved its panel stays open, so the coordinates update live.
  const structId = movingId ?? (selected?.kind === 'structure' ? selected.id : null);
  if (!structId && !selected) return <NetworkPanel />;

  if (structId) {
    const st = structures[structId];
    if (!st) return null;
    const moving = movingId === st.id;
    const def = DEF_BY_ID[st.defId];
    const m = modelOf(st);
    const nb = neighbours(st.id, spans);
    const ang = lineAngle(st, structures, spans);
    const ex = useStore.getState().env.exaggeration || 1;
    const remark = angleRemark(st, ang);
    return (
      <div className={`info panel${dirty && !moving ? ' dirty' : ''}`}>
        <div className="info-head">
          <b>{def.name}</b>
          <button
            className="x" onClick={() => (moving ? runtime.ctrl?.cancel() : set({ selected: null }))}
            title={moving ? 'Cancel move' : dirty ? 'Close without saving the changes' : 'Close'}
          >×</button>
        </div>
        {moving && <p className="moving-note small">Moving · click the map to drop · right-click to cancel</p>}
        {dirty && !moving && (
          <div className="edit-bar">
            <span>Unsaved changes</span>
            <button className="primary" onClick={() => useStore.getState().saveEdit()} title="Keep the changes (Enter)">Save</button>
            <button onClick={() => useStore.getState().cancelEdit()} title="Put everything back as it was">Cancel</button>
          </div>
        )}
        <NameRow st={st} />
        <TypeRow st={st} editable={!moving} />
        <Row k="Status" v={net.energizedStructures.has(st.id) ? <span className="ok">● Energised</span> : <span className="muted">○ De-energised</span>} />
        {def.voltages !== 'any' && (
          <Row
            k="Voltage class"
            v={
              <span className="v-badge" style={{ background: VOLTAGES[st.voltage].color, color: VOLTAGES[st.voltage].textColor }}>
                {VOLTAGES[st.voltage].label}
              </span>
            }
          />
        )}
        <Row k="Circuits" v={def.role === 'line' ? `${def.circuits}` : `${m.circuits.length} line bays`} />
        <Row k="Height" v={`${m.height.toFixed(1)} m`} />
        <InsulatorRow st={st} />
        <Row k="Ground elevation" v={`${(st.elev / ex).toFixed(0)} m`} />
        <Row k="Heading" v={`${st.rotation.toFixed(0)}°${st.manualRot ? ' (manual)' : ''}`} />
        <Row k="Connections" v={`${nb.length}`} />
        <SpanRows st={st} />
        {ang != null && <Row k="Line angle" v={<span className={remark ? 'bad' : ''}>{ang.toFixed(1)}°</span>} />}
        {remark && <Row k="Remarks" v={<span className="bad">⚠ {remark}</span>} />}
        {def.capacityMW && <Row k="Capacity" v={`${def.capacityMW} MW`} />}
        {def.loadMW && <Row k="Load" v={`${def.loadMW} MW`} />}
        {def.areaHa != null && def.footprint && (
          <Row k="Land area" v={`${def.areaHa.toFixed(1)} ha (${def.footprint[0]} × ${def.footprint[1]} m)`} />
        )}
        <Coordinates key={st.id} id={st.id} lng={st.lng} lat={st.lat} editable={!moving} />
        <div className="info-actions">
          <button onClick={() => runtime.ctrl?.rotate(-15)}>⟲ 15°</button>
          <button onClick={() => runtime.ctrl?.rotate(15)}>⟳ 15°</button>
          {moving ? (
            <button onClick={() => runtime.ctrl?.cancel()}>Cancel move</button>
          ) : (
            <>
              {st.manualRot && <button onClick={() => useStore.getState().patchStructure(st.id, { manualRot: false }, true)}>Auto-orient</button>}
              <button onClick={() => { const s = useStore.getState(); s.setTool('move'); s.set({ movingId: st.id, moveOrigin: { lng: st.lng, lat: st.lat, rotation: st.rotation } }); }}>Move</button>
              <button onClick={() => { const s = useStore.getState(); s.setTool(def.role === 'line' ? 'build' : 'connect', def.role === 'line' ? def.id : null); s.set({ chainFrom: st.id }); }}>Extend</button>
              <button
                onClick={() => { const s = useStore.getState(); s.setTool('connect'); s.set({ chainFrom: st.id }); runtime.ctrl?.refresh(); }}
                title="String conductors from this structure to another existing one: click the other tower or substation (C)"
              >String to…</button>
              <button className="danger" onClick={() => useStore.getState().removeStructure(st.id)}>Demolish</button>
            </>
          )}
        </div>
        {!moving && <AlignSection sel={{ kind: 'structure', id: st.id }} />}
        {!moving && nb.length > 0 && nb.length <= 2 && (
          <div className="info-actions">
            <button onClick={() => useStore.getState().set({ profileOf: { kind: 'structure', id: st.id } })} title="Ground profile, conductor sag and clearance along the whole line">
              📈 Plan &amp; profile
            </button>
          </div>
        )}
      </div>
    );
  }

  const sp = selected ? spans[selected.id] : null;
  if (!sp) return null;
  return <SpanInfo id={sp.id} />;
}

function SpanInfo({ id }: { id: string }) {
  const sp = useStore((s) => s.spans[id]);
  const A = useStore((s) => s.structures[sp?.a]);
  const B = useStore((s) => s.structures[sp?.b]);
  const net = useStore((s) => s.network);
  const set = useStore((s) => s.set);
  const data = useMemo(() => {
    if (!sp || !A || !B) return null;
    const lay = layoutSpan(sp, A, B);
    const w = lay.lowest;
    let clearance = Infinity;
    if (w && runtime.map) {
      for (let i = 1; i < 20; i++) {
        const t = i / 20;
        const p = { lng: A.lng + (B.lng - A.lng) * t, lat: A.lat + (B.lat - A.lat) * t };
        const g = runtime.map.queryTerrainElevation(p);
        if (g == null) continue;
        clearance = Math.min(clearance, A.elev + wireHeightAt(w, t) - g);
      }
    }
    const L = w ? Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) : lay.length;
    const wl = w ? wireLength(makeCatenary(L, w.a.z, w.b.z, w.C)) : lay.length;
    return { lay, clearance, wl };
  }, [sp, A, B]);
  if (!sp || !A || !B || !data) return null;
  const V = VOLTAGES[sp.voltage];
  const nPhase = data.lay.wires.filter((w) => w.kind === 0).length;
  const nGW = data.lay.wires.length - nPhase;
  const minClear = V.kv >= 500 ? 12 : V.kv >= 350 ? 10.5 : V.kv >= 230 ? 9 : V.kv >= 69 ? 7 : 6;
  return (
    <div className="info panel">
      <div className="info-head">
        <b>{V.label} Span</b>
        <button className="x" onClick={() => set({ selected: null })}>×</button>
      </div>
      <Row k="Status" v={net.energizedSpans.has(sp.id) ? <span className="ok">● Energised</span> : <span className="muted">○ De-energised</span>} />
      <Row k="From → to" v={`${DEF_BY_ID[A.defId].short} → ${DEF_BY_ID[B.defId].short}`} />
      <Row k="Span length" v={`${data.lay.length.toFixed(0)} m`} />
      <Row k="Bearing" v={`${bearingDeg(A, B).toFixed(0)}°`} />
      <Row k="Elevation difference" v={`${(B.elev - A.elev).toFixed(1)} m`} />
      <Row k="Mid-span sag" v={`${data.lay.sag.toFixed(1)} m`} />
      <Row k="Conductor length" v={`${data.wl.toFixed(1)} m`} />
      <Row k="Circuits" v={`${data.lay.circuits} × 3-phase`} />
      <Row k="Conductor" v={V.conductor} />
      <Row k="Wires in span" v={`${nPhase} phase + ${nGW} OPGW/GW`} />
      <Row k="ROW corridor" v={`±${V.rowHalfWidthM} m from CL (${V.rowHalfWidthM * 2} m total)`} />
      {isFinite(data.clearance) && (
        <Row k="Min. ground clearance" v={<span className={data.clearance < minClear ? 'bad' : 'ok'}>{data.clearance.toFixed(1)} m</span>} />
      )}
      {isFinite(data.clearance) && data.clearance < minClear && <p className="bad small">Below the {minClear} m clearance target. Use taller structures or shorten the span.</p>}
      <div className="info-actions">
        <button onClick={() => useStore.getState().set({ profileOf: { kind: 'span', id: sp.id } })} title="Ground profile, conductor sag and clearance along the whole line">
          📈 Plan &amp; profile
        </button>
        <button className="danger" onClick={() => useStore.getState().removeSpan(sp.id)}>Remove conductors</button>
      </div>
      <AlignSection sel={{ kind: 'span', id: sp.id }} />
    </div>
  );
}

/**
 * "Straighten section": line up the suspension towers between the two angle /
 * dead-end towers that bound this part of the line, evenly spaced. With Undo.
 */
function AlignSection({ sel }: { sel: { kind: 'structure' | 'span'; id: string } }) {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const undo = useStore((s) => s.alignUndo);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const key = `${sel.kind}:${sel.id}`;
  const chain = useMemo(() => runtime.ctrl?.sectionOf(sel) ?? null, [structures, spans, sel.kind, sel.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setMsg(null), [key]);
  const canUndo = undo?.key === key;
  if (!canUndo && (!chain || chain.length < 3)) return null;

  const ends = chain ? `${structureTag(structures[chain[0]])} → ${structureTag(structures[chain[chain.length - 1]])}` : '';
  const run = async () => {
    setBusy(true);
    setMsg(null);
    const err = runtime.ctrl ? await runtime.ctrl.straighten(sel) : 'Map not ready';
    setBusy(false);
    setMsg(err ? { text: err, ok: false } : { text: `Aligned ${chain!.length - 2} structures between ${ends}`, ok: true });
  };
  return (
    <div className="align">
      <div className="info-actions">
        {chain && chain.length >= 3 && (
          <button onClick={run} disabled={busy} title={`Line up the ${chain.length - 2} intermediate structures between ${ends} on a straight line, evenly spaced`}>
            {busy ? 'Aligning…' : '⇹ Straighten section'}
          </button>
        )}
        {canUndo && <button onClick={() => { runtime.ctrl?.undoStraighten(); setMsg(null); }}>Undo straighten</button>}
      </div>
      {chain && chain.length >= 3 && !msg && <p className="muted small">Section {ends} · {chain.length - 2} intermediate structures</p>}
      {msg && <p className={`small ${msg.ok ? 'ok' : 'bad'}`}>{msg.text}</p>}
    </div>
  );
}

function NetworkPanel() {
  const net = useStore((s) => s.network);
  const env = useStore((s) => s.env);
  const setEnv = useStore((s) => s.setEnv);
  const [open, setOpen] = useState(true);
  const rows = (Object.keys(VOLTAGES) as VoltageId[]).filter((v) => net.circuitKm[v]);
  const warnings = Object.keys(net.angleWarnings).length;
  return (
    <div className="info panel">
      <div className="info-head">
        <b>Network</b>
        <button className="x" onClick={() => setOpen(!open)}>{open ? '–' : '+'}</button>
      </div>
      {open && (
        <>
          <Row k="Route length" v={`${net.routeKm.toFixed(2)} km`} />
          {rows.length === 0 && <p className="muted small">No lines yet. Open Transmission Towers below, pick a tower and click on land to start a line.</p>}
          {rows.map((v) => (
            <Row
              key={v}
              k={<span><i className="cl-dot" style={{ background: VOLTAGES[v].color, marginRight: 5 }} />{VOLTAGES[v].label}</span>}
              v={`${net.circuitKm[v].toFixed(2)} ckm`}
            />
          ))}
          <Row k="Installed capacity" v={`${net.capacityMW} MW`} />
          <Row k="Connected load" v={`${net.loadMW} MW`} />
          {warnings > 0 && (
            <p className="bad small">
              {warnings === 1 ? '1 structure exceeds its' : `${warnings} structures exceed their`} design line angle. Select it to see where.
            </p>
          )}
          <RowOverlapWarning />
          <div className="panel-toggles">
            <Toggle label="ROW corridor" v={env.row} on={(v) => setEnv({ row: v })} />
            <Toggle label="Centerline" v={env.centerline} on={(v) => setEnv({ centerline: v })} />
            <Toggle label="Tower names" v={env.towerNames} on={(v) => setEnv({ towerNames: v })} />
            <RowTriggerInput />
          </div>
          <OverlayList />
          <div className="legend">
            <span><i className="lg on" /> Energised</span>
            <span><i className="lg off" /> Not connected to a source</span>
            <span><i className="lg build" /> Stringing</span>
            <span><i className="lg row" /> Centerline &amp; ROW corridor</span>
            <div className="cl-legend">
              {(['v500', 'v350', 'v230', 'v138', 'v115', 'v69', 'v34', 'v13'] as VoltageId[]).map((v) => (
                <span key={v} title={`${VOLTAGES[v].label}: ${VOLTAGES[v].centerlineColor} · ±${VOLTAGES[v].rowHalfWidthM} m ROW`}>
                  <i className="cl-dot" style={{ background: VOLTAGES[v].centerlineColor }} />
                  {VOLTAGES[v].label.replace(' kV', '')}
                </span>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The spans at a structure: back span (to the lower-numbered neighbour) and ahead
 * span (higher-numbered), or every connection at a station. While the structure is
 * being moved or edited, each shows how much it changed from the saved length, and
 * turns red when it is outside the span limits for its voltage and structures.
 */
function SpanRows({ st }: { st: Structure }) {
  const spans = useStore((s) => s.spans);
  const structures = useStore((s) => s.structures);
  const base = useStore((s) => (s.edit && (s.edit.id === st.id) ? s.edit.base : null));
  const rows = useMemo(() => {
    const out = neighbours(st.id, spans)
      .map((n) => ({ n, o: structures[n.other] }))
      .filter((r) => r.o)
      .map(({ n, o }) => {
        const len = distanceM(st, o);
        const b0 = base?.[st.id];
        const b1 = base?.[o.id];
        const was = b0 && b1 ? distanceM(b0, b1) : len;
        const V = VOLTAGES[n.span.voltage];
        const max = V.maxSpan * Math.min(DEF_BY_ID[st.defId].spanFactor, DEF_BY_ID[o.defId].spanFactor);
        const min = Math.max(V.minSpan, modelOf(st).radius + modelOf(o).radius);
        return { o, len, delta: len - was, max, min, ahead: (o.no ?? 0) > (st.no ?? 0) };
      })
      .sort((a, b) => Number(a.ahead) - Number(b.ahead) || (a.o.no ?? 0) - (b.o.no ?? 0));
    return out;
  }, [st, spans, structures, base]);
  if (!rows.length) return null;
  const isLine = DEF_BY_ID[st.defId].role === 'line' && rows.length <= 2;
  return (
    <div className="span-rows">
      {rows.map((r) => {
        const bad = r.len > r.max ? `Over the ${r.max.toFixed(0)} m maximum` : r.len < r.min ? `Under the ${r.min.toFixed(0)} m minimum` : '';
        return (
          <div key={r.o.id} className={`row span-row${bad ? ' bad-span' : ''}`} title={bad || `Allowed ${r.min.toFixed(0)}–${r.max.toFixed(0)} m`}>
            <span className="muted">
              {isLine ? (r.ahead ? 'Ahead span' : 'Back span') : 'Span'} →{' '}
              <button className="link" onClick={() => useStore.getState().set({ selected: { kind: 'structure', id: r.o.id }, multi: [] })} title="Select it">
                {structureTag(r.o)}
              </button>
            </span>
            <span className="span-len">
              <b>{r.len.toFixed(1)} m</b>
              {Math.abs(r.delta) >= 0.05 && <span className={`span-delta ${r.delta > 0 ? 'up' : 'down'}`}>{r.delta > 0 ? '+' : '−'}{Math.abs(r.delta).toFixed(1)} m</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Minimum distance (m) from another line's centerline to a tower centre. A tower
 * centre closer than this is blocked / warned. 0 = use that line's ROW half-width.
 */
function RowTriggerInput() {
  const minM = useStore((s) => s.env.rowMinCenterM);
  const [txt, setTxt] = useState(String(minM));
  useEffect(() => setTxt(String(minM)), [minM]);
  const apply = () => {
    const v = txt.trim() === '' ? 0 : Number(txt);
    if (!Number.isFinite(v) || v < 0) return setTxt(String(minM));
    useStore.getState().setEnv({ rowMinCenterM: Math.round(v * 10) / 10 });
  };
  return (
    <div className="row-trigger-wrap">
      <label className="row-trigger" title="Minimum distance from another transmission line's centerline to a tower centre. A tower centre closer than this is blocked. 0 = use that line's ROW half-width (the centre may not enter its ROW).">
        <span>Min. distance to other centerline</span>
        <input
          type="number" min={0} step={0.5} value={txt}
          onChange={(e) => setTxt(e.target.value)} onBlur={apply}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        />
        <span className="muted">m</span>
      </label>
      <span className="muted small">{minM > 0 ? 'Measured centerline to tower centre.' : "0 = the other line's ROW half-width."}</span>
    </div>
  );
}

/** Warning when a tower's centre stands inside another line's right-of-way (click one to select it). */
function RowOverlapWarning() {
  const spans = useStore((s) => s.spans);
  const structures = useStore((s) => s.structures);
  const minM = useStore((s) => s.env.rowMinCenterM);
  const hits = useMemo(() => findTowersInRow(spans, structures, minM), [spans, structures, minM]);
  if (!hits.length) return null;
  return (
    <div className="row-warn">
      <b>⚠ Tower too close to another line{hits.length > 1 ? ` (${hits.length}${hits.length >= 50 ? '+' : ''})` : ''}</b>
      <span className="small">
        {minM > 0
          ? `Move the tower so its centre is at least ${minM} m from the other line's centerline.`
          : "Move the tower so its centre is outside the other line's right-of-way."}
      </span>
      {hits.slice(0, 5).map((o) => (
        <button key={o.structure} className="link" onClick={() => {
          const st = useStore.getState().structures[o.structure];
          useStore.getState().set({ selected: { kind: 'structure', id: o.structure }, multi: [] });
          if (st) { runtime.nav?.interrupt(); runtime.map?.easeTo({ center: [st.lng, st.lat], zoom: Math.max(runtime.map.getZoom(), 16), duration: 800 }); }
        }} title="Select and fly to it">{o.text}</button>
      ))}
      {hits.length > 5 && <span className="small muted">… and {hits.length - 5} more</span>}
    </div>
  );
}

/** Google Earth files drawn on the map: show / hide, zoom to, remove. */
function OverlayList() {
  const overlays = useStore((s) => s.overlays);
  return (
    <div className="kmz-list">
      <div className="kmz-list-head">
        <span>Imported layers (Google Earth)</span>
        <button className="link" onClick={openKmlImport} title="Draw a .kmz / .kml on the map">+ Import KMZ</button>
      </div>
      {overlays.length === 0 && <p className="muted small">None yet.</p>}
      {overlays.map((o) => {
        const n = { pin: 0, line: 0, area: 0 };
        o.items.forEach((it) => n[it.kind]++);
        return (
          <div key={o.id} className={`kmz-layer ${o.visible ? '' : 'off'}`}>
            <label title={o.visible ? 'Hide' : 'Show'}>
              <input type="checkbox" checked={o.visible} onChange={(e) => useStore.getState().setOverlayVisible(o.id, e.target.checked)} />
              <span className="kmz-layer-name">{o.name}</span>
            </label>
            <span className="muted kmz-layer-n" title={`${n.pin} pins · ${n.line} lines · ${n.area} areas`}>{n.pin + n.line + n.area}</span>
            <button className="proj-icon" onClick={() => flyToBounds(o.bounds)} title="Zoom to it">⌖</button>
            <button className="proj-icon danger" onClick={() => { if (confirm(`Remove "${o.name}" from the map?`)) useStore.getState().removeOverlay(o.id); }} title="Remove">×</button>
          </div>
        );
      })}
    </div>
  );
}

/** Structure type: line structures can be switched to any other tower/pole type supporting the voltage class. */
function TypeRow({ st, editable }: { st: Structure; editable: boolean }) {
  const def = DEF_BY_ID[st.defId];
  const options = useMemo(
    () => (def.role === 'line' ? STRUCTURE_DEFS.filter((d) => d.role === 'line' && defSupports(d, st.voltage)) : []),
    [def.role, st.voltage],
  );
  if (def.role !== 'line' || options.length < 2) return <Row k="Type" v={def.short} />;
  return (
    <div className="row type-row">
      <span className="muted">Type</span>
      <select
        className="type-select"
        disabled={!editable}
        value={st.defId}
        onChange={(e) => useStore.getState().changeStructureType(st.id, e.target.value)}
        title="Change structure type"
      >
        {options.map((d) => (
          <option key={d.id} value={d.id}>
            {d.short}{d.maxAngle != null ? ` (≤${d.maxAngle}°)` : ''}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Structure name: its automatic number (T-006) unless you give it one. Staged like other panel edits. */
function NameRow({ st }: { st: Structure }) {
  const [edit, setEdit] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setEdit(null); setErr(null); }, [st.id]);
  const auto = autoTag(st);
  const apply = () => {
    if (edit == null) return;
    const err = nameProblem(st.id, edit);
    if (err) return setErr(err);
    useStore.getState().patchStructure(st.id, { name: edit.trim().slice(0, MAX_NAME) || undefined });
    setEdit(null);
    setErr(null);
  };
  return (
    <>
      <div className="row name-row">
        <span className="muted">Name</span>
        {edit == null ? (
          <span className="name-val">
            <b>{structureTag(st)}</b>
            {st.name && <span className="muted"> ({auto})</span>}
            <button className="proj-icon" onClick={() => { setErr(null); setEdit(st.name ?? ''); }} title="Rename this structure">✎</button>
          </span>
        ) : (
          <span className="ins-ctl">
            <input
              className="name-input" autoFocus maxLength={MAX_NAME} placeholder={auto} value={edit}
              onChange={(e) => setEdit(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') apply(); if (e.key === 'Escape') { setEdit(null); setErr(null); } }}
            />
            <button className="ins-ok" onClick={apply} title="Apply">✓</button>
          </span>
        )}
      </div>
      {edit != null && <p className="muted small name-hint">Leave empty to use the automatic number ({auto})</p>}
      {err && <p className="bad small">{err}</p>}
    </>
  );
}

/** Several structures picked with Ctrl+click: summary and actions that apply to all of them. */
function MultiPanel() {
  const multi = useStore((s) => s.multi);
  const structures = useStore((s) => s.structures);
  const [ins, setIns] = useState('');
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const sts = multi.map((id) => structures[id]).filter(Boolean).sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
  const byType = new Map<string, number>();
  sts.forEach((st) => byType.set(DEF_BY_ID[st.defId].short, (byType.get(DEF_BY_ID[st.defId].short) ?? 0) + 1));
  const lineSts = sts.filter((st) => insulatorRange(st.defId, st.voltage));
  const close = () => useStore.getState().set({ selected: null, multi: [] });

  const applyIns = (reset: boolean) => {
    const v = parseFloat(ins);
    if (!reset && !isFinite(v)) return setMsg({ text: 'Enter a length in metres', ok: false });
    const patch: Record<string, Partial<Structure>> = {};
    const skipped: string[] = [];
    for (const st of lineSts) {
      const r = insulatorRange(st.defId, st.voltage)!;
      if (reset) patch[st.id] = { insLen: undefined };
      else if (v < r.min - 1e-9 || v > r.max + 1e-9) skipped.push(structureTag(st));
      else patch[st.id] = { insLen: Math.abs(v - r.std) < 0.005 ? undefined : Math.round(v * 100) / 100 };
    }
    useStore.getState().patchStructures(patch);
    const n = Object.keys(patch).length;
    setMsg({
      text: `${reset ? 'Reset' : 'Set'} insulator length on ${n} structure${n === 1 ? '' : 's'}${skipped.length ? ` · outside the allowed range for ${skipped.join(', ')}` : ''}`,
      ok: skipped.length === 0,
    });
  };
  const autoOrient = () => {
    const patch: Record<string, Partial<Structure>> = {};
    sts.forEach((st) => { if (st.manualRot) patch[st.id] = { manualRot: false }; });
    useStore.getState().patchStructures(patch);
  };
  const demolish = () => {
    if (confirm(`Demolish ${sts.length} structures and their conductors?`)) useStore.getState().removeStructures(sts.map((s) => s.id));
  };
  // string the selected structures together in number order (T-003 → T-004 → …)
  const stringThem = () => {
    let made = 0;
    const errs: string[] = [];
    for (let i = 0; i < sts.length - 1; i++) {
      const err = useStore.getState().connect(sts[i].id, sts[i + 1].id);
      if (!err) made++;
      else if (err !== 'Already connected') errs.push(`${structureTag(sts[i])} – ${structureTag(sts[i + 1])}: ${err}`);
    }
    setMsg({ text: `${made ? `Strung ${made} span${made > 1 ? 's' : ''}` : 'No new spans'}${errs.length ? ` · ${errs.join(' · ')}` : ''}`, ok: !errs.length });
  };

  return (
    <div className="info panel">
      <div className="info-head">
        <b>{sts.length} structures selected</b>
        <button className="x" onClick={close} title="Clear selection (Esc)">×</button>
      </div>
      <div className="multi-tags">
        {sts.map((st) => (
          <button key={st.id} onClick={() => useStore.getState().toggleMulti(st.id)} title="Remove from the selection">
            {structureTag(st)} <span className="muted">×</span>
          </button>
        ))}
      </div>
      {[...byType].map(([t, n]) => <Row key={t} k={t} v={`× ${n}`} />)}
      {lineSts.length > 0 && (
        <div className="multi-ins">
          <span className="muted">Insulator length</span>
          <span className="ins-ctl">
            <input type="number" step={0.1} placeholder="m" value={ins} onChange={(e) => setIns(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') applyIns(false); }} />
            <button className="ins-ok" onClick={() => applyIns(false)} title={`Apply to all ${lineSts.length} towers/poles`}>✓</button>
          </span>
        </div>
      )}
      {lineSts.length > 0 && (
        <div className="ins-note"><button className="link" onClick={() => applyIns(true)}>Reset all to standard</button></div>
      )}
      {msg && <p className={`small ${msg.ok ? 'ok' : 'bad'}`}>{msg.text}</p>}
      <div className="info-actions">
        <button onClick={() => runtime.ctrl?.rotate(-15)} title="Rotate all (Shift+T)">⟲ 15°</button>
        <button onClick={() => runtime.ctrl?.rotate(15)} title="Rotate all (T)">⟳ 15°</button>
        {sts.some((st) => st.manualRot) && <button onClick={autoOrient}>Auto-orient</button>}
        <button onClick={stringThem} title={`String conductors ${sts.map((s) => structureTag(s)).join(' → ')}`}>
          {sts.length === 2 ? 'String between these' : 'String in order'}
        </button>
        <button className="danger" onClick={demolish}>Demolish all</button>
      </div>
      <p className="muted small">Ctrl+click structures to add or remove them · Delete removes all · Esc clears</p>
    </div>
  );
}

/**
 * Insulator string length of a line structure. − / + nudge it by 0.1 m, clicking the
 * value lets you type one, and "Standard" goes back to the voltage class default.
 * The crossarms stay put, so a longer string hangs the conductors lower.
 */
function InsulatorRow({ st }: { st: Structure }) {
  const [edit, setEdit] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setEdit(null); setErr(null); }, [st.id]);
  const r = insulatorRange(st.defId, st.voltage);
  if (!r) return null;
  const cur = st.insLen ?? r.std;
  const isStd = Math.abs(cur - r.std) < 0.005;

  const apply = (v: number) => {
    if (!isFinite(v)) return setErr('Enter a length in metres');
    if (v < r.min - 1e-9 || v > r.max + 1e-9) return setErr(`Allowed range for this structure: ${r.min.toFixed(1)}–${r.max.toFixed(1)} m`);
    const val = Math.round(v * 100) / 100;
    useStore.getState().patchStructure(st.id, { insLen: Math.abs(val - r.std) < 0.005 ? undefined : val });
    setErr(null);
    setEdit(null);
  };
  const nudge = (d: number) => apply(Math.min(r.max, Math.max(r.min, Math.round((cur + d) * 10) / 10)));

  return (
    <>
      <div className="row ins-row">
        <span className="muted">Insulator length</span>
        {edit == null ? (
          <span className="ins-ctl">
            <button onClick={() => nudge(-0.1)} disabled={cur <= r.min + 1e-9} title="Shorter by 0.1 m">−</button>
            <button className="ins-val" onClick={() => { setErr(null); setEdit(cur.toFixed(2)); }} title="Click to type a length">
              {cur.toFixed(2)} m
            </button>
            <button onClick={() => nudge(0.1)} disabled={cur >= r.max - 1e-9} title="Longer by 0.1 m">+</button>
          </span>
        ) : (
          <span className="ins-ctl">
            <input
              autoFocus type="number" step={0.05} min={r.min} max={r.max} value={edit}
              onChange={(e) => setEdit(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') apply(parseFloat(edit)); if (e.key === 'Escape') { setEdit(null); setErr(null); } }}
            />
            <span className="muted">m</span>
            <button className="ins-ok" onClick={() => apply(parseFloat(edit))} title="Apply">✓</button>
          </span>
        )}
      </div>
      <div className="ins-note">
        {isStd ? (
          <span className="muted small">Standard for {VOLTAGES[st.voltage].label}</span>
        ) : (
          <span className="small">
            <span className="muted">Standard {r.std.toFixed(2)} m · </span>
            <button className="link" onClick={() => apply(r.std)}>Reset to standard</button>
          </span>
        )}
      </div>
      {err && <p className="bad small">{err}</p>}
    </>
  );
}

/** Coordinates of a structure in the project CRS. Click to type new ones and move the structure there. */
function Coordinates({ id, lng, lat, editable }: { id: string; lng: number; lat: number; editable: boolean }) {
  const [copied, setCopied] = useState(false);
  const [edit, setEdit] = useState<{ crsId: CrsId; n: string; e: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const crs = useStore((s) => s.crs);
  const raw = projectLL(lng, lat, crs);
  const f3 = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const c = { zone: raw.label + (raw.outside ? ' ⚠ outside zone' : ''), easting: `E ${f3(raw.easting)} m`, northing: `N ${f3(raw.northing)} m` };

  const copy = () => {
    navigator.clipboard?.writeText(`${c.zone}\n${c.easting}\n${c.northing}`).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    }, () => {});
  };
  const open = () => {
    if (!editable) return;
    setErr(null);
    setEdit({ crsId: raw.crs.id, n: raw.northing.toFixed(3), e: raw.easting.toFixed(3) });
  };
  const apply = async () => {
    if (!edit || busy) return;
    const n = parseFloat(edit.n.replace(/[,\s]/g, ''));
    const e = parseFloat(edit.e.replace(/[,\s]/g, ''));
    const bad = enProblem(e, n);
    if (bad) return setErr(bad);
    const p = unprojectEN(edit.crsId, e, n);
    setBusy(true);
    setErr(null);
    const problem = runtime.ctrl ? await runtime.ctrl.relocate(id, p) : 'Map not ready';
    setBusy(false);
    if (problem) setErr(problem);
    else setEdit(null);
  };

  if (edit) {
    const onKey = (ev: React.KeyboardEvent) => {
      if (ev.key === 'Enter') apply();
      if (ev.key === 'Escape') setEdit(null);
    };
    return (
      <div className="coord-edit">
        <div className="row">
          <span className="muted">Coordinates</span>
          <select value={edit.crsId} onChange={(ev) => setEdit({ ...edit, crsId: ev.target.value as CrsId })} onKeyDown={onKey}>
            {inputCrsOptions(crs).map((z) => <option key={z.id} value={z.id}>{z.name.replace(/ \(EPSG:\d+\)$/, '')}</option>)}
          </select>
        </div>
        <label>E <input autoFocus inputMode="decimal" value={edit.e} onChange={(ev) => setEdit({ ...edit, e: ev.target.value })} onKeyDown={onKey} /> m</label>
        <label>N <input inputMode="decimal" value={edit.n} onChange={(ev) => setEdit({ ...edit, n: ev.target.value })} onKeyDown={onKey} /> m</label>
        {err && <p className="bad small">{err}</p>}
        <div className="info-actions">
          <button className="primary" onClick={apply} disabled={busy}>{busy ? 'Moving…' : 'Move here'}</button>
          <button onClick={() => setEdit(null)} disabled={busy}>Cancel</button>
        </div>
      </div>
    );
  }

  return (
    <div className="row coords-row">
      <span className="muted">
        Coordinates
        <button className="coord-copy" onClick={copy} title="Copy coordinates">{copied ? '✓' : '⧉'}</button>
      </span>
      <button className={`coord${editable ? ' editable' : ''}`} onClick={open} title={editable ? 'Click to type new coordinates' : 'Updating live while moving'}>
        <span className="coord-zone">{c.zone}</span>
        <span>{c.easting}</span>
        <span>{c.northing}</span>
      </button>
    </div>
  );
}

function Row({ k, v }: { k: React.ReactNode; v: React.ReactNode }) {
  return (
    <div className="row">
      <span className="muted">{k}</span>
      <span>{v}</span>
    </div>
  );
}

// ------------------------------------------------------------------ hud

export function Hud() {
  const h = useHud();
  const tool = useStore((s) => s.tool);
  const ex = useStore((s) => s.env.exaggeration);
  return (
    <>
      {h.msg && <div className={`hint ${h.ok ? '' : 'bad'}`}>{h.msg}</div>}
      <div className="coords">
        {h.lat.toFixed(4)}°N {h.lng.toFixed(4)}°E · elev {h.elev.toFixed(0)} m{ex !== 1 ? ` (×${ex} relief)` : ''} · eye alt {formatAlt(h.alt)} · heading {Math.round(((h.bearing % 360) + 360) % 360)}° · tilt {Math.round(h.pitch)}°
        {tool !== 'select' && <span className="muted"> · right-click to cancel</span>}
      </div>
    </>
  );
}

function formatAlt(m: number) {
  return m >= 10000 ? `${(m / 1000).toFixed(0)} km` : m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
}

// ------------------------------------------------------------------ settings

export function Settings({ onClose }: { onClose: () => void }) {
  const env = useStore((s) => s.env);
  const setEnv = useStore((s) => s.setEnv);
  const autoConnect = useStore((s) => s.autoConnect);
  const autoOrient = useStore((s) => s.autoOrient);
  const set = useStore((s) => s.set);
  const file = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');

  const exportSave = () => {
    const blob = new Blob([useStore.getState().exportSave()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'ph-grid-network.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal panel" onClick={(e) => e.stopPropagation()}>
        <div className="info-head"><b>Settings</b><button className="x" onClick={onClose}>×</button></div>
        <h4>Map</h4>
        <div className="seg">
          {(['satellite', 'streets', 'topo'] as const).map((b) => (
            <button key={b} className={env.basemap === b ? 'on' : ''} onClick={() => setEnv({ basemap: b })}>{b === 'satellite' ? 'Satellite' : b === 'streets' ? 'Streets' : 'Topographic'}</button>
          ))}
        </div>
        <Toggle label="Place labels" v={env.labels} on={(v) => setEnv({ labels: v })} />
        <Toggle label="ROW corridor overlay (NGCP)" v={env.row} on={(v) => setEnv({ row: v })} />
        <Toggle label="Alignment centerline" v={env.centerline} on={(v) => setEnv({ centerline: v })} />
        <label className="slider">Terrain exaggeration <b>×{env.exaggeration.toFixed(1)}</b>
          <input type="range" min={1} max={3} step={0.5} value={env.exaggeration} onChange={(e) => setEnv({ exaggeration: parseFloat(e.target.value) })} />
        </label>
        <h4>Visual effects</h4>
        <Toggle label="Dynamic shadows" v={env.shadows} on={(v) => setEnv({ shadows: v })} />
        <Toggle label="Energised conductor glow" v={env.glow} on={(v) => setEnv({ glow: v })} />
        <Toggle label="Animated power flow" v={env.flow} on={(v) => setEnv({ flow: v })} />
        <Toggle label="Orbit around a structure after double-clicking it" v={env.orbit} on={(v) => setEnv({ orbit: v })} />
        <Toggle label="Clouds" v={env.clouds} on={(v) => setEnv({ clouds: v })} />
        <Toggle label="Rain" v={env.rain} on={(v) => setEnv({ rain: v })} />
        <label className="slider">Wind <b>{Math.round(env.wind * 100)}%</b>
          <input type="range" min={0} max={1} step={0.05} value={env.wind} onChange={(e) => setEnv({ wind: parseFloat(e.target.value) })} />
        </label>
        <h4>Construction</h4>
        <Toggle label="Auto-connect conductors while placing" v={autoConnect} on={(v) => set({ autoConnect: v })} />
        <Toggle label="Auto-orient crossarms to the line" v={autoOrient} on={(v) => set({ autoOrient: v })} />
        <h4>Network file</h4>
        <div className="info-actions">
          <button onClick={exportSave}>Export JSON</button>
          <button onClick={() => file.current?.click()}>Import JSON</button>
          <button onClick={() => { const c = useStore.getState().loadDemo(); flyTo(c.lng, c.lat, 13.2); onClose(); }}>Load demo network</button>
          <button className="danger" onClick={() => { if (confirm('Remove every structure and line?')) useStore.getState().clearAll(); }}>Clear map</button>
        </div>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setNote(useStore.getState().importSave(await f.text()) ? `Loaded ${f.name}` : 'That file is not a valid network');
          e.target.value = '';
        }} />
        {note && <p className="small muted">{note}</p>}
        <p className="small muted">Your network autosaves in this browser.</p>
      </div>
    </div>
  );
}

function Toggle({ label, v, on }: { label: string; v: boolean; on: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <span>{label}</span>
      <input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} />
      <i />
    </label>
  );
}

// ------------------------------------------------------------------ welcome / help

export function Welcome({ onClose }: { onClose: () => void }) {
  const hasNetwork = useStore((s) => Object.keys(s.structures).length > 0);
  return (
    <div className="modal-bg">
      <div className="modal panel welcome">
        <h2>⚡ PH Grid Builder</h2>
        <p>Build electrical transmission lines across a 3D Philippines. Place towers on real terrain, string sagging three-phase conductors between them, and connect power plants to substations to energise the grid.</p>
        <div className="keys">
          <div className="keys-head">Camera</div>
          <div className="keys-head">Building</div>
          <div><kbd>Left-drag</kbd> pan · <kbd>Right-drag</kbd> zoom</div>
          <div><kbd>Left-click</kbd> place / select</div>
          <div><kbd>Middle-drag</kbd> / <kbd>Ctrl</kbd>/<kbd>Shift</kbd>+drag rotate &amp; tilt</div>
          <div><kbd>Right-click</kbd> / <kbd>Esc</kbd> cancel / end line</div>
          <div><kbd>Wheel</kbd> zoom to cursor · <kbd>Esc</kbd> leave fly-in view</div>
          <div><kbd>T</kbd> / <kbd>Shift+T</kbd> rotate structure</div>
          <div><kbd>W A S D</kbd> / arrows pan · <kbd>Q E</kbd> orbit</div>
          <div><kbd>V M X</kbd> select · move · bulldoze</div>
          <div><kbd>Shift</kbd>+arrows rotate &amp; tilt · <kbd>+ −</kbd> zoom</div>
          <div><kbd>C</kbd> stringing · <kbd>K</kbd> unstring · <kbd>[ ]</kbd> voltage</div>
          <div><kbd>R</kbd> reset view · <kbd>N</kbd> north · <kbd>U</kbd> untilt</div>
          <div><kbd>F1–F4</kbd> construction menus · <kbd>G</kbd> access roads</div>
          <div><kbd>1 2 3</kbd> top / isometric / ground view</div>
          <div><kbd>Delete</kbd> demolish selection · <kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Y</kbd> undo / redo</div>
          <div><kbd>/</kbd> or <kbd>Ctrl+F</kbd> search places</div>
          <div><kbd>Double-click</kbd> a tower / span: fly in &amp; orbit</div>
        </div>
        <p className="small muted">Tip: start with a Power Plant, then pick a tower and click across the land. Each click adds a tower and strings conductors from the previous one. Finish by clicking a Substation.</p>
        <div className="info-actions">
          <button className="primary" onClick={() => { const c = useStore.getState().loadDemo(); flyTo(c.lng, c.lat, 13.2); onClose(); }}>Load demo line (Batangas–Laguna, 230 kV)</button>
          <button onClick={onClose}>{hasNetwork ? 'Continue my network' : 'Start with an empty map'}</button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ rain overlay

export function Rain() {
  const rain = useStore((s) => s.env.rain);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!rain) return;
    const c = ref.current!;
    const ctx = c.getContext('2d')!;
    let raf = 0;
    const drops = Array.from({ length: 420 }, () => ({ x: Math.random(), y: Math.random(), s: 0.6 + Math.random() * 0.8 }));
    let flash = 0;
    const tick = () => {
      c.width = c.clientWidth;
      c.height = c.clientHeight;
      ctx.clearRect(0, 0, c.width, c.height);
      if (Math.random() < 0.002) flash = 1;
      if (flash > 0) {
        ctx.fillStyle = `rgba(220,230,255,${flash * 0.25})`;
        ctx.fillRect(0, 0, c.width, c.height);
        flash -= 0.06;
      }
      ctx.strokeStyle = 'rgba(200,215,235,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const d of drops) {
        d.y += 0.018 * d.s;
        d.x += 0.004 * d.s;
        if (d.y > 1) { d.y -= 1; d.x = Math.random(); }
        if (d.x > 1) d.x -= 1;
        const x = d.x * c.width;
        const y = d.y * c.height;
        ctx.moveTo(x, y);
        ctx.lineTo(x - 4 * d.s, y - 16 * d.s);
      }
      ctx.stroke();
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [rain]);
  if (!rain) return null;
  return <canvas ref={ref} className="rain" />;
}

