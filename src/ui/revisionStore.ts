import { freeRevName, readRevision, Revision, sameName } from '../core/revisions';
import { Body, changed, RevisionHead, theShelf } from './revisionDb';

// Saving, listing and reading the named revisions of a project. They are kept in this browser only
// (revisionDb.ts), and in a backup file when that is asked for.

export { useRevisionChanges } from './revisionDb';
export type { RevisionHead } from './revisionDb';
const DAMAGED = 'This revision could not be read. It is damaged.';

// ------------------------------------------------------------------ text to body and back

const through = async (data: BodyInit, how: TransformStream) => new Response(new Response(data).body!.pipeThrough(how)).arrayBuffer();
async function pack(text: string): Promise<Body> {
  if (typeof CompressionStream === 'undefined') return text;
  try { return await through(text, new CompressionStream('gzip') as unknown as TransformStream); } catch { return text; }
}
async function unpack(body: Body): Promise<string> {
  if (typeof body === 'string') return body;
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser is too old to read this revision. Open the app in a newer one.');
  try { return new TextDecoder().decode(await through(body, new DecompressionStream('gzip') as unknown as TransformStream)); } catch { throw new Error(DAMAGED); }
}

// ------------------------------------------------------------------ what the app uses

/** The revisions of a project, newest first. Throws an Error with a text for the user when they can not be read. */
export async function listRevisions(project: string): Promise<RevisionHead[]> {
  return (await theShelf().heads(project)).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}
/** One revision, read and checked again. Throws an Error with a text for the user. */
export async function loadRevision(project: string, id: string): Promise<Revision> {
  const body = await theShelf().body(project, id);
  if (body == null) throw new Error('This revision is no longer there. It was deleted in another tab.');
  const text = await unpack(body);
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error(DAMAGED); }
  const r = readRevision(raw);
  if (typeof r === 'string') throw new Error(`This revision could not be used. ${r}.`);
  return r;
}

async function itemOf(project: string, r: Revision): Promise<{ head: RevisionHead; body: Body }> {
  const text = JSON.stringify(r);
  const value = (key: string) => r.results.items.find((i) => i.key === key)?.value ?? 0;
  return {
    head: {
      project, id: r.id, name: r.name, ...(r.note ? { note: r.note } : {}), ...(r.by ? { by: r.by } : {}), date: r.date, structures: Object.keys(r.data.structures).length, lineM: value('lineM'),
      size: new Blob([text]).size,
    },
    body: await pack(text),
  };
}
/** Keep a new revision. Throws an Error with a text for the user; then nothing was kept. */
export async function saveRevision(project: string, r: Revision): Promise<void> {
  const item = await itemOf(project, r);
  // another tab may have saved one with this name since the list was read
  if ((await theShelf().heads(project)).some((h) => sameName(h.name, r.name))) throw new Error(`There is already a revision named "${r.name}".`);
  await theShelf().put([item]);
  changed();
}
/** Add revisions from a backup file. One that is here already is not added twice, and a name that is taken gets a number. */
export async function addRevisions(project: string, list: Revision[]): Promise<{ kept: number; renamed: [string, string][] }> {
  const here = await theShelf().heads(project);
  const names = here.map((h) => h.name);
  const ids = new Set(here.map((h) => h.id));
  const items: { head: RevisionHead; body: Body }[] = [];
  const renamed: [string, string][] = [];
  let same = 0;
  for (const [i, r] of list.entries()) {
    let id = r.id;
    if (ids.has(id)) {
      // an earlier restore may have given it another name here, or another id as well
      const bare = (q: Revision) => JSON.stringify({ ...q, id: '', name: '' });
      let known = false;
      for (const h of here) {
        if (known || (h.id !== id && h.date !== r.date)) continue;
        const own = await loadRevision(project, h.id).catch(() => null);
        known = !!own && bare(own) === bare(r);
      }
      if (known) { same++; continue; }
      id = `v${Date.now().toString(36)}r${i}`;
    }
    const name = freeRevName(r.name, names);
    if (name !== r.name) renamed.push([r.name, name]);
    ids.add(id);
    names.push(name);
    items.push(await itemOf(project, { ...r, id, name }));
  }
  if (items.length) { await theShelf().put(items); changed(); }
  return { kept: items.length + same, renamed };
}
export async function removeRevision(project: string, id: string): Promise<void> {
  await theShelf().remove(project, id);
  changed();
}
/** How many revisions a project has, and its last one. Null when this browser does not let the app look, which is not the same as none. */
export async function revisionFacts(projectId: string): Promise<{ count: number; last: { name: string; date: string } | null } | null> {
  try {
    const l = await listRevisions(projectId);
    return { count: l.length, last: l.length ? { name: l[0].name, date: l[0].date } : null };
  } catch {
    return null;
  }
}
