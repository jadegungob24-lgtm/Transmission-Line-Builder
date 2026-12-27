import { create } from 'zustand';
import { useStore } from '../core/store';
import {
  defaultTree, DockTab, Float, FLOAT_MIN, fold, groupOf, hide, isDockTab, isShown, isSide, move, PanelId, raise, setFloat, setOpen, show, Side, SIDES, Spot, spotOf, tidy, Tree,
} from './dock/model';
import { STRINGING_TOOL_IDS } from './stringingTools';

// How the workspace is arranged: theme, ribbon tab, and which panels are open.
// The theme, the panel sizes and where the panels are (dock/model.ts) are remembered in this browser;
// they are not part of a project. Until the panels are moved the app opens with both side panels
// shown and the bottom panel closed.

export type Theme = 'system' | 'light' | 'dark';
export type RibbonTab = 'project' | 'build' | 'design' | 'view';
export type { DockTab, PanelId, Side };
export type MapViewId = 'plan' | '3d';
export type ProjectDialog = 'criteria' | 'record' | 'wires' | 'templates' | 'backup' | 'reports' | 'steps' | 'corridor' | 'areas' | 'drawingImport' | 'revisions';

/** The panels and their sizes: what a workspace preset keeps. */
export interface Arrangement extends Tree {
  /** Widths of the panels at the left and right (px) once resized; null = the standard width. */
  leftW: number | null;
  rightW: number | null;
  /** Heights of the panels at the bottom and top (px). */
  dockH: number;
  topH: number;
}
export interface Layout extends Arrangement {
  theme: Theme;
  tab: RibbonTab;
  /** The Project Explorer is showing, wherever it is. */
  left: boolean;
  /** The Properties are showing, wherever they are. */
  right: boolean;
  /** The bottom panel is open, and its tab in front. */
  dock: boolean;
  dockTab: DockTab;
  /** Too small for docking: the side panels lie over the map, and `places` waits for a larger window. */
  narrow: boolean;
  /** Only the drawing (the map, or the full view) shows; the panels wait. */
  max: boolean;
  /** The workspace preset last chosen (dock/presets.ts). */
  preset: string;
  /** Which map view tab is current; map/views.ts keeps it in step with the camera. */
  mapView: MapViewId;
  /** A panel filling the workspace as its own view tab; null = the map is showing. */
  full: DockTab | null;
  settings: boolean;
  /** The list of keyboard shortcuts is open. */
  shortcuts: boolean;
  /** The clearance tables are open. */
  clearances: boolean;
  /** The project window that is open (ui/ProjectDialogs.tsx). */
  dialog: ProjectDialog | null;
  /** The row of tools under the title bar is showing. */
  tools: boolean;
}

const KEY = 'phgrid.layout.v1';
/** Where the panels are. Written once they are moved, opened or closed. */
const PLACES_KEY = 'phgrid.workspace.v1';
export const DOCK_MIN = 150;
export const DOCK_H = 250;
const dockMax = () => Math.max(DOCK_MIN, window.innerHeight - 330);
export const clampDock = (h: number) => Math.round(Math.max(DOCK_MIN, Math.min(dockMax(), h)));

export const SIDE_MIN = 190;
const SIDE_MAX = 720;
/** The standard widths, as in workspace.css. */
export const SIDE_W = { left: 250, right: 190 };
/** A table or drawing in a side panel gets at least this much. */
export const SIDE_WIDE = 420;
const sideMax = () => Math.max(SIDE_MIN, Math.min(SIDE_MAX, window.innerWidth * 0.36));
export const clampSide = (w: number) => Math.round(Math.max(SIDE_MIN, Math.min(sideMax(), w)));

/** Below this width the side panels lie over the map instead of beside it. */
export const NARROW = 1000;
export const isNarrow = () => window.innerWidth < NARROW;

/** The switches the rest of the app uses, read off the arrangement. */
const flagsOf = (t: Tree) => {
  const b = t.places.bottom;
  return { left: isShown(t, 'explorer'), right: isShown(t, 'properties'), dock: b.open && b.tabs.length > 0, ...(b.on && isDockTab(b.on) ? { dockTab: b.on } : {}) };
};

export const defaultArrangement = (): Arrangement => ({ ...defaultTree(), leftW: null, rightW: null, dockH: DOCK_H, topH: DOCK_H });

function load(): Layout {
  const narrow = isNarrow();
  const base: Layout = {
    ...defaultArrangement(), theme: 'dark', tab: 'build', left: false, right: false, dock: false, narrow, max: false, preset: 'general',
    dockTab: 'schedule', mapView: 'plan', full: null, settings: false, shortcuts: false, clearances: false, dialog: null, tools: true,
  };
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (['system', 'light', 'dark'].includes(d.theme)) base.theme = d.theme;
    if (d.tools === false) base.tools = false;
    if (Number.isFinite(d.dockH)) base.dockH = clampDock(d.dockH);
    for (const k of ['leftW', 'rightW'] as const) if (Number.isFinite(d[k])) base[k] = Math.round(Math.max(SIDE_MIN, Math.min(SIDE_MAX, d[k])));
  } catch {
    /* storage blocked: use the defaults */
  }
  try {
    const d = JSON.parse(localStorage.getItem(PLACES_KEY) ?? 'null');
    if (d && typeof d === 'object') {
      Object.assign(base, tidy(d));
      if (Number.isFinite(d.topH)) base.topH = clampDock(d.topH);
      if (typeof d.preset === 'string') base.preset = d.preset;
    }
  } catch {
    /* damaged: the default places */
  }
  if (!narrow) Object.assign(base, flagsOf(base));
  return base;
}

export const useLayout = create<Layout>()(() => load());
/** Change the layout. The switches left, right, dock and dockTab show or fold the panel wherever it is docked. */
export function setLayout(p: Partial<Layout>) {
  const s = useLayout.getState();
  const { left, right, dock, dockTab, ...rest } = p;
  if (s.narrow || (left ?? right ?? dock ?? dockTab) === undefined) return useLayout.setState(p);
  let t: Tree = s;
  if (left != null) t = left ? show(t, 'explorer') : fold(t, 'explorer');
  if (right != null) t = right ? show(t, 'properties') : fold(t, 'properties');
  if (dockTab && dock !== false) t = show(t, dockTab);
  else if (dock != null) t = setOpen(t, 'bottom', dock);
  setTree(t, { ...(left || right || dock ? { max: false } : {}), ...rest });
}
/** A side panel made wider for a table or drawing goes back when that has left. */
const unwiden = (s: Layout, t: Tree): Partial<Layout> => Object.fromEntries((['left', 'right'] as const).flatMap((p) => {
  const key = p === 'left' ? 'leftW' : 'rightW';
  return s.places[p].tabs.some(isDockTab) && !t.places[p].tabs.some(isDockTab) && s[key] === clampSide(SIDE_WIDE) ? [[key, null]] : [];
}));
const setTree = (t: Tree, more: Partial<Layout> = {}) => useLayout.setState({ places: t.places, floats: t.floats, hidden: t.hidden, ...flagsOf(t), ...more });

// ------------------------------------------------------------------ moving panels

/** What is drawn: the arrangement, or on a small window the standard places with its own switches. */
export function drawnTree(s: Layout): Tree {
  if (!s.narrow) return s;
  const t = defaultTree();
  t.places.left.open = s.left;
  t.places.right.open = s.right;
  t.places.bottom = { ...t.places.bottom, on: s.dockTab, open: s.dock };
  return t;
}

/** Put panels somewhere and show them there. */
export function movePanels(ids: PanelId[], to: Spot, index?: number) {
  const s = useLayout.getState();
  if (s.narrow) return;
  const more: Partial<Layout> = { max: false };
  if (to === 'left' || to === 'right') {
    const key = to === 'left' ? 'leftW' : 'rightW';
    const least = ids.some(isDockTab) ? SIDE_WIDE : ids.includes('explorer') ? SIDE_W.left : 0;
    if ((s[key] ?? SIDE_W[to]) < least) more[key] = clampSide(least);
  }
  if (to === 'top' || to === 'bottom') {
    const key = to === 'top' ? 'topH' : 'dockH';
    more[key] = clampDock(s[key]);
  }
  // the full view lies over the top and bottom panels
  if (s.full && (to === 'top' || to === 'bottom' || ids.includes(s.full))) more.full = null;
  const t = move(s, ids, to, index);
  setTree(t, { ...unwiden(s, t), ...more });
}
export const showPanel = (id: PanelId) => {
  const s = useLayout.getState();
  if (s.narrow) return id === 'explorer' ? setLayout({ left: true, right: false }) : id === 'properties' ? setLayout({ right: true, left: false }) : openPanel(id);
  const at = spotOf(s, id);
  const covered = at == null || at === 'top' || at === 'bottom' || s.full === id;
  setTree(show(s, id), { max: false, ...(covered ? { full: null } : {}) });
};
export const hidePanel = (id: PanelId) => {
  const s = useLayout.getState();
  if (s.narrow) return;
  const t = hide(s, id);
  setTree(t, { ...unwiden(s, t), ...(s.full === id ? { full: null } : {}) });
};
/** Fold or open the group a panel is in, keeping its tab in front. */
export const toggleGroup = (at: Side | { float: string }, open: boolean) => {
  const s = useLayout.getState();
  if (s.narrow) return useLayout.setState(at === 'left' ? { left: open } : at === 'right' ? { right: open } : { dock: open });
  setTree(isSide(at) ? setOpen(s, at, open) : setFloat(s, at.float, { open }), {});
};
export const placeFloat = (id: string, p: Partial<Pick<Float, 'x' | 'y' | 'w' | 'h'>>) => {
  const r = { ...p };
  for (const k of ['x', 'y'] as const) if (r[k] != null) r[k] = Math.round(Math.max(0, r[k]!));
  for (const k of ['w', 'h'] as const) if (r[k] != null) r[k] = Math.round(Math.max(FLOAT_MIN[k], r[k]!));
  useLayout.setState({ floats: setFloat(useLayout.getState(), id, r).floats });
};
export const raiseFloat = (id: string) => {
  const s = useLayout.getState();
  const t = raise(s, id);
  if (t !== s) useLayout.setState({ floats: t.floats });
};
/** Put every panel where an arrangement has it. The map keeps its place. */
export const arrange = (a: Arrangement, preset: string) => {
  const { leftW, rightW, dockH, topH } = a;
  setTree(tidy(a), { leftW, rightW, dockH: clampDock(dockH), topH: clampDock(topH), full: null, max: false, preset });
};

const prefersDark = window.matchMedia('(prefers-color-scheme: dark)');
export const isDark = (t: Theme) => (t === 'system' ? prefersDark.matches : t === 'dark');
function applyTheme() {
  document.documentElement.dataset.theme = isDark(useLayout.getState().theme) ? 'dark' : 'light';
}
applyTheme();
prefersDark.addEventListener('change', applyTheme);

useLayout.subscribe((s, p) => {
  if (s.theme !== p.theme) applyTheme();
  if (s.places !== p.places || s.floats !== p.floats || s.hidden !== p.hidden || s.topH !== p.topH || s.preset !== p.preset) {
    try {
      const { places, floats, hidden, topH, preset } = s;
      localStorage.setItem(PLACES_KEY, JSON.stringify({ places, floats, hidden, topH, preset }));
    } catch {
      /* storage blocked: the places just aren't remembered */
    }
  }
  try {
    const { theme, dockH, leftW, rightW, tools } = s;
    localStorage.setItem(KEY, JSON.stringify(isNarrow() ? { ...JSON.parse(localStorage.getItem(KEY) ?? '{}'), theme, tools } : { theme, dockH, leftW, rightW, tools }));
  } catch {
    /* storage blocked: the layout just isn't remembered */
  }
});

// Crossing the narrow width (window resized, tablet turned) brings back that size's panels
window.matchMedia(`(max-width: ${NARROW - 1}px)`).addEventListener('change', () => {
  const narrow = isNarrow();
  useLayout.setState({ narrow, max: false, ...(narrow ? { left: false, right: false, dock: false } : flagsOf(useLayout.getState())) });
});

/** Bring the map back when another view covers it. */
export const showMap = () => { if (useLayout.getState().full) setLayout({ full: null }); };
/** Open a panel: as a full view when one is already showing, else where it is docked. One in sight beside a full view stays there. */
export const openPanel = (t: DockTab) => {
  const s = useLayout.getState();
  if (!s.full) return setLayout({ dock: true, dockTab: t });
  const at = s.narrow || s.max || !isShown(s, t) ? null : spotOf(s, t);
  if (!at || at === 'top' || at === 'bottom') setLayout({ full: t });
};

/** The map with the last panel below it, or the map alone again. From a full view that panel goes below. */
export function splitView() {
  const s = useLayout.getState();
  if (!s.full && s.dock && !s.max) return setLayout({ dock: false });
  setLayout({ full: null, dock: true, dockTab: s.full ?? s.dockTab, max: false });
}

/** Open a dock tab (or close the dock when that tab is already showing). */
export function toggleDock(t: DockTab) {
  const s = useLayout.getState();
  if (s.narrow) return setLayout(s.dock && s.dockTab === t ? { dock: false } : { dock: true, dockTab: t });
  setTree(isShown(s, t) ? fold(s, t) : show(s, t), { max: false });
}

// Follow the work: the ribbon shows the active tool's tab, however it was started
// (button, keyboard, or the properties panel), and asking for a profile opens it.
useStore.subscribe((s, p) => {
  if (s.tool !== p.tool) {
    // the ruler and the drawing tools are on the map itself
    if (['build', 'move', 'bulldoze', 'road', ...STRINGING_TOOL_IDS].includes(s.tool)) setLayout({ tab: 'build' });
  }
  // tools that work on the map bring the map back
  if (s.tool !== 'select' && (s.tool !== p.tool || (s.buildDefId && s.buildDefId !== p.buildDefId))) showMap();
  if (s.profileOf && s.profileOf !== p.profileOf) openPanel('profile');
  // on a small screen the properties slide in when something is picked on the map, and away after;
  // picked in the Project Explorer, that list stays open
  const on = s.selected ?? s.roadSel ?? s.pick;
  if (isNarrow() && on !== (p.selected ?? p.roadSel ?? p.pick) && s.tool !== 'road' && !useLayout.getState().left
    // while structures are placed on the profile it would cover the drawing
    && !(on && document.querySelector('.pp-svg.spotting'))) setLayout({ right: on != null });
});
