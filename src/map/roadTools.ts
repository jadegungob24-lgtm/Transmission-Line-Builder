import maplibregl, { GeoJSONSource, Map as MLMap, MapMouseEvent } from 'maplibre-gl';
import { create } from 'zustand';
import { LL } from '../core/geo';
import { fmtRoadLen, ROAD_STYLE, ROAD_WIDTH, pathLengthM, roadId } from '../core/roads';
import { keyOf } from '../core/explorer';
import { roadPath, roadTag, structureTag, useHud, useStore } from '../core/store';
import type { Road, RoadClass, RoadPt } from '../core/types';
import { runtime } from './runtime';
import { SELECTED, SELECTED_EDGE } from './selected';

// Access Road tool (G).
//  Draw:  click points on the map; a click on a structure attaches the vertex to it
//         (it then follows the structure). Double-click / Enter / Esc finishes the
//         road, Backspace takes back the last point.
//  Edit:  click a road to select it; drag its vertices to move them, drag the small
//         mid-point handles to add a vertex, Alt+click a vertex to delete it, Delete
//         removes the whole road. Name, class and width are edited in the panel.
// Roads are drawn on the map whatever tool is active, coloured by class.

interface DraftState {
  /** Points of the road being drawn. */
  points: RoadPt[];
  /** Class and width for new roads. */
  cls: RoadClass;
  widthM: number;
}

export const useRoadDraft = create<DraftState>()(() => ({ points: [], cls: 'proposed', widthM: ROAD_WIDTH.default }));

const ll = (p: LL) => [p.lng, p.lat];

// Line width in pixels that matches the road's real width when zoomed in (about
// 153 000 m per 256 px tile at zoom 0 at Philippine latitudes), never thinner than
// a few pixels when zoomed out so the road stays visible.
function widthExpr(extra: number): maplibregl.ExpressionSpecification {
  const w: maplibregl.ExpressionSpecification = ['get', 'w'];
  const mn: maplibregl.ExpressionSpecification = ['get', 'mn'];
  const at = (z: number, k: number): maplibregl.ExpressionSpecification =>
    ['+', extra, ['max', ['*', mn, k], ['*', w, 2 ** z / 153000]]];
  return ['interpolate', ['exponential', 2], ['zoom'], 8, at(8, 0.6), 13, at(13, 1), 16, at(16, 1.15), 18, at(18, 1.15), 20, at(20, 1.15), 22, at(22, 1.15)];
}

export class RoadTools {
  private cursor: LL | null = null;
  private snap: string | null = null;
  private raf = 0;
  private labels: maplibregl.Marker[] = [];
  private handles: maplibregl.Marker[] = [];
  private drag: { roadId: string; index: number; pts: RoadPt[]; moved: boolean } | null = null;
  private lastClick = { t: 0, x: 0, y: 0 };
  private ignoreClickUntil = 0;
  private unsub: () => void;
  private unsubDraft: () => void;

  constructor(private map: MLMap) {
    const before = map.getLayer('grid-3d') ? 'grid-3d' : undefined;
    const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
    map.addSource('roads', { type: 'geojson', data: empty });
    map.addSource('road-edit', { type: 'geojson', data: empty });
    map.addLayer({
      id: 'roads-sel-edge', type: 'line', source: 'roads', filter: ['==', ['get', 'sel'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': SELECTED_EDGE, 'line-width': widthExpr(10), 'line-opacity': 0.6 },
    }, before);
    map.addLayer({
      id: 'roads-sel', type: 'line', source: 'roads', filter: ['==', ['get', 'sel'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': SELECTED, 'line-width': widthExpr(7), 'line-opacity': 0.9 },
    }, before);
    map.addLayer({
      id: 'roads-casing', type: 'line', source: 'roads',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#101418', 'line-opacity': 0.6, 'line-width': widthExpr(2.5) },
    }, before);
    map.addLayer({
      id: 'roads-line', type: 'line', source: 'roads', filter: ['!=', ['get', 'dash'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'c'], 'line-width': widthExpr(0) },
    }, before);
    map.addLayer({
      id: 'roads-dash', type: 'line', source: 'roads', filter: ['==', ['get', 'dash'], true],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'c'], 'line-width': widthExpr(0), 'line-dasharray': [2.4, 1.6] },
    }, before);
    // the road being drawn, and the handles of the selected road
    map.addLayer({
      id: 'road-edit-line', type: 'line', source: 'road-edit', filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'c'], 'line-width': 3, 'line-dasharray': [2, 1] },
    }, before);
    map.addLayer({
      id: 'road-edit-pt', type: 'circle', source: 'road-edit', filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': ['case', ['get', 'mid'], 4, 6],
        'circle-color': ['case', ['get', 'mid'], 'rgba(255,255,255,0.55)', ['get', 'att'], '#39c98a', '#ffffff'],
        'circle-stroke-color': '#0b1220', 'circle-stroke-width': 1.8,
      },
    }, before);

    map.on('mousemove', this.onMove);
    map.on('mousedown', this.onDown);
    map.on('mouseup', this.onUp);
    map.on('click', this.onClick);
    map.on('dblclick', this.onDbl);
    map.on('zoomend', this.drawLabels);

    this.unsub = useStore.subscribe((s, p) => {
      if (s.tool !== p.tool) {
        if (p.tool === 'road') this.finish();
        this.cursor = null;
        if (p.tool === 'road' && s.roadSel) useStore.setState({ roadSel: null });
      }
      if (s.roads !== p.roads || s.roadSel !== p.roadSel || s.picks !== p.picks || s.tool !== p.tool || s.structures !== p.structures || s.roadVis !== p.roadVis) this.redraw();
    });
    this.unsubDraft = useRoadDraft.subscribe(() => this.redrawEdit());
    this.redraw();
  }

  dispose() {
    this.map.off('mousemove', this.onMove);
    this.map.off('mousedown', this.onDown);
    this.map.off('mouseup', this.onUp);
    this.map.off('click', this.onClick);
    this.map.off('dblclick', this.onDbl);
    this.map.off('zoomend', this.drawLabels);
    this.unsub();
    this.unsubDraft();
    this.labels.forEach((m) => m.remove());
    this.handles.forEach((m) => m.remove());
    cancelAnimationFrame(this.raf);
  }

  private get active() {
    return useStore.getState().tool === 'road';
  }

  // ------------------------------------------------------------ keys (from App / controller)

  /** Esc / right-click: finish or drop the road being drawn, else clear the selection. */
  cancel(): boolean {
    if (!this.active) return false;
    const { points } = useRoadDraft.getState();
    if (points.length >= 2) { this.finish(); return true; }
    if (points.length) { useRoadDraft.setState({ points: [] }); return true; }
    if (useStore.getState().roadSel) { useStore.setState({ roadSel: null }); return true; }
    return false;
  }

  /** Enter: finish the road being drawn. */
  finishKey(): boolean {
    if (!this.active) return false;
    this.finish();
    return true;
  }

  /** Delete / Backspace: take back a point, or delete the selected road. */
  deleteKey(): boolean {
    if (!this.active) return false;
    const { points } = useRoadDraft.getState();
    if (points.length) { useRoadDraft.setState({ points: points.slice(0, -1) }); return true; }
    const sel = useStore.getState().roadSel;
    if (sel) useStore.getState().removeRoad(sel);
    return true;
  }

  /** Keep the road being drawn (2+ points), with the class and width chosen in the panel. */
  finish() {
    const d = useRoadDraft.getState();
    if (d.points.length >= 2) {
      useStore.getState().addRoad({ cls: d.cls, widthM: d.widthM, pts: d.points });
      this.hud('Access road added · click it to edit · Ctrl+Z to undo');
    }
    useRoadDraft.setState({ points: [] });
  }

  // ------------------------------------------------------------ hit tests

  /** The structure under a screen point (its model, or its base within 14 px). */
  private structureAt(px: { x: number; y: number }): string | null {
    const hit = runtime.layer?.pick(px.x, px.y, false);
    if (hit?.kind === 'structure') return hit.id;
    let best: string | null = null;
    let bd = 14;
    const { structures, explorer: { hidden } } = useStore.getState();
    for (const st of Object.values(structures)) {
      if (hidden[keyOf('s', st.id)]) continue;
      const q = this.map.project([st.lng, st.lat]);
      const d = Math.hypot(q.x - px.x, q.y - px.y);
      if (d < bd) { bd = d; best = st.id; }
    }
    return best;
  }

  /** The road under a screen point (within a few pixels of its centreline or its width). */
  private roadAt(px: { x: number; y: number }): string | null {
    const s = useStore.getState();
    let best: string | null = null;
    let bd = Infinity;
    for (const r of this.visibleRoads()) {
      const q = roadPath(r, s.structures).map((p) => this.map.project([p.lng, p.lat]));
      const mpp = this.metresPerPixel();
      const tol = Math.max(10, r.widthM / mpp / 2 + 4);
      for (let i = 1; i < q.length; i++) {
        const d = segDist(px, q[i - 1], q[i]);
        if (d < tol && d < bd) { bd = d; best = r.id; }
      }
    }
    return best;
  }

  /** The drawn road under a screen point, whatever the tilt of the map (for the Select tool). */
  drawnAt(px: { x: number; y: number }): string | null {
    const r = 6;
    const hit = this.map.queryRenderedFeatures([[px.x - r, px.y - r], [px.x + r, px.y + r]], { layers: ['roads-casing'] })[0];
    return (hit?.properties.id as string | undefined) ?? null;
  }

  private isSel(id: string) {
    const s = useStore.getState();
    return s.roadSel === id || s.picks.includes(keyOf('r', id));
  }

  private metresPerPixel() {
    const c = this.map.getCenter();
    return (156543.03 * Math.cos((c.lat * Math.PI) / 180)) / 2 ** this.map.getZoom();
  }

  /** A handle of the selected road under a screen point: vertex index, or mid-point after index. */
  private handleAt(px: { x: number; y: number }): { index: number; mid: boolean } | null {
    const s = useStore.getState();
    const r = s.roadSel ? s.roads[s.roadSel] : null;
    if (!r) return null;
    const q = roadPath(r, s.structures).map((p) => this.map.project([p.lng, p.lat]));
    for (let i = 0; i < q.length; i++) if (Math.hypot(q[i].x - px.x, q[i].y - px.y) <= 9) return { index: i, mid: false };
    for (let i = 1; i < q.length; i++) {
      const m = { x: (q[i - 1].x + q[i].x) / 2, y: (q[i - 1].y + q[i].y) / 2 };
      if (Math.hypot(m.x - px.x, m.y - px.y) <= 8) return { index: i - 1, mid: true };
    }
    return null;
  }

  // ------------------------------------------------------------ input

  /** Roads drawn on the map (not hidden one by one or by their classification). */
  private visibleRoads(): Road[] {
    const s = useStore.getState();
    return Object.values(s.roads).filter((r) => !r.hidden && s.roadVis[r.cls]);
  }

  /**
   * Where a click / drag lands, snapped: onto a structure (the vertex is attached to
   * it), else onto a vertex of another road (12 px), else onto another road's
   * centreline (8 px), else the ground under the cursor. `skip` = the road being edited.
   */
  private pointAt(e: MapMouseEvent, skip?: string): RoadPt {
    const st = this.structureAt(e.point);
    const s = useStore.getState();
    const S = st ? s.structures[st] : null;
    if (S) { this.snapKind = 'structure'; return { lng: S.lng, lat: S.lat, st: S.id }; }
    let best: { p: RoadPt; d: number } | null = null;
    for (const r of this.visibleRoads()) {
      if (r.id === skip) continue;
      const path = roadPath(r, s.structures);
      const q = path.map((p) => this.map.project([p.lng, p.lat]));
      q.forEach((v, i) => {
        const d = Math.hypot(v.x - e.point.x, v.y - e.point.y);
        if (d <= 12 && (!best || d < best.d)) best = { p: { lng: path[i].lng, lat: path[i].lat, ...(r.pts[i].st ? { st: r.pts[i].st } : {}) }, d };
      });
    }
    if (best) { this.snapKind = 'vertex'; return (best as { p: RoadPt }).p; }
    for (const r of this.visibleRoads()) {
      if (r.id === skip) continue;
      const path = roadPath(r, s.structures);
      const q = path.map((p) => this.map.project([p.lng, p.lat]));
      for (let i = 1; i < q.length; i++) {
        const dx = q[i].x - q[i - 1].x, dy = q[i].y - q[i - 1].y;
        const l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, ((e.point.x - q[i - 1].x) * dx + (e.point.y - q[i - 1].y) * dy) / l2)) : 0;
        const d = Math.hypot(e.point.x - (q[i - 1].x + dx * t), e.point.y - (q[i - 1].y + dy * t));
        if (d <= 8 && (!best || d < best.d)) {
          best = { p: { lng: path[i - 1].lng + (path[i].lng - path[i - 1].lng) * t, lat: path[i - 1].lat + (path[i].lat - path[i - 1].lat) * t }, d };
        }
      }
    }
    if (best) { this.snapKind = 'road'; return (best as { p: RoadPt }).p; }
    this.snapKind = null;
    return { lng: e.lngLat.lng, lat: e.lngLat.lat };
  }

  private snapKind: 'structure' | 'vertex' | 'road' | null = null;
  private snapPt: RoadPt | null = null;

  private onMove = (e: MapMouseEvent) => {
    if (!this.active) return;
    this.cursor = { lng: e.lngLat.lng, lat: e.lngLat.lat };
    this.snap = this.structureAt(e.point);
    this.snapPt = this.pointAt(e, this.drag?.roadId);
    if (this.drag) {
      const pts = [...this.drag.pts];
      pts[this.drag.index] = this.snapPt;
      this.drag = { ...this.drag, pts, moved: true };
    }
    const h = !this.drag && !useRoadDraft.getState().points.length ? this.handleAt(e.point) : null;
    const canvas = this.map.getCanvas();
    canvas.style.cursor = this.drag ? 'grabbing' : h ? (h.mid ? 'copy' : 'grab') : this.snap ? 'pointer' : 'crosshair';
    const n = useRoadDraft.getState().points.length;
    const sel = useStore.getState().roadSel;
    this.hud(n
      ? `Access road: ${n} point${n > 1 ? 's' : ''} · click to add · click a structure to connect to it · double-click / Enter to finish · Backspace removes a point · Esc finishes`
      : sel
        ? 'Drag a vertex to move it · drag a mid-point to add one · Alt+click a vertex to delete it · Delete removes the road · click empty ground to start a new road'
        : 'Access road: click on the map (or a structure) to start · Shift+click a road to start from it · click a road to select and edit it');
    if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.redrawEdit(); });
  };

  private onDown = (e: MapMouseEvent) => {
    if (!this.active || (e.originalEvent as MouseEvent).button !== 0) return;
    if (useRoadDraft.getState().points.length || (e.originalEvent as MouseEvent).altKey) return;
    const h = this.handleAt(e.point);
    const s = useStore.getState();
    if (!h || !s.roadSel) return;
    const r = s.roads[s.roadSel];
    const pts = [...r.pts];
    let index = h.index;
    if (h.mid) {
      const path = roadPath(r, s.structures);
      const a = path[h.index];
      const b = path[h.index + 1];
      pts.splice(h.index + 1, 0, { lng: (a.lng + b.lng) / 2, lat: (a.lat + b.lat) / 2 });
      index = h.index + 1;
    }
    e.preventDefault();
    this.map.dragPan.disable();
    this.drag = { roadId: r.id, index, pts, moved: h.mid };
    this.redrawEdit();
  };

  private onUp = () => {
    if (!this.drag) return;
    const d = this.drag;
    this.drag = null;
    this.map.dragPan.enable();
    if (d.moved) {
      useStore.getState().patchRoad(d.roadId, { pts: d.pts });
      this.ignoreClickUntil = performance.now() + 80; // a click that ends a drag does nothing else
    }
    this.redraw();
  };

  private onClick = (e: MapMouseEvent) => {
    if (!this.active) return;
    if (performance.now() < this.ignoreClickUntil) return;
    const ev = e.originalEvent as MouseEvent;
    const now = performance.now();
    const dbl = now - this.lastClick.t < 350 && Math.hypot(e.point.x - this.lastClick.x, e.point.y - this.lastClick.y) < 6;
    this.lastClick = { t: dbl ? 0 : now, x: e.point.x, y: e.point.y };
    const draft = useRoadDraft.getState();
    const s = useStore.getState();
    if (draft.points.length) {
      if (dbl) { this.finish(); return; }
      const p = this.pointAt(e);
      const last = draft.points[draft.points.length - 1];
      if (p.st && p.st === last.st) return; // same structure twice
      useRoadDraft.setState({ points: [...draft.points, p] });
      return;
    }
    // Alt+click a vertex of the selected road: delete it (a road keeps at least 2)
    if (ev.altKey && s.roadSel) {
      const h = this.handleAt(e.point);
      if (h && !h.mid) {
        const r = s.roads[s.roadSel];
        if (r.pts.length > 2) s.patchRoad(r.id, { pts: r.pts.filter((_, i) => i !== h.index) });
        else this.hud('A road needs at least 2 points · press Delete to remove the whole road', false);
        return;
      }
    }
    if (s.roadSel && this.handleAt(e.point)) return;
    // Shift+click starts a new road on an existing one (snapped to it) instead of selecting it
    const hit = ev.shiftKey ? null : this.roadAt(e.point);
    if (hit) { useStore.setState({ roadSel: hit }); this.lastClick.t = 0; return; }
    if (s.roadSel) useStore.setState({ roadSel: null });
    useRoadDraft.setState({ points: [this.pointAt(e)] });
  };

  private onDbl = (e: MapMouseEvent) => {
    if (!this.active) return;
    e.preventDefault();
    if (useRoadDraft.getState().points.length) this.finish();
  };

  private hud(msg: string, ok = true) {
    if (useHud.getState().msg !== msg) useHud.setState({ msg, ok });
  }

  // ------------------------------------------------------------ drawing

  redraw() {
    const s = useStore.getState();
    const feats: GeoJSON.Feature[] = [];
    // public roads first, so project access roads are drawn on top of them
    const order: Record<RoadClass, number> = { public: 0, existing: 1, proposed: 2 };
    for (const r of this.visibleRoads().sort((a, b) => order[a.cls] - order[b.cls])) {
      const st = ROAD_STYLE[r.cls];
      feats.push({
        type: 'Feature',
        properties: { id: r.id, c: st.color, dash: st.dash, w: r.widthM, mn: st.minPx, sel: this.isSel(r.id) },
        geometry: { type: 'LineString', coordinates: roadPath(r, s.structures).map(ll) },
      });
    }
    (this.map.getSource('roads') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: feats });
    this.drawLabels();
    this.redrawEdit();
  }

  private drawLabels = () => {
    this.labels.forEach((m) => m.remove());
    this.labels = [];
    const s = useStore.getState();
    if (this.map.getZoom() < 13) return;
    for (const r of this.visibleRoads()) {
      const path = roadPath(r, s.structures);
      const i = Math.floor((path.length - 1) / 2);
      const a = path[i];
      const b = path[i + 1];
      const outer = document.createElement('div');
      const el = document.createElement('div');
      el.className = `road-tag${this.isSel(r.id) ? ' sel' : ''}`;
      el.textContent = r.name ? `${roadId(r)} ${r.name}` : roadId(r);
      el.title = `${ROAD_STYLE[r.cls].label} · ${fmtRoadLen(pathLengthM(path))} · ${r.widthM} m wide`;
      el.style.borderColor = ROAD_STYLE[r.cls].color;
      outer.appendChild(el);
      this.labels.push(new maplibregl.Marker({ element: outer, anchor: 'center' }).setLngLat([(a.lng + b.lng) / 2, (a.lat + b.lat) / 2]).addTo(this.map));
    }
  };

  private redrawEdit() {
    const src = this.map.getSource('road-edit') as GeoJSONSource | undefined;
    if (!src) return;
    const s = useStore.getState();
    const d = useRoadDraft.getState();
    const feats: GeoJSON.Feature[] = [];
    if (this.active && d.points.length) {
      const live: LL[] = [...d.points];
      if (this.cursor) live.push(this.snapPt ?? this.cursor);
      const c = ROAD_STYLE[d.cls].color;
      if (live.length >= 2) feats.push({ type: 'Feature', properties: { c }, geometry: { type: 'LineString', coordinates: live.map(ll) } });
      for (const p of d.points) feats.push({ type: 'Feature', properties: { att: !!p.st, mid: false }, geometry: { type: 'Point', coordinates: ll(p) } });
      if (live.length >= 2) this.hudLength(pathLengthM(live));
    } else if (this.active && s.roadSel && s.roads[s.roadSel]) {
      const r = s.roads[s.roadSel];
      const pts = this.drag && this.drag.roadId === r.id ? this.drag.pts : r.pts;
      const path = pts; // attached vertices are kept on their structure by the store
      if (this.drag) feats.push({ type: 'Feature', properties: { c: SELECTED }, geometry: { type: 'LineString', coordinates: path.map(ll) } });
      path.forEach((p) => feats.push({ type: 'Feature', properties: { att: !!p.st, mid: false }, geometry: { type: 'Point', coordinates: ll(p) } }));
      if (!this.drag) {
        for (let i = 1; i < path.length; i++) {
          feats.push({ type: 'Feature', properties: { att: false, mid: true }, geometry: { type: 'Point', coordinates: [(path[i - 1].lng + path[i].lng) / 2, (path[i - 1].lat + path[i].lat) / 2] } });
        }
      }
    }
    // Handles are HTML markers: circle layers can end up hidden under the 3D terrain.
    const pts = feats.filter((f) => f.geometry.type === 'Point');
    while (this.handles.length > pts.length) this.handles.pop()!.remove();
    pts.forEach((f, i) => {
      const pr = f.properties as { att: boolean; mid: boolean };
      const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
      let m = this.handles[i];
      if (!m) {
        const outer = document.createElement('div');
        outer.appendChild(document.createElement('div'));
        m = new maplibregl.Marker({ element: outer, anchor: 'center' }).setLngLat([lng, lat]).addTo(this.map);
        this.handles.push(m);
      }
      (m.getElement().firstChild as HTMLElement).className = `road-handle${pr.mid ? ' mid' : ''}${pr.att ? ' att' : ''}`;
      m.setLngLat([lng, lat]);
    });
    src.setData({ type: 'FeatureCollection', features: feats.filter((f) => f.geometry.type !== 'Point') });
  }

  private hudLength(m: number) {
    const snap = this.snap ? useStore.getState().structures[this.snap] : null;
    const to = snap ? ` · connect to ${structureTag(snap)}` : this.snapKind === 'vertex' ? ' · snap to road vertex' : this.snapKind === 'road' ? ' · snap onto road' : '';
    this.hud(`Access road: ${fmtRoadLen(m)}${to} · double-click / Enter to finish`);
  }
}

function segDist(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}
