import { autoTag, structureTag, useStore } from '../../core/store';
import { enProblem, placeEN, projectSt } from '../../core/crs';
import type { LL } from '../../core/geo';
import type { Structure } from '../../core/types';
import { runtime } from '../../map/runtime';
import { surveyAt } from '../../core/structureEdits';
import { applyNow } from '../StructureListDialog';
import { COL_BY_ID } from './columns';

// Taking typed, pasted or imported cells into the project. Every value goes through the rules of
// its column; the good ones are saved together as one step to undo, the others are reported.

export interface Edit { id: string; col: string; text: string }
export interface Refused { id: string; col: string; why: string }
export interface Plan { patches: Record<string, Partial<Structure>>; refused: Refused[]; changed: number }

/** 499,854.823 as it is copied from a spreadsheet. Not 0,500: that is a decimal comma. */
export const plainNumber = (s: string) => (/^\s*-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?\s*$/.test(s) ? s.replace(/,/g, '') : s);

/** Work out what the edits change. Nothing is saved. */
export async function planEdits(edits: Edit[]): Promise<Plan> {
  const { structures, crs } = useStore.getState();
  const refused: Refused[] = [];
  const patches: Record<string, Partial<Structure>> = {};
  const moves: Record<string, { e?: number; n?: number; cols: string[] }> = {};
  /** Ground elevations typed in this go, also where they stay the same. */
  const levels: Record<string, number> = {};
  let done: Edit[] = [];
  // the type first: what an insulator may be depends on it
  const isType = (q: Edit) => Number(q.col === 'type');
  for (const q of [...edits].sort((a, b) => isType(b) - isType(a))) {
    const st = structures[q.id];
    const col = COL_BY_ID[q.col];
    if (!st || !col?.edit) continue;
    // later cells of the same structure build on the earlier ones
    const now = { ...st, ...patches[q.id] };
    const r = col.edit.read(now, col.num ? plainNumber(q.text) : q.text);
    if ('error' in r) refused.push({ id: q.id, col: q.col, why: r.error });
    else if ('move' in r) { const m = (moves[q.id] ??= { cols: [] }); Object.assign(m, r.move); m.cols.push(q.col); }
    else {
      const new_ = Object.entries(r.patch).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(now[k as keyof Structure]));
      if (q.col === 'elev') { const z = ('survey' in r.patch ? r.patch : now).survey?.z; if (z != null && q.text.trim()) levels[q.id] = z; else delete levels[q.id]; }
      if (new_.length) { patches[q.id] = { ...patches[q.id], ...Object.fromEntries(new_) }; done.push(q); }
    }
  }
  refuseNames(patches, structures, refused, done);

  /** A move that was not accepted: the elevation typed with it is not for the old place. */
  const stays = (id: string) => {
    if (!patches[id]?.survey) return;
    const { survey: _s, elev: _e, ...rest } = patches[id];
    if (Object.keys(rest).length) patches[id] = rest; else delete patches[id];
    done = done.filter((q) => q.id !== id || q.col !== 'elev');
    refused.push({ id, col: 'elev', why: 'It is for the new place, which was not accepted' });
  };
  const to: Record<string, LL> = {};
  for (const [id, m] of Object.entries(moves)) {
    const at = projectSt(structures[id], crs);
    const e = m.e ?? at.easting;
    const n = m.n ?? at.northing;
    // the same to the millimetre shown is no move
    if (Math.abs(e - at.easting) < 0.0006 && Math.abs(n - at.northing) < 0.0006) continue;
    const bad = enProblem(e, n);
    if (bad) { m.cols.forEach((col) => refused.push({ id, col, why: bad })); stays(id); }
    else to[id] = placeEN(at.crs.id, e, n);
  }
  if (Object.keys(to).length) {
    if (!runtime.ctrl) for (const id of Object.keys(to)) { moves[id].cols.forEach((col) => refused.push({ id, col, why: 'The map is not ready yet' })); stays(id); }
    else {
      const r = await runtime.ctrl.checkMoves(to);
      for (const [id, why] of Object.entries(r.problems)) { moves[id].cols.forEach((col) => refused.push({ id, col, why })); stays(id); }
      for (const [id, p] of Object.entries(r.patches)) {
        // a surveyed elevation typed in the same go is for the new place
        patches[id] = { ...patches[id], ...p, ...(levels[id] != null ? surveyAt({ ...structures[id], ...p }, levels[id]) : {}) };
        moves[id].cols.forEach((col) => done.push({ id, col, text: '' }));
      }
    }
  }
  return { patches, refused, changed: done.length };
}

/** Names have to stay different, also among the ones changed together. */
function refuseNames(patches: Plan['patches'], structures: Record<string, Structure>, refused: Refused[], done: Edit[]) {
  const named = Object.keys(patches).filter((id) => 'name' in patches[id]);
  if (!named.length) return;
  const tag = (id: string) => structureTag({ ...structures[id], ...patches[id] }).toLowerCase();
  const by = new Map<string, Set<string>>();
  const put = (id: string) => { const l = by.get(tag(id)); if (l) l.add(id); else by.set(tag(id), new Set([id])); };
  Object.keys(structures).forEach(put);
  const at = new Map(named.map((id, i) => [id, i]));
  for (let i = 0; i < named.length; i++) {
    const id = named[i];
    if (!patches[id] || !('name' in patches[id])) continue;
    const same = by.get(tag(id))!;
    if (same.size < 2) continue;
    const other = structures[[...same].find((q) => q !== id)!];
    refused.push({ id, col: 'name', why: `"${patches[id].name ?? autoTag(structures[id])}" is already used by ${autoTag(other)}` });
    same.delete(id);
    const { name: _n, ...rest } = patches[id];
    if (Object.keys(rest).length) patches[id] = rest; else delete patches[id];
    const k = done.findIndex((q) => q.id === id && q.col === 'name');
    if (k >= 0) done.splice(k, 1);
    // it keeps its old name, which one before it may have been given: look at that one again
    put(id);
    for (const q of by.get(tag(id))!) i = Math.min(i, (at.get(q) ?? named.length) - 1);
  }
}

export function savePlan(p: Plan) {
  if (Object.keys(p.patches).length) applyNow(p.patches);
}
