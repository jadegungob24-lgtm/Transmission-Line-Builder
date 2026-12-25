import { setActiveDesign } from '../core/lineDesign';
import { useStore } from '../core/store';
import type { Columns, Source, Start } from '../core/templates';
import { COLS } from './schedule/columns';
import { clampW, setView, useView } from './schedule/view';

// Reading and replacing a project's values as a whole, for the templates and the project information.

/** Put new values in the project, as one step to undo. */
export function putProject(p: Start) {
  if (!Object.keys(p).length) return;
  const s = useStore.getState();
  if (p.design) setActiveDesign(p.design);
  // a new structures object, so every drawing of the wires is worked out again (as setDesign does)
  s.set(p.design ? { ...p, structures: { ...s.structures } } : p);
}

export function columnsNow(): Columns {
  const v = useView.getState();
  return { order: v.order, shown: v.order.filter((id) => v.shown[id]), width: v.width };
}
export function templateSource(): Source {
  const { design, sheet, crs } = useStore.getState();
  return { design, sheet, crs, columns: columnsNow() };
}

/** Lay the tower schedule out as in a template. Columns this version does not have are left out. */
export function putColumns(c: Columns) {
  const ids = COLS.map((q) => q.id);
  const order = c.order.filter((id) => id !== 'name' && ids.includes(id));
  // columns the template does not know take their usual place, hidden
  ids.forEach((id, i) => { if (id !== 'name' && !order.includes(id)) order.splice(Math.min(i, order.length), 0, id); });
  setView({
    order: ['name', ...order], shown: Object.fromEntries(['name', ...c.shown.filter((id) => ids.includes(id))].map((id) => [id, true as const])),
    width: Object.fromEntries(Object.entries(c.width).filter(([id]) => ids.includes(id)).map(([id, w]) => [id, clampW(w)])),
  });
}
