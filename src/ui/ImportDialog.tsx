import { useEffect, useMemo, useRef, useState } from 'react';
import { DEF_BY_ID, defSupports, STRUCTURE_DEFS } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { KmlContent, readKmlFile } from '../core/kmlImport';
import { useStore } from '../core/store';
import { defaultPathSel, fillSpacing, ImportOptions, ImportResult, pathLengthM, planImport, runImport } from '../map/importer';

// Import a Google Earth .kmz / .kml: pick the file, review what's in it and how it
// will be turned into structures, then import into a new or the current project.

const EVENT = 'phgrid:import-kml';
/** Open the file picker for a Google Earth import (from any button). */
export function openKmlImport() {
  window.dispatchEvent(new Event(EVENT));
}

const LINE_DEFS = STRUCTURE_DEFS.filter((d) => d.role === 'line');

/** A ticked list of the file's pins or paths, with their Google Earth folder. */
function PickList({ title, note, rows, sel, onChange }: {
  title: string; note?: string; rows: { name: string; folder: string; info: string }[]; sel: boolean[]; onChange: (s: boolean[]) => void;
}) {
  const n = sel.filter(Boolean).length;
  return (
    <div className="pick">
      <div className="pick-head">
        <b>{title}</b>
        <span className="muted">{n}/{rows.length}</span>
        <button className="link" onClick={() => onChange(rows.map(() => true))}>All</button>
        <button className="link" onClick={() => onChange(rows.map(() => false))}>None</button>
      </div>
      {note && <p className="muted small pick-note">{note}</p>}
      <div className="pick-list">
        {rows.map((r, i) => (
          <label key={i} className={`pick-row ${sel[i] ? 'on' : ''}`}>
            <input type="checkbox" checked={!!sel[i]} onChange={(e) => onChange(sel.map((v, j) => (j === i ? e.target.checked : v)))} />
            <span className="pick-name">
              {r.name}
              {r.folder && <span className="muted"> · {r.folder}</span>}
            </span>
            {r.info && <span className="muted pick-info">{r.info}</span>}
          </label>
        ))}
      </div>
    </div>
  );
}

export function ImportDialog() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; kml: KmlContent } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [opts, setOpts] = useState<ImportOptions | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const hasStructures = useStore((s) => Object.keys(s.structures).length > 0);

  useEffect(() => {
    const open = () => input.current?.click();
    window.addEventListener(EVENT, open);
    return () => window.removeEventListener(EVENT, open);
  }, []);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setErr(null);
    setResult(null);
    try {
      const kml = await readKmlFile(f);
      // pins from our own export carry their type; otherwise default to DC suspension at the current voltage
      const pathSel = defaultPathSel(kml.paths);
      // voltage: one named in the file ("Proposed 230kV …"), else the current one
      const text = [f.name, kml.name, ...kml.paths.filter((_, i) => pathSel[i]).map((p) => `${p.folder} ${p.name}`)].join(' ');
      const kvs = [...text.matchAll(/(\d{2,3}(?:\.\d)?)\s*kv/gi)].map((m) => parseFloat(m[1]));
      const named = (Object.keys(VOLTAGES) as VoltageId[]).find((id) => kvs.includes(VOLTAGES[id].kv) && defSupports(DEF_BY_ID['dc-suspension'], id));
      const cur = useStore.getState().voltage;
      const voltage = named ?? (defSupports(DEF_BY_ID['dc-suspension'], cur) ? cur : 'v230');
      // project name from the file name (Google Earth's document name is often "…_export.kmz")
      const base = f.name.replace(/\.(kmz|kml)$/i, '').trim() || kml.name || 'Imported';
      const names = new Set(useStore.getState().projects.map((p) => p.name.toLowerCase()));
      let projectName = base;
      for (let k = 2; names.has(projectName.toLowerCase()); k++) projectName = `${base} (${k})`;
      setOpts({
        target: hasStructures ? 'new' : 'current', projectName, defId: 'dc-suspension', voltage,
        pinSel: kml.pins.map(() => true), pathSel, fill: true,
      });
      setFile({ name: f.name, kml });
      useStore.getState().set({ showWelcome: false }); // never leave the import under the welcome window
    } catch (e) {
      setFile(null);
      setErr(e instanceof Error ? e.message : 'Could not read that file');
    }
  };

  const preview = useMemo(() => (file && opts ? planImport(file.kml, opts) : null), [file, opts]);
  const typed = file ? file.kml.pins.filter((p) => STRUCTURE_DEFS.some((d) => d.name === p.data['Structure'])).length : 0;
  const close = () => { setFile(null); setErr(null); setResult(null); setOpts(null); };
  const open = !!(file || err);
  const nothing = !!opts && !opts.pinSel.some(Boolean) && !opts.pathSel.some(Boolean);

  // Esc closes the window (unless an import is running) without reaching the map's own Esc handling
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (!busy) close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, busy]);

  const go = async () => {
    if (!file || !opts) return;
    setBusy(true);
    setErr(null);
    try {
      // never leave the window locked on "Importing…"
      const watchdog = new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('The import took too long. Try ticking fewer paths, then import again.')), 60000));
      setResult(await Promise.race([runImport(file.kml, opts), watchdog]));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Import failed');
    }
    setBusy(false);
  };

  const def = opts ? DEF_BY_ID[opts.defId] : null;
  const volts = def && def.voltages !== 'any' ? def.voltages : (Object.keys(VOLTAGES) as VoltageId[]);

  return (
    <>
      <input ref={input} type="file" accept=".kmz,.kml,application/vnd.google-earth.kmz,application/vnd.google-earth.kml+xml" hidden
        onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      {(file || err) && (
        <div className="modal-bg imp-bg" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
          <div className="modal panel import-dlg">
            <div className="info-head">
              <b>Import from Google Earth</b>
              <button className="x" onClick={close} disabled={busy}>×</button>
            </div>
            {err && <p className="bad small">{err}</p>}
            {file && opts && !result && (
              <>
                <p className="small">
                  <b>{file.name}</b><br />
                  <span className="muted">{file.kml.pins.length} pins · {file.kml.paths.length} paths
                    {typed > 0 && ` · ${typed} pins carry structure details (exported from PH Grid Builder)`}</span>
                </p>
                <div className="imp-grid">
                  <span className="muted">Import into</span>
                  <span className="seg">
                    <button className={opts.target === 'new' ? 'on' : ''} onClick={() => setOpts({ ...opts, target: 'new' })}>New project</button>
                    <button className={opts.target === 'current' ? 'on' : ''} onClick={() => setOpts({ ...opts, target: 'current' })}>Current project</button>
                  </span>
                  {opts.target === 'new' && (
                    <>
                      <span className="muted">Project name</span>
                      <input value={opts.projectName} onChange={(e) => setOpts({ ...opts, projectName: e.target.value })} />
                    </>
                  )}
                  <span className="muted">Structure type</span>
                  <select value={opts.defId} onChange={(e) => {
                    const d = DEF_BY_ID[e.target.value];
                    const v = d.voltages === 'any' || d.voltages.includes(opts.voltage) ? opts.voltage : d.voltages[d.voltages.length - 1];
                    setOpts({ ...opts, defId: d.id, voltage: v });
                  }}>
                    {LINE_DEFS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                  <span className="muted">Voltage</span>
                  <select value={opts.voltage} onChange={(e) => setOpts({ ...opts, voltage: e.target.value as VoltageId })}>
                    {volts.map((v) => <option key={v} value={v}>{VOLTAGES[v].label}</option>)}
                  </select>
                </div>
                {file.kml.pins.length > 0 && (
                  <PickList
                    title={`Pins → structures${typed > 0 && typed === file.kml.pins.length ? ' (types from the file)' : ' (substations / solar plants recognised by name, others use the type above)'}`}
                    rows={file.kml.pins.map((p) => ({ name: p.name || 'Pin', folder: p.folder, info: '' }))}
                    sel={opts.pinSel} onChange={(pinSel) => setOpts({ ...opts, pinSel })}
                  />
                )}
                {file.kml.paths.length > 0 && (
                  <PickList
                    title="Paths → transmission lines (dead-ends at the ends, angle towers at bends, strung together)"
                    note="Only proposed line routes are ticked; roads, ROW edges, boundaries and existing lines are left out. Tick any you want."
                    rows={file.kml.paths.map((p) => ({ name: p.name || 'Path', folder: p.folder, info: `${(pathLengthM(p) / 1000).toFixed(2)} km · ${p.coords.length} pts` }))}
                    sel={opts.pathSel} onChange={(pathSel) => setOpts({ ...opts, pathSel })}
                  />
                )}
                {opts.pathSel.some(Boolean) && typed === 0 && (
                  <label className="imp-check">
                    <input type="checkbox" checked={opts.fill} onChange={(e) => setOpts({ ...opts, fill: e.target.checked })} />
                    Add suspension towers between the path's points (about every {fillSpacing(opts.defId, opts.voltage).toFixed(0)} m)
                  </label>
                )}
                {nothing ? (
                  <p className="small bad">Nothing is ticked: tick at least one pin or path to import.</p>
                ) : preview && (
                  <p className="small muted">
                    Will create {preview.nodes.length - preview.reused} structures and about {preview.links.length} spans
                    {preview.reused > 0 && `, reusing ${preview.reused} existing structures`}. Points outside the Philippines are skipped.
                  </p>
                )}
                {busy && <p className="small imp-busy">Importing: bringing the area into view, reading the terrain and placing towers…</p>}
                <div className="info-actions imp-actions">
                  <button className="primary" onClick={go} disabled={busy || nothing || !preview || preview.nodes.length === 0}>{busy ? 'Importing…' : 'Import'}</button>
                  <button onClick={close} disabled={busy}>Cancel</button>
                </div>
              </>
            )}
            {result && (
              <>
                <p className="small ok">
                  Imported {result.structures} structures and {result.spans} spans{result.reused ? ` (reused ${result.reused} existing)` : ''}.
                </p>
                {result.outside > 0 && <p className="small bad">{result.outside} points outside the Philippines were skipped.</p>}
                {result.failedLinks.length > 0 && (
                  <div className="small bad imp-fails">
                    {result.failedLinks.length} spans could not be strung:
                    <ul>{result.failedLinks.slice(0, 8).map((f) => <li key={f}>{f}</li>)}</ul>
                    {result.failedLinks.length > 8 && <span>… and {result.failedLinks.length - 8} more</span>}
                  </div>
                )}
                <div className="info-actions imp-actions"><button className="primary" onClick={close}>Done</button></div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
