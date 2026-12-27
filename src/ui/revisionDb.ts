import { create } from 'zustand';

// Where the named revisions are kept: in a database of their own in this browser (IndexedDB), as the
// room for the projects is only a few MB and saving a project must never fail because of them.
// They are not part of the account. core/store.ts uses this file to delete them with their project, so
// nothing of the project is imported here: reading and writing whole ones is in revisionStore.ts.

/** What the list shows, without reading the revision itself. */
export interface RevisionHead { project: string; id: string; name: string; note?: string; by?: string; date: string; structures: number; lineM: number; /** As text (bytes), which is what it adds to a backup file. */ size: number }
/** The revision as text, compressed where the browser can. */
export type Body = string | ArrayBuffer;

/** The storage, so the tests can do without a browser. */
export interface Shelf {
  heads(project: string): Promise<RevisionHead[]>;
  body(project: string, id: string): Promise<Body | undefined>;
  put(items: { head: RevisionHead; body: Body }[]): Promise<void>;
  remove(project: string, id: string): Promise<void>;
  drop(project: string): Promise<void>;
}

const BLOCKED = 'This browser does not let the app keep revisions. That is usual in a private window, or when storing data is turned off for this site.';
const FULL = 'There is no room left in this browser for the revision. Nothing was kept. Delete revisions that are not needed, or free some space on this device.';
const FAILED = 'The revisions could not be read or stored. Close other tabs of the app and try again.';

// ------------------------------------------------------------------ the database

const DB = 'phgrid.revisions';
let opened: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((ok, no) => {
    let rq: IDBOpenDBRequest;
    try { rq = indexedDB.open(DB, 1); } catch { return no(new Error(BLOCKED)); }
    rq.onupgradeneeded = () => {
      rq.result.createObjectStore('heads', { keyPath: ['project', 'id'] }).createIndex('project', 'project');
      rq.result.createObjectStore('bodies');
    };
    rq.onerror = () => no(new Error(BLOCKED));
    rq.onblocked = () => no(new Error(FAILED));
    rq.onsuccess = () => {
      const db = rq.result;
      // a newer version of the app in another tab, or storage that was cleared: open it again the next time
      db.onversionchange = () => { db.close(); opened = null; };
      db.onclose = () => { opened = null; };
      ok(db);
    };
  });
  opened.catch(() => { opened = null; });
  return opened;
}
/** Run one transaction and wait until it is really stored. */
async function run<T>(mode: IDBTransactionMode, f: (heads: IDBObjectStore, bodies: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await open();
  return new Promise<T>((ok, no) => {
    const wrong = (e: DOMException | null) => no(new Error(e?.name === 'QuotaExceededError' ? FULL : FAILED));
    try {
      const tx = db.transaction(['heads', 'bodies'], mode);
      const rq = f(tx.objectStore('heads'), tx.objectStore('bodies'));
      tx.oncomplete = () => ok(rq ? rq.result : undefined as T);
      tx.onabort = () => wrong(tx.error);
    } catch {
      // the connection was closed meanwhile
      opened = null;
      no(new Error(FAILED));
    }
  });
}
const browserShelf: Shelf = {
  heads: (project) => run<RevisionHead[]>('readonly', (h) => h.index('project').getAll(project)),
  body: (project, id) => run<Body | undefined>('readonly', (_h, b) => b.get([project, id])),
  put: (items) => run<void>('readwrite', (h, b) => { for (const { head, body } of items) { h.add(head); b.add(body, [head.project, head.id]); } }),
  remove: (project, id) => run<void>('readwrite', (h, b) => { h.delete([project, id]); b.delete([project, id]); }),
  drop: (project) => run<void>('readwrite', (h, b) => {
    const rq = h.index('project').getAllKeys(project);
    rq.onsuccess = () => { for (const k of rq.result) { h.delete(k); b.delete(k); } };
  }),
};
let shelf = browserShelf;
export const theShelf = () => shelf;
export const setShelf = (s: Shelf) => { shelf = s; };

/** Goes up whenever revisions were added or deleted in this tab, so what shows them can look again. */
export const useRevisionChanges = create<{ n: number }>()(() => ({ n: 0 }));
export const changed = () => useRevisionChanges.setState((s) => ({ n: s.n + 1 }));

/** Delete all revisions of a project that is deleted. Without a storage there are none. */
export async function dropRevisions(project: string): Promise<void> {
  try { await shelf.drop(project); changed(); } catch { /* storage blocked */ }
}
