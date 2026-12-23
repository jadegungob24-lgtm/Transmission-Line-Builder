import type { Map as MLMap } from 'maplibre-gl';
import { structureTag, useStore } from '../core/store';
import type { SceneLayer } from './sceneLayer';

// Each structure's name floating just above its top (T-001, SS-002 or the name you
// gave it). Positions follow the 3D model every frame; labels show once zoomed in,
// and where they would overlap the one nearer the camera wins.

const MIN_ZOOM = 13.5;
const MAX_LABELS = 400;

export function attachTowerLabels(map: MLMap, layer: SceneLayer): () => void {
  const box = document.createElement('div');
  box.className = 'tower-labels';
  map.getContainer().appendChild(box);
  const pool = new Map<string, HTMLDivElement>();

  const hideAll = () => pool.forEach((el) => { el.style.display = 'none'; });

  const update = () => {
    const s = useStore.getState();
    if (!s.env.towerNames || map.getZoom() < MIN_ZOOM) return hideAll();
    const tops = layer.structureTops();
    // nearer the camera = lower on screen in a tilted view: those win overlaps
    tops.sort((a, b) => b.y - a.y);
    const placed: { l: number; r: number; t: number; b: number }[] = [];
    const shown = new Set<string>();
    const sel = s.selected?.kind === 'structure' ? s.selected.id : null;
    const multi = new Set(s.multi.length ? s.multi : s.picks.flatMap((k) => (k[0] === 's' ? [k.slice(2)] : [])));
    for (const t of tops) {
      if (shown.size >= MAX_LABELS) break;
      const st = s.structures[t.id];
      if (!st) continue;
      const text = structureTag(st);
      const w = text.length * 6.6 + 12;
      const r = { l: t.x - w / 2, r: t.x + w / 2, t: t.y - 26, b: t.y - 6 };
      const on = t.id === sel || multi.has(t.id) || t.id === s.movingId;
      if (!on && placed.some((p) => r.l < p.r && r.r > p.l && r.t < p.b && r.b > p.t)) continue;
      placed.push(r);
      shown.add(t.id);
      let el = pool.get(t.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'tower-label';
        box.appendChild(el);
        pool.set(t.id, el);
      }
      if (el.textContent !== text) el.textContent = text;
      el.classList.toggle('on', on);
      el.style.display = '';
      el.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px) translate(-50%, calc(-100% - 6px))`;
    }
    for (const [id, el] of pool) {
      if (shown.has(id)) continue;
      if (!s.structures[id]) { el.remove(); pool.delete(id); } else el.style.display = 'none';
    }
  };

  map.on('render', update);
  const unsub = useStore.subscribe((s, p) => {
    if (s.env.towerNames !== p.env.towerNames || s.structures !== p.structures || s.selected !== p.selected) update();
  });
  return () => {
    map.off('render', update);
    unsub();
    box.remove();
  };
}
