import { create } from 'zustand';
import { useStore } from '../core/store';
import { STRINGING_TOOL_IDS } from './stringingTools';

// How the workspace is arranged: theme, ribbon tab, and which panels are open.
// Remembered in this browser; it is a view setting, not part of a project.

export type Theme = 'system' | 'light' | 'dark';
export type RibbonTab = 'project' | 'build' | 'stringing' | 'roads' | 'measure' | 'view' | 'export';
export type DockTab = 'schedule' | 'profile' | 'checks';

interface Layout {
  theme: Theme;
  tab: RibbonTab;
  left: boolean;
  right: boolean;
  dock: boolean;
  dockTab: DockTab;
  dockH: number;
  /** Side panel widths (px) once resized; null = the standard width. */
  leftW: number | null;
  rightW: number | null;
  settings: boolean;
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
    theme: 'system', tab: 'build', left: wide, right: wide, dock: wide && window.innerHeight >= 760,
    dockTab: 'schedule', dockH: 250, leftW: null, rightW: null, settings: false,
  };
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (['system', 'light', 'dark'].includes(d.theme)) base.theme = d.theme;
    if (Number.isFinite(d.dockH)) base.dockH = clampDock(d.dockH);
    for (const k of ['leftW', 'rightW'] as const) if (Number.isFinite(d[k])) base[k] = Math.round(Math.max(SIDE_MIN, Math.min(520, d[k])));
    if (['schedule', 'profile', 'checks'].includes(d.dockTab)) base.dockTab = d.dockTab;
    if (wide) for (const k of ['left', 'right', 'dock'] as const) if (typeof d[k] === 'boolean') base[k] = d[k];
  } catch {
    /* storage blocked: use the defaults */
  }
  // the profile needs a line to show, which is not remembered
  if (base.dockTab === 'profile') base.dockTab = 'schedule';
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
    const { theme, left, right, dock, dockTab, dockH, leftW, rightW } = s;
    localStorage.setItem(KEY, JSON.stringify(isNarrow() ? { ...JSON.parse(localStorage.getItem(KEY) ?? '{}'), theme } : { theme, left, right, dock, dockTab, dockH, leftW, rightW }));
  } catch {
    /* storage blocked: the layout just isn't remembered */
  }
});

// Crossing the narrow width (window resized, tablet turned) brings back that size's panels
window.matchMedia(`(max-width: ${NARROW - 1}px)`).addEventListener('change', () => {
  const { left, right, dock } = load();
  setLayout({ left, right, dock });
});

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
  if (s.profileOf && s.profileOf !== p.profileOf) setLayout({ dock: true, dockTab: 'profile' });
  // on a small screen the properties slide in when something is picked, and away after
  if (isNarrow() && s.selected !== p.selected) setLayout({ right: s.selected != null, ...(s.selected ? { left: false } : {}) });
});
