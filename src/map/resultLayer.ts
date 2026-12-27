import type { GeoJSONSource, Map as MLMap } from 'maplibre-gl';
import { keyOf } from '../core/explorer';
import { useStore } from '../core/store';
import { COLOUR_BY, inkOn, ResultColours, resultColours } from '../network/resultColours';
import { useCheckList } from '../ui/Checks';
import { setColourBy, useColourBy } from '../ui/colourBy';
import { ICONS } from '../ui/iconData';
import '../ui/checks.css';

// The structures and spans coloured by their results (View tab, "Colour by"): a band under each span
// and a ring around each structure, with a letter, in the plan and in 3D. They lie over the drawing,
// whose own colours keep showing the voltage and what is energised. Off, nothing here runs.

const LINES = 'result-lines';
const POINTS = 'result-points';
const LAYERS = ['result-line-edge', 'result-line', 'result-ring', 'result-mark'];
/** Pixels drawn for each pixel shown, so they stay sharp. */
const SHARP = 3;
const EDGE = '#0b0f13';
/** Rows of the legend; a long line can have hundreds of sections. */
const MAX_ROWS = 200;

/** A ring with its letter on the rim, or the letter by itself for the middle of a span. */
function picture(color: string, mark: string, ring: boolean): ImageData {
  const size = 40;
  const c = document.createElement('canvas');
  c.width = c.height = size * SHARP;
  const g = c.getContext('2d')!;
  g.scale(SHARP, SHARP);
  const circle = (x: number, y: number, r: number) => { g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); };
  if (ring) {
    for (const [w, ink] of [[8, '#ffffff'], [6.4, EDGE], [4, color]] as const) { circle(20, 20, 12); g.lineWidth = w; g.strokeStyle = ink; g.stroke(); }
  }
  if (mark) {
    // below the ring: the name of the structure stands above it
    const [x, y] = ring ? [29.5, 29.5] : [20, 20];
    for (const [r, ink] of [[9, '#ffffff'], [8, EDGE], [7, color]] as const) { circle(x, y, r); g.fillStyle = ink; g.fill(); }
    g.fillStyle = inkOn(color);
    g.font = `700 ${mark.length > 1 ? 8 : 10.5}px 'IBM Plex Sans', 'Segoe UI', sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(mark, x, y + 0.5);
  }
  return g.getImageData(0, 0, c.width, c.height);
}

export function attachResults(map: MLMap): () => void {
  let made = false;
  let result: ResultColours | null = null;
  let stale = true;
  let timer = 0;
  let unsubs: (() => void)[] = [];

  const legend = document.createElement('div');
  legend.className = 'res-legend';
  legend.setAttribute('role', 'region');
  legend.setAttribute('aria-label', 'Colours on the map');
  legend.hidden = true;
  map.getContainer().appendChild(legend);

  const make = () => {
    if (made) return;
    made = true;
    const none: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
    map.addSource(LINES, { type: 'geojson', data: none });
    map.addSource(POINTS, { type: 'geojson', data: none });
    // over the coloured lines of the far map, under its stations and the 3D models
    const before = map.getLayer('ov-points') ? 'ov-points' : undefined;
    const layout = { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'sort'] } as const;
    const width = (far: number, near: number) => ['interpolate', ['linear'], ['zoom'], 7, far, 14, near] as ['interpolate', ['linear'], ['zoom'], number, number, number, number];
    map.addLayer({ id: 'result-line-edge', type: 'line', source: LINES, layout: { ...layout, 'line-sort-key': ['get', 'sort'] }, paint: { 'line-color': EDGE, 'line-width': width(4, 10), 'line-opacity': 0.8 } }, before);
    map.addLayer({ id: 'result-line', type: 'line', source: LINES, layout: { ...layout, 'line-sort-key': ['get', 'sort'] }, paint: { 'line-color': ['get', 'color'], 'line-width': width(2.5, 6.5) } }, before);
    // every one shows, always; the worst are drawn last, so on top
    const icons = { 'icon-image': ['get', 'img'] as ['get', string], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['get', 'sort'] as ['get', string] };
    map.addLayer({ id: 'result-ring', type: 'symbol', source: POINTS, filter: ['==', ['get', 'ring'], true], layout: { ...icons, 'icon-size': ['interpolate', ['linear'], ['zoom'], 7, 0.3, 11, 0.55, 15, 1] } });
    map.addLayer({ id: 'result-mark', type: 'symbol', source: POINTS, minzoom: 11.5, filter: ['==', ['get', 'ring'], false], layout: { ...icons, 'icon-size': ['interpolate', ['linear'], ['zoom'], 11.5, 0.7, 15, 1] } });
  };
  const image = (color: string, mark: string, ring: boolean) => {
    const id = `result-${ring ? 'ring' : 'mark'}-${color}-${mark}`;
    if (!map.hasImage(id)) map.addImage(id, picture(color, mark, ring), { pixelRatio: SHARP });
    return id;
  };

  const draw = () => {
    const { by } = useColourBy.getState();
    if (by === 'off') return;
    const { structures, spans, design, explorer: { hidden }, movingId } = useStore.getState();
    const { checks } = useCheckList.getState();
    // while a structure is dragged only the places change
    if (!result || (stale && !movingId)) {
      result = resultColours(by, { structures, spans, checks, accepted: design.accepted }, (kind, id) => !!hidden[keyOf(kind, id)]);
      stale = false;
      drawLegend();
    }
    const { classes } = result;
    const points: GeoJSON.Feature[] = [];
    const lines: GeoJSON.Feature[] = [];
    const point = (lng: number, lat: number, n: number, ring: boolean) => points.push({ type: 'Feature', properties: { img: image(classes[n].color, classes[n].mark, ring), sort: -n, ring }, geometry: { type: 'Point', coordinates: [lng, lat] } });
    for (const [id, n] of result.spans) {
      const [A, B] = [structures[spans[id]?.a], structures[spans[id]?.b]];
      if (!A || !B) continue;
      lines.push({ type: 'Feature', properties: { color: classes[n].color, sort: -n }, geometry: { type: 'LineString', coordinates: [[A.lng, A.lat], [B.lng, B.lat]] } });
      if (classes[n].mark) point((A.lng + B.lng) / 2, (A.lat + B.lat) / 2, n, false);
    }
    for (const [id, n] of result.structures) { const s = structures[id]; if (s) point(s.lng, s.lat, n, true); }
    (map.getSource(LINES) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: lines });
    (map.getSource(POINTS) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: points });
  };
  const redraw = () => { if (!timer) timer = window.setTimeout(() => { timer = 0; draw(); }, 60); };

  function drawLegend() {
    const { by } = useColourBy.getState();
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
    const head = el('div', '', 'res-head');
    const off = el('button');
    off.type = 'button';
    off.title = 'Turn these colours off';
    off.setAttribute('aria-label', 'Turn these colours off');
    off.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS.close}</svg>`;
    off.addEventListener('click', () => setColourBy('off'));
    head.append(el('b', COLOUR_BY[by]), off);
    const rows = result!.classes.filter((c) => c.structures || c.spans);
    const parts: HTMLElement[] = [head];
    if (!rows.length) parts.push(el('p', 'Nothing on the map to colour yet.'));
    else {
      const withSpans = by !== 'type';
      const table = el('table');
      const top = table.createTHead().insertRow();
      for (const [text, cls] of [['Colour', ''], ['Structures', 'n'], ...(withSpans ? [['Spans', 'n']] : [])]) { const th = el('th', text, cls); th.scope = 'col'; top.append(th); }
      const body = table.createTBody();
      for (const c of rows.slice(0, MAX_ROWS)) {
        const tr = body.insertRow();
        const key = el('span', c.mark, 'res-key');
        key.style.background = c.color;
        key.style.color = inkOn(c.color);
        key.setAttribute('aria-hidden', 'true');
        const name = el('th');
        name.scope = 'row';
        name.append(key, c.name);
        tr.append(name, el('td', String(c.structures), 'n'), ...(withSpans ? [el('td', String(c.spans), 'n')] : []));
      }
      parts.push(table);
      if (rows.length > MAX_ROWS) parts.push(el('p', `And ${rows.length - MAX_ROWS} more.`));
    }
    const top = legend.scrollTop;
    legend.replaceChildren(...parts);
    legend.scrollTop = top;
  }

  const start = () => {
    unsubs.forEach((off) => off());
    unsubs = [];
    window.clearTimeout(timer);
    timer = 0;
    result = null;
    const on = useColourBy.getState().by !== 'off';
    legend.hidden = !on;
    if (on) make();
    if (made) for (const id of LAYERS) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    if (!on) return;
    draw();
    unsubs = [
      useStore.subscribe((s, p) => {
        if (s.structures === p.structures && s.spans === p.spans && s.design.accepted === p.design.accepted && s.explorer.hidden === p.explorer.hidden && s.movingId === p.movingId) return;
        stale = true;
        redraw();
      }),
      useCheckList.subscribe((s, p) => { if (s.checks !== p.checks) { stale = true; redraw(); } }),
    ];
  };
  start();
  const unsub = useColourBy.subscribe(start);
  return () => {
    unsub();
    unsubs.forEach((off) => off());
    window.clearTimeout(timer);
    legend.remove();
  };
}
