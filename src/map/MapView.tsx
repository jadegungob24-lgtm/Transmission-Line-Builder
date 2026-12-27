import { useEffect, useRef } from 'react';
import maplibregl, { GeoJSONSource, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { DEF_BY_ID } from '../catalog/structures';
import { VOLTAGES } from '../catalog/voltages';
import { PH_MAX_BOUNDS, PH_OPEN_BOUNDS, PH_POLY } from '../core/geo';
import { keyOf } from '../core/explorer';
import { buildRowCorridorsGeo } from '../core/row';
import { attachSelection } from './selectionLayer';
import { watchElevations } from '../core/elevations';
import { useHud, useStore } from '../core/store';
import { DEM_URL } from '../core/terrain';
import { Controller } from './controller';
import { skyColors, SUN } from './environment';
import { eyeAltitude, Navigation } from './navigation';
import { attachOverlays } from './overlayLayer';
import { keepCameraOnGround } from './groundCamera';
import { attachProfileProbe } from './profileProbe';
import { attachViews } from './views';
import { attachCrossingMarkers } from './crossingMarkers';
import { attachCheckMarker } from './checkMarker';
import { attachResults } from './resultLayer';
import { attachLand } from './landLayer';
import { attachSpanLabels } from './spanLabels';
import { attachTowerLabels } from './towerLabels';
import { DrawTools } from './drawTools';
import { RoadTools } from './roadTools';
import { runtime } from './runtime';
import { SceneLayer } from './sceneLayer';

const DEM = DEM_URL;

const style: StyleSpecification = {
  version: 8,
  sources: {
    sat: {
      type: 'raster', tileSize: 256, maxzoom: 18,
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    },
    streets: {
      type: 'raster', tileSize: 256, maxzoom: 19,
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      attribution: '© OpenStreetMap contributors',
    },
    topo: {
      type: 'raster', tileSize: 256, maxzoom: 17,
      tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://b.tile.opentopomap.org/{z}/{x}/{y}.png'],
      attribution: '© OpenTopoMap (CC-BY-SA)',
    },
    labels: {
      type: 'raster', tileSize: 256, maxzoom: 18,
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
    },
    dem: { type: 'raster-dem', tiles: [DEM], tileSize: 256, maxzoom: 15, encoding: 'terrarium', attribution: 'Terrain: Mapzen / AWS Terrain Tiles' },
    demHs: { type: 'raster-dem', tiles: [DEM], tileSize: 256, maxzoom: 14, encoding: 'terrarium' },
    mask: {
      type: 'geojson',
      data: {
        type: 'Feature', properties: {},
        geometry: { type: 'Polygon', coordinates: [[[100, -10], [145, -10], [145, 35], [100, 35], [100, -10]], [...PH_POLY, PH_POLY[0]]] },
      },
    },
    ovLines: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    ovPoints: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    rowCorridor: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    rowCenterline: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#0c2236' } },
    { id: 'sat', type: 'raster', source: 'sat' },
    { id: 'streets', type: 'raster', source: 'streets', layout: { visibility: 'none' } },
    { id: 'topo', type: 'raster', source: 'topo', layout: { visibility: 'none' } },
    {
      id: 'hillshade', type: 'hillshade', source: 'demHs',
      paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#0b1a10', 'hillshade-highlight-color': '#fff6dc' },
    },
    { id: 'mask', type: 'fill', source: 'mask', paint: { 'fill-color': '#040b14', 'fill-opacity': 0.38 } },
    { id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.9 } },
    {
      id: 'row-fill', type: 'fill', source: 'rowCorridor',
      paint: {
        'fill-color': ['get', 'color'],
        'fill-opacity': 0.06,
      },
    },
    {
      id: 'row-line', type: 'line', source: 'rowCorridor',
      layout: { 'line-cap': 'butt', 'line-join': 'miter' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.75, 14, 1.0, 18, 1.25],
        'line-dasharray': [2.5, 2.5],
        'line-opacity': 0.55,
      },
    },
    {
      id: 'row-cl-casing', type: 'line', source: 'rowCenterline',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': 'rgba(0, 0, 0, 0.3)',
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.8, 14, 2.4, 18, 2.8],
        'line-opacity': 0.5,
      },
    },
    {
      id: 'row-cl', type: 'line', source: 'rowCenterline',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.1, 14, 1.5, 18, 1.9],
        'line-opacity': 0.72,
      },
    },
    {
      id: 'ov-glow', type: 'line', source: 'ovLines', filter: ['==', ['get', 'on'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'], 'line-blur': 4,
        'line-width': ['interpolate', ['linear'], ['zoom'], 5, 4, 11, 9],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 5, 0.55, 11, 0.4, 12.5, 0],
      },
    },
    {
      id: 'ov-lines', type: 'line', source: 'ovLines',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['case', ['get', 'on'], ['get', 'color'], '#ADADAD'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1.4, 11, 3],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 5, 1, 11, 0.9, 12.5, 0],
      },
    },
    {
      id: 'ov-points', type: 'circle', source: 'ovPoints',
      paint: {
        'circle-color': ['get', 'color'],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['case', ['get', 'station'], 4, 1], 11, ['case', ['get', 'station'], 9, 3]],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': ['case', ['get', 'station'], 1.5, 0],
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 10, 1, 12, 0],
        'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 10, 1, 12, 0],
      },
    },
  ],
};

function overview() {
  const { structures, spans: all, network, explorer: { hidden } } = useStore.getState();
  const spans = Object.fromEntries(Object.entries(all).filter(([id]) => !hidden[keyOf('c', id)]));
  const lines = Object.values(spans).flatMap((sp) => {
    const A = structures[sp.a];
    const B = structures[sp.b];
    if (!A || !B) return [];
    return [{
      type: 'Feature' as const,
      properties: { color: VOLTAGES[sp.voltage].color, on: network.energizedSpans.has(sp.id) },
      geometry: { type: 'LineString' as const, coordinates: [[A.lng, A.lat], [B.lng, B.lat]] },
    }];
  });
  const points = Object.values(structures).filter((s) => !hidden[keyOf('s', s.id)]).map((s) => {
    const d = DEF_BY_ID[s.defId];
    const station = d.role !== 'line';
    return {
      type: 'Feature' as const,
      properties: { station, color: station ? (d.role === 'source' ? '#ffd23d' : '#ffffff') : VOLTAGES[s.voltage].color },
      geometry: { type: 'Point' as const, coordinates: [s.lng, s.lat] },
    };
  });
  const corridors = buildRowCorridorsGeo(structures, spans);
  const rowFeatures = corridors.map((c) => ({
    type: 'Feature' as const,
    properties: { color: c.color, halfWidthM: c.halfWidthM, label: c.label },
    geometry: {
      type: 'Polygon' as const,
      coordinates: [c.polygon.map((p) => [p.lng, p.lat])],
    },
  }));
  const clFeatures = corridors.map((c) => ({
    type: 'Feature' as const,
    properties: { color: c.color, label: c.label },
    geometry: {
      type: 'LineString' as const,
      coordinates: c.centerline.map((p) => [p.lng, p.lat]),
    },
  }));
  return {
    lines: { type: 'FeatureCollection' as const, features: lines },
    points: { type: 'FeatureCollection' as const, features: points },
    row: { type: 'FeatureCollection' as const, features: rowFeatures },
    cl: { type: 'FeatureCollection' as const, features: clFeatures },
  };
}

export function MapView() {
  const el = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const map = new maplibregl.Map({
      container: el.current!,
      style,
      bounds: PH_OPEN_BOUNDS,
      maxBounds: PH_MAX_BOUNDS,
      minZoom: 4.5,
      maxZoom: 18.5,
      maxPitch: 85,
      pitch: 0,
      bearing: 0,
      attributionControl: { compact: true },
      trackResize: false, // done below
      canvasContextAttributes: { antialias: true },
    });
    runtime.map = map;
    keepCameraOnGround(map);
    map.dragRotate.enable();
    map.touchZoomRotate.enableRotation();
    map.keyboard.disable();

    const layer = new SceneLayer();
    layer.onFps = (fps) => useHud.setState({ fps });
    runtime.layer = layer;

    map.addControl(new maplibregl.ScaleControl({ maxWidth: 100, unit: 'metric' }), 'bottom-left');
    // MapLibre writes "NaN m" in some tilted views: show no scale rather than that
    map.on('moveend', () => {
      const el = map.getContainer().querySelector<HTMLElement>('.maplibregl-ctrl-scale');
      if (el) el.hidden = !!el.textContent?.includes('NaN');
    });

    // Open with the map credits folded into their (i) button: MapLibre unfolds them once,
    // when the first source reports its credits
    const foldCredits = () => {
      const el = map.getContainer().querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show');
      if (!el) return;
      el.classList.remove('maplibregl-compact-show');
      el.removeAttribute('open');
      map.off('sourcedata', foldCredits);
      map.off('styledata', foldCredits);
    };
    map.on('sourcedata', foldCredits);
    map.on('styledata', foldCredits);

    const detachViews = attachViews(map, layer);

    // A new size is drawn before the browser paints it. (MapLibre's own way waits up to 50 ms, and shows
    // an empty strip meanwhile.) Out of sight it is only noted; showing the map draws it.
    let [mapW, mapH] = [el.current!.clientWidth, el.current!.clientHeight];
    const sized = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      if (!width || !height || (width === mapW && height === mapH)) return;
      [mapW, mapH] = [width, height];
      map.resize();
      if (!e.target.closest('.covered')) map.redraw();
    });
    sized.observe(el.current!);

    let ctrl: Controller | undefined;
    let nav: Navigation | undefined;
    let ovTimer: number | undefined;
    let detachOverlays: (() => void) | undefined;
    let detachSpanLabels: (() => void) | undefined;
    let detachCrossings: (() => void) | undefined;
    let detachCheck: (() => void) | undefined;
    let detachResults: (() => void) | undefined;
    let detachLand: (() => void) | undefined;
    let detachSelection: (() => void) | undefined;
    let detachTowerLabels: (() => void) | undefined;
    let detachProbe: (() => void) | undefined;
    const pushOverview = () => {
      window.clearTimeout(ovTimer);
      ovTimer = window.setTimeout(() => {
        const o = overview();
        (map.getSource('ovLines') as GeoJSONSource | undefined)?.setData(o.lines);
        (map.getSource('ovPoints') as GeoJSONSource | undefined)?.setData(o.points);
        (map.getSource('rowCorridor') as GeoJSONSource | undefined)?.setData(o.row);
        (map.getSource('rowCenterline') as GeoJSONSource | undefined)?.setData(o.cl);
      }, 120);
    };

    let ready = false;
    let lastEnv = '';
    const applyEnv = () => {
      // not map.isStyleLoaded(): that is false whenever tiles are loading, and the change would be lost
      if (!ready) return;
      const env = useStore.getState().env;
      const key = `${env.rain}|${env.basemap}|${env.labels}|${env.exaggeration}|${env.row}|${env.centerline}`;
      if (key === lastEnv) return;
      const prev = lastEnv.split('|');
      lastEnv = key;
      const c = skyColors(env.rain);
      map.setSky({
        'sky-color': c.sky, 'horizon-color': c.horizon, 'fog-color': c.fog,
        'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75,
        'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 8, 0.6, 12, 0],
      });
      for (const id of ['sat', 'streets', 'topo']) {
        const want = env.basemap === 'satellite' ? 'sat' : env.basemap;
        map.setLayoutProperty(id, 'visibility', want === id ? 'visible' : 'none');
        map.setPaintProperty(id, 'raster-brightness-max', env.rain ? 0.7 : 1);
        map.setPaintProperty(id, 'raster-saturation', env.rain ? -0.25 : 0);
      }
      map.setLayoutProperty('labels', 'visibility', env.labels ? 'visible' : 'none');
      const rowVis = env.row ? 'visible' : 'none';
      const clVis = env.centerline ? 'visible' : 'none';
      map.setLayoutProperty('row-fill', 'visibility', rowVis);
      map.setLayoutProperty('row-line', 'visibility', rowVis);
      map.setLayoutProperty('row-cl-casing', 'visibility', clVis);
      map.setLayoutProperty('row-cl', 'visibility', clVis);
      map.setPaintProperty('hillshade', 'hillshade-illumination-direction', SUN.azimuth);
      map.setPaintProperty('hillshade', 'hillshade-exaggeration', 0.45);
      if (prev[3] !== String(env.exaggeration)) map.setTerrain({ source: 'dem', exaggeration: env.exaggeration });
    };

    map.on('load', () => {
      ready = true;
      map.setTerrain({ source: 'dem', exaggeration: useStore.getState().env.exaggeration });
      map.addLayer(layer);
      ctrl = new Controller(map, layer);
      runtime.ctrl = ctrl;
      nav = new Navigation(map, layer);
      runtime.nav = nav;
      detachOverlays = attachOverlays(map);
      detachSpanLabels = attachSpanLabels(map);
      detachCrossings = attachCrossingMarkers(map);
      detachCheck = attachCheckMarker(map);
      detachResults = attachResults(map);
      detachLand = attachLand(map);
      detachSelection = attachSelection(map);
      detachTowerLabels = attachTowerLabels(map, layer);
      detachProbe = attachProfileProbe(map, layer);
      runtime.draw = new DrawTools(map);
      runtime.roads = new RoadTools(map);
      pushOverview();
      applyEnv();
    });
    let camRaf = 0;
    const updateCamera = () => {
      if (camRaf) return;
      camRaf = requestAnimationFrame(() => {
        camRaf = 0;
        useHud.setState({ zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), alt: eyeAltitude(map) });
      });
    };
    map.on('move', updateCamera);
    map.on('load', updateCamera);

    const stopElevations = watchElevations();
    const unsub = useStore.subscribe((s, p) => {
      if (s.spans !== p.spans || s.structures !== p.structures || s.network !== p.network || s.explorer.hidden !== p.explorer.hidden) pushOverview();
      if (s.env !== p.env) applyEnv();
    });

    return () => {
      sized.disconnect();
      unsub();
      stopElevations();
      detachOverlays?.();
      detachSpanLabels?.();
      detachCrossings?.();
      detachCheck?.();
      detachResults?.();
      detachLand?.();
      detachSelection?.();
      detachTowerLabels?.();
      detachProbe?.();
      detachViews();
      runtime.draw?.dispose();
      runtime.draw = undefined;
      runtime.roads?.dispose();
      runtime.roads = undefined;
      window.clearTimeout(ovTimer);
      cancelAnimationFrame(camRaf);
      nav?.dispose();
      ctrl?.dispose();
      map.remove();
      runtime.map = undefined;
      runtime.layer = undefined;
      runtime.ctrl = undefined;
      runtime.nav = undefined;
    };
  }, []);

  return <div ref={el} className="map" />;
}
