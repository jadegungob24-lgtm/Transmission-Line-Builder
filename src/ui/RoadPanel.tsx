import { useEffect, useMemo, useRef, useState } from 'react';
import { distanceM } from '../core/geo';
import { kmlFromKmz } from '../core/kmlImport';
import {
  fmtRoadLen, ImportedRoad, parseKmlRoads, pathLengthM, roadConnections, roadId, ROAD_CLASSES, ROAD_STYLE, ROAD_WIDTH,
} from '../core/roads';
import { MAX_NAME, MAX_REMARKS, roadPath, structureTag, useStore } from '../core/store';
import type { Road, RoadClass, RoadPt, Structure } from '../core/types';
import { useRoadDraft } from '../map/roadTools';
import { runtime } from '../map/runtime';
import { flyToBounds } from './ImportDialog';
import { Icon } from './Icons';

// Access roads: the on-map legend (toggle each classification) and the Access Road
// manager (the road tool's panel): the list of the project's roads, the selected
// road's properties, settings for new roads, and KML / KMZ import.

function bounds(pts: { lng: number; lat: number }[]): [number, number, number, number] {
  const lngs = pts.map((q) => q.lng);
  const lats = pts.map((q) => q.lat);
  return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
}
/** Zoom to a road, keeping it clear of the road panel over the left of the map. */
const zoomTo = (r: Road) => {
  const panel = document.querySelector('.road-panel')?.getBoundingClientRect();
  const w = runtime.map?.getContainer().clientWidth ?? 0;
  let left = panel ? panel.width + 40 : 60;
  if (w - left < 240) left = 40; // small window: just centre it
  flyToBounds(bounds(roadPath(r, useStore.getState().structures)), { top: 50, bottom: 50, left, right: 70 });
};

/** A short line in the road's colour and style, for the legend and the list. */
export function RoadSwatch({ cls, w = 26 }: { cls: RoadClass; w?: number }) {
  const st = ROAD_STYLE[cls];
  return (
    <svg className="road-swatch" width={w} height="10" viewBox={`0 0 ${w} 10`}>
      <line x1="1" y1="5" x2={w - 1} y2="5" stroke="#101418" strokeOpacity="0.6" strokeWidth={st.minPx + 2.5} strokeLinecap="round" />
      <line x1="1" y1="5" x2={w - 1} y2="5" stroke={st.color} strokeWidth={st.minPx} strokeDasharray={st.dash ? '5 3' : undefined} />
    </svg>
  );
}

/** Legend on the map: one row per classification with its count and a visibility toggle. */
export function RoadLegend() {
  const roads = useStore((s) => s.roads);
  const vis = useStore((s) => s.roadVis);
  const tool = useStore((s) => s.tool);
  const [open, setOpen] = useState(true);
  const counts = useMemo(() => {
    const c: Record<RoadClass, number> = { existing: 0, proposed: 0, public: 0 };
    for (const r of Object.values(roads)) c[r.cls]++;
    return c;
  }, [roads]);
  if (!Object.keys(roads).length && tool !== 'road') return null;
  return (
    <div className="road-legend-map panel">
      <div className="road-legend-head">
        <button className="link" onClick={() => setOpen(!open)} title={open ? 'Collapse' : 'Expand'}><Icon name="chevron" turn={open ? 'down' : undefined} /> Access roads</button>
        {tool !== 'road' && <button className="link" onClick={() => useStore.getState().setTool('road')} title="Open the Access Road manager (G)">Manage</button>}
      </div>
      {open && ROAD_CLASSES.map((c) => (
        <label key={c} className={`road-legend-row${vis[c] ? '' : ' off'}`} title={vis[c] ? `Hide ${ROAD_STYLE[c].plural.toLowerCase()}` : `Show ${ROAD_STYLE[c].plural.toLowerCase()}`}>
          <input type="checkbox" checked={vis[c]} onChange={(e) => useStore.getState().setRoadVis(c, e.target.checked)} />
          <RoadSwatch cls={c} />
          <span className="road-legend-name">{ROAD_STYLE[c].label}</span>
          <span className="muted">{counts[c]}</span>
        </label>
      ))}
    </div>
  );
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

function ClassSelect({ value, onChange }: { value: RoadClass; onChange: (v: RoadClass) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as RoadClass)}>
      {ROAD_CLASSES.map((c) => <option key={c} value={c}>{ROAD_STYLE[c].label}</option>)}
    </select>
  );
}

/** Pick the structure a road end is connected to (nearest first), or leave it free. */
function EndSelect({ road, end }: { road: Road; end: 'start' | 'end' }) {
  const structures = useStore((s) => s.structures);
  const i = end === 'start' ? 0 : road.pts.length - 1;
  const p = roadPath(road, structures)[i];
  const near = useMemo(
    () => Object.values(structures).map((st) => ({ st, d: distanceM(p, st) })).sort((a, b) => a.d - b.d).slice(0, 25),
    [structures, p.lng, p.lat],
  );
  const cur = road.pts[i].st && structures[road.pts[i].st!] ? road.pts[i].st! : '';
  const set = (id: string) => {
    const pts = [...road.pts];
    const st: Structure | undefined = structures[id];
    pts[i] = st ? { lng: st.lng, lat: st.lat, st: st.id } : { lng: p.lng, lat: p.lat };
    useStore.getState().patchRoad(road.id, { pts });
  };
  return (
    <select value={cur} onChange={(e) => set(e.target.value)} title="Attach this end of the road to a structure (it then follows the structure)">
      <option value="">— not connected —</option>
      {near.map(({ st, d }) => <option key={st.id} value={st.id}>{structureTag(st)} · {d < 1 ? 'here' : `${fmtRoadLen(d)} away`}</option>)}
    </select>
  );
}

/** Text field saved on blur / Enter (Esc puts the saved value back). */
export function TextField({ value, placeholder, max, area, onSave }: { value: string; placeholder?: string; max: number; area?: boolean; onSave: (v: string) => void }) {
  const [txt, setTxt] = useState(value);
  useEffect(() => setTxt(value), [value]);
  const save = () => { if (txt !== value) onSave(txt); };
  const common = {
    maxLength: max, placeholder, value: txt, onBlur: save,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') setTxt(value);
      if (e.key === 'Enter' && !area) (e.target as HTMLInputElement).blur();
    },
  };
  return area
    ? <textarea className="road-remarks" rows={2} {...common} onChange={(e) => setTxt(e.target.value)} />
    : <input className="road-name" {...common} onChange={(e) => setTxt(e.target.value)} />;
}

/** Attach the ends of an imported road to structures standing within 20 m of them. */
function attachEnds(pts: { lng: number; lat: number }[], structures: Record<string, Structure>): RoadPt[] {
  const list = Object.values(structures);
  return pts.map((p, i) => {
    if (i !== 0 && i !== pts.length - 1) return { lng: p.lng, lat: p.lat };
    let best: Structure | null = null;
    let bd = 20;
    for (const st of list) { const d = distanceM(p, st); if (d < bd) { bd = d; best = st; } }
    return best ? { lng: best.lng, lat: best.lat, st: best.id } : { lng: p.lng, lat: p.lat };
  });
}

function ImportRoads({ onClose }: { onClose: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<(ImportedRoad & { use: boolean; as: RoadClass })[] | null>(null);
  const [fallback, setFallback] = useState<RoadClass>('public');
  const [err, setErr] = useState<string | null>(null);
  const [width, setWidth] = useState(6);
  const read = async (f: File) => {
    setErr(null);
    try {
      const buf = new Uint8Array(await f.arrayBuffer());
      const kml = buf[0] === 0x50 && buf[1] === 0x4b ? await kmlFromKmz(buf) : new TextDecoder().decode(buf);
      const found = parseKmlRoads(kml);
      if (!found.length) return setErr('No lines (roads) found in this file.');
      setItems(found.map((r) => ({ ...r, use: true, as: r.cls ?? fallback })));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not read this file.');
    }
  };
  const add = () => {
    if (!items) return;
    const s = useStore.getState();
    const chosen = items.filter((r) => r.use);
    s.addRoads(chosen.map((r) => ({
      ...(r.name.trim() ? { name: r.name.trim().slice(0, MAX_NAME) } : {}), cls: r.as, widthM: r.widthM ?? width,
      pts: attachEnds(r.pts, s.structures), ...(r.remarks ? { remarks: r.remarks } : {}),
    })));
    flyToBounds(bounds(chosen.flatMap((r) => r.pts)));
    onClose();
  };
  return (
    <div className="road-import">
      <div className="kmz-list-head"><span>Import roads from Google Earth</span><button className="link" onClick={onClose}>Cancel</button></div>
      {!items ? (
        <>
          <p className="muted small">Every line in the .kmz / .kml becomes a road. Folder names such as "Existing Public Roads", "Proposed Access Roads" or "barangay road" set the classification; the rest get the one below. Road ends within 20 m of a structure are connected to it.</p>
          <label className="draw-row"><span className="muted">Unclassified lines</span><ClassSelect value={fallback} onChange={setFallback} /></label>
          <label className="draw-row"><span className="muted">Width if not given</span><WidthInput value={width} onChange={setWidth} /></label>
          <input ref={fileRef} type="file" accept=".kmz,.kml" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ''; }} />
          <div className="info-actions"><button className="primary" onClick={() => fileRef.current?.click()}>Choose .kmz / .kml…</button></div>
          {err && <p className="bad small">{err}</p>}
        </>
      ) : (
        <>
          <div className="road-import-list">
            {items.map((r, i) => (
              <div key={i} className="road-import-row">
                <input type="checkbox" checked={r.use} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, use: e.target.checked } : x)))} />
                <span className="road-import-name" title={r.folder || undefined}>{r.name || <span className="muted">(no name)</span>}<span className="muted"> · {fmtRoadLen(pathLengthM(r.pts))}</span></span>
                <ClassSelect value={r.as} onChange={(as) => setItems(items.map((x, j) => (j === i ? { ...x, as } : x)))} />
              </div>
            ))}
          </div>
          <div className="info-actions">
            <button className="primary" disabled={!items.some((r) => r.use)} onClick={add}>Add {items.filter((r) => r.use).length} road{items.filter((r) => r.use).length === 1 ? '' : 's'}</button>
            <button onClick={() => setItems(null)}>Choose another file</button>
          </div>
        </>
      )}
    </div>
  );
}

/** A road's properties, in the road manager and in the properties panel. */
export function RoadProps({ sel }: { sel: Road }) {
  const structures = useStore((q) => q.structures);
  const editing = useStore((q) => q.tool === 'road');
  const shown = useStore((q) => q.roadVis[sel.cls]) && !sel.hidden;
  const s = useStore.getState();
  const path = roadPath(sel, structures);
  const conn = roadConnections(sel, structures);
  return (
    <div className="road-props">
      <div className="road-props-head">
        <RoadSwatch cls={sel.cls} />
        <b>{roadId(sel)}</b>
        <span className="muted">{fmtRoadLen(pathLengthM(path))} · {sel.pts.length} points</span>
      </div>
      <div className="info-actions act-grid">
        <button onClick={() => zoomTo(sel)}>Zoom to</button>
        <button onClick={() => s.setVisible([`r:${sel.id}`], !shown)}>{shown ? 'Hide' : 'Show'}</button>
        <button className="danger" onClick={() => s.removeRoad(sel.id)} title="Delete this road (Delete)">Delete</button>
        {editing
              ? <button onClick={() => s.set({ roadSel: null })}>Done</button>
              : <button onClick={() => { s.setTool('road'); useStore.setState({ roadSel: sel.id }); }} title="Drag, add or delete its points on the map">Edit points</button>}
      </div>
      <label className="draw-row"><span className="muted">Road name</span>
        <TextField value={sel.name ?? ''} placeholder="e.g. Brgy. Sampaloc access" max={MAX_NAME} onSave={(name) => s.patchRoad(sel.id, { name })} />
      </label>
      <label className="draw-row"><span className="muted">Classification</span><ClassSelect value={sel.cls} onChange={(cls) => s.patchRoad(sel.id, { cls })} /></label>
      <label className="draw-row"><span className="muted">Width</span><WidthInput value={sel.widthM} onChange={(widthM) => s.patchRoad(sel.id, { widthM })} /></label>
      <div className="draw-row"><span className="muted">Length</span><span>{fmtRoadLen(pathLengthM(path))} <span className="muted small">(on the WGS 84 ellipsoid)</span></span></div>
      <label className="draw-row"><span className="muted">Start</span><EndSelect road={sel} end="start" /></label>
      <label className="draw-row"><span className="muted">End</span><EndSelect road={sel} end="end" /></label>
      {conn.all.length > 0 && <p className="muted small">Connects to {conn.all.map((c) => structureTag(c)).join(', ')}.</p>}
      <label className="draw-row road-remarks-row"><span className="muted">Remarks</span>
        <TextField area value={sel.remarks ?? ''} placeholder="Not shown on the map" max={MAX_REMARKS} onSave={(remarks) => s.patchRoad(sel.id, { remarks })} />
      </label>
      {editing && <p className="muted small">Drag a vertex to move it, drag a mid-point to add one, Alt+click a vertex to delete it. Vertices snap to structures and to other roads.</p>}
    </div>
  );
}

export function RoadPanel() {
  const tool = useStore((s) => s.tool);
  const roads = useStore((s) => s.roads);
  const structures = useStore((s) => s.structures);
  const vis = useStore((s) => s.roadVis);
  const selId = useStore((s) => s.roadSel);
  const draft = useRoadDraft();
  const [importing, setImporting] = useState(false);
  const sel = selId ? roads[selId] : null;
  if (tool !== 'road') return null;
  const s = useStore.getState();
  const list = Object.values(roads).sort((a, b) => a.no - b.no);
  const total = list.reduce((m, r) => m + pathLengthM(roadPath(r, structures)), 0);

  return (
    <div className="draw-panel panel road-panel">
      <div className="info-head">
        <b>Access roads</b>
        <button className="x" onClick={() => s.setTool('select')} title="Close (Esc)"><Icon name="close" /></button>
      </div>

      {importing ? <ImportRoads onClose={() => setImporting(false)} /> : sel ? <RoadProps sel={sel} /> : (
        <>
          <p className="muted small">
            {draft.points.length === 0
              ? 'Click on the map to start a road; click a structure to connect to it, Shift+click a road to branch off it. Double-click, Enter or Esc finishes.'
              : `${draft.points.length} point${draft.points.length > 1 ? 's' : ''} · double-click, Enter or Esc to finish · Backspace removes the last point`}
          </p>
          <label className="draw-row"><span className="muted">New road</span><ClassSelect value={draft.cls} onChange={(cls) => useRoadDraft.setState({ cls })} /></label>
          <label className="draw-row"><span className="muted">New road width</span><WidthInput value={draft.widthM} onChange={(widthM) => useRoadDraft.setState({ widthM })} /></label>
          <div className="info-actions">
            {draft.points.length > 0 ? (
              <>
                <button className="primary" disabled={draft.points.length < 2} onClick={() => runtime.roads?.finish()}>Finish road</button>
                <button onClick={() => useRoadDraft.setState({ points: [] })}>Discard</button>
              </>
            ) : (
              <button onClick={() => setImporting(true)} title="Add roads from a Google Earth .kmz / .kml">Import KMZ / KML…</button>
            )}
          </div>
        </>
      )}

      {list.length > 0 && (
        <div className="road-table-wrap">
          <div className="kmz-list-head"><span>Roads ({list.length}) · {fmtRoadLen(total)}</span></div>
          <table className="road-table">
            <thead><tr><th /><th>ID</th><th>Name</th><th>Class</th><th className="r">Length</th><th className="r">Width</th><th>Connected</th><th /></tr></thead>
            <tbody>
              {list.map((r) => {
                const conn = roadConnections(r, structures).all.map((c) => structureTag(c));
                const shown = !r.hidden && vis[r.cls];
                return (
                  <tr key={r.id} className={`${r.id === selId ? 'on' : ''}${shown ? '' : ' dim'}`} onClick={() => { s.set({ roadSel: r.id }); zoomTo(r); }} title="Select and zoom to it">
                    <td onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={!r.hidden} onChange={(e) => s.patchRoad(r.id, { hidden: !e.target.checked })} title={vis[r.cls] ? 'Show / hide this road' : `${ROAD_STYLE[r.cls].plural} are hidden in the legend`} />
                    </td>
                    <td><b>{roadId(r)}</b></td>
                    <td className="road-cell-name">{r.name ?? <span className="muted">—</span>}</td>
                    <td><RoadSwatch cls={r.cls} w={18} /> {ROAD_STYLE[r.cls].label.replace(/ road$/, '').replace('Existing access', 'Ex. access').replace('Proposed access', 'Proposed').replace('Existing public', 'Public')}</td>
                    <td className="r">{fmtRoadLen(pathLengthM(roadPath(r, structures)))}</td>
                    <td className="r">{r.widthM} m</td>
                    <td className="road-cell-conn">{conn.length ? conn.join(', ') : <span className="muted">—</span>}</td>
                    <td onClick={(e) => e.stopPropagation()}><button className="proj-icon danger" onClick={() => s.removeRoad(r.id)} title="Delete this road"><Icon name="close" /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
