import maplibregl, { GeoJSONSource, Map as MLMap, MapMouseEvent } from 'maplibre-gl';
import { create } from 'zustand';
import { bearingDeg, enuOffset, LL, offsetLL } from '../core/geo';
import { itemsBounds, OverlayItem } from '../core/kmlImport';
import { newId, useStore } from '../core/store';
import type { Overlay } from '../core/types';
import { SELECTED } from './selected';

// Ruler and Draw tools.
//  Ruler: click points to measure; each segment shows its length and bearing, the
//         last point the total. Double-click / Enter / Esc / right-click finishes
//         the line and it stays on the map (saved with the project); measure as many
//         as you like. Click a ruler line to select it (Ctrl+click for several), then
//         Delete or "Remove selected" removes them.
//  Draw:  lines, areas, rectangles and circles in a chosen colour and width. Finished
//         shapes are kept in the project's "My drawings" layer (Network panel), drawn
//         and saved like an imported Google Earth layer.

export type DrawMode = 'line' | 'area' | 'rect' | 'circle';

export const DRAW_COLORS = ['#ffd23d', '#ff5a5f', '#39c98a', '#3da5ff', '#b07cff', '#ff9f43', '#ffffff', '#111111'];

/** A finished ruler measurement kept on the map. */
export interface RulerLine {
  id: string;
  n: number;
  points: LL[];
  total: number;
}

interface DrawState {
  mode: DrawMode;
  color: string;
  width: number;
  fill: boolean;
  /** Points of the shape / measurement in progress. */
  points: LL[];
  /** Length of the measurement in progress (m), for the panel. */
  total: number;
  /** Finished ruler lines (this project's) and the selected ones. */
  rulers: RulerLine[];
  rulerSel: string[];
}

/** Ruler lines of a backup file, keeping only what can be drawn. */
export function readRulers(d: unknown): RulerLine[] {
  if (!Array.isArray(d)) return [];
  return d.flatMap((r: any, i): RulerLine[] => {
    const pts: LL[] = Array.isArray(r?.points) ? r.points.filter((q: any) => q && Number.isFinite(q.lng) && Number.isFinite(q.lat) && Math.abs(q.lng) <= 360 && Math.abs(q.lat) <= 90).map((q: any) => ({ lng: q.lng, lat: q.lat })) : [];
    return pts.length < 2 ? [] : [{ id: `b${i}${Date.now().toString(36)}`, n: Number.isInteger(r.n) && r.n > 0 ? r.n : i + 1, points: pts, total: pathLength(pts) }];
  });
}

const rulerKey = (projectId: string) => `phgrid.rulers.${projectId}`;
function loadRulers(projectId: string): RulerLine[] {
  try {
    const d = JSON.parse(localStorage.getItem(rulerKey(projectId)) ?? '[]');
    return Array.isArray(d) ? d.filter((r) => r && Array.isArray(r.points) && r.points.length >= 2) : [];
  } catch {
    return [];
  }
}

export const useDraw = create<DrawState>()(() => ({
  mode: 'line', color: DRAW_COLORS[0], width: 3, fill: true, points: [], total: 0,
  rulers: loadRulers(useStore.getState().projectId), rulerSel: [],
}));
if (import.meta.env.DEV) (window as unknown as { __draw: typeof useDraw }).__draw = useDraw;

// ruler lines belong to the project: load them on a switch, save them when they change
useStore.subscribe((s, p) => {
  if (s.loads !== p.loads) useDraw.setState({ rulers: loadRulers(s.projectId), rulerSel: [], points: [], total: 0 });
});
useDraw.subscribe((s, p) => {
  if (s.rulers === p.rulers || useStore.getState().held) return;
  try {
    const key = rulerKey(useStore.getState().projectId);
    if (s.rulers.length) localStorage.setItem(key, JSON.stringify(s.rulers));
    else localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
});

/** Remove the selected ruler lines (or all of them). */
export function removeRulers(which: 'selected' | 'all') {
  const s = useDraw.getState();
  const gone = new Set(which === 'all' ? s.rulers.map((r) => r.id) : s.rulerSel);
  useDraw.setState({ rulers: s.rulers.filter((r) => !gone.has(r.id)), rulerSel: [] });
}

/** Select a ruler line; `add` (Ctrl+click) adds it to / takes it out of the selection. */
export function selectRuler(id: string | null, add = false) {
  const sel = useDraw.getState().rulerSel;
  if (!id) return useDraw.setState({ rulerSel: add ? sel : [] });
  useDraw.setState({ rulerSel: add ? (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]) : [id] });
}
if (import.meta.env.DEV) (window as unknown as { __draw: typeof useDraw }).__draw = useDraw;

const R_EARTH = 6371008.8;
const D2R = Math.PI / 180;

/** Great-circle distance in metres (good at any length). */
export function haversine(a: LL, b: LL): number {
  const dLat = (b.lat - a.lat) * D2R;
  const dLng = (b.lng - a.lng) * D2R;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pathLength(pts: LL[]) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += haversine(pts[i - 1], pts[i]);
  return s;
}

/** Area of a polygon in m² (local plane around its first point). */
export function polygonArea(pts: LL[]) {
  if (pts.length < 3) return 0;
  const xy = pts.map((p) => enuOffset(pts[0], p));
  let a = 0;
  for (let i = 0; i < xy.length; i++) {
    const [x1, y1] = xy[i];
    const [x2, y2] = xy[(i + 1) % xy.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export const fmtLen = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km` : `${m.toFixed(m >= 100 ? 0 : 1)} m`);
export const fmtArea = (m2: number) => (m2 >= 10000 ? `${(m2 / 10000).toFixed(2)} ha` : `${Math.round(m2).toLocaleString('en-US')} m²`);

function rectCorners(a: LL, b: LL): LL[] {
  return [a, { lng: b.lng, lat: a.lat }, b, { lng: a.lng, lat: b.lat }];
}
function circlePts(c: LL, r: number, n = 72): LL[] {
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    return offsetLL(c, Math.sin(t) * r, Math.cos(t) * r);
  });
}

const ll = (p: LL) => [p.lng, p.lat];

export class DrawTools {
  private markers: maplibregl.Marker[] = [];
  private cursor: LL | null = null;
  private raf = 0;
  private unsub: () => void;
  private unsubDraw: () => void;

  constructor(private map: MLMap) {
    map.addSource('draw-temp', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    // Below the 3D layer: layers after a custom layer are not draped on the terrain
    // and come out broken up, so these go in front of it like the other map lines.
    const before = map.getLayer('grid-3d') ? 'grid-3d' : undefined;
    map.addLayer({
      id: 'draw-temp-fill', type: 'fill', source: 'draw-temp', filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': ['get', 'c'], 'fill-opacity': 0.18 },
    }, before);
    // a dark casing under the line keeps it readable on busy satellite imagery
    map.addLayer({
      id: 'draw-temp-casing', type: 'line', source: 'draw-temp', filter: ['!=', ['geometry-type'], 'Point'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#000000', 'line-opacity': 0.55, 'line-width': ['+', ['get', 'w'], 3] },
    }, before);
    map.addLayer({
      id: 'draw-temp-line', type: 'line', source: 'draw-temp', filter: ['!=', ['geometry-type'], 'Point'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'c'], 'line-width': ['get', 'w'] },
    }, before);
    map.addLayer({
      id: 'draw-temp-pt', type: 'circle', source: 'draw-temp', filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-radius': 5, 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': 2.5 },
    }, before);
    // finished ruler lines (stay on the map; selected ones are highlighted)
    map.addSource('rulers', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'rulers-casing', type: 'line', source: 'rulers', filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#000000', 'line-opacity': 0.55, 'line-width': ['case', ['get', 'sel'], 9, 6] },
    }, before);
    map.addLayer({
      id: 'rulers-line', type: 'line', source: 'rulers', filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['case', ['get', 'sel'], SELECTED, '#ffd23d'], 'line-width': ['case', ['get', 'sel'], 5, 3] },
    }, before);
    map.addLayer({
      id: 'rulers-pt', type: 'circle', source: 'rulers', filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-radius': 4, 'circle-color': '#ffffff', 'circle-stroke-color': ['case', ['get', 'sel'], SELECTED, '#ffd23d'], 'circle-stroke-width': 2 },
    }, before);
    map.on('click', this.onClick);
    map.on('dblclick', this.onDbl);
    map.on('mousemove', this.onMove);
    // leaving a tool: a ruler line in progress is kept, a half-drawn shape is dropped
    this.unsub = useStore.subscribe((s, p) => {
      if (s.tool !== p.tool) {
        if (p.tool === 'ruler' && useDraw.getState().points.length >= 2) this.finishRuler();
        this.reset();
        if (s.tool === 'ruler' || s.tool === 'draw') map.getCanvas().style.cursor = 'crosshair';
      }
    });
    this.unsubDraw = useDraw.subscribe((s, p) => {
      if (s.mode !== p.mode || s.color !== p.color || s.width !== p.width) this.redraw();
      if (s.rulers !== p.rulers || s.rulerSel !== p.rulerSel) this.drawRulers();
    });
    this.drawRulers();
  }

  dispose() {
    this.map.off('click', this.onClick);
    this.map.off('dblclick', this.onDbl);
    this.map.off('mousemove', this.onMove);
    this.unsub();
    this.unsubDraw();
    this.clearMarkers();
    this.rulerMarkers.forEach((m) => m.remove());
    cancelAnimationFrame(this.raf);
  }

  private get tool() {
    return useStore.getState().tool;
  }

  /** Throw away the measurement / shape in progress. */
  clear() {
    this.reset();
  }

  private reset() {
    useDraw.setState({ points: [], total: 0 });
    this.cursor = null;
    this.redraw();
  }

  /**
   * Esc / right-click. Ruler: a line in progress is finished and kept (a single point
   * is dropped); with nothing in progress the selection is cleared. Draw: the shape in
   * progress is dropped. Returns true if it did anything (else the caller leaves the tool).
   */
  cancel(): boolean {
    const t = this.tool;
    if (t !== 'ruler' && t !== 'draw') return false;
    const { points, rulerSel } = useDraw.getState();
    if (t === 'ruler' && points.length >= 2) { this.finishRuler(); return true; }
    if (points.length) { this.reset(); return true; }
    if (t === 'ruler' && rulerSel.length) { selectRuler(null); return true; }
    return false;
  }

  /** Delete / Backspace in the ruler tool: undo a point, or remove the selected ruler lines. */
  deleteKey(): boolean {
    const t = this.tool;
    if (t !== 'ruler' && t !== 'draw') return false;
    if (this.undoPoint()) return true;
    if (t === 'ruler' && useDraw.getState().rulerSel.length) { removeRulers('selected'); return true; }
    return true;
  }

  /** Enter: finish the shape / measurement. */
  finish(): boolean {
    const t = this.tool;
    if (t === 'ruler') { if (useDraw.getState().points.length >= 2) this.finishRuler(); return true; }
    if (t === 'draw') return this.finishShape();
    return false;
  }

  /** Backspace: take back the last point. */
  undoPoint(): boolean {
    const t = this.tool;
    if (t !== 'ruler' && t !== 'draw') return false;
    const s = useDraw.getState();
    if (!s.points.length) return false;
    useDraw.setState({ points: s.points.slice(0, -1) });
    this.redraw();
    return true;
  }

  // ------------------------------------------------------------ input

  private onMove = (e: MapMouseEvent) => {
    const t = this.tool;
    if (t !== 'ruler' && t !== 'draw') return;
    this.map.getCanvas().style.cursor = 'crosshair';
    this.cursor = { lng: e.lngLat.lng, lat: e.lngLat.lat };
    if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.redraw(); });
  };

  private lastClick = { t: 0, x: 0, y: 0 };

  private onClick = (e: MapMouseEvent) => {
    const t = this.tool;
    if (t !== 'ruler' && t !== 'draw') return;
    const p = { lng: e.lngLat.lng, lat: e.lngLat.lat };
    const s = useDraw.getState();
    // A second click on the same spot right after the first is a double-click: finish.
    // (Detected here because the map's own dblclick event is not always delivered.)
    const now = performance.now();
    const dbl = now - this.lastClick.t < 350 && Math.hypot(e.point.x - this.lastClick.x, e.point.y - this.lastClick.y) < 6;
    this.lastClick = { t: dbl ? 0 : now, x: e.point.x, y: e.point.y };
    if (dbl && s.points.length) { this.finish(); return; }
    if (t === 'ruler') {
      const ctrl = (e.originalEvent as MouseEvent).ctrlKey || (e.originalEvent as MouseEvent).metaKey;
      // not measuring: a click on a ruler line selects it (Ctrl+click: several)
      if (!s.points.length || ctrl) {
        const hit = this.rulerAt(e.point);
        if (hit || ctrl) { selectRuler(hit, ctrl); this.lastClick.t = 0; return; }
        if (s.rulerSel.length) selectRuler(null);
      }
      useDraw.setState({ points: [...s.points, p] });
    } else if (s.mode === 'rect' || s.mode === 'circle') {
      // two clicks: corner + opposite corner, or centre + edge
      if (!s.points.length) useDraw.setState({ points: [p] });
      else { useDraw.setState({ points: [s.points[0], p] }); this.finishShape(); return; }
    } else {
      // clicking the first point closes an area
      if (s.mode === 'area' && s.points.length >= 3 && this.nearPx(s.points[0], e.point, 10)) { this.finishShape(); return; }
      useDraw.setState({ points: [...s.points, p] });
    }
    this.redraw();
  };

  private onDbl = (e: MapMouseEvent) => {
    const t = this.tool;
    if (t !== 'ruler' && t !== 'draw') return;
    e.preventDefault();
    // usually already finished by the second click (see onClick); otherwise finish now
    if (useDraw.getState().points.length) this.finish();
  };

  /** The ruler line under a screen point (within a few pixels), if any. */
  private rulerAt(px: { x: number; y: number }): string | null {
    let best: string | null = null;
    let bd = 7;
    for (const r of useDraw.getState().rulers) {
      const q = r.points.map((p) => this.map.project([p.lng, p.lat]));
      for (let i = 1; i < q.length; i++) {
        const ax = q[i - 1].x, ay = q[i - 1].y, bx = q[i].x, by = q[i].y;
        const dx = bx - ax, dy = by - ay;
        const l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, ((px.x - ax) * dx + (px.y - ay) * dy) / l2)) : 0;
        const d = Math.hypot(px.x - (ax + dx * t), px.y - (ay + dy * t));
        if (d < bd) { bd = d; best = r.id; }
      }
    }
    return best;
  }

  private nearPx(a: LL, px: { x: number; y: number }, tol: number) {
    const q = this.map.project([a.lng, a.lat]);
    return Math.hypot(q.x - px.x, q.y - px.y) <= tol;
  }

  // ------------------------------------------------------------ finishing

  /** Keep the measurement in progress as a ruler line on the map. */
  private finishRuler() {
    const s = useDraw.getState();
    if (s.points.length >= 2) {
      const n = s.rulers.reduce((m, r) => Math.max(m, r.n), 0) + 1;
      const line: RulerLine = { id: `r${Date.now().toString(36)}${n}`, n, points: s.points, total: pathLength(s.points) };
      useDraw.setState({ rulers: [...s.rulers, line] });
    }
    this.reset();
  }

  // ------------------------------------------------------------ finished ruler lines

  private rulerMarkers: maplibregl.Marker[] = [];

  private drawRulers() {
    const { rulers, rulerSel } = useDraw.getState();
    const sel = new Set(rulerSel);
    const feats: GeoJSON.Feature[] = [];
    this.rulerMarkers.forEach((m) => m.remove());
    this.rulerMarkers = [];
    const tag = (p: LL, text: string, cls: string) => {
      const outer = document.createElement('div');
      const el = document.createElement('div');
      el.className = `ruler-tag ${cls}`;
      el.textContent = text;
      outer.appendChild(el);
      this.rulerMarkers.push(new maplibregl.Marker({ element: outer, anchor: 'center' }).setLngLat([p.lng, p.lat]).addTo(this.map));
    };
    for (const r of rulers) {
      const on = sel.has(r.id);
      feats.push({ type: 'Feature', properties: { sel: on }, geometry: { type: 'LineString', coordinates: r.points.map(ll) } });
      r.points.forEach((p) => feats.push({ type: 'Feature', properties: { sel: on }, geometry: { type: 'Point', coordinates: ll(p) } }));
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1];
        const b = r.points[i];
        tag({ lng: (a.lng + b.lng) / 2, lat: (a.lat + b.lat) / 2 }, `${fmtLen(haversine(a, b))} · ${bearingDeg(a, b).toFixed(0)}°`, on ? 'sel' : '');
      }
      tag(r.points[r.points.length - 1], `Ruler ${r.n}: ${fmtLen(r.total)}`, on ? 'total sel' : 'total');
    }
    (this.map.getSource('rulers') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: feats });
  }

  /** Turn the points into a saved shape in "My drawings". */
  private finishShape(): boolean {
    const s = useDraw.getState();
    const pts = s.points;
    let item: OverlayItem | null = null;
    const base = {
      folder: 'My drawings', color: s.color, opacity: 1, width: s.width,
      fillColor: s.color, fillOpacity: 0.25, fill: s.fill, outline: true, pinColor: s.color, pinScale: 1,
    };
    const n = (kind: string) => (useStore.getState().overlays.find((o) => o.drawn)?.items.filter((it) => it.name.startsWith(kind)).length ?? 0) + 1;
    if (s.mode === 'line' && pts.length >= 2) {
      item = { ...base, kind: 'line', name: `Line ${n('Line')} — ${fmtLen(pathLength(pts))}`, coords: pts.map(ll) };
    } else if (s.mode === 'area' && pts.length >= 3) {
      const ring = [...pts, pts[0]];
      item = { ...base, kind: 'area', name: `Area ${n('Area')} — ${fmtArea(polygonArea(pts))} · ${fmtLen(pathLength(ring))} around`, coords: [ring.map(ll)] };
    } else if (s.mode === 'rect' && pts.length === 2) {
      const c = rectCorners(pts[0], pts[1]);
      const w = haversine(c[0], c[1]);
      const h = haversine(c[1], c[2]);
      item = { ...base, kind: 'area', name: `Rectangle ${n('Rectangle')} — ${fmtLen(w)} × ${fmtLen(h)} · ${fmtArea(w * h)}`, coords: [[...c, c[0]].map(ll)] };
    } else if (s.mode === 'circle' && pts.length === 2) {
      const r = haversine(pts[0], pts[1]);
      const c = circlePts(pts[0], r);
      item = { ...base, kind: 'area', name: `Circle ${n('Circle')} — radius ${fmtLen(r)} · ${fmtArea(Math.PI * r * r)}`, coords: [[...c, c[0]].map(ll)] };
    }
    this.reset();
    if (!item) return false;
    addDrawnItem(item);
    return true;
  }

  // ------------------------------------------------------------ preview

  private clearMarkers() {
    this.markers.forEach((m) => m.remove());
    this.markers = [];
  }
  private label(p: LL, text: string, cls = '') {
    const outer = document.createElement('div');
    const el = document.createElement('div');
    el.className = `ruler-tag ${cls}`;
    el.textContent = text;
    outer.appendChild(el);
    this.markers.push(new maplibregl.Marker({ element: outer, anchor: 'center' }).setLngLat([p.lng, p.lat]).addTo(this.map));
  }

  redraw() {
    this.clearMarkers();
    const t = this.tool;
    const s = useDraw.getState();
    const src = this.map.getSource('draw-temp') as GeoJSONSource | undefined;
    if (!src) return;
    const live = this.cursor ? [...s.points, this.cursor] : s.points;
    const color = t === 'ruler' ? '#ffd23d' : s.color;
    const w = t === 'ruler' ? 3 : Math.max(2, s.width);
    const feats: GeoJSON.Feature[] = [];
    const props = { c: color, w };
    if ((t === 'ruler' || t === 'draw') && s.points.length) {
      let shape: LL[] = live;
      let closed = false;
      if (t === 'draw' && s.mode === 'rect' && live.length >= 2) { shape = rectCorners(live[0], live[live.length - 1]); closed = true; }
      if (t === 'draw' && s.mode === 'circle' && live.length >= 2) { shape = circlePts(live[0], haversine(live[0], live[live.length - 1])); closed = true; }
      if (t === 'draw' && s.mode === 'area' && live.length >= 3) closed = true;
      if (shape.length >= 2) {
        const coords = (closed ? [...shape, shape[0]] : shape).map(ll);
        feats.push(closed
          ? { type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [coords] } }
          : { type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } });
      }
      for (const p of s.points) feats.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: ll(p) } });

      // labels
      if (t === 'ruler') {
        let total = 0;
        for (let i = 1; i < live.length; i++) {
          const d = haversine(live[i - 1], live[i]);
          total += d;
          const mid = { lng: (live[i - 1].lng + live[i].lng) / 2, lat: (live[i - 1].lat + live[i].lat) / 2 };
          this.label(mid, `${fmtLen(d)} · ${bearingDeg(live[i - 1], live[i]).toFixed(0)}°`);
        }
        if (live.length >= 2) this.label(live[live.length - 1], `Total ${fmtLen(total)}`, 'total');
        useDraw.setState({ total });
      } else if (s.mode === 'circle' && live.length >= 2) {
        this.label(live[1], `r ${fmtLen(haversine(live[0], live[1]))}`, 'total');
      } else if (s.mode === 'rect' && live.length >= 2) {
        const c = rectCorners(live[0], live[1]);
        this.label(live[1], `${fmtLen(haversine(c[0], c[1]))} × ${fmtLen(haversine(c[1], c[2]))}`, 'total');
      } else if (live.length >= 2) {
        this.label(live[live.length - 1], s.mode === 'area' && live.length >= 3 ? fmtArea(polygonArea(live)) : fmtLen(pathLength(live)), 'total');
      }
    }
    src.setData({ type: 'FeatureCollection', features: feats });
  }
}

/** Add a finished shape to the project's "My drawings" layer (created on first use). */
export function addDrawnItem(item: OverlayItem) {
  const st = useStore.getState();
  const mine = st.overlays.find((o) => o.drawn);
  if (mine) {
    // the drawing was hidden: the new shape shows, the others stay as they are
    const items = [...(mine.visible ? mine.items : mine.items.map((it) => ({ ...it, hidden: true }))), { ...item, id: newId('i') }];
    useStore.setState({ overlays: st.overlays.map((o) => (o === mine ? { ...o, items, visible: true, bounds: itemsBounds(items)! } : o)) });
  } else {
    st.addOverlay({ name: 'My drawings', visible: true, items: [item], bounds: itemsBounds([item])!, drawn: true } as Omit<Overlay, 'id'>);
  }
}

/** Remove one shape from "My drawings" (the layer goes when it is empty). */
export function removeDrawnItem(index: number) {
  const st = useStore.getState();
  const mine = st.overlays.find((o) => o.drawn);
  if (!mine) return;
  const items = mine.items.filter((_, i) => i !== index);
  useStore.setState({
    overlays: items.length ? st.overlays.map((o) => (o === mine ? { ...o, items, bounds: itemsBounds(items)! } : o)) : st.overlays.filter((o) => o !== mine),
  });
}
