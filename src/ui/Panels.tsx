import { useClearanceRefresh } from '../core/elevations';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { DEF_BY_ID, defSupports, insulatorRange, modelOf, structureHeight, STRUCTURE_DEFS } from '../catalog/structures';
import { VOLTAGES } from '../catalog/voltages';
import { layoutSpan } from '../conductors/spanWires';
import { makeCatenary, wireLength } from '../conductors/catenary';
import { bearingDeg } from '../core/geo';
import { conductorName } from '../core/criteria';
import { ownText } from '../core/row';
import { CrsId, enProblem, inputCrsOptions, placeEN, projectSt, gridLine } from '../core/crs';
import { conditionSet, hasCondition, hotKnown, WireConstants } from '../core/lineDesign';
import './profile/coverage.css';
import { autoTag, editDirty, MAX_NAME, nameProblem, structureTag, useHud, useStore } from '../core/store';
import { hasElev, loadTerrain, pointsBetween, sampleTerrain } from '../core/terrain';
import type { Span, Structure } from '../core/types';
import { angleRemark, lineAngle, neighbours, spansAt } from '../network/connectivity';
import { attachmentTotal, negativeSpan, overWeight, spanText, bySide, checkLimits, loadSpans, towerTypeOf, WEIGHT_CASES, WeightCase, withoutWeights } from '../network/loadSpans';
import { chainage, computeProfile, lineRoute } from '../network/profile';
import { findTowersInRow } from '../network/rowOverlap';
import { zonesOnSpans } from '../network/zones';
import { runtime } from '../map/runtime';
import { ExplorerProperties } from './explorer/Properties';
import { spanLimits } from '../map/spanLabels';
import { backupJson, clearMap, restoreJson } from './actions';
import { COLD_NEEDS_CONDUCTOR, constantWarnings } from './constantWarnings';
import { setLayout, showMap, Theme, useLayout } from './layout';
import { Modal } from './Modal';
import { PropSection } from './PropSection';
import { CellField, PropKey } from './PropFields';
import { COLS } from './schedule/columns';
import { lineKeyOf } from './locate';
import { currentTree } from '../core/explorerTree';
import { stationsOf } from '../core/structureList';
import { ShortcutList } from './Shortcuts';
import { flyToBounds, openKmlImport } from './ImportDialog';
import { elevText, readNum, StructureDetails } from './StructureDetails';
import { Icon } from './Icons';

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
  const towers = useStore((s) => s.design.towers);
  if (multiCount > 1 && !movingId) return <MultiPanel />;
  // While a structure is being moved its panel stays open, so the coordinates update live.
  const structId = movingId ?? (selected?.kind === 'structure' ? selected.id : null);
  if (!structId && !selected) return <ExplorerProperties empty={<EmptyPanel />} />;

  if (structId) {
    const st = structures[structId];
    if (!st) return null;
    const moving = movingId === st.id;
    const def = DEF_BY_ID[st.defId];
    const m = modelOf(st);
    const nb = neighbours(st.id, spans);
    const ang = lineAngle(st, structures, spans);
    // a structure of an entered tower type is judged by that type's own angle, in LoadRows
    const remark = def.role === 'line' && towerTypeOf(st.typeCode, towers) ? null : angleRemark(st, ang);
    return (
      <div className={`info panel${dirty && !moving ? ' dirty' : ''}`}>
        <div className="info-head">
          <b>{def.name}</b>
          <button
            className="x" onClick={() => (moving ? runtime.ctrl?.cancel() : set({ selected: null }))}
            title={moving ? 'Cancel move' : dirty ? 'Close without saving the changes' : 'Close'}
          ><Icon name="close" /></button>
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
        <Row calc title="Whether it is connected to a power source" k="Status" v={net.energizedStructures.has(st.id) ? <span className="ok">● Energised</span> : <span className="muted">○ De-energised</span>} />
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
        {def.capacityMW && <Row k="Capacity" v={`${def.capacityMW} MW`} />}
        {def.loadMW && <Row k="Load" v={`${def.loadMW} MW`} />}
        <PropSection id="size" title="Size and wires">
        {def.role === 'line' ? <StructureDetails key={`${st.id}-details`} st={st} /> : <Row k="Height" v={`${structureHeight(st).toFixed(1)} m`} />}
        <InsulatorRow st={st} />
        {def.role !== 'line' && <Row k="Ground elevation" v={elevText(st)} />}
        {def.areaHa != null && def.footprint && (
          <Row k="Land area" v={`${def.areaHa.toFixed(1)} ha (${def.footprint[0]} × ${def.footprint[1]} m)`} />
        )}
        </PropSection>
        <PropSection id="spans" title="Direction and spans" hold={moving}>
        {!moving && <LineRow st={st} />}
        <Row k="Heading" v={`${st.rotation.toFixed(0)}°${st.manualRot ? ' (manual)' : ''}`} />
        <Row calc title="Spans strung to this structure" k="Connections" v={`${nb.length}`} />
        <SpanRows st={st} />
        {ang != null && <Row calc title="Change of direction of the line here" k="Line angle" v={<span className={remark ? 'bad' : ''}>{ang.toFixed(1)}°</span>} />}
        {remark && <Row k="Remarks" v={<span className="bad"><Icon name="warning" /> {remark}</span>} />}
        {def.role === 'line' && <LoadRows st={st} />}
        </PropSection>
        {!moving && <PropSection id="list" title="Extensions, soil and remarks" folded><ListFields id={st.id} /></PropSection>}
        {!moving && def.role === 'line' && <PropSection id="hardware" title="Hardware counts" folded><HardwareFields id={st.id} /></PropSection>}
        <PropSection id="place" title="Position" hold={moving}>
          <Coordinates key={st.id} id={st.id} lng={st.lng} lat={st.lat} editable={!moving} />
        </PropSection>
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
              Plan and profile
            </button>
          </div>
        )}
        <PropKey />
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
  const zones = useStore((s) => s.zones);
  const design = useStore((s) => s.design);
  const survey = useStore((s) => s.ground);
  const [ground, setGround] = useState(0);
  useEffect(() => {
    let live = true;
    if (A && B) void loadTerrain(pointsBetween(A, B)).then(() => { if (live) setGround((n) => n + 1); });
    return () => { live = false; };
  }, [A?.lng, A?.lat, B?.lng, B?.lat]); // eslint-disable-line react-hooks/exhaustive-deps
  const terrainTick = useClearanceRefresh((s) => s.completed);
  const data = useMemo(() => {
    if (!sp || !A || !B) return null;
    const lay = layoutSpan(sp, A, B);
    const w = lay.lowest;
    let clearance = Infinity;
    let minClear = 0;
    let surveyed = false;
    if (w && hasElev(A) && hasElev(B)) {
      const s = useStore.getState();
      const p = computeProfile([A.id, B.id], { [A.id]: A, [B.id]: B }, { [sp.id]: sp }, (lng, lat) => sampleTerrain({ lng, lat }), new Map(), { zones: zonesOnSpans(s.structures, s.spans, zones) })?.spans[0];
      if (p?.minClear && !p.incomplete) { clearance = p.minClear.clear; minClear = p.minClear.need; surveyed = p.minClear.surveyed; }
    }
    const length = gridLine(A, B).length;
    const wl = w ? wireLength(makeCatenary(w.len, w.a.z, w.b.z, w.C)) : length;
    // the constants used when the span has none of its own
    const used = (l: typeof lay) => ({ C: l.lowest?.C, gwC: l.wires.find((x) => x.kind === 1)?.C });
    const line = used(layoutSpan({ ...sp, C: undefined, gwC: undefined }, A, B));
    const hot = used(layoutSpan({ ...sp, hotC: undefined, hotGwC: undefined }, A, B, 'hot'));
    const cold = used(layoutSpan({ ...sp, coldC: undefined, coldGwC: undefined }, A, B, 'cold'));
    const wind = used(layoutSpan({ ...sp, windC: undefined, windGwC: undefined }, A, B, 'wind'));
    const hints: SpanHints = {
      C: line.C, gwC: line.gwC, hotC: hot.C, hotGwC: hot.gwC,
      coldC: hasCondition({ ...sp, coldC: undefined }, 'cold') ? cold.C : undefined,
      coldGwC: hasCondition({ ...sp, coldGwC: undefined }, 'cold', 'gw') ? cold.gwC : undefined,
      windC: hasCondition({ ...sp, windC: undefined }, 'wind') ? wind.C : undefined,
      windGwC: hasCondition({ ...sp, windGwC: undefined }, 'wind', 'gw') ? wind.gwC : undefined,
    };
    return { lay, clearance, minClear, doubt: [!hotKnown(sp, 'cond', design) && 'at everyday sag, hot not evaluated', !surveyed && 'ground not surveyed'].filter(Boolean).join('; '), length, wl, hints, everyday: used(lay) };
  }, [sp, A, B, ground, zones, design, survey, terrainTick]);
  if (!sp || !A || !B || !data) return null;
  const V = VOLTAGES[sp.voltage];
  const nPhase = data.lay.wires.filter((w) => w.kind === 0).length;
  const nGW = data.lay.wires.length - nPhase;
  const minClear = data.minClear;
  const ownRow = ownText([sp.a, sp.b], [sp.id], { [sp.id]: sp });
  return (
    <div className="info panel">
      <div className="info-head">
        <b>{V.label} Span</b>
        <button className="x" onClick={() => set({ selected: null })} title="Close" aria-label="Close"><Icon name="close" /></button>
      </div>
      <Row calc title="Whether it is connected to a power source" k="Status" v={net.energizedSpans.has(sp.id) ? <span className="ok">● Energised</span> : <span className="muted">○ De-energised</span>} />
      <Row k="From → to" v={`${DEF_BY_ID[A.defId].short} → ${DEF_BY_ID[B.defId].short}`} />
      {!isFinite(data.clearance) && <Row k="Ground clearance" v="Incomplete" />}
      {isFinite(data.clearance) && (
        <Row calc title="Smallest gap between the lowest wire and the ground, at the most sag" k="Min. ground clearance" v={<span className={data.clearance < minClear ? 'bad' : data.doubt ? 'pp-warn' : 'ok'}>{data.clearance.toFixed(1)} m</span>} />
      )}
      {isFinite(data.clearance) && data.doubt && <p className="pp-warn small">Clearance {data.doubt}.</p>}
      {isFinite(data.clearance) && data.clearance < minClear && <p className="bad small">Below the {minClear} m clearance target. Use taller structures or shorten the span.</p>}
      <PropSection id="length" title="Length and sag">
      <Row calc title="Horizontal distance between the structure centres" k="Span length" v={`${data.length.toFixed(2)} m`} />
      <Row calc title="Direction of the span, clockwise from north" k="Bearing" v={`${bearingDeg(A, B).toFixed(0)}°`} />
      <Row calc title="Ground at the far end less ground at the near end" k="Elevation difference" v={`${(B.elev - A.elev).toFixed(1)} m`} />
      {data.lay.lowest && hasElev(A) && hasElev(B) ? <>
        <Row calc title="Horizontal distance between the attachments of the lowest phase" k="Attachment span" v={`${data.lay.lowest.len.toFixed(2)} m`} />
        <Row calc title="Sag at the middle of the span, below the chord" k="Midspan sag" v={`${data.lay.midSag.toFixed(3)} m`} />
        <Row calc title="Largest sag anywhere below the chord" k="Maximum chord sag" v={`${data.lay.sag.toFixed(3)} m`} />
        <p className="muted small">Everyday, lowest phase. Vertical sag below the attachment chord.</p>
      </> : <Row k="Sag" v="Needs attachments and elevations" />}
      <Row calc title="Length of the wire along its curve" k="Conductor length" v={`${data.wl.toFixed(1)} m`} />
      </PropSection>
      <PropSection id="wires" title="Conductors">
      <Row k="Circuits" v={`${data.lay.circuits} × 3-phase`} />
      <Row k="Conductor" v={conductorName(design, sp.voltage)} title="The one chosen in the wire library, or else the usual one of its voltage class" />
      {data.hints.C != null && <SpanConstant key={`${sp.id}-C`} sp={sp} field="C" label="Conductor constant" hint={data.hints.C} />}
      {data.hints.gwC != null && <SpanConstant key={`${sp.id}-gwC`} sp={sp} field="gwC" label="OPGW constant" hint={data.hints.gwC} />}
      <HotColdConstants key={`${sp.id}-hc`} sp={sp} hints={data.hints} everyday={data.everyday} />
      <Row k="Wires in span" v={`${nPhase} phase + ${nGW} OPGW/GW`} />
      {ownRow ? <Row k="Corridor" v={ownRow} title={`From the centerline, seen going from ${structureTag(A)} to ${structureTag(B)}. Widths entered for this project`} />
        : <Row k="ROW corridor" v={`±${V.rowHalfWidthM} m from CL (${V.rowHalfWidthM * 2} m total)`} />}
      </PropSection>
      <div className="info-actions">
        <button onClick={() => useStore.getState().set({ profileOf: { kind: 'span', id: sp.id } })} title="Ground profile, conductor sag and clearance along the whole line">
          Plan and profile
        </button>
        <button className="danger" onClick={() => useStore.getState().removeSpan(sp.id)}>Remove conductors</button>
      </div>
      <AlignSection sel={{ kind: 'span', id: sp.id }} />
      <PropKey />
    </div>
  );
}

/** The line it is on and its distance from the start of it. */
function LineRow({ st }: { st: Structure }) {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  useStore((s) => s.explorer.lines);
  const key = lineKeyOf(`s:${st.id}`);
  const at = useMemo(() => {
    if (neighbours(st.id, spans).length > 2) return null;
    const route = lineRoute({ kind: 'structure', id: st.id }, structures, spans, spansAt(spans));
    return route && stationsOf(route, structures)[route.indexOf(st.id)];
  }, [st.id, structures, spans]);
  const n = key && currentTree().byKey.get(key);
  if (!n) return null;
  return (
    <>
      <Row k="Line" v={<button className="link" onClick={() => useStore.getState().choose(key)} title="Select the whole line">{n.name}</button>} />
      {at != null && <Row calc k="Station" v={chainage(at, 2)} title="Distance from the start of the line" />}
    </>
  );
}

const LIST_COLS = ['body', 'leg0', 'leg1', 'leg2', 'leg3', 'soil', 'remarks'];
function ListFields({ id }: { id: string }) {
  const ids = useMemo(() => [id], [id]);
  return <>{LIST_COLS.map((c) => <CellField key={c} ids={ids} col={c} />)}<p className="muted small pf-note">Saved as you type them. They go into the Structure List.</p></>;
}
const HW_COLS = COLS.filter((c) => c.group === 'Hardware').map((c) => c.id);
function HardwareFields({ id }: { id: string }) {
  const ids = useMemo(() => [id], [id]);
  return <>{HW_COLS.map((c) => <CellField key={c} ids={ids} col={c} />)}<p className="muted small pf-note">Saved as you type them. Empty = worked out in Quantities where a rule covers it.</p></>;
}

/** The constants a span takes while its own fields are empty; undefined = none, so not checked. */
type SpanHints = Record<keyof WireConstants, number | undefined>;

/** The span's own hot, cold and wind constants, out of the way until one is entered. */
function HotColdConstants({ sp, hints, everyday }: { sp: Span; hints: SpanHints; everyday: { C?: number; gwC?: number } }) {
  const isSet = [sp.hotC, sp.hotGwC, sp.coldC, sp.coldGwC, sp.windC, sp.windGwC].some((v) => v != null);
  const [open, setOpen] = useState(isSet);
  if (hints.C == null) return null;
  const shown = open || isSet;
  const warnings = [
    ...constantWarnings('Conductor', everyday.C, sp.hotC, sp.coldC, sp.windC),
    ...constantWarnings('OPGW', everyday.gwC, sp.hotGwC, sp.coldGwC, sp.windGwC),
    ...(sp.coldGwC != null && !hasCondition(sp, 'cold') ? [COLD_NEEDS_CONDUCTOR] : []),
  ];
  return (
    <>
      {!isSet && (
        <div className="span-more">
          <button className="link" aria-expanded={shown} onClick={() => setOpen(!open)}>{shown ? 'Hide hot, cold and wind constants' : 'Hot, cold and wind constants'}</button>
        </div>
      )}
      {shown && (
        <>
          <SpanConstant sp={sp} field="hotC" label="Conductor, hot" hint={hints.hotC} />
          {hints.gwC != null && <SpanConstant sp={sp} field="hotGwC" label="OPGW, hot" hint={hints.hotGwC} />}
          <SpanConstant sp={sp} field="coldC" label="Conductor, cold" hint={hints.coldC} />
          {hints.gwC != null && <SpanConstant sp={sp} field="coldGwC" label="OPGW, cold" hint={hints.coldGwC} />}
          <SpanConstant sp={sp} field="windC" label="Conductor, with wind" hint={hints.windC} />
          {hints.gwC != null && <SpanConstant sp={sp} field="windGwC" label="OPGW, with wind" hint={hints.windGwC} />}
          {warnings.map((w) => <p key={w} className="ls-warn small" role="status">{w}</p>)}
          <p className="muted small">
            {sp.C == null && sp.gwC == null
              ? "Empty = the line's value."
              : "Where this span has its own everyday constant, empty hot = that constant, or the line's hot one if it sags more. Cold and wind are not checked until its own constants for them are entered here."}
          </p>
        </>
      )}
    </>
  );
}

/** A catenary constant of this span alone; empty = the value in `hint`. */
function SpanConstant({ sp, field, label, hint }: { sp: Span; field: keyof WireConstants; label: string; hint: number | undefined }) {
  const saved = sp[field] != null ? String(sp[field]) : '';
  const [txt, setTxt] = useState(saved);
  const [bad, setBad] = useState(false);
  useEffect(() => { setTxt(saved); setBad(false); }, [saved]);
  const apply = () => {
    if (txt.trim() === saved) return setBad(false);
    const v = readNum(txt, 50, 20000);
    setBad(v === null);
    if (v !== null) useStore.getState().patchSpan(sp.id, { [field]: v });
  };
  return (
    <>
      <label className="row span-c" title={`Catenary constant H/w of this span only${field === 'windC' || field === 'windGwC' ? ': the tension with wind divided by the bare weight of the wire' : ''}. ${hint == null ? 'Empty = not checked.' : 'Empty = the value shown.'}`}>
        <span className="muted">{label}</span>
        <span>
          <input
            inputMode="decimal" maxLength={12} placeholder={hint == null ? 'Not set' : String(+hint.toFixed(1))} value={txt} aria-invalid={bad}
            onChange={(e) => setTxt(e.target.value)} onBlur={apply}
            onKeyDown={(e) => { if (e.key === 'Enter') apply(); if (e.key === 'Escape') { setTxt(saved); setBad(false); } }}
          /> m
        </span>
      </label>
      {bad && <p className="bad small">Enter 50 to 20000 m, or leave empty{field === 'C' || field === 'gwC' ? " for the line's value" : ''}</p>}
    </>
  );
}

const WEIGHT_ROW: Record<WeightCase, string> = { hot: 'Hot', cold: 'Cold', windy: 'With wind' };
const LIMIT_AT = { both: 'hot and cold', all: 'all', hot: 'hot only', cold: 'cold only' };
/** Wind and weight spans of a line structure, against the limits of its tower type. */
function LoadRows({ st }: { st: Structure }) {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const design = useStore((s) => s.design);
  const data = useMemo(() => {
    const route = lineRoute({ kind: 'structure', id: st.id }, structures, spans, spansAt(spans));
    if (!route) return null;
    // only the spans at this structure count, so the rest of a long line is not worked out
    const i = route.indexOf(st.id);
    const near = route.slice(Math.max(0, i - 1), i + 2);
    const load = loadSpans(near, structures, spans).find((l) => l.id === st.id);
    if (!load) return null;
    // without the ground levels the low points would be wrong
    const level = near.every((id) => hasElev(structures[id]));
    const noHot = neighbours(st.id, spans).some(({ span: q }) => q.hotC == null && !conditionSet(q.voltage, 'hot'));
    return { load: level ? load : withoutWeights(load), level, noHot };
  }, [st.id, structures, spans, design]);
  if (!data) return null;
  const { load, level, noHot } = data;
  const type = towerTypeOf(st.typeCode, design.towers);
  const issues = checkLimits(load, type, design.weightAt);
  const over = (key: string) => (issues.some((q) => q.keys.includes(key)) ? 'bad' : undefined);
  const limit = (v: number | undefined) => (v == null ? <span className="muted">None set</span> : `${v} m`);
  const span = (when: WeightCase, k: 'cond' | 'gw', side?: 'back' | 'ahead') => {
    const from = side ? load.sides[when][side] : load[when];
    const v = from?.[k];
    // the conductor has a value but the OPGW has none: there is no OPGW
    if (v == null) return <span className="muted">{k === 'gw' && load.hot.gw == null ? 'No OPGW' : 'Not set'}</span>;
    // the limit is for both sides together
    const red = negativeSpan(v) || (!side && overWeight(v, when, k, type, design.weightAt));
    return <span className={red ? 'bad' : undefined}>{spanText(v)} m</span>;
  };
  return (
    <>
      {type && <Row k="Tower type" v={[type.code, type.config, type.use].filter(Boolean).join(' · ')} />}
      {!type && design.towers.length > 0 && <Row k="Tower type" v={<span className="muted">None for this type code</span>} />}
      {type && (type.angleMin != null || type.angleMax != null) && (
        <Row k="Angle limit" v={<span className={over('angle')}>{type.angleMax == null ? `${type.angleMin}° or more` : `${type.angleMin ?? 0}° to ${type.angleMax}°`}</span>} />
      )}
      <Row calc title="Half of the spans on both sides" k="Wind span (centres)" v={<><span className={over('wind')}>{load.wind.toFixed(0)} m</span>{type?.wind != null && <span className="muted"> (limit {type.wind} m)</span>}</>} />
      {level ? (
        <table className="load-t">
          <caption>Weight span (lowest phase / highest OPGW)</caption>
          <thead><tr><th /><th scope="col">Conductor</th><th scope="col">OPGW</th></tr></thead>
          <tbody>
            {WEIGHT_CASES.map((when) => (
              <Fragment key={when}>
                <tr><th scope="row">{WEIGHT_ROW[when]}</th><td>{span(when, 'cond')}</td><td>{span(when, 'gw')}</td></tr>
                {bySide(load) && (load[when].cond != null || load[when].gw != null) && (['back', 'ahead'] as const).map((side) => (
                  <tr key={side} className="load-side"><th scope="row">{side === 'back' ? 'Back' : 'Ahead'}</th><td>{span(when, 'cond', side)}</td><td>{span(when, 'gw', side)}</td></tr>
                ))}
              </Fragment>
            ))}
            {type && (
              <>
                <tr><th scope="row">Limit, {LIMIT_AT[design.weightAt]}</th><td>{limit(type.weight)}</td><td>{limit(type.weightGw)}</td></tr>
                <tr><th scope="row">Uplift limit</th><td>{limit(type.uplift)}</td><td>{limit(type.upliftGw)}</td></tr>
              </>
            )}
          </tbody>
        </table>
      ) : <Row k="Weight span" v={<span className="muted">Needs the ground elevations</span>} />}
      {!!load.attachments.length && <details>
        <summary>Attachment spans ({load.attachments.length})</summary>
        <p className="muted small">Local circuit and phase indices. Signed distances in metres. A negative side on a suspension structure is a contribution, not necessarily net uplift. A dash means absent or unavailable.</p>
        {load.attachments.map(row => <table key={row.name} className="load-t">
          <caption>{row.name}</caption>
          <thead><tr><th>Span</th><th>Back</th><th>Ahead</th><th>Total</th></tr></thead>
          <tbody>{(['wind', ...WEIGHT_CASES] as const).map(k =>
            <tr key={k}><th scope="row">{k === 'wind' ? 'Wind' : WEIGHT_ROW[k]}</th>
              {[row.back?.[k], row.ahead?.[k], attachmentTotal(row,k)].map((v,i) =>
                <td key={i} className={negativeSpan(v) || (i === 2 && k !== 'wind' && overWeight(v, k, row.name.startsWith('OPGW') ? 'gw' : 'cond', type, design.weightAt)) ? 'bad' : undefined}>{v == null ? '-' : spanText(v)}</td>)}
            </tr>)}</tbody>
        </table>)}
      </details>}
      {level && noHot && <p className="muted small">No hot constant is entered, so hot uses the everyday one.</p>}
      {issues.map((q) => <p key={q.text} className="bad small"><Icon name="warning" /> {q.text}</p>)}
    </>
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
            {busy ? 'Aligning…' : <><Icon name="straighten" /> Straighten section</>}
          </button>
        )}
        {canUndo && <button onClick={() => { runtime.ctrl?.undoStraighten(); setMsg(null); }}>Undo straighten</button>}
      </div>
      {chain && chain.length >= 3 && !msg && <p className="muted small">Section {ends} · {chain.length - 2} intermediate structures</p>}
      {msg && <p className={`small ${msg.ok ? 'ok' : 'bad'}`}>{msg.text}</p>}
    </div>
  );
}

/** Nothing selected: say what this panel is for. */
function EmptyPanel() {
  return (
    <div className="info props-empty">
      <p>Nothing selected</p>
      <p className="muted small">Click something on the map, in the Project Explorer or in the tower schedule to see and edit it here.</p>
      <p className="muted small">Ctrl+click selects several structures. Double-click flies in.</p>
    </div>
  );
}

/** What the current tool is doing, at the bottom of the map. */
export function Hint() {
  const msg = useHud((h) => h.msg);
  const ok = useHud((h) => h.ok);
  return <div className={`hint ${ok ? '' : 'bad'}`} role="status" hidden={!msg}>{msg}</div>;
}

/**
 * The spans at a structure: back span (to the lower-numbered neighbour) and ahead
 * span (higher-numbered), or every connection at a station. While the structure is
 * being moved or edited, each shows how much it changed from the saved length, and
 * turns red when it is outside the span limits for its voltage and structures. Low
 * structures may stand closer than usual, which is only pointed out.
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
        const len = gridLine(st, o).length;
        const b0 = base?.[st.id];
        const b1 = base?.[o.id];
        const was = b0 && b1 ? gridLine({ ...b0, id: st.id }, b1).length : len;
        return { o, len, delta: len - was, ...spanLimits(st, o, n.span.voltage), ahead: (o.no ?? 0) > (st.no ?? 0) };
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
          <Fragment key={r.o.id}>
            <div className={`row calc span-row${bad ? ' bad-span' : ''}`} title={bad || `Allowed ${r.min.toFixed(0)}–${r.max.toFixed(0)} m`}>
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
            {!bad && r.len < r.usual && <p className="span-short">Shorter than the usual {r.usual.toFixed(0)} m</p>}
          </Fragment>
        );
      })}
    </div>
  );
}

/**
 * Minimum distance (m) from another line's centerline to a tower centre. A tower
 * centre closer than this is blocked / warned. 0 = use that line's ROW half-width.
 * A value of the project; until one is set, the one kept in this browser counts.
 */
export function RowTriggerInput() {
  const minM = useStore((s) => s.design.rowGap ?? s.env.rowMinCenterM);
  const own = useStore((s) => s.design.rowGap != null);
  const [txt, setTxt] = useState(String(minM));
  useEffect(() => setTxt(String(minM)), [minM]);
  const apply = () => {
    const v = txt.trim() === '' ? 0 : Number(txt);
    // only leaving the field must not make the browser's value the project's
    if (!Number.isFinite(v) || v < 0 || v > 1000 || v === minM) return setTxt(String(minM));
    const { design, setDesign } = useStore.getState();
    setDesign({ ...design, rowGap: Math.round(v * 10) / 10 });
  };
  return (
    <div className="row-trigger-wrap">
      <label className="row-trigger" title="Minimum distance from another transmission line's centerline to a tower centre. A tower centre closer than this is blocked. 0 = use that line's ROW half-width (the centre may not enter its ROW).">
        <span>Min. distance to other centerline</span>
        <input
          type="number" min={0} max={1000} step={0.5} value={txt}
          onChange={(e) => setTxt(e.target.value)} onBlur={apply}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        />
        <span className="muted">m</span>
      </label>
      <span className="muted small">{minM > 0 ? 'Measured centerline to tower centre.' : "0 = the other line's ROW half-width."}{!own && ' Not set for this project: the value of this browser is used.'}</span>
    </div>
  );
}

/** Warning when a tower's centre stands inside another line's right-of-way (click one to select it). */
export function RowOverlapWarning() {
  const spans = useStore((s) => s.spans);
  const structures = useStore((s) => s.structures);
  const minM = useStore((s) => s.design.rowGap ?? s.env.rowMinCenterM);
  const hits = useMemo(() => findTowersInRow(spans, structures, minM), [spans, structures, minM]);
  if (!hits.length) return null;
  return (
    <div className="row-warn">
      <b><Icon name="warning" /> Tower too close to another line{hits.length > 1 ? ` (${hits.length}${hits.length >= 50 ? '+' : ''})` : ''}</b>
      <span className="small">
        {minM > 0
          ? `Move the tower so its centre is at least ${minM} m from the other line's centerline.`
          : "Move the tower so its centre is outside the other line's right-of-way."}
      </span>
      {hits.slice(0, 5).map((o) => (
        <button key={o.structure} className="link" onClick={() => {
          const st = useStore.getState().structures[o.structure];
          useStore.getState().set({ selected: { kind: 'structure', id: o.structure }, multi: [] });
          if (st) { showMap(); runtime.nav?.interrupt(); runtime.map?.easeTo({ center: [st.lng, st.lat], zoom: Math.max(runtime.map.getZoom(), 16), duration: 800 }); }
        }} title="Select and fly to it">{o.text}</button>
      ))}
      {hits.length > 5 && <span className="small muted">… and {hits.length - 5} more</span>}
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
            <button className="proj-icon" onClick={() => { setErr(null); setEdit(st.name ?? ''); }} title="Rename this structure"><Icon name="edit" /></button>
          </span>
        ) : (
          <span className="ins-ctl">
            <input
              className="name-input" autoFocus maxLength={MAX_NAME} placeholder={auto} value={edit}
              onChange={(e) => setEdit(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') apply(); if (e.key === 'Escape') { setEdit(null); setErr(null); } }}
            />
            <button className="ins-ok" onClick={apply} title="Apply"><Icon name="check" /></button>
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
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const sts = multi.map((id) => structures[id]).filter(Boolean).sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
  const byType = new Map<string, number>();
  sts.forEach((st) => byType.set(DEF_BY_ID[st.defId].short, (byType.get(DEF_BY_ID[st.defId].short) ?? 0) + 1));
  const lineSts = sts.filter((st) => DEF_BY_ID[st.defId].role === 'line');
  const lineKeyIds = lineSts.map((st) => st.id).join();
  const lineIds = useMemo(() => (lineKeyIds ? lineKeyIds.split(',') : []), [lineKeyIds]);
  const close = () => useStore.getState().set({ selected: null, multi: [] });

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
        <button className="x" onClick={close} title="Clear selection (Esc)"><Icon name="close" /></button>
      </div>
      <div className="multi-tags">
        {sts.slice(0, 40).map((st) => (
          <button key={st.id} onClick={() => useStore.getState().toggleMulti(st.id)} title="Remove from the selection">
            {structureTag(st)} <span className="muted"><Icon name="close" /></span>
          </button>
        ))}
        {sts.length > 40 && <span className="muted small">and {(sts.length - 40).toLocaleString()} more</span>}
      </div>
      {[...byType].map(([t, n]) => <Row key={t} k={t} v={`× ${n}`} />)}
      {lineSts.length > 0 && (
        <>
          <PropSection id="multi" title={`Change all ${lineSts.length}`}>
            {['type', 'typeCode', 'height', 'ins'].map((c) => <CellField key={c} ids={lineIds} col={c} />)}
            <p className="muted small pf-note">Applied to all of them at once. Empty = the standard value of each.</p>
          </PropSection>
          <PropSection id="multi-list" title="Extensions, soil and remarks" folded>{LIST_COLS.map((c) => <CellField key={c} ids={lineIds} col={c} />)}</PropSection>
          <PropSection id="multi-hw" title="Hardware counts" folded>{HW_COLS.map((c) => <CellField key={c} ids={lineIds} col={c} />)}</PropSection>
        </>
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
            <button className="ins-ok" onClick={() => apply(parseFloat(edit))} title="Apply"><Icon name="check" /></button>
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
  const raw = projectSt({ id, lng, lat }, crs);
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
    const p = placeEN(edit.crsId, e, n);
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
        <button className="coord-copy" onClick={copy} title="Copy coordinates"><Icon key={copied ? 'done' : 'copy'} name={copied ? 'check' : 'copy'} className={copied ? 'drawn' : ''} /></button>
      </span>
      <button className={`coord${editable ? ' editable' : ''}`} onClick={open} title={editable ? 'Click to type new coordinates' : 'Updating live while moving'}>
        <span className="coord-zone">{c.zone}</span>
        <span>{c.easting}</span>
        <span>{c.northing}</span>
      </button>
    </div>
  );
}

/** `calc` = worked out by the app, so it cannot be typed. */
export function Row({ k, v, calc, title }: { k: React.ReactNode; v: React.ReactNode; calc?: boolean; title?: string }) {
  return (
    <div className={calc ? 'row calc' : 'row'} title={title}>
      <span className="muted">{k}</span>
      <span>{v}</span>
    </div>
  );
}

// ------------------------------------------------------------------ settings

export function Settings({ onClose }: { onClose: () => void }) {
  const env = useStore((s) => s.env);
  const setEnv = useStore((s) => s.setEnv);
  const autoConnect = useStore((s) => s.autoConnect);
  const autoOrient = useStore((s) => s.autoOrient);
  const set = useStore((s) => s.set);
  const theme = useLayout((s) => s.theme);

  return (
    <Modal label="Settings" onClose={onClose}>
        <div className="info-head"><b>Settings</b><button className="x" onClick={onClose} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
        <h4>Appearance</h4>
        <div className="seg">
          {(['light', 'dark', 'system'] as Theme[]).map((m) => (
            <button key={m} className={theme === m ? 'on' : ''} aria-pressed={theme === m} onClick={() => setLayout({ theme: m })}>{m === 'light' ? 'Light' : m === 'dark' ? 'Dark' : 'Match my computer'}</button>
          ))}
        </div>
        <h4>Map</h4>
        <div className="seg">
          {(['satellite', 'streets', 'topo'] as const).map((b) => (
            <button key={b} className={env.basemap === b ? 'on' : ''} onClick={() => setEnv({ basemap: b })}>{b === 'satellite' ? 'Satellite' : b === 'streets' ? 'Streets' : 'Topographic'}</button>
          ))}
        </div>
        <Toggle label="Place labels" v={env.labels} on={(v) => setEnv({ labels: v })} />
        <Toggle label="ROW corridor overlay (NGCP)" v={env.row} on={(v) => setEnv({ row: v })} />
        <Toggle label="Alignment centreline" v={env.centerline} on={(v) => setEnv({ centerline: v })} />
        <label className="slider">Terrain exaggeration (display only) <b>×{env.exaggeration.toFixed(1)}</b>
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
          <button onClick={backupJson}>Export JSON</button>
          <button onClick={restoreJson}>Import JSON</button>
          <button className="danger" onClick={clearMap}>Clear map</button>
        </div>
        <p className="small muted">Your network autosaves in this browser.</p>
    </Modal>
  );
}

export function Toggle({ label, v, on }: { label: string; v: boolean; on: (v: boolean) => void }) {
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
    <Modal label="Transmission Line Builder" className="welcome" onClose={onClose}>
        <h2>Transmission Line Builder</h2>
        <p>Build electrical transmission lines across a 3D Philippines. Place towers on real terrain, string sagging three-phase conductors between them, and connect power plants to substations to energise the grid.</p>
        <ShortcutList />
        <p className="small muted">Press <kbd>?</kbd> at any time for the list of keys alone.</p>
        <p className="small muted">Tip: start with a Power Plant, then pick a tower and click across the land. Each click adds a tower and strings conductors from the previous one. Finish by clicking a Substation.</p>
        <div className="info-actions">
          <button className="primary" onClick={onClose}>{hasNetwork ? 'Continue my network' : 'Start with an empty map'}</button>
        </div>
    </Modal>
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

