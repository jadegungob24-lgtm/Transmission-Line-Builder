import { create } from 'zustand';
import { useStore } from '../core/store';
import { STRINGING_TOOL_IDS } from './stringingTools';

// How the workspace is arranged: theme, ribbon tab, and which panels are open.
// It always opens the same way (both side panels shown, bottom panel closed). The theme
// and panel sizes are remembered in this browser; they are not part of a project.

export type Theme = 'system' | 'light' | 'dark';
export type RibbonTab = 'project' | 'build' | 'stringing' | 'roads' | 'measure' | 'view' | 'export';
export type DockTab = 'schedule' | 'quantities' | 'profile' | 'checks';
export type MapViewId = 'plan' | '3d';

interface Layout {
  theme: Theme;
  tab: RibbonTab;
  left: boolean;
  right: boolean;
  dock: boolean;
  dockTab: DockTab;
  /** Which map view tab is current; map/views.ts keeps it in step with the camera. */
  mapView: MapViewId;
  /** A panel filling the workspace as its own view tab; null = the map is showing. */
  full: DockTab | null;
  dockH: number;
  /** Side panel widths (px) once resized; null = the standard width. */
  leftW: number | null;
  rightW: number | null;
  settings: boolean;
  /** The list of keyboard shortcuts is open. */
  shortcuts: boolean;
  /** The clearance tables are open. */
  clearances: boolean;
  /** The row of tools under the title bar is showing. */
  tools: boolean;
}

const KEY = 'phgrid.layout.v1';
export const DOCK_MIN = 150;
const dockMax = () => Math.max(DOCK_MIN, window.innerHeight - 330);
export const clampDock = (h: number) => Math.round(Math.max(DOCK_MIN, Math.min(dockMax(), h)));

export const SIDE_MIN = 190;
const sideMax = () => Math.max(SIDE_MIN, Math.min(520, window.innerWidth * 0.36));
export const clampSide = (w: number) => Math.round(Math.max(SIDE_MIN, Math.min(sideMax(), w)));

/** Below this width the side panels lie over the map instead of beside it. */
export const NARROW = 1000;
export const isNarrow = () => window.innerWidth < NARROW;

function load(): Layout {
  const wide = !isNarrow();
  const base: Layout = {
    theme: 'dark', tab: 'build', left: wide, right: wide, dock: false,
    dockTab: 'schedule', mapView: 'plan', full: null, dockH: 250, leftW: null, rightW: null, settings: false, shortcuts: false, clearances: false, tools: true,
  };
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (['system', 'light', 'dark'].includes(d.theme)) base.theme = d.theme;
    if (d.tools === false) base.tools = false;
    if (Number.isFinite(d.dockH)) base.dockH = clampDock(d.dockH);
    for (const k of ['leftW', 'rightW'] as const) if (Number.isFinite(d[k])) base[k] = Math.round(Math.max(SIDE_MIN, Math.min(520, d[k])));
  } catch {
    /* storage blocked: use the defaults */
  }
  return base;
}

export const useLayout = create<Layout>()(() => load());
export const setLayout = (p: Partial<Layout>) => useLayout.setState(p);

const prefersDark = window.matchMedia('(prefers-color-scheme: dark)');
export const isDark = (t: Theme) => (t === 'system' ? prefersDark.matches : t === 'dark');
function applyTheme() {
  document.documentElement.dataset.theme = isDark(useLayout.getState().theme) ? 'dark' : 'light';
}
applyTheme();
prefersDark.addEventListener('change', applyTheme);

useLayout.subscribe((s, p) => {
  if (s.theme !== p.theme) applyTheme();
  try {
    const { theme, dockH, leftW, rightW, tools } = s;
    localStorage.setItem(KEY, JSON.stringify(isNarrow() ? { ...JSON.parse(localStorage.getItem(KEY) ?? '{}'), theme, tools } : { theme, dockH, leftW, rightW, tools }));
  } catch {
    /* storage blocked: the layout just isn't remembered */
  }
});

// Crossing the narrow width (window resized, tablet turned) brings back that size's panels
window.matchMedia(`(max-width: ${NARROW - 1}px)`).addEventListener('change', () => {
  const { left, right, dock } = load();
  setLayout({ left, right, dock });
});

/** Bring the map back when another view covers it. */
export const showMap = () => { if (useLayout.getState().full) setLayout({ full: null }); };
/** Open a panel: as a full view when one is already showing, else below the map. */
export const openPanel = (t: DockTab) => setLayout(useLayout.getState().full ? { full: t } : { dock: true, dockTab: t });

/** Open a dock tab (or close the dock when that tab is already showing). */
export function toggleDock(t: DockTab) {
  const s = useLayout.getState();
  setLayout(s.dock && s.dockTab === t ? { dock: false } : { dock: true, dockTab: t });
}

// Follow the work: the ribbon shows the active tool's tab, however it was started
// (button, keyboard, or the properties panel), and asking for a profile opens it.
useStore.subscribe((s, p) => {
  if (s.tool !== p.tool) {
    if (s.tool === 'build' || s.tool === 'move' || s.tool === 'bulldoze') setLayout({ tab: 'build' });
    else if (STRINGING_TOOL_IDS.includes(s.tool)) setLayout({ tab: 'stringing' });
    else if (s.tool === 'road') setLayout({ tab: 'roads' });
    else if (s.tool === 'ruler' || s.tool === 'draw') setLayout({ tab: 'measure' });
  }
  // tools that work on the map bring the map back
  if (s.tool !== 'select' && (s.tool !== p.tool || (s.buildDefId && s.buildDefId !== p.buildDefId))) showMap();
  if (s.profileOf && s.profileOf !== p.profileOf) openPanel('profile');
  // on a small screen the properties slide in when something is picked on the map, and away after;
  // picked in the Project Explorer, that list stays open
  const on = s.selected ?? s.roadSel ?? s.pick;
  if (isNarrow() && on !== (p.selected ?? p.roadSel ?? p.pick) && s.tool !== 'road' && !useLayout.getState().left) setLayout({ right: on != null });
});
