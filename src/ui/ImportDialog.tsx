import { useEffect, useMemo, useRef, useState } from 'react';
import { DEF_BY_ID, STRUCTURE_DEFS } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { KmlContent, readKmlFile } from '../core/kmlImport';
import { useStore } from '../core/store';
import { fillSpacing, ImportOptions, ImportResult, planImport, runImport } from '../map/importer';

// Import a Google Earth .kmz / .kml: pick the file, review what's in it and how it
// will be turned into structures, then import into a new or the current project.

const EVENT = 'phgrid:import-kml';
/** Open the file picker for a Google Earth import (from any button). */
export function openKmlImport() {
  window.dispatchEvent(new Event(EVENT));
}

const LINE_DEFS = STRUCTURE_DEFS.filter((d) => d.role === 'line');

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
      const v = useStore.getState().voltage;
      const names = new Set(useStore.getState().projects.map((p) => p.name.toLowerCase()));
      let projectName = kml.name || 'Imported';
      for (let k = 2; names.has(projectName.toLowerCase()); k++) projectName = `${kml.name} (${k})`;
      setOpts({
        target: hasStructures ? 'new' : 'current', projectName, defId: 'dc-suspension',
        voltage: DEF_BY_ID['dc-suspension'].voltages !== 'any' && DEF_BY_ID['dc-suspension'].voltages.includes(v) ? v : 'v230',
        pins: kml.pins.length > 0, paths: kml.paths.length > 0, fill: false,
      });
      setFile({ name: f.name, kml });
    } catch (e) {
      setFile(null);
      setErr(e instanceof Error ? e.message : 'Could not read that file');
    }
  };

  const preview = useMemo(() => (file && opts ? planImport(file.kml, opts) : null), [file, opts]);
  const typed = file ? file.kml.pins.filter((p) => STRUCTURE_DEFS.some((d) => d.name === p.data['Structure'])).length : 0;
  const close = () => { setFile(null); setErr(null); setResult(null); setOpts(null); };

  const go = async () => {
    if (!file || !opts) return;
    setBusy(true);
    setErr(null);
    try {
      setResult(await runImport(file.kml, opts));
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
        <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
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
                <label className="imp-check">
                  <input type="checkbox" checked={opts.pins} disabled={!file.kml.pins.length} onChange={(e) => setOpts({ ...opts, pins: e.target.checked })} />
                  Pins become structures{typed > 0 && typed === file.kml.pins.length ? ' (types and voltages from the file)' : ' (pins without details use the type above)'}
                </label>
                <label className="imp-check">
                  <input type="checkbox" checked={opts.paths} disabled={!file.kml.paths.length} onChange={(e) => setOpts({ ...opts, paths: e.target.checked })} />
                  Paths become lines: towers at each vertex (dead-ends at the ends, angle towers at bends) strung together
                </label>
                {opts.paths && (
                  <label className="imp-check sub">
                    <input type="checkbox" checked={opts.fill} onChange={(e) => setOpts({ ...opts, fill: e.target.checked })} />
                    Add suspension towers between vertices (about every {fillSpacing(opts.defId, opts.voltage).toFixed(0)} m)
                  </label>
                )}
                {preview && (
                  <p className="small muted">
                    Will create {preview.nodes.length - preview.reused} structures and {preview.links.length} spans
                    {preview.reused > 0 && `, reusing ${preview.reused} existing structures`}. Points outside the Philippines are skipped.
                  </p>
                )}
                <div className="info-actions imp-actions">
                  <button className="primary" onClick={go} disabled={busy || !preview || preview.nodes.length === 0}>{busy ? 'Importing…' : 'Import'}</button>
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
