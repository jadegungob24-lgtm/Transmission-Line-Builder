import { useRef } from 'react';
import { useStore } from '../../core/store';
import { drawnTree, useLayout } from '../layout';
import { useLayers } from '../viewLayers';
import { isShown, spotOf, type PanelId } from './model';

// A panel stays alive while it is out of sight, with everything set in it (Panels.tsx). One that has
// a lot to work out should not do so for nobody: it waits, and catches up in the moment it is shown.

/** Whether a panel can be seen: in front in its place, or filling the workspace. */
export function usePanelShown(id: PanelId): boolean {
  const layer = useLayers((s) => s.layers.some((q) => q.id === id));
  const docked = useLayout((s) => {
    const t = drawnTree(s);
    const at = spotOf(t, id);
    return s.full === id || (isShown(t, id) && !s.max && !(s.full && (at === 'top' || at === 'bottom')));
  });
  return layer || docked;
}

type Project = ReturnType<typeof useStore.getState>;
/** Something from the project as it is now; out of sight, as it was when last seen. */
export function useStoreWhile<T>(shown: boolean, pick: (s: Project) => T): T {
  const seen = useRef<{ v: T } | null>(null);
  const v = useStore((s) => (shown || !seen.current ? pick(s) : seen.current.v));
  seen.current = { v };
  return v;
}
