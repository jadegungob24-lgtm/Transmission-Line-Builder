import { create } from 'zustand';
import { useStore } from '../../core/store';
import { lineRoute } from '../../network/profile';
import { openMapView } from '../../map/views';
import { Arrangement, arrange, defaultArrangement, MapViewId, useLayout } from '../layout';
import { PanelId, Side, tidy } from './model';

// Workspaces: arrangements of the panels to switch between. Six come with the app; the user's own
// are kept in this browser, apart from the projects.

export interface Preset { id: string; name: string; layout: () => Arrangement; view?: MapViewId }
interface Own { id: string; name: string; layout: Arrangement }

type Places = Partial<Record<Side, [tabs: PanelId[], open: boolean]>>;
const make = (places: Places, size: Partial<Arrangement> = {}): Arrangement => {
  const a = defaultArrangement();
  for (const s of ['left', 'right', 'top', 'bottom'] as const) {
    const [tabs, open] = places[s] ?? [[], true];
    a.places[s] = { tabs, on: tabs[0] ?? null, open };
  }
  return { ...a, ...size };
};
/** Part of the window's height, but enough for the profile. */
const part = (f: number) => Math.max(250, Math.round(window.innerHeight * f));

export const BUILT_IN: Preset[] = [
  { id: 'general', name: 'General', layout: defaultArrangement },
  {
    id: 'route', name: 'Route planning', view: 'plan',
    layout: () => make({ left: [['explorer'], true], right: [['properties', 'checks'], true], bottom: [['profile', 'schedule', 'quantities'], true] }, { rightW: 260, dockH: part(0.26) }),
  },
  {
    // the plan above and the profile below; the 3D view is the tab beside the plan. On a small window the sides wait folded
    id: 'design', name: 'Design', view: 'plan',
    layout: () => make({ left: [['explorer'], window.innerWidth >= 1400], right: [['properties', 'checks'], window.innerWidth >= 1200], bottom: [['profile', 'schedule', 'quantities'], true] }, { rightW: 260, dockH: part(0.45) }),
  },
  {
    id: 'profile', name: 'Plan and profile', view: 'plan',
    layout: () => make({ left: [['explorer'], false], right: [['properties'], false], bottom: [['profile', 'schedule', 'quantities', 'checks'], true] }, { dockH: part(0.5) }),
  },
  {
    id: 'tower', name: 'Tower engineering',
    layout: () => make({ left: [['explorer'], true], right: [['properties'], true], bottom: [['schedule', 'quantities', 'checks', 'profile'], true] }, { rightW: 320, dockH: part(0.36) }),
  },
  {
    id: '3d', name: '3D visualization', view: '3d',
    layout: () => make({ left: [['explorer'], false], right: [['properties'], false], bottom: [['schedule', 'quantities', 'profile', 'checks'], false] }),
  },
];

const KEY = 'phgrid.workspaces.v1';
/** The user's own, read afresh each time: another tab of the app may have changed them. */
function read(): Own[] {
  try {
    const d: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(d)) return [];
    const seen = new Set<string>();
    return d.flatMap((p): Own[] => {
      if (!p || typeof p.id !== 'string' || typeof p.name !== 'string' || !p.name.trim() || !p.layout || typeof p.layout !== 'object' || seen.has(p.id) || BUILT_IN.some((b) => b.id === p.id)) return [];
      seen.add(p.id);
      const l = p.layout;
      const base = defaultArrangement();
      const n = (v: unknown, or: number | null) => (Number.isFinite(v) ? v as number : or);
      return [{ id: p.id, name: p.name.trim(), layout: { ...tidy(l), leftW: n(l.leftW, null), rightW: n(l.rightW, null), dockH: n(l.dockH, base.dockH)!, topH: n(l.topH, base.topH)! } }];
    });
  } catch {
    return [];
  }
}
export const useOwn = create<{ list: Own[] }>()(() => ({ list: read() }));
/** False when the browser refused to store it. */
function write(change: (list: Own[]) => Own[]): boolean {
  const list = change(read());
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { return false; }
  useOwn.setState({ list });
  return true;
}
window.addEventListener('storage', (e) => { if (e.key === KEY) useOwn.setState({ list: read() }); });

const now = (): Arrangement => { const { places, floats, hidden, leftW, rightW, dockH, topH } = useLayout.getState(); return { places, floats, hidden, leftW, rightW, dockH, topH }; };

export const allPresets = (own: Own[]): Preset[] => [...BUILT_IN, ...own.map((p) => ({ id: p.id, name: p.name, layout: () => p.layout }))];

export function switchTo(id: string) {
  const p = allPresets(useOwn.getState().list).find((q) => q.id === id);
  if (!p) return;
  arrange(p.layout(), p.id);
  if (p.view) openMapView(p.view);
  // a layout with the profile in front has a line to show: the selected one, else the first
  const s = useStore.getState();
  const on = useLayout.getState().places.bottom;
  if (!on.open || on.on !== 'profile' || s.profileOf) return;
  const first = Object.keys(s.spans)[0];
  if (s.selected && lineRoute(s.selected, s.structures, s.spans)) s.set({ profileOf: s.selected });
  else if (first) s.set({ profileOf: { kind: 'span', id: first } });
}
export const restoreDefault = () => arrange(defaultArrangement(), 'general');

export const nameTaken = (name: string, but?: string) => allPresets(useOwn.getState().list).some((p) => p.id !== but && p.name.toLowerCase() === name.trim().toLowerCase());
export function saveNew(name: string): boolean {
  const id = `my-${Date.now().toString(36)}`;
  const ok = write((l) => [...l, { id, name: name.trim(), layout: now() }]);
  if (ok) useLayout.setState({ preset: id });
  return ok;
}
export const saveOver = (id: string) => write((l) => l.map((p) => (p.id === id ? { ...p, layout: now() } : p)));
export const rename = (id: string, name: string) => write((l) => l.map((p) => (p.id === id ? { ...p, name: name.trim() } : p)));
/** The panels stay where they are. */
export function remove(id: string): boolean {
  const ok = write((l) => l.filter((p) => p.id !== id));
  if (ok && useLayout.getState().preset === id) useLayout.setState({ preset: '' });
  return ok;
}
