import { create } from 'zustand';
import { COL_BY_ID, COLS, SETS } from './columns';

// How the schedule is laid out: which columns, in what order and how wide. Kept in this browser,
// apart from the projects.

const KEY = 'phgrid.schedule.v1';
export const MIN_W = 44;
export const MAX_W = 600;

interface View {
  /** Every column, in order; the hidden ones keep their place. */
  order: string[];
  shown: Record<string, true>;
  width: Record<string, number>;
  /** The row of filter boxes is showing. */
  filters: boolean;
}

const standard = (): View => ({ order: COLS.map((c) => c.id), shown: Object.fromEntries(SETS[0].cols.map((id) => [id, true as const])), width: {}, filters: false });

function load(): View {
  const base = standard();
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!d) return base;
    const known = (l: unknown): string[] => (Array.isArray(l) ? [...new Set(l.filter((id): id is string => typeof id === 'string' && id in COL_BY_ID))] : []);
    const order = known(d.order);
    const shown = known(d.shown);
    // columns added in a later version take their usual place, hidden until chosen
    base.order.forEach((id, i) => { if (!order.includes(id)) order.splice(Math.min(i, order.length), 0, id); });
    const width = Object.fromEntries(Object.entries(d.width ?? {}).filter(([id, w]) => id in COL_BY_ID && Number.isFinite(w)).map(([id, w]) => [id, clampW(w as number)]));
    return { order: first(order), shown: Object.fromEntries((shown.length ? ['name', ...shown] : Object.keys(base.shown)).map((id) => [id, true as const])), width, filters: d.filters === true };
  } catch {
    return base;
  }
}
/** The number stays at the front, where it is frozen. */
const first = (order: string[]) => ['name', ...order.filter((id) => id !== 'name')];
export const clampW = (w: number) => Math.round(Math.max(MIN_W, Math.min(MAX_W, w)));

export const useView = create<View>()(() => load());
useView.subscribe((v) => {
  try { localStorage.setItem(KEY, JSON.stringify({ order: v.order, shown: Object.keys(v.shown), width: v.width, filters: v.filters })); } catch { /* storage blocked: just not remembered */ }
});

export const setView = (p: Partial<View>) => useView.setState(p);
export function showCol(id: string, on: boolean) {
  if (id === 'name') return;
  const { [id]: _was, ...rest } = useView.getState().shown;
  setView({ shown: on ? { ...rest, [id]: true } : rest });
}
/** Put a column before another one (`null` = at the end). */
export function moveCol(id: string, before: string | null) {
  if (id === 'name' || id === before) return;
  const order = useView.getState().order.filter((q) => q !== id);
  const at = before == null ? order.length : Math.max(1, order.indexOf(before));
  order.splice(at, 0, id);
  setView({ order: first(order) });
}
/** One place to the left or right among the columns that show. */
export function stepCol(id: string, d: -1 | 1) {
  const { order, shown } = useView.getState();
  const list = order.filter((q) => shown[q]);
  const i = list.indexOf(id);
  if (i < 0 || i + d < 1 || i + d >= list.length) return;
  moveCol(id, d < 0 ? list[i - 1] : list[i + 2] ?? null);
}
export function applySet(cols: string[]) {
  setView({ order: first([...cols, ...COLS.map((c) => c.id).filter((id) => !cols.includes(id))]), shown: Object.fromEntries(['name', ...cols].map((id) => [id, true as const])) });
}
export const resetView = () => setView({ ...standard(), filters: useView.getState().filters });
