import { useEffect, useState } from 'react';
import { ROAD_CLASSES, ROAD_STYLE, ROAD_WIDTH, pathLengthM } from '../core/roads';
import { MAX_NAME, roadPath, roadTag, structureTag, useStore } from '../core/store';
import type { Road } from '../core/types';
import { useRoadDraft } from '../map/roadTools';
import { runtime } from '../map/runtime';
import { flyToBounds } from './ImportDialog';

// Access Road tool panel: settings for new roads, the selected road's properties
// (name, class, width, connections) and the list of the project's roads.

const fmtLen = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m.toFixed(0)} m`);

function bounds(r: Road): [number, number, number, number] {
  const s = useStore.getState();
  const p = roadPath(r, s.structures);
  const lngs = p.map((q) => q.lng);
  const lats = p.map((q) => q.lat);
  return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
}

/** Width input that accepts a value on Enter / blur and rejects out-of-range ones. */
function WidthInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [txt, setTxt] = useState(String(value));
  useEffect(() => setTxt(String(value)), [value]);
  const apply = () => {
    const v = Number(txt);
    if (!Number.isFinite(v) || v < ROAD_WIDTH.min || v > ROAD_WIDTH.max) return setTxt(String(value));
    onChange(Math.round(v * 10) / 10);
  };
  return (
    <span className="road-width">
      <input type="number" min={ROAD_WIDTH.min} max={ROAD_WIDTH.max} step={0.5} value={txt}
        onChange={(e) => setTxt(e.target.value)} onBlur={apply}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      <span className="muted">m</span>
    </span>
  );
}

function ClassSelect({ value, onChange }: { value: Road['cls']; onChange: (v: Road['cls']) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Road['cls'])}>
      {ROAD_CLASSES.map((c) => <option key={c} value={c}>{ROAD_STYLE[c].label}</option>)}
    </select>
  );
}

export function RoadPanel() {
  const tool = useStore((s) => s.tool);
  const roads = useStore((s) => s.roads);
  const structures = useStore((s) => s.structures);
  const selId = useStore((s) => s.roadSel);
  const draft = useRoadDraft();
  const [name, setName] = useState('');
  const sel = selId ? roads[selId] : null;
  useEffect(() => setName(sel?.name ?? ''), [selId, sel?.name]);
  if (tool !== 'road') return null;
  const s = useStore.getState();
  const list = Object.values(roads).sort((a, b) => a.no - b.no);
  const close = () => s.setTool('select');
  const saveName = () => { if (sel && (name.trim() || undefined) !== sel.name) s.patchRoad(sel.id, { name: name.trim().slice(0, MAX_NAME) }); };

  return (
    <div className="draw-panel panel road-panel">
      <div className="info-head">
        <b>Access roads</b>
        <button className="x" onClick={close} title="Close (Esc)">×</button>
      </div>

      {sel ? (
        <div className="road-props">
          <div className="road-props-head">
            <i className="road-sw" style={{ background: ROAD_STYLE[sel.cls].color }} />
            <b>{roadTag(sel)}</b>
            <span className="muted">{fmtLen(pathLengthM(roadPath(sel, structures)))} · {sel.pts.length} points</span>
          </div>
          <label className="draw-row">
            <span className="muted">Name</span>
            <input className="road-name" maxLength={MAX_NAME} placeholder={`AR-${String(sel.no).padStart(2, '0')}`} value={name}
              onChange={(e) => setName(e.target.value)} onBlur={saveName}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setName(sel.name ?? ''); }} />
          </label>
          <label className="draw-row">
            <span className="muted">Class</span>
            <ClassSelect value={sel.cls} onChange={(cls) => s.patchRoad(sel.id, { cls })} />
          </label>
          <label className="draw-row">
            <span className="muted">Width</span>
            <WidthInput value={sel.widthM} onChange={(widthM) => s.patchRoad(sel.id, { widthM })} />
          </label>
          {(() => {
            const conn = sel.pts.map((p) => (p.st ? structures[p.st] : null)).filter(Boolean);
            return (
              <p className="muted small">
                {conn.length ? <>Connects to {conn.map((c) => structureTag(c!)).join(', ')}.</> : 'Not connected to a structure.'}
                <br />Drag a vertex to move it, drag a mid-point to add one, Alt+click a vertex to delete it.
              </p>
            );
          })()}
          <div className="info-actions">
            <button onClick={() => flyToBounds(bounds(sel))}>Zoom to</button>
            <button className="danger" onClick={() => s.removeRoad(sel.id)} title="Delete this road (Delete)">Delete road</button>
            <button onClick={() => s.set({ roadSel: null })}>Done</button>
          </div>
        </div>
      ) : (
        <>
          <p className="muted small">
            {draft.points.length === 0
              ? 'Click on the map to start a road. Click a structure to connect the road to it: the vertex then follows the structure.'
              : `${draft.points.length} point${draft.points.length > 1 ? 's' : ''} · double-click, Enter or Esc to finish · Backspace removes the last point`}
          </p>
          <label className="draw-row">
            <span className="muted">New road class</span>
            <ClassSelect value={draft.cls} onChange={(cls) => useRoadDraft.setState({ cls })} />
          </label>
          <label className="draw-row">
            <span className="muted">New road width</span>
            <WidthInput value={draft.widthM} onChange={(widthM) => useRoadDraft.setState({ widthM })} />
          </label>
          {draft.points.length > 0 && (
            <div className="info-actions">
              <button className="primary" disabled={draft.points.length < 2} onClick={() => runtime.roads?.finish()}>Finish road</button>
              <button onClick={() => useRoadDraft.setState({ points: [] })}>Discard</button>
            </div>
          )}
        </>
      )}

      <div className="road-legend">
        {ROAD_CLASSES.map((c) => (
          <span key={c}><i className={`road-sw${ROAD_STYLE[c].dash ? ' dash' : ''}`} style={{ background: ROAD_STYLE[c].color }} />{ROAD_STYLE[c].label}</span>
        ))}
      </div>

      {list.length > 0 && (
        <div className="draw-list">
          <div className="kmz-list-head"><span>Roads in this project ({list.length})</span></div>
          {list.map((r) => (
            <div key={r.id} className={`kmz-layer ${r.id === selId ? 'road-on' : ''}`}>
              <i className={`road-sw${ROAD_STYLE[r.cls].dash ? ' dash' : ''}`} style={{ background: ROAD_STYLE[r.cls].color }} />
              <button className="link draw-item" onClick={() => { s.set({ roadSel: r.id }); flyToBounds(bounds(r)); }} title="Select and zoom to it">
                {roadTag(r)} — {fmtLen(pathLengthM(roadPath(r, structures)))} · {r.widthM} m
              </button>
              <button className="proj-icon danger" onClick={() => s.removeRoad(r.id)} title="Delete this road">×</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
