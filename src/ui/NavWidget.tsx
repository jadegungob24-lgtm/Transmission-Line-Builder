import { useRef } from 'react';
import { useHud, useStore } from '../core/store';
import { flyHome, northUp } from '../map/navigation';
import { runtime } from '../map/runtime';
import { setView } from '../map/views';
import { Icon } from './Icons';
import { useLayout } from './layout';

// Google Earth–style camera control: a compass ring you can drag to rotate the
// view (click to face north), zoom buttons and "home". Below them the tools that work on the map
// itself. Plan and 3D are view tabs; the ground view is here while the map is in 3D.

export function NavWidget() {
  const bearing = useHud((h) => h.bearing);
  const is3D = useLayout((s) => s.mapView === '3d');
  const tool = useStore((s) => s.tool);
  const flip = (t: 'ruler' | 'draw') => useStore.getState().setTool(tool === t ? 'select' : t);
  const drag = useRef<{ startAngle: number; startBearing: number; moved: boolean } | null>(null);
  const ring = useRef<HTMLDivElement>(null);

  const angleAt = (e: React.PointerEvent) => {
    const r = ring.current!.getBoundingClientRect();
    return (Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2))) * 180) / Math.PI;
  };

  const onDown = (e: React.PointerEvent) => {
    const map = runtime.map;
    if (!map) return;
    e.preventDefault();
    runtime.nav?.interrupt();
    drag.current = { startAngle: angleAt(e), startBearing: map.getBearing(), moved: false };
    try {
      ring.current!.setPointerCapture(e.pointerId);
    } catch {
      /* some pointer sources can't be captured; dragging still works while over the ring */
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const map = runtime.map;
    if (!d || !map) return;
    let delta = angleAt(e) - d.startAngle;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    if (Math.abs(delta) > 2) d.moved = true;
    if (d.moved) map.setBearing(d.startBearing - delta);
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved && runtime.map) northUp(runtime.map);
  };

  const zoom = (dir: 1 | -1) => {
    const map = runtime.map;
    if (map) (dir > 0 ? map.zoomIn : map.zoomOut).call(map, { duration: 300 });
  };

  return (
    <>
    <OrbitHint />
    <div className="navw">
      <div
        ref={ring}
        className="compass"
        title="Drag to rotate · click to face north (N)"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <svg viewBox="0 0 64 64">
          <path d="M32 6 L39 18 L25 18 Z" className="needle-n" transform={`rotate(${-bearing} 32 32)`} />
          <text x="32" y="39" className="n-label">N</text>
        </svg>
      </div>
      <div className="navw-col panel">
        <button onClick={() => zoom(1)} title="Zoom in (+ / Page Up)"><Icon name="plus" /></button>
        <button onClick={() => zoom(-1)} title="Zoom out (− / Page Down)"><Icon name="minus" /></button>
        <span className="sep" />
        <button onClick={() => { runtime.nav?.forgetReturn(); if (runtime.map) flyHome(runtime.map); }} title="Fit your whole network in view (or the whole country if it's empty)">
          <Icon name="fit" />
        </button>
        {is3D && <button onClick={() => setView('ground')} title="Look from near the ground (3)" aria-label="Ground view"><Icon name="groundView" /></button>}
        <span className="sep" />
        <button aria-pressed={tool === 'ruler'} onClick={() => flip('ruler')} title="Ruler: measure distances (L)" aria-label="Ruler"><Icon name="ruler" /></button>
        <button aria-pressed={tool === 'draw'} onClick={() => flip('draw')} title="Draw lines, areas, rectangles and circles (P)" aria-label="Draw shapes"><Icon name="draw" /></button>
      </div>
    </div>
    </>
  );
}

/** Shown while the camera orbits a double-clicked structure or span (as in the Laguna map). */
function OrbitHint() {
  const orbiting = useHud((h) => h.orbiting);
  if (!orbiting) return null;
  return (
    <div className="orbit-hint">
      <kbd>Esc</kbd> exit view · <kbd>R</kbd> reset view · click or drag to take control
    </div>
  );
}
