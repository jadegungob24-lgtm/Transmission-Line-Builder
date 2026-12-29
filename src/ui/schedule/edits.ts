import { autoTag, structureTag, useStore } from '../../core/store';
import { enProblem, placeEN, projectSt } from '../../core/crs';
import type { LL } from '../../core/geo';
import type { ListDetails, Structure } from '../../core/types';
import { canExtend, modelOf } from '../../catalog/structures';
import { Extension, extensionOfTexts, riseOf } from '../../core/extensions';
import { runtime } from '../../map/runtime';
import { extensionPatch, readExtensionText, surveyAt, unusedExtension } from '../../core/structureEdits';
import { applyNow } from '../applyNow';
import { COL_BY_ID } from './columns';

// Taking typed, pasted or imported cells into the project. Every value goes through the rules of
// its column; the good ones are saved together as one step to undo, the others are reported.

export interface Edit { id: string; col: string; text: string }
export interface Refused { id: string; col: string; why: string }
export interface Plan { patches: Record<string, Partial<Structure>>; refused: Refused[]; changed: number }

/** 499,854.823 as it is copied from a spreadsheet. Not 0,500: that is a decimal comma. */
export const plainNumber = (s: string) => (/^\s*-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?\s*$/.test(s) ? s.replace(/,/g, '') : s);

// ------------------------------------------------------------------ extensions

type Which = 'body' | 0 | 1 | 2 | 3;
/** The columns that raise the tower. They count together, whatever the order they come in. */
const EXT: Record<string, Which> = { body: 'body', leg0: 0, leg1: 1, leg2: 2, leg3: 3 };
const PARTS = Object.values(EXT);
const NONE: Extension = { body: 0, legs: [0, 0, 0, 0] };
type Texts = ListDetails | undefined;
const partOf = (list: Texts, w: Which) => (w === 'body' ? list?.body : list?.legs?.[w]) ?? '';
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Give a structure new extension texts, all in one go. The texts in between do not matter, so neither does their order. */
function raise(st: Structure, list: Texts): { patch: Partial<Structure> } | { error: string } {
  const which = PARTS.find((w) => partOf(st.list, w) !== partOf(list, w));
  if (which == null || !canExtend(st.defId) || (!st.ext && !extensionOfTexts(list))) return { patch: { list } };
  // everything but one text is as it will be, and that one is then typed
  const old = partOf(st.list, which);
  const legs = [0, 1, 2, 3].map((k) => (k === which ? old : list?.legs?.[k] ?? '')) as [string, string, string, string];
  const from = { ...st, ext: st.ext ?? extensionOfTexts(st.list) ?? NONE, list: { ...list, ...(which === 'body' ? { body: old || undefined } : { legs }) } };
  const r = readExtensionText(from, which, partOf(list, which));
  return r.patch ? { patch: { ...r.patch, list } } : { error: r.error! };
}

/** What a change of extensions does to a structure with other heights, such as the saved ones under an unsaved edit. */
function raisedBy(st: Structure, patch: Partial<Structure>): Partial<Structure> {
  if (!canExtend(st.defId)) return {};
  const list = 'list' in patch ? patch.list : st.list;
  if (PARTS.some((w) => partOf(st.list, w) !== partOf(list, w))) { const r = raise(st, list); return 'patch' in r ? r.patch : {}; }
  return 'ext' in patch ? extensionPatch(st, patch.ext) : {};
}

/** Let the extensions that are only written down count for the height; null = there are none. */
export function countWritten(st: Structure): { patch: Partial<Structure>; rise: number } | { error: string } | null {
  const ext = unusedExtension(st);
  if (!ext) return null;
  const rise = riseOf(ext);
  if (st.heightM != null && st.heightM < rise + 1) return { error: `The typed height of ${st.heightM} m is less than the extensions need. Correct one of them first` };
  const patch = extensionPatch(st, ext);
  if (modelOf({ ...st, ...patch }).height > 300) return { error: 'The tower would be higher than 300 m' };
  return { patch, rise };
}

// ------------------------------------------------------------------ all cells

/** Work out what the edits change. Nothing is saved. */
export async function planEdits(edits: Edit[]): Promise<Plan> {
  const { structures, crs } = useStore.getState();
  const refused: Refused[] = [];
  const patches: Record<string, Partial<Structure>> = {};
  const moves: Record<string, { e?: number; n?: number; cols: string[] }> = {};
  /** Ground elevations typed in this go, also where they stay the same. */
  const levels: Record<string, number> = {};
  let done: Edit[] = [];
  /** Take one cell. False = it was refused. */
  const take = (q: Edit): boolean => {
    const st = structures[q.id];
    const col = COL_BY_ID[q.col];
    if (!st || !col?.edit) return true;
    // later cells of the same structure build on the earlier ones
    const now = { ...st, ...patches[q.id] };
    const r = col.edit.read(now, col.num ? plainNumber(q.text) : q.text);
    if ('error' in r) { refused.push({ id: q.id, col: q.col, why: r.error }); return false; }
    if ('move' in r) { const m = (moves[q.id] ??= { cols: [] }); Object.assign(m, r.move); m.cols.push(q.col); }
    else {
      const new_ = Object.entries(r.patch).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(now[k as keyof Structure]));
      if (q.col === 'elev') { const z = ('survey' in r.patch ? r.patch : now).survey?.z; if (z != null && q.text.trim()) levels[q.id] = z; else delete levels[q.id]; }
      if (new_.length) { patches[q.id] = { ...patches[q.id], ...Object.fromEntries(new_) }; done.push(q); }
    }
    return true;
  };
  /** The extensions of one structure together, and then a total height typed with them: it already contains them. */
  const extend = (id: string, cells: Edit[], height: Edit | undefined) => {
    const st = structures[id];
    if (!st) return;
    const before = patches[id];
    const now: Structure = { ...st, ...before };
    let list = now.list;
    const good: Edit[] = [];
    for (const q of cells) {
      const r = readExtensionText({ ...now, list, ext: undefined, heightM: undefined, attach: undefined }, EXT[q.col], q.text);
      if (!r.patch) { refused.push({ id, col: q.col, why: r.error! }); continue; }
      if (!equal(r.patch.list, list)) good.push(q);
      list = r.patch.list;
    }
    const put = (p: Partial<Structure>) => { patches[id] = { ...before, ...Object.fromEntries(Object.entries(p).filter(([k, v]) => !equal(v, now[k as keyof Structure]))) }; };
    let left = height;
    if (!equal(list, now.list)) {
      const free = height && raise({ ...now, heightM: undefined }, list);
      if (height && free && 'patch' in free && 'ext' in free.patch) {
        put(free.patch);
        patches[id].heightM = undefined;
        left = undefined;
        if (take(height)) {
          const h = patches[id].heightM;
          if (h !== now.heightM && !done.includes(height)) done.push(height);
          if (h === st.heightM) delete patches[id].heightM;
          done.push(...good);
          return;
        }
        // the height is not possible: the extensions then move the old one
        if (before) patches[id] = before; else delete patches[id];
      }
      const r = raise(now, list);
      if ('error' in r) good.forEach((q) => refused.push({ id, col: q.col, why: r.error }));
      else { put(r.patch); done.push(...good); }
    }
    if (left) take(left);
  };

  // the type first: what an insulator may be, and whether extensions count, depends on it. Then the
  // extensions with the total height, then the rest; which limits may be chosen depends on the type code.
  const ext = new Map<string, Edit[]>();
  const height = new Map<string, Edit>();
  for (const q of edits) {
    if (q.col === 'type') take(q);
    else if (q.col in EXT) { const l = ext.get(q.id); if (l) l.push(q); else ext.set(q.id, [q]); }
    else if (q.col === 'height') height.set(q.id, q);
  }
  for (const [id, cells] of ext) extend(id, cells, height.get(id));
  for (const [id, q] of height) if (!ext.has(id)) take(q);
  for (const q of edits) if (q.col !== 'type' && q.col !== 'height' && q.col !== 'limits' && !(q.col in EXT)) take(q);
  for (const q of edits) if (q.col === 'limits') take(q);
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
  if (!Object.keys(p.patches).length) return;
  const { structures: was, edit } = useStore.getState();
  applyNow(p.patches);
  const { structures, edit: open } = useStore.getState();
  if (!edit || !open) return;
  // Heights moved by an extension may be unsaved ones of the open panel. Its Cancel has to go back to
  // the saved heights, moved by the same extension.
  const base = { ...open.base };
  for (const [id, patch] of Object.entries(p.patches)) {
    const saved = edit.base[id];
    if (!saved || !was[id] || saved === was[id] || !('list' in patch || 'ext' in patch)) continue;
    const here = raisedBy(was[id], patch);
    const there: Partial<Structure> = { ...saved, ...raisedBy(saved, patch) };
    const keep = (k: 'ext' | 'heightM' | 'attach') => {
      // typed in the same go: that value is saved as it is
      if (k in patch && !equal(patch[k], here[k])) return {};
      return { [k]: equal(there[k], structures[id][k]) ? structures[id][k] : there[k] };
    };
    base[id] = { ...base[id], ...keep('ext'), ...keep('heightM'), ...keep('attach') };
  }
  useStore.setState({ edit: { ...open, base } });
}
