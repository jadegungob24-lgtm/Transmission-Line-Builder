import type { Map as MLMap } from 'maplibre-gl';
import type { SceneLayer } from './sceneLayer';

// The live marker on the map that follows the cursor along the plan and profile: a
// bead at the height of the lowest conductor, a stem down to the ground below it, and
// the chainage and clearance there. Off screen, the label waits at the edge of the map.

export interface Probe {
  /** Structures at the ends of the span, in profile order. */
  from: string;
  to: string;
  /** Fraction of the way from `from` to `to`. */
  t: number;
  label: string;
  clearance: string;
  below: boolean;
  /** No hot value: what is said about the clearance is not a verdict. */
  unsure?: boolean;
}

const EDGE = 14;

let probe: Probe | null = null;
let redraw: (() => void) | null = null;

export function setProbe(p: Probe | null) {
  if (p === probe) return;
  probe = p;
  redraw?.();
}

export function attachProfileProbe(map: MLMap, layer: SceneLayer): () => void {
  const box = document.createElement('div');
  box.className = 'probe';
  box.hidden = true;
  const add = (cls: string) => {
    const el = document.createElement('div');
    el.className = cls;
    box.appendChild(el);
    return el;
  };
  const stem = add('probe-stem');
  const foot = add('probe-foot');
  const bead = add('probe-bead');
  const tag = add('probe-tag');
  const title = document.createElement('b');
  const clear = document.createElement('span');
  tag.append(title, clear);
  map.getContainer().appendChild(box);

  const at = (el: HTMLElement, x: number, y: number, rest = '') => {
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) ${rest}`;
  };

  const update = () => {
    const p = probe && layer.probeAt(probe.from, probe.to, probe.t);
    box.hidden = !p;
    if (!p || !probe) return;
    const c = map.getCanvas();
    const W = c.clientWidth;
    const H = c.clientHeight;
    const off = p.top.x < 0 || p.top.y < 0 || p.top.x > W || p.top.y > H;
    stem.hidden = foot.hidden = bead.hidden = off;
    if (!off) {
      const dx = p.foot.x - p.top.x;
      const dy = p.foot.y - p.top.y;
      stem.style.height = `${Math.hypot(dx, dy).toFixed(1)}px`;
      at(stem, p.top.x, p.top.y, `rotate(${Math.atan2(-dx, dy).toFixed(4)}rad)`);
      at(foot, p.foot.x, p.foot.y);
      at(bead, p.top.x, p.top.y);
    }
    title.textContent = probe.label;
    clear.textContent = off ? 'Off screen: click the profile to go there' : probe.clearance;
    clear.className = off ? '' : probe.below ? 'bad' : probe.unsure ? '' : 'ok';
    // beside the bead, on whichever side has room, and always inside the map
    const w = tag.offsetWidth;
    const h = tag.offsetHeight;
    const x = p.top.x + EDGE + w > W - EDGE ? p.top.x - EDGE - w : p.top.x + EDGE;
    at(tag, Math.max(EDGE, Math.min(W - w - EDGE, x)), Math.max(EDGE, Math.min(H - h - EDGE, p.top.y - h / 2)));
  };

  redraw = update;
  map.on('render', update);
  return () => {
    map.off('render', update);
    if (redraw === update) redraw = null;
    box.remove();
  };
}
