import { create } from 'zustand';
import { useStore } from './store';
import { hasElev, loadTerrain, sampleTerrain, surveyedElev } from './terrain';

// Keeps every structure's ground elevation filled in from the terrain tiles, wherever
// the camera is: after loading a project, after undo / redo, and after a
// structure is placed or moved.

export const useTerrain = create<{ busy: boolean; failed: boolean }>()(() => ({ busy: false, failed: false }));

// A profile read can fill gaps in Checks and a retry from Checks can fill the profile.
export const useClearanceRefresh = create(() => ({ request: 0, completed: 0 }));
export function retryClearance() {
  useClearanceRefresh.setState((s) => ({ request: s.request + 1 }));
}

/** Where each structure stood when its elevation was last read. */
const read = new Map<string, string>();
const spot = (s: { lng: number; lat: number }) => `${s.lng},${s.lat}`;

export function missingElevations(): number {
  return Object.values(useStore.getState().structures).filter((s) => !hasElev(s)).length;
}

let running: Promise<void> | null = null;

async function pass() {
  const { structures, movingId } = useStore.getState();
  // a surveyed elevation always wins over the terrain
  const known: Record<string, number> = {};
  for (const s of Object.values(structures)) {
    const z = surveyedElev(s);
    if (z == null) continue;
    if (s.elev !== z && s.id !== movingId) known[s.id] = z;
    read.delete(s.id); // read the terrain again once the survey no longer applies
  }
  if (Object.keys(known).length) useStore.getState().setElevs(known);
  const todo = Object.values(structures).filter((s) => s.id !== movingId && surveyedElev(s) == null && (!hasElev(s) || read.get(s.id) !== spot(s)));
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
