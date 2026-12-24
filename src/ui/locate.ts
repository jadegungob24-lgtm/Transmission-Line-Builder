import { create } from 'zustand';
import { keyOf } from '../core/explorer';
import { currentTree } from '../core/explorerTree';
import { useStore } from '../core/store';
import { openMapView } from '../map/views';
import { neighbours } from '../network/connectivity';
import { runtime } from '../map/runtime';
import { boundsOf, nodesOf, zoomTo } from './explorer/actions';
import { isNarrow, openPanel, setLayout } from './layout';

// Going to an object in another view. Selecting never moves a view by itself; these do, when asked.

/** What a view was asked to bring into sight. `n` counts, so asking twice for the same works. */
interface Aim { id: string; n: number }
export const useAim = create<{ profile: Aim | null; schedule: Aim | null }>()(() => ({ profile: null, schedule: null }));
let n = 0;

/** Select unless it is already part of the selection. */
export function pickKey(key: string) {
  const s = useStore.getState();
  const [kind, id] = [key[0], key.slice(2)];
  if (kind === 's' ? s.multi.includes(id) || (s.selected?.kind === 'structure' && s.selected.id === id) : false) return;
  s.choose(key);
}

export function showInMap(keys: string[], view?: '3d') {
  const nodes = nodesOf(keys);
  const b = view && boundsOf(nodes);
  // turned and moved in one go: a second movement would stop the first
  const cam = b && runtime.map?.cameraForBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 90, maxZoom: 16 });
  if (!view || !b || !cam?.center) return zoomTo(nodes);
  openMapView(view, { lng: (b[0] + b[2]) / 2, lat: (b[1] + b[3]) / 2, zoom: cam.zoom ?? 16 });
}
/** Why a structure has no profile of its own, or null. */
export function noProfile(id: string): string | null {
  const c = neighbours(id, useStore.getState().spans).length;
  return c === 0 ? 'It is not connected to a line' : c > 2 ? 'Several lines meet here. Open the profile from one of its spans' : null;
}
/** `at` = the structure to bring into view; the span's first one for a span. */
export function showInProfile(sel: { kind: 'structure' | 'span'; id: string }) {
  const s = useStore.getState();
  s.set({ profileOf: { ...sel } });
  openPanel('profile');
  useAim.setState({ profile: { id: sel.kind === 'span' ? s.spans[sel.id]?.a : sel.id, n: ++n } });
}
export function showInSchedule(id: string) {
  openPanel('schedule');
  useAim.setState({ schedule: { id, n: ++n } });
}
export function showInExplorer(key: string) {
  setLayout({ left: true, ...(isNarrow() ? { right: false } : {}) });
  // picking it again opens its folders and brings its row into sight
  useStore.getState().choose(null);
  window.setTimeout(() => useStore.getState().choose(key));
}
/** The line a structure or span is on, as an Explorer key. */
export function lineKeyOf(key: string): string | null {
  const [kind, id] = [key[0], key.slice(2)];
  for (const t of currentTree().byKey.values()) if (t.kind === 'line' && (kind === 'c' ? t.spans : t.route)!.includes(id)) return t.key;
  return null;
}
export const spanKeys = (id: string) => neighbours(id, useStore.getState().spans).map((q) => keyOf('c', q.span.id));
