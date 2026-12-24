import { useMemo, useState } from 'react';
import writeXlsxFile from 'write-excel-file/browser';
import { DEF_BY_ID, defSupports, insulatorRange, STRUCTURE_DEFS, structureHeight } from '../catalog/structures';
import { VOLTAGES } from '../catalog/voltages';
import { buildNgcpWorkbookSheets } from '../core/excel';
import { buildKmz } from '../core/kmz';
import { CRS_BY_ID, CrsId, crsTitle, enProblem, projectSt, unprojectEN, gridLine } from '../core/crs';
import { autoTag, MAX_NAME, nameProblem, structureTag, useStore } from '../core/store';
import { hasElev } from '../core/terrain';
import { roadId, roadsByStructure } from '../core/roads';
import type { Road, Span, Structure } from '../core/types';
import { angleRemark, lineAngle, neighbours } from '../network/connectivity';
import { lineTakeoff, spansOf, typedFor } from '../network/lineTakeoff';
import { runtime } from '../map/runtime';
import { runExport } from './actions';
import { CrsSelect } from './Ribbon';
import { Icon } from './Icons';

// Tower schedule: every structure in the current project, numbered in the order it
// was plotted, with PRS92 coordinates. Updates live and exports to Excel (.xlsx).

export interface ScheduleRow {
  id: string;
  tag: string;
  type: string;
  voltage: string;
  zone: string;
  /** Full zone label, e.g. "PRS92 · PTM Zone V". */
  zoneLabel: string;
  /** The fixed CRS the row's Easting / Northing are in. */
  crsId: CrsId;
  /** Outside the valid area of that CRS / zone. */
  outside: boolean;
  easting: number;
  northing: number;
  lat: number;
  lng: number;
  /** Ground elevation (m); null until the terrain has been read. */
  elev: number | null;
  height: number;
  /** Insulator string length (m); null for stations. */
  insulator: number | null;
  heading: number;
  angle: number | null;
  links: string;
  /** Access roads connected to the structure (AR-01, AR-03 …). */
  roads: string;
  remark: string | null;
}

export function scheduleRows(structures: Record<string, Structure>, spans: Record<string, Span>, crs: CrsId = 'auto', roads: Record<string, Road> = {}): ScheduleRow[] {
  const byStructure = roadsByStructure(roads);
  return Object.values(structures)
    .sort((a, b) => (a.no ?? 0) - (b.no ?? 0))
    .map((st) => {
      const def = DEF_BY_ID[st.defId];
      const c = projectSt(st, crs);
      const links = neighbours(st.id, spans)
        .map((n) => structures[n.other])
        .filter(Boolean)
        .sort((a, b) => (a.no ?? 0) - (b.no ?? 0))
        .map((o) => `${structureTag(o)} (${gridLine(st, o).length.toFixed(0)} m)`)
        .join(', ');
      const angle = lineAngle(st, structures, spans);
      return {
        id: st.id,
        tag: structureTag(st),
        type: def.name,
        voltage: def.voltages === 'any' ? '—' : VOLTAGES[st.voltage].label,
        zone: c.zone,
        zoneLabel: c.label,
        crsId: c.crs.id,
        outside: c.outside,
        easting: c.easting,
        northing: c.northing,
        lat: st.lat,
        lng: st.lng,
        elev: hasElev(st) ? st.elev : null,
        height: structureHeight(st),
        insulator: insulatorRange(st.defId, st.voltage) ? st.insLen ?? insulatorRange(st.defId, st.voltage)!.std : null,
        heading: st.rotation,
        angle,
        links,
        roads: (byStructure[st.id] ?? []).map(roadId).join(', '),
        remark: angleRemark(st, angle),
      };
    });
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Project';

/** Download the current project's tower schedule in NGCP format with live Excel formulas (.xlsx). */
export async function exportScheduleXlsx() {
  const s = useStore.getState();
  const project = s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project';
  const sheets = buildNgcpWorkbookSheets(project, s.structures, s.spans, s.roads, (routes, k) => {
    const { takeoff: rules, towers } = s.design;
    const own = typedFor(spansOf(routes[k], s.spans), s.explorer.lines);
    const take = lineTakeoff(routes, k, s.structures, s.spans, s.design, own);
    return take && rules ? { take, rules, towers, typedLength: own?.length != null } : null;
  });
  await writeXlsxFile(sheets as Parameters<typeof writeXlsxFile>[0], {
    fontFamily: 'Calibri',
    fontSize: 10,
  }).toFile(`${safeName(project)} - Tower Schedule.xlsx`);
}

/** Download the current project's structures as Google Earth pins (.kmz). */
export function exportKmz() {
  const s = useStore.getState();
  const project = s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project';
  const blob = buildKmz(project, s.structures, s.spans, s.roads);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName(project)}.kmz`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Download the current project's structures and spans as an AutoCAD .dwg (PRS92 / PTM coordinates). */
export async function exportDwg() {
  const s = useStore.getState();
  const project = s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project';
  const { buildDwg } = await import('../core/dwg');
  const blob = buildDwg(project, s.structures, s.spans, s.roads);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName(project)}.dwg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const f3 = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

export function SchedulePanel() {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const selected = useStore((s) => s.selected);
  const movingId = useStore((s) => s.movingId);
  const multi = useStore((s) => s.multi);
  const crs = useStore((s) => s.crs);
  const roads = useStore((s) => s.roads);
  const rows = useMemo(() => scheduleRows(structures, spans, crs, roads), [structures, spans, crs, roads]);
  const outsideCount = useMemo(() => rows.filter((r) => r.outside).length, [rows]);
  const [busy, setBusy] = useState<'' | 'xlsx' | 'kmz' | 'dwg'>('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [coordEdit, setCoordEdit] = useState<{ id: string; crsId: CrsId; e: string; n: string; focus: 'e' | 'n' } | null>(null);
  const [coordBusy, setCoordBusy] = useState(false);
  const saveName = () => {
    if (!renaming) return;
    const problem = nameProblem(renaming.id, renaming.name);
    if (problem) return setNameErr(problem);
    useStore.getState().renameStructure(renaming.id, renaming.name);
    setNameErr(null);
    setRenaming(null);
  };
  const startCoordEdit = (r: ScheduleRow, focusField: 'e' | 'n', e: React.MouseEvent) => {
    e.stopPropagation();
    setNameErr(null);
    setRenaming(null);
    setCoordEdit({ id: r.id, crsId: r.crsId, e: r.easting.toFixed(3), n: r.northing.toFixed(3), focus: focusField });
  };
  const saveCoord = async () => {
    if (!coordEdit || coordBusy) return;
    const eVal = parseFloat(coordEdit.e.replace(/[,\s]/g, ''));
    const nVal = parseFloat(coordEdit.n.replace(/[,\s]/g, ''));
    const bad = enProblem(eVal, nVal);
    if (bad) return setNameErr(bad);
    const p = unprojectEN(coordEdit.crsId, eVal, nVal);
    setCoordBusy(true);
    setNameErr(null);
    const problem = runtime.ctrl ? await runtime.ctrl.relocate(coordEdit.id, p) : 'Map not ready';
    setCoordBusy(false);
    if (problem) return setNameErr(problem);
    useStore.getState().commitScheduleEdit(coordEdit.id);
    setCoordEdit(null);
  };

  const focus = (r: ScheduleRow, e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey) return useStore.getState().toggleMulti(r.id);
    useStore.getState().set({ selected: { kind: 'structure', id: r.id }, multi: [] });
    const map = runtime.map;
    runtime.nav?.interrupt();
    map?.easeTo({ center: [r.lng, r.lat], zoom: Math.max(map.getZoom(), 16), duration: 800 });
  };
  const doExport = async (kind: 'xlsx' | 'kmz' | 'dwg') => {
    setBusy(kind);
    await runExport(kind);
    setBusy('');
  };
  const activeId = movingId ?? (selected?.kind === 'structure' ? selected.id : null);
  const warnCount = useMemo(() => rows.filter((r) => r.remark != null).length, [rows]);

  return (
    <div className="schedule">
      <div className="dock-bar">
        <span className="muted">
          {rows.length} structure{rows.length === 1 ? '' : 's'}
          {warnCount > 0 && <> · <span className="bad">{warnCount} over the design angle</span></>}
          
        </span>
        <span className="tb-gap" />
        <label className="crs-pick"><span className="muted">Coordinates</span><CrsSelect value={crs} onChange={() => setCoordEdit(null)} /></label>
        {([['xlsx', 'Excel'], ['kmz', 'Google Earth'], ['dwg', 'AutoCAD']] as const).map(([k, label]) => (
          <button key={k} className="btn" onClick={() => doExport(k)} disabled={!!busy || rows.length === 0} title={`Export to ${label}`}>{busy === k ? 'Exporting…' : label}</button>
        ))}
      </div>
      {nameErr && <p className="bad small">{nameErr}</p>}
      {outsideCount > 0 && (
        <p className="crs-warn small">
          <Icon name="warning" /> {outsideCount} {outsideCount === 1 ? 'structure is' : 'structures are'} outside the valid area of {crs === 'auto' ? (outsideCount === 1 ? 'the PTM zone used for its line' : 'the PTM zone used for their line') : CRS_BY_ID[crs].name}.
          {' Easting / Northing are still exact, but distortion grows outside the zone'}{crs === 'auto' ? '. A line keeps one zone, so its coordinates do not jump.' : '; pick the zone that covers the project.'}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="muted small">No structures yet. Every tower, pole and station you plot is listed here with its PRS92 coordinates.</p>
      ) : (
        <div className="schedule-scroll">
          <table>
            <thead>
              <tr>
                <th>No.</th><th>Type</th><th>Voltage</th><th title={crsTitle(crs)}>Zone</th><th className="r">Easting (m)</th><th className="r">Northing (m)</th>
                <th className="r">Elev. (m)</th><th className="r">Height (m)</th><th className="r">Insulator (m)</th><th className="r">Heading</th><th className="r">Angle</th><th>Connected to</th><th title="Access roads connected to the structure">Access roads</th><th>Remarks</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = structures[r.id];
                const def = DEF_BY_ID[st.defId];
                const typeOpts = def.role === 'line' ? STRUCTURE_DEFS.filter((d) => d.role === 'line' && defSupports(d, st.voltage)) : [];
                const editingCoord = coordEdit?.id === r.id;
                return (
                <tr key={r.id} className={r.id === activeId ? 'on' : multi.includes(r.id) ? 'multi' : ''} onClick={(e) => focus(r, e)} title="Click to select and fly to it · Ctrl+click to select several">
                  <td className="name-cell" onClick={(e) => renaming?.id === r.id && e.stopPropagation()}>
                    {renaming?.id === r.id ? (
                      <span className="sched-rename">
                        <input
                          autoFocus maxLength={MAX_NAME} placeholder={autoTag(st)} value={renaming.name}
                          onChange={(e) => setRenaming({ id: r.id, name: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') saveName(); if (e.key === 'Escape') setRenaming(null); }}
                          onBlur={saveName}
                        />
                      </span>
                    ) : (
                      <>
                        <b>{r.tag}</b>
                        <button
                          className="rename-btn" title="Rename"
                          onClick={(e) => { e.stopPropagation(); setNameErr(null); setCoordEdit(null); setRenaming({ id: r.id, name: st.name ?? '' }); }}
                        ><Icon name="edit" /></button>
                      </>
                    )}
                  </td>
                  <td className="type-cell" onClick={(e) => typeOpts.length > 1 && e.stopPropagation()}>
                    {typeOpts.length > 1 ? (
                      <select
                        className="sched-type"
                        value={st.defId}
                        onChange={(e) => useStore.getState().changeStructureType(r.id, e.target.value, true)}
                        title="Change structure type"
                      >
                        {typeOpts.map((d) => (
                          <option key={d.id} value={d.id}>{d.short}</option>
                        ))}
                      </select>
                    ) : (
                      def.short
                    )}
                  </td>
                  <td>{r.voltage}</td>
                  <td className={r.outside ? 'bad' : ''} title={r.outside ? `${r.zoneLabel}: outside the zone's valid area` : r.zoneLabel}>{r.zone}{r.outside && <> <Icon name="warning" /></>}</td>
                  <td
                    className={`r coord-cell${editingCoord ? ' editing' : ''}`}
                    onClick={(e) => (editingCoord ? e.stopPropagation() : startCoordEdit(r, 'e', e))}
                    title="Click to edit Easting & Northing"
                  >
                    {editingCoord ? (
                      <input
                        className="sched-coord-input"
                        autoFocus={coordEdit.focus === 'e'}
                        inputMode="decimal"
                        disabled={coordBusy}
                        value={coordEdit.e}
                        onChange={(e) => setCoordEdit({ ...coordEdit, e: e.target.value })}
                        onKeyDown={(e) => { if (e.key === 'Enter') saveCoord(); if (e.key === 'Escape') { setCoordEdit(null); setNameErr(null); } }}
                      />
                    ) : (
                      <span className="coord-val">{f3(r.easting)}</span>
                    )}
                  </td>
                  <td
                    className={`r coord-cell${editingCoord ? ' editing' : ''}`}
                    onClick={(e) => (editingCoord ? e.stopPropagation() : startCoordEdit(r, 'n', e))}
                    title="Click to edit Easting & Northing"
                  >
                    {editingCoord ? (
                      <span className="sched-coord-wrap">
                        <input
                          className="sched-coord-input"
                          autoFocus={coordEdit.focus === 'n'}
                          inputMode="decimal"
                          disabled={coordBusy}
                          value={coordEdit.n}
                          onChange={(e) => setCoordEdit({ ...coordEdit, n: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') saveCoord(); if (e.key === 'Escape') { setCoordEdit(null); setNameErr(null); } }}
                        />
                        <button className="coord-act ok" disabled={coordBusy} onClick={saveCoord} title="Apply coordinates (Enter)"><Icon name="check" /></button>
                        <button className="coord-act" disabled={coordBusy} onClick={() => { setCoordEdit(null); setNameErr(null); }} title="Cancel (Esc)"><Icon name="close" /></button>
                      </span>
                    ) : (
                      <span className="coord-val">{f3(r.northing)}</span>
                    )}
                  </td>
                  <td className="r" title={r.elev == null ? 'Ground elevation not read yet' : undefined}>{r.elev == null ? <span className="bad">—</span> : r.elev.toFixed(0)}</td>
                  <td className="r">{r.height.toFixed(1)}</td>
                  <td className="r">{r.insulator == null ? '—' : r.insulator.toFixed(2)}</td>
                  <td className="r">{r.heading.toFixed(0)}°</td>
                  <td className={`r${r.remark ? ' bad' : ''}`}>{r.angle == null ? '—' : `${r.angle.toFixed(1)}°`}</td>
                  <td className="links">{r.links}</td>
                  <td className="links">{r.roads || <span className="muted">—</span>}</td>
                  <td className="remark-cell">{r.remark ? <span className="bad"><Icon name="warning" /> {r.remark}</span> : <span className="muted">—</span>}</td>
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
