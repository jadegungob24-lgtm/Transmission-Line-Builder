import { useStore } from '../core/store';
import type { Structure } from '../core/types';

/** Change structures at once. An open info-panel edit takes the same values as saved, or closing that panel would undo them. */
export function applyNow(patches: Record<string, Partial<Structure>>) {
  const before = useStore.getState().structures;
  useStore.getState().patchStructures(patches);
  const { edit, structures } = useStore.getState();
  if (!edit) return;
  const base = { ...edit.base };
  for (const id of Object.keys(structures)) {
    if (!base[id] || structures[id] === before[id]) continue;
    const turned = structures[id].rotation !== before[id].rotation ? { rotation: structures[id].rotation } : {};
    base[id] = { ...base[id], ...patches[id], ...turned };
  }
  useStore.setState({ edit: { id: edit.id, base } });
}
