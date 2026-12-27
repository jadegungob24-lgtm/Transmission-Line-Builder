import { editDirty, useStore } from '../../core/store';
import type { Structure } from '../../core/types';
import { computeNetwork } from '../../network/connectivity';
import { Insert, insertIn } from '../../network/spotting';

/**
 * Why nothing can be added or moved now, or null. What was worked out counts the unsaved values of the Properties panel, and
 * selecting the new structure would throw them away. A move asks the same: it is saved at once, after which cancelling
 * the other values would leave them among the steps to undo.
 */
export const unsaved = (): string | null => (editDirty(useStore.getState()) ? 'Save or cancel the changes in Properties first.' : null);

/** Put planned structures into the project as one step to undo. An open panel edit takes what they turned as saved (as in applyNow). Returns why it was refused, or null. */
export function applyInsert(plan: Insert[]): string | null {
  const why = unsaved();
  if (why) return why;
  const s = useStore.getState();
  const builtAt = performance.now();
  const next = insertIn(s, plan.map((p) => ({ ...p, items: p.items.map((q) => ({ ...q, builtAt })) })), s.autoOrient);
  s.set({ ...next, network: computeNetwork(next.structures, next.spans) });
  const { edit } = useStore.getState();
  if (!edit) return null;
  const base: Record<string, Structure> = { ...edit.base };
  for (const [id, st] of Object.entries(next.structures)) {
    if (!base[id]) base[id] = st;
    else if (s.structures[id] && st.rotation !== s.structures[id].rotation) base[id] = { ...base[id], rotation: st.rotation };
  }
  useStore.setState({ edit: { ...edit, base } });
  return null;
}
