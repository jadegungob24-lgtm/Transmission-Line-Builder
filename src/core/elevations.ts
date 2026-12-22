import { create } from 'zustand';
import { useStore } from './store';
import { hasElev, loadTerrain, sampleTerrain } from './terrain';

// Keeps every structure's ground elevation filled in from the terrain tiles, wherever
// the camera is: after loading a project or the demo, after undo / redo, and after a
// structure is placed or moved.

export const useTerrain = create<{ busy: boolean; failed: boolean }>()(() => ({ busy: false, failed: false }));

/** Where each structure stood when its elevation was last read. */
const read = new Map<string, string>();
const spot = (s: { lng: number; lat: number }) => `${s.lng},${s.lat}`;

export function missingElevations(): number {
  return Object.values(useStore.getState().structures).filter((s) => !hasElev(s)).length;
}

let running: Promise<void> | null = null;

async function pass() {
  const { structures, movingId } = useStore.getState();
  const todo = Object.values(structures).filter((s) => s.id !== movingId && (!hasElev(s) || read.get(s.id) !== spot(s)));
  if (!todo.length) return;
  useTerrain.setState({ busy: true });
  const ok = await loadTerrain(todo);
  const now = useStore.getState().structures;
  const e: Record<string, number> = {};
  for (const { id } of todo) {
    const st = now[id];
    const z = st && sampleTerrain(st);
    if (z == null) continue;
    e[id] = z;
    read.set(id, spot(st));
  }
  useStore.getState().setElevs(e);
  useTerrain.setState({ busy: false, failed: !ok });
}

/** Read any elevation still missing. Resolves once done; check `missingElevations()` after. */
export function fillElevations(): Promise<void> {
  running ??= pass().finally(() => { running = null; });
  return running;
}

let timer: number | undefined;
const later = () => {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void fillElevations(), 300);
};

export function watchElevations(): () => void {
  later();
  const unsub = useStore.subscribe((s, p) => {
    if (s.structures !== p.structures || s.movingId !== p.movingId) later();
  });
  window.addEventListener('online', later);
  return () => {
    unsub();
    window.clearTimeout(timer);
    window.removeEventListener('online', later);
  };
}
