import type { GeoJSONSource, Map as MLMap } from 'maplibre-gl';
import { DEF_BY_ID } from '../catalog/structures';
import { VOLTAGES } from '../catalog/voltages';
import { keyOf } from '../core/explorer';
import { useStore } from '../core/store';
import { wiresEnd } from '../network/labelFacts';
import { structureIcon } from '../ui/Icons';
import { ICONS, IconName } from '../ui/iconData';
import { useLabels } from '../ui/labelsView';
import { useLayout } from '../ui/layout';

// Structure symbols in the plan view, off until chosen in the Labels window. They say only what the
// app already draws elsewhere: a square where the wires end and a circle where they hang (the plan
// strip of the profile), or the icon of the structure type (the Build tab). Their colours are those of
// the dots on the far map: the voltage, yellow for a power source and white for a substation.

const SRC = 'structure-symbols';
const LAYER = 'structure-symbols';
/** Pixels drawn for each pixel shown, so they stay sharp. */
const SHARP = 3;
/** Size the pictures are drawn at (px); the layer scales them. */
const BASE = 16;
/** A detailed icon needs more room than a plain shape. */
const ICON_K = 1.8;

const shapeSvg = (square: boolean, color: string) => {
  const part = (a: number) => (square ? `<rect x="${8 - a}" y="${8 - a}" width="${a * 2}" height="${a * 2}" rx="0.8"` : `<circle cx="8" cy="8" r="${a}"`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="${BASE * SHARP}" height="${BASE * SHARP}">${part(7.3)} fill="#0b0f13" fill-opacity="0.75"/>${part(6.4)} fill="#fff"/>${part(4.6)} fill="${color}"/></svg>`;
};
const iconSvg = (name: IconName) => {
  const px = BASE * ICON_K * SHARP;
  const art = ICONS[name].replace(/ stroke-width="[^"]*"/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 26 26" width="${px}" height="${px}" fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="#0b0f13" stroke-opacity="0.85" stroke-width="4.4">${art}</g><g stroke="#fff" stroke-width="1.7">${art}</g></svg>`;
};

export function attachSymbols(map: MLMap): () => void {
  let gone = false;
  map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({
    id: LAYER, type: 'symbol', source: SRC,
    // every symbol shows, always: they mark places, so none may give way or fade
    layout: { 'icon-image': ['get', 'img'], 'icon-allow-overlap': true, 'icon-ignore-placement': true, visibility: 'none' },
  });

  const asked = new Set<string>();
  const picture = (id: string, svg: () => string) => {
    if (asked.has(id)) return id;
    asked.add(id);
    const img = new Image();
    img.onload = () => { if (gone || map.hasImage(id)) return; map.addImage(id, img, { pixelRatio: SHARP }); redraw(); };
    img.src = `data:image/svg+xml,${encodeURIComponent(svg())}`;
    return id;
  };

  let drawn = false;
  const draw = () => {
    const { symbols } = useLabels.getState();
    const { structures, explorer: { hidden } } = useStore.getState();
    if (symbols === 'none' && !drawn) return;
    drawn = symbols !== 'none';
    const features = !drawn ? [] : Object.values(structures).filter((st) => !hidden[keyOf('s', st.id)]).flatMap((st): GeoJSON.Feature[] => {
      const d = DEF_BY_ID[st.defId];
      const color = d.role === 'line' ? VOLTAGES[st.voltage].color : d.role === 'source' ? '#ffd23d' : '#ffffff';
      const square = wiresEnd(st);
      const icon = structureIcon(d.icon);
      const img = symbols === 'icons' ? picture(`sym-${icon}`, () => iconSvg(icon)) : picture(`sym-${square ? 'end' : 'hang'}-${color}`, () => shapeSvg(square, color));
      // drawn once its picture is ready, which draws them all again
      return map.hasImage(img) ? [{ type: 'Feature', properties: { img }, geometry: { type: 'Point', coordinates: [st.lng, st.lat] } }] : [];
    });
    (map.getSource(SRC) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
  };
  // while a structure is dragged this comes at every step, so it is limited
  let timer = 0;
  const redraw = () => { if (!timer) timer = window.setTimeout(() => { timer = 0; draw(); }, 60); };
  const look = () => {
    const o = useLabels.getState();
    // in 3D the models themselves show the type
    const on = o.symbols !== 'none' && useLayout.getState().mapView === 'plan';
    map.setLayoutProperty(LAYER, 'visibility', on ? 'visible' : 'none');
    map.setLayoutProperty(LAYER, 'icon-size', o.symbolSize / BASE);
    map.setLayerZoomRange(LAYER, o.symbolsFrom, 24);
  };
  look();
  draw();
  const unsubs = [
    useStore.subscribe((s, p) => { if (s.structures !== p.structures || s.explorer.hidden !== p.explorer.hidden) redraw(); }),
    useLabels.subscribe((s, p) => { look(); if (s.symbols !== p.symbols) draw(); }),
    useLayout.subscribe((s, p) => { if (s.mapView !== p.mapView) look(); }),
  ];
  return () => {
    gone = true;
    unsubs.forEach((off) => off());
    window.clearTimeout(timer);
  };
}
