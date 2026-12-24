import { create } from 'zustand';
import { keyOf, LabelPlace, moveLabel } from '../core/explorer';
import { LabelSettings, Offset, readLabels, STANDARD } from '../core/labels';
import { useStore } from '../core/store';

// The label settings. Kept in this browser, apart from the projects. Where a label was put by
// hand belongs to the project, next to what is hidden there, so it is saved with it and undone.

const KEY = 'phgrid.labels.v1';

function load(): LabelSettings {
  try {
    return readLabels(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return STANDARD();
  }
}
export const useLabels = create<LabelSettings>()(() => load());
useLabels.subscribe((s) => {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage blocked: just not remembered */ }
});
/** Change settings; wrong values are put right. */
export const setLabels = (p: Partial<LabelSettings>) => useLabels.setState(readLabels({ ...useLabels.getState(), ...p }), true);
export function resetLabels() {
  useLabels.setState(STANDARD(), true);
  useStore.getState().setEnv({ towerNames: true });
}

/** The Labels window, and whether labels can be dragged. */
export const useLabelsUi = create<{ open: boolean; placing: boolean }>()(() => ({ open: false, placing: false }));
export const openLabels = () => {
  if (!useLabelsUi.getState().open) return useLabelsUi.setState({ open: true });
  document.querySelector<HTMLElement>('.lab-win')?.focus();
};
export const closeLabels = () => useLabelsUi.setState({ open: false, placing: false });

export const labelKey = (kind: 'structure' | 'span', id: string) => keyOf(kind === 'structure' ? 's' : 'c', id);
export const putLabel = (key: string, view: keyof LabelPlace, to: Offset | null) => {
  const { explorer } = useStore.getState();
  if (!to && !explorer.labels?.[key]?.[view]) return;
  useStore.setState({ explorer: moveLabel(explorer, key, view, to) });
};
/** Place every label automatically again. */
export const freeLabels = () => {
  const { labels, ...explorer } = useStore.getState().explorer;
  if (labels) useStore.setState({ explorer });
};
