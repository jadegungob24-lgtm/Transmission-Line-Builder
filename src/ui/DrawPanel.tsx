import { useStore } from '../core/store';
import { DRAW_COLORS, DrawMode, fmtLen, removeDrawnItem, removeRulers, selectRuler, useDraw } from '../map/drawTools';
import type { LL } from '../core/geo';
import { Icon } from './Icons';

function rulerBounds(pts: LL[]): [number, number, number, number] {
  const lngs = pts.map((p) => p.lng);
  const lats = pts.map((p) => p.lat);
  return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
}
import { runtime } from '../map/runtime';
import { flyToBounds } from './ImportDialog';
import { itemsBounds } from '../core/kmlImport';

// Small panel for the Ruler and Draw tools: the ruler's total, and the drawing
// options (shape, colour, width, fill) with the list of shapes drawn so far.

const MODES: { id: DrawMode; label: string; how: string }[] = [
  { id: 'line', label: 'Line', how: 'Click points · double-click or Enter to finish' },
  { id: 'area', label: 'Area', how: 'Click corners · click the first point, double-click or Enter to close' },
  { id: 'rect', label: 'Rectangle', how: 'Click one corner, then the opposite corner' },
  { id: 'circle', label: 'Circle', how: 'Click the centre, then a point on the edge' },
];

export function DrawPanel() {
  const tool = useStore((s) => s.tool);
  const d = useDraw();
  const mine = useStore((s) => s.overlays.find((o) => o.drawn));
  if (tool !== 'ruler' && tool !== 'draw') return null;
  const close = () => useStore.getState().setTool('select');

  if (tool === 'ruler') {
    return (
      <div className="draw-panel panel">
        <div className="info-head">
          <b>Ruler</b>
          <button className="x" onClick={close} title="Close (Esc)"><Icon name="close" /></button>
        </div>
        <div className="ruler-total">
          <span className="muted">{d.points.length ? 'Measuring' : 'New ruler line'}</span>
          <b>{d.points.length >= 2 ? fmtLen(d.total) : '—'}</b>
        </div>
        <p className="muted small">
          {d.points.length === 0
            ? 'Click on the map to start a ruler line.'
            : `${d.points.length} point${d.points.length > 1 ? 's' : ''} · double-click, Enter or Esc to finish (it stays on the map)`}
          <br />Backspace removes the last point.
        </p>
        {d.points.length > 0 && (
          <div className="info-actions"><button onClick={() => runtime.draw?.clear()}>Discard this line</button></div>
        )}
        {d.rulers.length > 0 && (
          <div className="draw-list">
            <div className="kmz-list-head">
              <span>Ruler lines ({d.rulers.length})</span>
              <span className="ruler-sel-n muted">{d.rulerSel.length ? `${d.rulerSel.length} selected` : ''}</span>
            </div>
            {d.rulers.map((r) => {
              const on = d.rulerSel.includes(r.id);
              return (
                <label key={r.id} className={`kmz-layer ruler-item ${on ? 'on' : ''}`}>
                  <input type="checkbox" checked={on} onChange={() => selectRuler(r.id, true)} />
                  <button className="link draw-item" onClick={(e) => { e.preventDefault(); selectRuler(r.id, e.ctrlKey || e.metaKey); flyToBounds(rulerBounds(r.points)); }} title="Select and zoom to it (Ctrl+click: add to the selection)">
                    Ruler {r.n} — {fmtLen(r.total)}
                  </button>
                </label>
              );
            })}
            <p className="muted small">Click a ruler line on the map to select it, Ctrl+click to select several. Delete removes the selected ones.</p>
            <div className="info-actions">
              <button className="danger" disabled={!d.rulerSel.length} onClick={() => removeRulers('selected')}>Remove selected{d.rulerSel.length ? ` (${d.rulerSel.length})` : ''}</button>
              <button onClick={() => { if (confirm(`Remove all ${d.rulers.length} ruler lines?`)) removeRulers('all'); }}>Clear all</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="draw-panel panel">
      <div className="info-head">
        <b>Draw</b>
        <button className="x" onClick={close} title="Close (Esc)"><Icon name="close" /></button>
      </div>
      <div className="seg draw-modes">
        {MODES.map((m) => (
          <button key={m.id} className={d.mode === m.id ? 'on' : ''} onClick={() => { runtime.draw?.clear(); useDraw.setState({ mode: m.id }); }}>{m.label}</button>
        ))}
      </div>
      <p className="muted small">{MODES.find((m) => m.id === d.mode)!.how}. Esc cancels.</p>
      <div className="draw-row">
        <span className="muted">Colour</span>
        <span className="draw-colors">
          {DRAW_COLORS.map((c) => (
            <button key={c} className={`swatch ${d.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => useDraw.setState({ color: c })} title={c} />
          ))}
        </span>
      </div>
      <div className="draw-row">
        <span className="muted">Width</span>
        <input type="range" min={1} max={8} step={1} value={d.width} onChange={(e) => useDraw.setState({ width: +e.target.value })} />
        <span className="draw-w">{d.width}px</span>
      </div>
      {d.mode !== 'line' && (
        <label className="draw-row draw-fill">
          <input type="checkbox" checked={d.fill} onChange={(e) => useDraw.setState({ fill: e.target.checked })} />
          Fill the shape
        </label>
      )}
      {mine && mine.items.length > 0 && (
        <div className="draw-list">
          <div className="kmz-list-head"><span>My drawings ({mine.items.length})</span></div>
          {mine.items.map((it, i) => (
            <div key={i} className="kmz-layer">
              <i className={`kmz-sw ${it.kind === 'line' ? 'line' : 'area'}`} style={it.kind === 'line' ? { background: it.color } : { borderColor: it.color, background: it.fill ? it.fillColor : 'transparent' }} />
              <button className="link draw-item" onClick={() => flyToBounds(itemsBounds([it]))} title="Zoom to it">{it.name}</button>
              <button className="proj-icon danger" onClick={() => removeDrawnItem(i)} title="Delete this shape"><Icon name="close" /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
