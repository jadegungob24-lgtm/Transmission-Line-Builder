import { useEffect, useMemo, useRef, useState } from 'react';
import { itemsBounds, KmlDrawing, OverlayItem, readKmlDrawing } from '../core/kmlImport';
import { useStore } from '../core/store';
import { withBusy } from './busy';
import { flyToBounds } from './flyToBounds';
import { ImportRoads } from './RoadPanel';
import { Icon } from './Icons';

// Import a Google Earth .kmz / .kml: as a drawing on the map, its pins, lines and areas exactly
// as they are in the file, or its lines as access roads. Nothing is turned into structures or
// spans. For a drawing, pick which placemarks to show, then "Add to map".

const EVENT = 'phgrid:import-kml';
/** Open the file picker for a Google Earth import (from any button). */
export function openKmlImport() {
  window.dispatchEvent(new Event(EVENT));
}

const KIND_LABEL = { pin: 'Pin', line: 'Line', area: 'Area' } as const;

function Swatch({ it }: { it: OverlayItem }) {
  if (it.kind === 'pin') return <i className="kmz-sw pin" style={{ background: it.pinColor }} />;
  if (it.kind === 'line') return <i className="kmz-sw line" style={{ background: it.color }} />;
  return <i className="kmz-sw area" style={{ borderColor: it.color, background: it.fill ? it.fillColor : 'transparent' }} />;
}

const AS_KEY = 'phgrid.kmz.as';
type As = 'drawing' | 'roads';
/** How the last file was brought in. */
const lastAs = (): As => { try { return localStorage.getItem(AS_KEY) === 'roads' ? 'roads' : 'drawing'; } catch { return 'drawing'; } };

export function ImportDialog() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; drawing: KmlDrawing; raw: File } | null>(null);
  const [as, setAs] = useState<As>(lastAs);
  const choose = (v: As) => { setAs(v); try { localStorage.setItem(AS_KEY, v); } catch { /* storage blocked: just not remembered */ } };
  const [sel, setSel] = useState<boolean[]>([]);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const open = () => input.current?.click();
    window.addEventListener(EVENT, open);
    return () => window.removeEventListener(EVENT, open);
  }, []);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setErr(null);
    try {
      const drawing = await withBusy(`Reading ${f.name}`, () => readKmlDrawing(f), f.size > 300_000);
      setFile({ name: f.name.replace(/\.(kmz|kml)$/i, ''), drawing, raw: f });
      setSel(drawing.items.map(() => true));
      useStore.getState().set({ showWelcome: false }); // never leave the import under the welcome window
    } catch (e) {
      setFile(null);
      setErr(e instanceof Error ? e.message : 'Could not read that file');
    }
  };

  const close = () => { setFile(null); setErr(null); setSel([]); };
  const open = !!(file || err);

  // Esc closes the window without reaching the map's own Esc handling
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  const counts = useMemo(() => {
    const c = { pin: 0, line: 0, area: 0 };
    file?.drawing.items.forEach((it, i) => { if (sel[i]) c[it.kind]++; });
    return c;
  }, [file, sel]);
  const total = counts.pin + counts.line + counts.area;

  const add = () => {
    if (!file || !total) return;
    const items = file.drawing.items.filter((_, i) => sel[i]);
    const bounds = itemsBounds(items)!;
    useStore.getState().addOverlay({ name: file.name, visible: true, items, bounds });
    close();
    flyToBounds(bounds);
  };

  const setKind = (kind: OverlayItem['kind'], on: boolean) =>
    setSel(file!.drawing.items.map((it, i) => (it.kind === kind ? on : sel[i])));

  return (
    <>
      <input ref={input} type="file" accept=".kmz,.kml,application/vnd.google-earth.kmz,application/vnd.google-earth.kml+xml" hidden
        onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      {open && (
        <div className="modal-bg imp-bg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
          <div className="modal panel import-dlg" role="dialog" aria-modal="true" aria-label="Import from Google Earth">
            <div className="info-head">
              <b>Import from Google Earth</b>
              <button className="x" onClick={close} title="Close (Esc)"><Icon name="close" /></button>
            </div>
            {err && <p className="bad small">{err}</p>}
            {file && (
              <fieldset className="kmz-as">
                <legend>Bring it in as</legend>
                <label><input type="radio" name="kmz-as" checked={as === 'drawing'} onChange={() => choose('drawing')} /> <span><b>A drawing</b><small className="muted">Pins, lines and areas to look at, in their own colours</small></span></label>
                <label><input type="radio" name="kmz-as" checked={as === 'roads'} onChange={() => choose('roads')} /> <span><b>Access roads</b><small className="muted">Its lines become roads of this project</small></span></label>
              </fieldset>
            )}
            {file && as === 'roads' && <ImportRoads file={file.raw} onClose={close} />}
            {file && as === 'drawing' && (
              <>
                <p className="small">
                  <b>{file.name}</b><br />
                  <span className="muted">
                    The file's pins, lines and areas are drawn on the map as they are in Google Earth, in their own colours.
                    Nothing is turned into towers or spans.
                  </span>
                </p>
                <div className="pick">
                  <div className="pick-head">
                    <b>What to show</b>
                    <span className="muted">{total}/{file.drawing.items.length}</span>
                    <button className="link" onClick={() => setSel(file.drawing.items.map(() => true))}>All</button>
                    <button className="link" onClick={() => setSel(file.drawing.items.map(() => false))}>None</button>
                  </div>
                  <div className="kmz-kinds">
                    {(['pin', 'line', 'area'] as const).map((k) => {
                      const n = file.drawing.items.filter((it) => it.kind === k).length;
                      if (!n) return null;
                      const on = file.drawing.items.every((it, i) => it.kind !== k || sel[i]);
                      return (
                        <label key={k}>
                          <input type="checkbox" checked={on} onChange={(e) => setKind(k, e.target.checked)} /> {KIND_LABEL[k]}s ({n})
                        </label>
                      );
                    })}
                  </div>
                  <div className="pick-list tall">
                    {file.drawing.items.map((it, i) => (
                      <label key={i} className={`pick-row ${sel[i] ? 'on' : ''}`}>
                        <input type="checkbox" checked={!!sel[i]} onChange={(e) => setSel(sel.map((v, j) => (j === i ? e.target.checked : v)))} />
                        <Swatch it={it} />
                        <span className="pick-name">
                          {it.name || `(unnamed ${KIND_LABEL[it.kind].toLowerCase()})`}
                          {it.folder && <span className="muted"> · {it.folder}</span>}
                        </span>
                        <span className="muted pick-info">{KIND_LABEL[it.kind]}</span>
                      </label>
                    ))}
                  </div>
                </div>
                {total === 0 ? (
                  <p className="small bad">Nothing is ticked: tick at least one pin, line or area.</p>
                ) : (
                  <p className="small muted">
                    Will show {counts.pin} pins, {counts.line} lines and {counts.area} areas. You can hide or remove it later in the Project Explorer.
                  </p>
                )}
                <div className="info-actions imp-actions">
                  <button className="primary" onClick={add} disabled={total === 0}>Add to map</button>
                  <button onClick={close}>Cancel</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
