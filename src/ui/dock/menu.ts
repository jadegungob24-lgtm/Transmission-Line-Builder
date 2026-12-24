import { MenuItem, openMenu } from '../ContextMenu';
import type { IconName } from '../iconData';
import { hidePanel, movePanels, setLayout, toggleGroup, useLayout } from '../layout';
import { FLOAT_SIZE, groupOf, isDockTab, PANEL_NAME, PanelId, Rect, Side, SIDES, spotOf } from './model';
import { restoreDefault } from './presets';

// The menu of a panel: everything that can be done by dragging it, and the rest.

export const SIDE_ICON: Record<Side, IconName> = { left: 'dockLeft', right: 'dockRight', top: 'dockTop', bottom: 'splitView' };
export const SIDE_WORDS: Record<Side, string> = { left: 'on the left', right: 'on the right', top: 'at the top', bottom: 'at the bottom' };

/** The size a panel gets in a window of its own. */
export const floatSize = (id: PanelId) => (isDockTab(id) ? { w: 620, h: 360 } : { w: 290, h: 420 });

/** Give the keyboard back to a panel that has moved, folded or opened. */
export const focusPanel = (id: PanelId) => window.setTimeout(() => (document.querySelector<HTMLElement>(`[data-tab="${id}"][role=tab], [data-menu="${id}"]`))?.focus({ preventScroll: true }));

function floatSpot(id: PanelId): Rect {
  const s = useLayout.getState();
  const n = s.floats.length;
  return { x: FLOAT_SIZE.x + 210 + n * 28, y: FLOAT_SIZE.y + n * 28, ...floatSize(id) };
}

export function panelItems(id: PanelId): MenuItem[] {
  const s = useLayout.getState();
  const at = spotOf(s, id);
  const g = groupOf(s, id);
  if (!at || !g) return [];
  const i = g.tabs.indexOf(id);
  const to = typeof at === 'string' ? at : { float: at.id };
  const go = (run: () => void) => () => { run(); focusPanel(id); };
  return [
    ...SIDES.map((p): MenuItem => ({ icon: SIDE_ICON[p], label: `Move to the ${p}`, off: at === p ? 'It is there now' : undefined, run: go(() => movePanels([id], p)) })),
    { icon: 'floatPanel', label: 'Float over the drawing', off: typeof at !== 'string' && g.tabs.length === 1 ? 'It floats now' : undefined, run: go(() => movePanels([id], floatSpot(id))) },
    ...(g.tabs.length > 1 ? [
      null,
      { icon: 'chevronLeft' as const, label: 'Move the tab back', off: i === 0 ? 'It is the first' : undefined, run: go(() => movePanels([id], to, i - 1)) },
      { icon: 'chevron' as const, label: 'Move the tab forward', off: i === g.tabs.length - 1 ? 'It is the last' : undefined, run: go(() => movePanels([id], to, i + 2)) },
    ] : []),
    null,
    ...(isDockTab(id) ? [{ icon: 'maximize' as const, label: 'Maximize', run: () => setLayout({ full: id }) }] : []),
    { icon: 'minus', label: g.open ? 'Fold away' : 'Open', run: go(() => toggleGroup(to, !g.open)) },
    { icon: 'eyeOff', label: `Hide ${PANEL_NAME[id]}`, run: () => { hidePanel(id); window.setTimeout(() => document.getElementById('rtab-view')?.focus()); } },
    null,
    { icon: 'resetView', label: 'Restore the default workspace', run: restoreDefault },
  ];
}

export const openPanelMenu = (id: PanelId, at: { x: number; y: number }) => { const items = panelItems(id); if (items.length) openMenu(at, items); };
export const menuUnder = (id: PanelId, el: Element) => { const r = el.getBoundingClientRect(); openPanelMenu(id, { x: r.left, y: r.bottom + 2 }); };
