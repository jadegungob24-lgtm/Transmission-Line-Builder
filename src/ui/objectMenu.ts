import { DEF_BY_ID } from '../catalog/structures';
import { keyOf } from '../core/explorer';
import { currentTree } from '../core/explorerTree';
import type { LL } from '../core/geo';
import { selectedKeys, useStore } from '../core/store';
import { flyHome, resetView } from '../map/navigation';
import { runtime } from '../map/runtime';
import { say } from './actions';
import { MenuItem } from './ContextMenu';
import { ask, nodesOf, openProperties, shownOf, toggleShown, useExplorerUi } from './explorer/actions';
import { menuFor } from './explorer/Menu';
import { isNarrow, setLayout } from './layout';
import { openLabels } from './labelsView';
import { lineKeyOf, noProfile, showInExplorer, showInMap, showInProfile, showInSchedule, spanKeys } from './locate';

// What a right-click lists in the map, the profile and the tower schedule. Every action is one
// the app also has elsewhere; deleting goes through the same window as in the Project Explorer.

export type From = 'map' | 'profile' | 'schedule';

/** The menu of an object (an Explorer key), or of everything selected when it is one of several. */
export function objectItems(key: string, from: From): MenuItem[] {
  const sel = selectedKeys(useStore.getState());
  if (sel.length > 1 && sel.includes(key)) return menuFor(nodesOf(sel));
  if (key[0] === 's') return structureItems(key.slice(2), from);
  if (key[0] === 'c') return spanItems(key.slice(2), from);
  return menuFor(nodesOf([key]));
}

const hideItem = (key: string): MenuItem => {
  const nodes = nodesOf([key]);
  const all = shownOf(nodes) === 'all';
  return { icon: all ? 'eyeOff' : 'eye', label: all ? 'Hide on the map' : 'Stop hiding on the map', run: () => toggleShown(nodes) };
};

function structureItems(id: string, from: From): MenuItem[] {
  const s = useStore.getState();
  const st = s.structures[id];
  if (!st) return [];
  const key = keyOf('s', id);
  const line = lineKeyOf(key);
  const spans = spanKeys(id);
  const isLine = DEF_BY_ID[st.defId].role === 'line';
  return [
    { icon: 'properties', label: 'Properties', run: () => openProperties(key) },
    {
      icon: 'edit', label: 'Rename', key: from === 'schedule' ? undefined : 'F2',
      run: () => { setLayout({ left: true, ...(isNarrow() ? { right: false } : {}) }); s.choose(key); window.setTimeout(() => useExplorerUi.setState({ renaming: key })); },
    },
    null,
    { icon: 'locate', label: from === 'map' ? 'Zoom to' : 'Show on the map', run: () => showInMap([key]) },
    { icon: 'view3d', label: 'Show in 3D', run: () => showInMap([key], '3d') },
    from !== 'profile' && { icon: 'profile' as const, label: 'Show in plan and profile', off: noProfile(id) ?? undefined, run: () => showInProfile({ kind: 'structure', id }) },
    from !== 'schedule' && { icon: 'schedule' as const, label: 'Show in tower schedule', run: () => showInSchedule(id) },
    { icon: 'explorer', label: 'Show in Project Explorer', run: () => showInExplorer(key) },
    null,
    { icon: 'span', label: spans.length === 1 ? 'Select its span' : `Select its ${spans.length || ''} spans`.replace('  ', ' '), off: spans.length ? undefined : 'It has no spans', run: () => s.chooseMany(spans) },
    { icon: 'line', label: 'Select the whole line', off: line ? undefined : 'It is not on a line', run: () => s.choose(line) },
    null,
    { icon: 'move', label: 'Move on the map', key: 'M', run: () => { s.choose(key); s.setTool('move'); s.set({ movingId: id, moveOrigin: { lng: st.lng, lat: st.lat, rotation: st.rotation } }); } },
    isLine && { icon: 'plus' as const, label: 'Extend the line from here', run: () => { s.setTool('build', st.defId); s.set({ chainFrom: id }); } },
    { icon: 'string', label: 'String to another structure…', key: 'C', run: () => { s.setTool('connect'); s.set({ chainFrom: id }); runtime.ctrl?.refresh(); } },
    null,
    hideItem(key),
    { icon: 'trash', label: 'Delete…', danger: true, run: () => ask('delete', nodesOf([key])) },
  ].filter((it): it is MenuItem => it !== false);
}

function spanItems(id: string, from: From): MenuItem[] {
  const s = useStore.getState();
  const sp = s.spans[id];
  if (!sp) return [];
  const key = keyOf('c', id);
  const line = lineKeyOf(key);
  return [
    { icon: 'properties', label: 'Properties and calculations', run: () => openProperties(key) },
    null,
    { icon: 'locate', label: from === 'map' ? 'Zoom to' : 'Show on the map', run: () => showInMap([key]) },
    { icon: 'view3d', label: 'Show in 3D', run: () => showInMap([key], '3d') },
    from !== 'profile' && { icon: 'profile' as const, label: 'Show in plan and profile', run: () => showInProfile({ kind: 'span', id }) },
    from !== 'schedule' && { icon: 'schedule' as const, label: 'Show in tower schedule', run: () => showInSchedule(sp.a) },
    { icon: 'explorer', label: 'Show in Project Explorer', run: () => showInExplorer(key) },
    null,
    { icon: 'several', label: 'Select both structures', run: () => s.chooseMany([keyOf('s', sp.a), keyOf('s', sp.b)]) },
    { icon: 'line', label: 'Select the whole line', off: line ? undefined : 'It is not on a line', run: () => s.choose(line) },
    null,
    hideItem(key),
    { icon: 'trash', label: 'Remove conductors…', danger: true, run: () => ask('delete', nodesOf([key])) },
  ].filter((it): it is MenuItem => it !== false);
}

/** The menu of the map where nothing was hit. */
export function mapItems(p: LL): MenuItem[] {
  const map = runtime.map!;
  const { env, structures } = useStore.getState();
  const s = useStore.getState();
  const flip = (key: 'row' | 'centerline' | 'towerNames' | 'labels', label: string): MenuItem => ({ icon: 'layers', label, on: env[key], run: () => s.setEnv({ [key]: !env[key] }) });
  const at = `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;
  const some = currentTree().top.length > 0;
  return [
    { icon: 'plus', label: 'Zoom in here', run: () => { runtime.nav?.interrupt(); map.easeTo({ center: [p.lng, p.lat], zoom: map.getZoom() + 1, duration: 500 }); } },
    { icon: 'minus', label: 'Zoom out', run: () => { runtime.nav?.interrupt(); map.zoomOut(); } },
    { icon: 'fit', label: 'Show the whole project', off: Object.keys(structures).length ? undefined : 'There are no structures yet', run: () => { runtime.nav?.interrupt(); flyHome(map); } },
    { icon: 'resetView', label: 'Reset the view', key: 'R', run: () => { runtime.nav?.forgetReturn(); resetView(map); } },
    null,
    { icon: 'ruler', label: 'Measure', key: 'L', run: () => s.setTool('ruler') },
    { icon: 'draw', label: 'Draw', key: 'P', run: () => s.setTool('draw') },
    { icon: 'copy', label: `Copy ${at}`, run: () => { void navigator.clipboard.writeText(at).then(() => say('Coordinates copied'), () => say('The browser did not allow copying', false)); } },
    null,
    flip('row', 'ROW corridors'), flip('centerline', 'Line centerlines'), flip('towerNames', 'Structure names'), flip('labels', 'Place names'),
    { icon: 'labels', label: 'Labels and symbols…', run: openLabels },
    null,
    { icon: 'close', label: 'Clear the selection', key: 'Esc', off: some && selectedKeys(s).length ? undefined : 'Nothing is selected', run: () => s.choose(null) },
  ];
}
