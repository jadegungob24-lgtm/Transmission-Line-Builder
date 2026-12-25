import { create } from 'zustand';
import { hostOf } from './dock/Slot';
import { useLayout, type DockTab } from './layout';
import { move, timeOf } from './motion';

// How one view gives way to another. The map is the ground: it is never taken away, only covered.
// A view that fills the workspace is a layer laid over it, and over the layer that was there. The
// new layer fades in while the old one is still whole underneath, so nothing empty shows between
// them; going back, the layer on top fades out over what is ready below it.
// Only when the layer has arrived is the map put to rest and the old layer taken off.
// Turned round half way, a layer goes back from where it is, however fast the tabs are clicked.
//
// From the panel under the map, the layer is that same panel: it slides up to fill the workspace
// and down again to its place.

export interface Layer {
  id: DockTab;
  /** On its way out. */
  out: boolean;
  /** It is the panel under the map: it slides from or to its place there. */
  slide: boolean;
}

export const useLayers = create<{
  layers: Layer[];
  settled: boolean;
  /** A layer has arrived: the map and the docked panels under it are out of sight. */
  covered: boolean;
}>()(() => {
  const full = useLayout.getState().full;
  return { layers: full ? [{ id: full, out: false, slide: false }] : [], settled: true, covered: !!full };
});

/** Drawn as a layer at the moment, so not where it is docked. */
export const useIsLayer = () => {
  const layers = useLayers((s) => s.layers);
  return (id: string) => layers.some((q) => q.id === id);
};

export const useCovered = () => useLayers((s) => s.covered);

useLayout.subscribe((s, p) => {
  if (s.full === p.full) return;
  const { layers } = useLayers.getState();
  const bottom = s.places.bottom;
  const docked = (id: DockTab) => (s.narrow ? s.dock && s.dockTab === id : bottom.open && bottom.on === id) && !s.max;
  if (!s.full) {
    const only = layers.length === 1 ? layers[0] : null;
    if (only && docked(only.id) && REDRAWN.includes(only.id) && fadeCopy(only.id)) {
      useLayers.setState({ settled: true, covered: false, layers: [] });
      return;
    }
    useLayers.setState({ settled: false, covered: false, layers: layers.map((q) => ({ ...q, out: true, slide: q === only && docked(q.id) })) });
    return;
  }
  const at = layers.findIndex((q) => q.id === s.full);
  useLayers.setState({
    settled: false,
    layers: at >= 0
      ? layers.map((q, i) => (i > at ? { ...q, out: true } : i === at ? { ...q, out: false } : q))
      : [...layers, { id: s.full, out: false, slide: !layers.length && docked(s.full) }],
  });
});

/** Take off what is out, and what lies under the layer that has arrived. */
function settle() {
  const { layers } = useLayers.getState();
  const top = layers.filter((q) => !q.out).pop();
  useLayers.setState({ layers: top ? [{ ...top, slide: false }] : [], settled: true, covered: !!top });
}

/** Drawn differently in a lower panel, so they cannot simply slide down to it. */
const REDRAWN: DockTab[] = ['profile'];

/** A still picture of a view fades away over the panel, which is back in its place under the map already. */
function fadeCopy(id: DockTab): boolean {
  const el = hostOf(id).closest<HTMLElement>('.dock.full');
  const ms = timeOf('--t2');
  if (!el || !ms) return false;
  const copy = el.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.classList.add('out');
  copy.querySelector('#' + hostOf(id).id)?.removeAttribute('id');
  el.parentElement!.append(copy);
  // a copy starts unscrolled
  const kids = copy.querySelectorAll('*');
  el.querySelectorAll('*').forEach((e, i) => { if (e.scrollTop || e.scrollLeft) { kids[i].scrollTop = e.scrollTop; kids[i].scrollLeft = e.scrollLeft; } });
  void move(copy, { opacity: 1 }, { opacity: 0 }, ms, true).finished.catch(() => 0).then(() => copy.remove());
  window.setTimeout(() => copy.remove(), ms * 2 + 400);
  return true;
}

const running = new Map<Element, Animation>();
/** Drawn before, so already whole: only a new one starts clear. */
const known = new WeakSet<Element>();
let round = 0;

/** Set the layers moving. Called once they are drawn; from wherever each one is now. */
export function moveLayers(els: Map<DockTab, HTMLElement>) {
  const { layers, settled } = useLayers.getState();
  if (settled) return;
  const mine = ++round;
  const ms = timeOf('--t2');
  if (!ms) return settle();
  const ends: Promise<unknown>[] = [];
  for (const q of layers) {
    const el = els.get(q.id);
    if (!el) continue;
    const had = running.get(el);
    const now = getComputedStyle(el);
    // where it is: a new one starts clear, or down in its place under the map
    let from: Keyframe;
    if (had) from = { opacity: now.opacity, transform: now.transform };
    else if (known.has(el)) from = { opacity: 1, transform: 'none' };
    else from = q.slide ? { opacity: 1, transform: `translateY(${below(el)}px)` } : { opacity: 0, transform: 'none' };
    const to = !q.out ? { opacity: 1, transform: 'none' } : q.slide ? { opacity: 1, transform: `translateY(${below(el)}px)` } : { opacity: 0, transform: 'none' };
    known.add(el);
    had?.cancel();
    const run = move(el, from, to, q.slide ? timeOf('--t3') : ms, true);
    running.set(el, run);
    ends.push(run.finished.catch(() => 0));
  }
  const done = () => {
    if (mine !== round) return;
    round++;
    settle();
    for (const a of running.values()) a.cancel();
    running.clear();
  };
  // the timer is for a window in the background, where movements stand still
  void Promise.all(ends).then(done);
  window.setTimeout(done, ms * 2 + 400);
}

/** From the top of the workspace down to the panel's own place under the map (px). */
function below(el: HTMLElement) {
  const body = el.parentElement?.querySelector('.bottom-dock > .slot');
  return body ? Math.max(0, body.getBoundingClientRect().top - (el.offsetParent?.getBoundingClientRect().top ?? 0) - el.offsetTop) : 0;
}
