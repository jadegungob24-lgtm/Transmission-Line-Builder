// Where the panels are. Each place around the drawing (left, right, top, bottom), and each floating
// window, holds a group of panels as tabs. A panel is in one group, or hidden with the place it goes
// back to. Plain functions that return a new arrangement; the store in ui/layout.ts holds the current one.

export type DockTab = 'schedule' | 'quantities' | 'profile' | 'checks';
export type PanelId = 'explorer' | 'properties' | DockTab;
export type Side = 'left' | 'right' | 'top' | 'bottom';

export const PANEL_IDS: PanelId[] = ['explorer', 'properties', 'schedule', 'quantities', 'profile', 'checks'];
export const PANEL_NAME: Record<PanelId, string> = {
  explorer: 'Project Explorer', properties: 'Properties', schedule: 'Tower schedule', quantities: 'Quantities', profile: 'Plan and profile', checks: 'Checks',
};
export const SIDES: Side[] = ['left', 'right', 'top', 'bottom'];
/** Where a panel is in the default arrangement. */
export const HOME: Record<PanelId, Side> = { explorer: 'left', properties: 'right', schedule: 'bottom', quantities: 'bottom', profile: 'bottom', checks: 'bottom' };
/** The panels that can fill the workspace as a view. */
export const isDockTab = (id: PanelId): id is DockTab => HOME[id] === 'bottom';

export interface Group {
  tabs: PanelId[];
  /** The tab in front. */
  on: PanelId | null;
  /** False: only its bar or tabs show. */
  open: boolean;
}
export interface Rect { x: number; y: number; w: number; h: number }
/** A floating window, placed from the top left of the work area. The highest `z` is in front. */
export interface Float extends Group, Rect { id: string; z: number }

export interface Tree {
  places: Record<Side, Group>;
  floats: Float[];
  /** Hidden panels, and where each goes back to. */
  hidden: Partial<Record<PanelId, Side | Rect>>;
}
/** Where a panel is put: a place, a floating window that is there (its id), or a new window. */
export type Spot = Side | { float: string } | Rect;

export const FLOAT_MIN = { w: 240, h: 150 };
export const FLOAT_SIZE: Rect = { x: 90, y: 60, w: 460, h: 340 };

const group = (tabs: PanelId[], open: boolean): Group => ({ tabs, on: tabs[0] ?? null, open });
export const defaultTree = (): Tree => ({
  places: {
    left: group(['explorer'], true), right: group(['properties'], true), top: group([], true),
    bottom: group(['schedule', 'quantities', 'profile', 'checks'], false),
  },
  floats: [], hidden: {},
});

export const isSide = (v: unknown): v is Side => SIDES.includes(v as Side);
export const spotOf = (t: Tree, id: PanelId): Side | Float | null => SIDES.find((s) => t.places[s].tabs.includes(id)) ?? t.floats.find((f) => f.tabs.includes(id)) ?? null;
export const groupOf = (t: Tree, id: PanelId): Group | null => { const s = spotOf(t, id); return typeof s === 'string' ? t.places[s] : s; };
/** Open, and the tab in front of its group. */
export const isShown = (t: Tree, id: PanelId) => { const g = groupOf(t, id); return !!g?.open && g.on === id; };

const without = <G extends Group>(g: G, id: PanelId): G => {
  const i = g.tabs.indexOf(id);
  if (i < 0) return g;
  const tabs = g.tabs.filter((x) => x !== id);
  return { ...g, tabs, on: g.on === id ? tabs[Math.min(i, tabs.length - 1)] ?? null : g.on };
};
function take(t: Tree, id: PanelId): Tree {
  const places = { ...t.places };
  for (const s of SIDES) places[s] = without(places[s], id);
  const hidden = { ...t.hidden };
  delete hidden[id];
  return { places, floats: t.floats.map((f) => without(f, id)).filter((f) => f.tabs.length), hidden };
}

const change = (t: Tree, id: PanelId, p: Partial<Group>): Tree => {
  const at = spotOf(t, id);
  if (!at) return t;
  if (typeof at === 'string') return { ...t, places: { ...t.places, [at]: { ...t.places[at], ...p } } };
  return setFloat(t, at.id, p);
};
export const setFloat = (t: Tree, id: string, p: Partial<Float>): Tree => ({ ...t, floats: t.floats.map((f) => (f.id === id ? { ...f, ...p } : f)) });
/** Bring a floating window before the others. */
export const raise = (t: Tree, id: string): Tree => {
  const top = Math.max(0, ...t.floats.map((f) => f.z));
  const f = t.floats.find((q) => q.id === id);
  if (!f || (f.z === top && t.floats.filter((q) => q.z === top).length === 1)) return t;
  return setFloat(t, id, { z: top + 1 });
};

/** Put panels in a group, before the tab at `index` (counted before the move), and show them. */
export function move(t: Tree, ids: PanelId[], to: Spot, index?: number): Tree {
  if (!ids.length) return t;
  const same = !isSide(to) && 'float' in to ? t.floats.find((f) => f.id === to.float) : null;
  if (!isSide(to) && 'float' in to && !same) return t;
  const target = isSide(to) ? t.places[to] : same;
  const front = ids.find((id) => groupOf(t, id)?.on === id) ?? ids[0];
  // the tab they go before, and after the move still there
  const before = target && index != null ? target.tabs.slice(index).find((id) => !ids.includes(id)) : undefined;
  let next = t;
  for (const id of ids) next = take(next, id);
  const tabs = (target?.tabs ?? []).filter((id) => !ids.includes(id));
  const i = before ? tabs.indexOf(before) : tabs.length;
  tabs.splice(i, 0, ...ids);
  const g: Group = { tabs, on: front, open: true };
  if (isSide(to)) return { ...next, places: { ...next.places, [to]: g } };
  const z = Math.max(0, ...next.floats.map((f) => f.z)) + 1;
  if (same) return { ...next, floats: [...next.floats.filter((f) => f.id !== same.id), { ...same, ...g, z }] };
  const r = to as Rect;
  let n = 1;
  while (next.floats.some((f) => f.id === `f${n}`)) n++;
  return { ...next, floats: [...next.floats, { ...g, id: `f${n}`, x: r.x, y: r.y, w: r.w, h: r.h, z }] };
}

/** Bring a panel into sight wherever it is; a hidden one goes back to where it was. */
export function show(t: Tree, id: PanelId): Tree {
  if (!spotOf(t, id)) return move(t, [id], t.hidden[id] ?? HOME[id]);
  const next = change(t, id, { open: true, on: id });
  const at = spotOf(next, id);
  return at && typeof at !== 'string' ? raise(next, at.id) : next;
}
/** Fold the group a panel is showing in. */
export const fold = (t: Tree, id: PanelId): Tree => (isShown(t, id) ? change(t, id, { open: false }) : t);
export const setOpen = (t: Tree, side: Side, open: boolean): Tree => ({ ...t, places: { ...t.places, [side]: { ...t.places[side], open } } });

/** Take a panel off the screen. */
export function hide(t: Tree, id: PanelId): Tree {
  const at = spotOf(t, id);
  if (!at) return t;
  const next = take(t, id);
  return { ...next, hidden: { ...next.hidden, [id]: typeof at === 'string' ? at : { x: at.x, y: at.y, w: at.w, h: at.h } } };
}

// ------------------------------------------------------------------ what was stored

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const num = (v: unknown, or: number, min: number, max = 10000) => (Number.isFinite(v) ? Math.round(Math.max(min, Math.min(max, v as number))) : or);
const rect = (v: unknown): Rect => { const r = obj(v); return { x: num(r.x, FLOAT_SIZE.x, 0), y: num(r.y, FLOAT_SIZE.y, 0), w: num(r.w, FLOAT_SIZE.w, FLOAT_MIN.w), h: num(r.h, FLOAT_SIZE.h, FLOAT_MIN.h) }; };

/** Make a sound arrangement of whatever was stored: every known panel once, unknown ones left out. */
export function tidy(raw: unknown): Tree {
  const d = obj(raw);
  if (!d.places) return defaultTree();
  const used = new Set<PanelId>();
  const read = (v: unknown, open: boolean): Group => {
    const g = obj(v);
    const tabs = (Array.isArray(g.tabs) ? g.tabs : []).filter((id): id is PanelId => PANEL_IDS.includes(id) && !used.has(id) && !!used.add(id));
    return { tabs, on: tabs.includes(g.on as PanelId) ? g.on as PanelId : tabs[0] ?? null, open: typeof g.open === 'boolean' ? g.open : open };
  };
  const p = obj(d.places);
  const t: Tree = { places: { left: read(p.left, true), right: read(p.right, true), top: read(p.top, true), bottom: read(p.bottom, false) }, floats: [], hidden: {} };
  for (const v of Array.isArray(d.floats) ? d.floats : []) {
    const g = read(v, true);
    if (g.tabs.length) t.floats.push({ ...g, ...rect(v), id: `f${t.floats.length + 1}`, z: num(obj(v).z, 1, 0, 1e6) });
  }
  const hidden = obj(d.hidden);
  for (const id of PANEL_IDS) {
    if (used.has(id)) continue;
    const h = hidden[id];
    if (h != null) { t.hidden[id] = isSide(h) ? h : typeof h === 'object' ? rect(h) : HOME[id]; continue; }
    // lost, or newer than what was stored: back in its usual place, behind what is there
    const g = t.places[HOME[id]];
    g.tabs.push(id);
    g.on ??= id;
  }
  return t;
}
