import { create } from 'zustand';
import { readRulers, useDraw } from '../map/drawTools';
import { readOverlays } from './drawings';
import { zipStore } from './kmz';
import { canReload, newId, reloadProject, savePending, storedParts, storeParts, useStore } from './store';

// Projects of a signed-in person, kept online as well as in this browser. This browser stays
// the working copy: every change is saved here first, then sent. Each project remembers the
// online version it came from, so a version saved on another device is never overwritten.

export interface Account { id: string; email: string; name: string }
export interface OnlineProject { id: string; name: string; rev: number; size: number; updated: number }
/** rev: the online version this copy came from (0 = not sent yet); hash: its contents then. */
interface Link { rev: number; hash: string }
interface Kept { user: Account | null; links: Record<string, Record<string, Link>>; gone: Record<string, string[]> }

type Status = 'saved' | 'saving' | 'offline' | 'full' | 'error';
interface Cloud {
  /** Whether this site has the online part at all. */
  ready: boolean;
  clientId: string;
  user: Account | null;
  status: Status;
  online: OnlineProject[];
  max: number;
  /** Projects of this browser that belong to the account. */
  linked: Record<string, Link>;
  /** Changed both here and on another device: the person has to choose. */
  conflicts: string[];
  dialog: 'sign-in' | 'add' | 'account' | 'privacy' | null;
}
export const useCloud = create<Cloud>()(() => ({ ready: false, clientId: '', user: null, status: 'saved', online: [], max: 0, linked: {}, conflicts: [], dialog: null }));

const KEY = 'phgrid.cloud.v1';
function kept(): Kept {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { user: d.user ?? null, links: d.links ?? {}, gone: d.gone ?? {} };
  } catch {
    return { user: null, links: {}, gone: {} };
  }
}
/** Read, change and write in one go: another tab may have written since. */
function keep(f: (k: Kept) => void) {
  const k = kept();
  f(k);
  try { localStorage.setItem(KEY, JSON.stringify(k)); } catch { /* storage unavailable */ }
  const { user } = useCloud.getState();
  useCloud.setState({ linked: (user && k.links[user.id]) || {} });
}
const setLink = (user: string, id: string, l: Link | null) => keep((k) => {
  const { [id]: _was, ...rest } = k.links[user] ?? {};
  k.links[user] = l ? { ...rest, [id]: l } : rest;
});

const nameOf = (id: string) => useStore.getState().projects.find((p) => p.id === id)?.name;

/** A project of this browser as one text, like a backup file. */
function textOf(id: string): string | null {
  const p = storedParts(id);
  if (!p) return null;
  try {
    return JSON.stringify({ ...JSON.parse(p.project), overlays: JSON.parse(p.overlays ?? '[]'), rulers: JSON.parse(p.rulers ?? '[]') });
  } catch {
    return null;
  }
}
/** Two 32-bit halves of a quick hash, only to see whether something changed. */
function hashOf(name: string, text: string) {
  // which folders are open is not a change of the project
  const { treeOpen: _open, ...d } = JSON.parse(text);
  const s = `${name}\n${JSON.stringify(d)}`;
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `${s.length}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}
const hashNow = (id: string) => { const t = textOf(id); const n = nameOf(id); return t != null && n != null ? hashOf(n, t) : null; };

/** Put a downloaded project in this browser. False when it has no room or the text is not a project. */
function putText(id: string, name: string, text: string) {
  let d: any;
  try { d = JSON.parse(text); } catch { return false; }
  if (!d?.structures || !d.spans) return false;
  const { overlays, rulers, ...project } = d;
  const o = readOverlays(overlays);
  const r = readRulers(rulers);
  return storeParts(id, name, { project: JSON.stringify(project), overlays: o.length ? JSON.stringify(o) : null, rulers: r.length ? JSON.stringify(r) : null });
}

class Refused extends Error { constructor(public status: number) { super(`refused ${status}`); } }
async function call(path: string, init: RequestInit = {}) {
  const r = await fetch(`/api${path}`, { credentials: 'same-origin', cache: 'no-store', ...init });
  if (!r.ok) throw new Refused(r.status);
  return r;
}

async function send(user: string, id: string, base: number) {
  const text = textOf(id);
  const name = nameOf(id);
  if (text == null || name == null) return;
  const r = await call(`/projects/${id}`, { method: 'PUT', body: text, headers: { 'X-Base': String(base), 'X-Name': encodeURIComponent(name) } });
  const { rev } = await r.json() as { rev: number };
  setLink(user, id, { rev, hash: hashOf(name, text) });
  const { online } = useCloud.getState();
  useCloud.setState({ online: [{ id, name, rev, size: new Blob([text]).size, updated: Date.now() }, ...online.filter((p) => p.id !== id)] });
}

async function fetchText(id: string) {
  const r = await call(`/projects/${id}`);
  return { text: await r.text(), rev: Number(r.headers.get('X-Rev')), name: decodeURIComponent(r.headers.get('X-Name') ?? '') || 'Project' };
}

/** Bring the online version into this browser, unless it changed here while it was read. */
async function bring(user: string, id: string) {
  const before = hashNow(id);
  const f = await fetchText(id);
  savePending();
  if (hashNow(id) !== before) return;
  const open = useStore.getState().projectId === id;
  if (open && !canReload()) return;
  if (!putText(id, f.name, f.text)) throw new Refused(507);
  setLink(user, id, { rev: f.rev, hash: hashNow(id) ?? '' });
  if (open) reloadProject();
}

let timer: number | undefined;
let running = false;
let again = false;
/** Look for changes on both sides soon; `wait` lets a burst of changes finish. */
export function syncSoon(wait = 0) {
  if (!useCloud.getState().user) return;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void sync(), wait);
}

const locked = (f: () => Promise<void>) => (navigator.locks ? navigator.locks.request('phgrid.cloud', f) : f());

export async function sync(): Promise<void> {
  const { user } = useCloud.getState();
  if (!user) return;
  if (running) { again = true; return; }
  running = true;
  window.clearTimeout(timer);
  timer = undefined;
  try {
    await locked(() => syncNow(user.id));
  } catch (e) {
    failed(e);
  } finally {
    running = false;
  }
  if (again) { again = false; syncSoon(500); }
}

function failed(e: unknown) {
  if (!(e instanceof Refused)) {
    // no answer: carry on here, and try again later
    useCloud.setState({ status: 'offline' });
    syncSoon(20_000);
  } else if (e.status === 401) signedOut();
  else if (e.status === 413 || e.status === 507) useCloud.setState({ status: 'full' });
  else {
    useCloud.setState({ status: 'error' });
    syncSoon(60_000);
  }
}

async function syncNow(user: string) {
  savePending();
  for (const id of kept().gone[user] ?? []) {
    await call(`/projects/${id}`, { method: 'DELETE' });
    keep((k) => { k.gone[user] = (k.gone[user] ?? []).filter((x) => x !== id); });
  }
  const list = await (await call('/projects')).json() as { projects: OnlineProject[]; max: number };
  if (useCloud.getState().user?.id !== user) return;
  useCloud.setState({ online: list.projects, max: list.max });
  const conflicts: string[] = [];
  let full: unknown = null;
  for (const [id, link] of Object.entries(kept().links[user] ?? {})) {
    const there = list.projects.find((p) => p.id === id);
    const now = hashNow(id);
    if (now == null) { setLink(user, id, null); continue; }
    // deleted on another device: the copy here stays, but is no longer in the account
    if (!there && link.rev) { setLink(user, id, null); continue; }
    const changed = now !== link.hash;
    try {
      if (there && there.rev !== link.rev) {
        if (changed) conflicts.push(id);
        // one that is not open here is brought when it is opened: another tab may have it
        else if (id === useStore.getState().projectId && !useStore.getState().held) await bring(user, id);
      } else if (changed) {
        useCloud.setState({ status: 'saving' });
        await send(user, id, link.rev);
      }
    } catch (e) {
      if (e instanceof Refused && (e.status === 409 || e.status === 410)) again = true; // changed just now: look again
      else if (e instanceof Refused && (e.status === 413 || e.status === 507)) full = e; // the others can still be saved
      else throw e;
    }
  }
  useCloud.setState({ conflicts, status: full ? 'full' : 'saved' });
}

/** Changes that are not online yet: closing the page would leave them on this device only. */
export function unsent() {
  const { user, status } = useCloud.getState();
  return !!user && (status === 'saving' || timer !== undefined) && Object.entries(kept().links[user.id] ?? {}).some(([id, l]) => hashNow(id) !== l.hash);
}

// ---------------------------------------------------------------- what a person does

function signedOut() {
  window.clearTimeout(timer);
  timer = undefined;
  useCloud.setState({ user: null, online: [], conflicts: [], linked: {}, status: 'saved', dialog: null });
  keep((k) => { k.user = null; });
}

const empty = (id: string) => { try { const d = JSON.parse(textOf(id)!); return !Object.keys(d.structures).length && !Object.keys(d.roads ?? {}).length && !d.overlays.length && !d.rulers.length; } catch { return true; } };
/** Projects of this browser that could be added: not empty, and not in anyone's account. */
export function addable() {
  const taken = new Set(Object.values(kept().links).flatMap((l) => Object.keys(l)));
  return useStore.getState().projects.filter((p) => !taken.has(p.id) && !empty(p.id));
}

/** Google's answer after signing in. */
export async function signIn(credential: string) {
  const r = await call('/session', { method: 'POST', body: JSON.stringify({ credential }), headers: { 'Content-Type': 'application/json' } });
  const { user } = await r.json() as { user: Account };
  useCloud.setState({ user, status: 'saving' });
  keep((k) => { k.user = user; });
  savePending();
  useCloud.setState({ dialog: addable().length ? 'add' : null });
  await sync();
}

/** Put projects of this browser in the account. */
export function addProjects(ids: string[]) {
  const { user } = useCloud.getState();
  if (!user) return;
  for (const id of ids) setLink(user.id, id, { rev: 0, hash: '' });
  syncSoon();
}

/** Open a project of the account, bringing the newest version first. */
export async function openOnline(id: string) {
  const { user, linked, online } = useCloud.getState();
  const there = online.find((p) => p.id === id);
  const link = linked[id];
  if (user && there && id !== useStore.getState().projectId && (!link || (link.rev !== there.rev && hashNow(id) === link.hash))) {
    try {
      await locked(() => bring(user.id, id));
    } catch (e) {
      failed(e);
      if (!link) return false;
    }
  }
  useStore.getState().openProject(id);
  syncSoon();
  return true;
}

export function deleteProject(id: string) {
  const { user, linked, online } = useCloud.getState();
  if (user && (linked[id] || online.some((p) => p.id === id))) {
    keep((k) => { k.gone[user.id] = [...new Set([...(k.gone[user.id] ?? []), id])]; });
    setLink(user.id, id, null);
    useCloud.setState({ online: online.filter((p) => p.id !== id) });
  }
  if (nameOf(id) != null) useStore.getState().deleteProject(id);
  syncSoon();
}

/** The project changed on two devices: continue with one version, and keep the other as a copy. */
export async function settle(id: string, use: 'here' | 'online') {
  const { user } = useCloud.getState();
  if (!user) return;
  try {
    await locked(async () => {
      savePending();
      const f = await fetchText(id);
      const text = textOf(id);
      const name = nameOf(id);
      if (text == null || name == null) return;
      const copy = newId('p');
      const ok = use === 'here' ? putText(copy, `${f.name} (from the other device)`, f.text) : putText(copy, `${name} (from this device)`, text);
      if (!ok) throw new Refused(507);
      setLink(user.id, copy, { rev: 0, hash: '' });
      if (use === 'here') setLink(user.id, id, { rev: f.rev, hash: '' });
      else {
        if (!putText(id, f.name, f.text)) throw new Refused(507);
        setLink(user.id, id, { rev: f.rev, hash: hashNow(id) ?? '' });
        if (useStore.getState().projectId === id) reloadProject();
      }
      useCloud.setState({ conflicts: useCloud.getState().conflicts.filter((x) => x !== id) });
    });
  } catch (e) {
    failed(e);
    return;
  }
  await sync();
}

/** Sign out; `clear` also takes the account's projects off this device, if all are safely online. */
export async function signOut(clear: boolean): Promise<string | null> {
  const { user } = useCloud.getState();
  if (!user) return null;
  if (clear) {
    await sync();
    const mine = Object.entries(kept().links[user.id] ?? {});
    if (useCloud.getState().status !== 'saved' || mine.some(([id, l]) => hashNow(id) !== l.hash)) return 'Some changes are not online yet, so nothing was removed. Check the connection and try again.';
    try { await call('/session', { method: 'DELETE' }); } catch { return 'No connection. Try again when you are online.'; }
    signedOut();
    for (const [id] of mine) useStore.getState().deleteProject(id);
    keep((k) => { delete k.links[user.id]; });
    return null;
  }
  try { await call('/session', { method: 'DELETE' }); } catch { return 'No connection. Try again when you are online.'; }
  signedOut();
  return null;
}

/** Everything the account holds, as one zip: a backup file for each project, and what is stored about the person. */
export async function downloadAll(): Promise<{ file: Blob; projects: number; missing: boolean } | string> {
  const { user } = useCloud.getState();
  if (!user) return 'You are not signed in.';
  await sync(); // the newest changes of this device first
  try {
    const list = await (await call('/projects')).json() as { projects: OnlineProject[] };
    const enc = new TextEncoder();
    const files: { name: string; data: Uint8Array }[] = [];
    const taken = new Set(['your account.json']);
    for (const p of list.projects) {
      const { text } = await fetchText(p.id);
      const base = p.name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().replace(/\.+$/, '') || 'Project';
      let name = `${base}.json`;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n}).json`;
      taken.add(name.toLowerCase());
      files.push({ name, data: enc.encode(text) });
    }
    const about = { name: user.name, email: user.email, googleAccountNumber: user.id, downloaded: new Date().toISOString(), projects: list.projects.map((p) => ({ name: p.name, bytes: p.size, savedOnline: new Date(p.updated).toISOString() })) };
    files.push({ name: 'Your account.json', data: enc.encode(JSON.stringify(about, null, 2)) });
    const missing = Object.entries(kept().links[user.id] ?? {}).some(([id, l]) => hashNow(id) !== l.hash);
    return { file: new Blob([zipStore(files)], { type: 'application/zip' }), projects: list.projects.length, missing };
  } catch (e) {
    if (e instanceof Refused && e.status === 401) { signedOut(); return 'You are signed out. Sign in again.'; }
    return 'Not everything could be read, so no file was made. Check the connection and try again.';
  }
}

/** Delete the account and everything online. The copies in this browser stay. */
export async function deleteAccount(): Promise<string | null> {
  const { user } = useCloud.getState();
  if (!user) return null;
  try { await call('/account', { method: 'DELETE' }); } catch { return 'The account could not be deleted. Try again.'; }
  signedOut();
  keep((k) => { delete k.links[user.id]; delete k.gone[user.id]; });
  return null;
}

/** Start: is there an online part here, and is someone signed in? */
export async function startCloud() {
  const last = kept().user;
  try {
    const r = await call('/me');
    if (!r.headers.get('Content-Type')?.includes('json')) return; // a site without it answers with the page
    const { clientId, user } = await r.json() as { clientId: string; user: Account | null };
    useCloud.setState({ ready: true, clientId, user });
    keep((k) => { k.user = user; });
  } catch (e) {
    if (!last || e instanceof Refused) return;
    // no connection: still the same person, and changes are sent later
    useCloud.setState({ ready: true, user: last, status: 'offline' });
    keep(() => {});
  }
  syncSoon();
  // a save writes the project list; drawings are saved apart
  const changed = () => {
    const { linked, status } = useCloud.getState();
    if (status === 'saved' && linked[useStore.getState().projectId]) useCloud.setState({ status: 'saving' });
    syncSoon(2500);
  };
  useStore.subscribe((s, p) => { if (s.projects !== p.projects || s.overlays !== p.overlays || (s.projectId === p.projectId && s.loads === p.loads && (s.structures !== p.structures || s.spans !== p.spans || s.roads !== p.roads || s.explorer !== p.explorer || s.design !== p.design))) changed(); });
  useDraw.subscribe((s, p) => { if (s.rulers !== p.rulers) changed(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncSoon(); });
  window.addEventListener('online', () => syncSoon());
  window.setInterval(() => { if (document.visibilityState === 'visible') syncSoon(); }, 120_000);
  window.addEventListener('beforeunload', (e) => { savePending(); if (useCloud.getState().status !== 'offline' && unsent()) e.preventDefault(); });
}
