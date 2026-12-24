import { filesInDatabase } from './files';
import { verifyGoogle } from './google';

// The online part of the app: sign-in with Google, and each person's own projects.
// Everything outside /api/ is the static site. A project is looked up by the signed-in
// person and its id together, so nobody can reach a project of someone else.

interface Statement { bind(...v: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<{ meta: { changes: number } }> }
export interface Bucket {
  put(key: string, v: ArrayBuffer): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream } | null>;
  delete(keys: string | string[]): Promise<void>;
  list(o: { prefix: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
}
export interface Database { prepare(sql: string): Statement; batch(s: Statement[]): Promise<unknown> }
export interface Env {
  ASSETS: { fetch(r: Request): Promise<Response> };
  DB: Database;
  /** Left out: the projects are kept in the database. */
  FILES?: Bucket;
  /** The most accounts there can be; left out = no limit. */
  MAX_USERS?: string;
  GOOGLE_CLIENT_ID: string;
  /** Where Google's public keys are read; only the tests set it. */
  GOOGLE_CERTS?: string;
}
type Ready = Env & { FILES: Bucket };
interface User { id: string; email: string; name: string }

const MAX_PROJECT = 10_000_000;
const MAX_ACCOUNT = 50_000_000;
const MAX_PROJECTS = 200;
const MAX_WRITES_A_MINUTE = 60;
const SESSION_DAYS = 30;
const COOKIE = '__Host-tlb';

const json = (v: unknown, status = 200, more: Record<string, string> = {}) =>
  new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...more } });
const no = (error: string, status: number, more = {}) => json({ error, ...more }, status);
const cookie = (value: string, age: number) => ({ 'Set-Cookie': `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}` });
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const hashOf = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const tokenOf = (req: Request) => (req.headers.get('Cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? '';

async function userOf(req: Request, env: Env): Promise<User | null> {
  const token = tokenOf(req);
  if (!token) return null;
  return env.DB.prepare('SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user WHERE s.hash = ? AND s.expires > ?').bind(await hashOf(token), Date.now()).first<User>();
}

async function signIn(req: Request, env: Env) {
  const body = await req.text();
  if (body.length > 10_000) return no('too large', 413);
  let credential: unknown;
  try { credential = JSON.parse(body)?.credential; } catch { /* not JSON */ }
  const who = typeof credential === 'string' ? await verifyGoogle(credential, env.GOOGLE_CLIENT_ID, env.GOOGLE_CERTS) : null;
  if (!who) return no('not signed in', 401);
  if (env.MAX_USERS) {
    const n = await env.DB.prepare('SELECT COUNT(*) AS n, SUM(id = ?) AS own FROM users').bind(who.id).first<{ n: number; own: number | null }>();
    if (!n!.own && n!.n >= Number(env.MAX_USERS)) return no('no more accounts', 403);
  }
  const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer as ArrayBuffer);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (id, email, name, created) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET email = excluded.email, name = excluded.name').bind(who.id, who.email, who.name, now),
    env.DB.prepare('DELETE FROM sessions WHERE expires <= ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (hash, user, expires) VALUES (?, ?, ?)').bind(await hashOf(token), who.id, now + SESSION_DAYS * 864e5),
  ]);
  return json({ user: who }, 200, cookie(token, SESSION_DAYS * 86400));
}

/** Counts a person's saves; false when there are too many in this minute. */
async function mayWrite(env: Env, user: string) {
  const minute = Math.floor(Date.now() / 60000);
  const r = await env.DB.prepare('UPDATE users SET writes = CASE WHEN minute = ?1 THEN writes + 1 ELSE 1 END, minute = ?1 WHERE id = ?2 RETURNING writes').bind(minute, user).first<{ writes: number }>();
  return !!r && r.writes <= MAX_WRITES_A_MINUTE;
}

interface Row { rev: number; blob: string; name: string }
const rowOf = (env: Env, user: string, id: string) => env.DB.prepare('SELECT rev, blob, name FROM projects WHERE user = ? AND id = ?').bind(user, id).first<Row>();

async function save(req: Request, env: Ready, user: string, id: string) {
  const base = Number(req.headers.get('X-Base'));
  let name = '';
  try { name = decodeURIComponent(req.headers.get('X-Name') ?? '').trim().slice(0, 100); } catch { /* badly encoded */ }
  if (!Number.isInteger(base) || base < 0 || !name) return no('bad request', 400);
  if (Number(req.headers.get('Content-Length')) > MAX_PROJECT) return no('project too large', 413);
  if (!(await mayWrite(env, user))) return no('too many saves', 429);
  const data = await req.arrayBuffer();
  if (!data.byteLength) return no('bad request', 400);
  if (data.byteLength > MAX_PROJECT) return no('project too large', 413);
  const was = await rowOf(env, user, id);
  if (!was && base) return no('deleted', 410);
  if (was && was.rev !== base) return no('changed', 409, { rev: was.rev });
  const used = await env.DB.prepare('SELECT COALESCE(SUM(size), 0) AS size, COUNT(*) AS n FROM projects WHERE user = ? AND id <> ?').bind(user, id).first<{ size: number; n: number }>();
  if (used!.size + data.byteLength > MAX_ACCOUNT || used!.n >= MAX_PROJECTS) return no('account full', 413);

  // the new file first, then the row: the row changes only if nobody else saved meanwhile
  const blob = `${user}/${crypto.randomUUID()}`;
  await env.FILES.put(blob, data);
  const now = Date.now();
  const r = was
    ? await env.DB.prepare('UPDATE projects SET name = ?, rev = rev + 1, size = ?, blob = ?, updated = ? WHERE user = ? AND id = ? AND rev = ?').bind(name, data.byteLength, blob, now, user, id, base).run()
    : await env.DB.prepare('INSERT INTO projects (user, id, name, rev, size, blob, updated) VALUES (?, ?, ?, 1, ?, ?, ?) ON CONFLICT DO NOTHING').bind(user, id, name, data.byteLength, blob, now).run();
  if (!r.meta.changes) {
    await env.FILES.delete(blob);
    return no('changed', 409);
  }
  if (was) await env.FILES.delete(was.blob);
  return json({ rev: base + 1 });
}

async function open(env: Ready, user: string, id: string) {
  // a save between the two reads replaces the file, so look once more
  for (let i = 0; i < 2; i++) {
    const row = await rowOf(env, user, id);
    if (!row) return no('not found', 404);
    const f = await env.FILES.get(row.blob);
    if (f) return new Response(f.body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Rev': String(row.rev), 'X-Name': encodeURIComponent(row.name) } });
  }
  return no('try again', 503);
}

async function removeAccount(env: Ready, user: string) {
  await env.DB.batch(['projects', 'sessions'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE user = ?`).bind(user)));
  await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user).run();
  for (;;) {
    const l = await env.FILES.list({ prefix: `${user}/` });
    if (!l.objects.length) break;
    await env.FILES.delete(l.objects.map((o) => o.key));
  }
}

async function api(req: Request, given: Env, url: URL): Promise<Response> {
  // a copy of the site without the settings (a branch preview) works without accounts
  if (!given.DB || !given.GOOGLE_CLIENT_ID) return no('no accounts here', 404);
  const env: Ready = { ...given, FILES: given.FILES ?? filesInDatabase(given.DB) };
  const path = url.pathname.slice(4);
  const m = req.method;
  // another site cannot make a signed-in browser change anything here
  if (m !== 'GET' && req.headers.get('Origin') !== url.origin) return no('wrong origin', 403);
  if (path === '/session' && m === 'POST') return signIn(req, env);
  const user = await userOf(req, env);
  if (path === '/me' && m === 'GET') return json({ clientId: env.GOOGLE_CLIENT_ID, user });
  if (path === '/session' && m === 'DELETE') {
    await env.DB.prepare('DELETE FROM sessions WHERE hash = ?').bind(await hashOf(tokenOf(req))).run();
    return json({}, 200, cookie('', 0));
  }
  if (!user) return no('not signed in', 401);
  if (path === '/account' && m === 'DELETE') {
    await removeAccount(env, user.id);
    return json({}, 200, cookie('', 0));
  }
  if (path === '/projects' && m === 'GET') {
    const { results } = await env.DB.prepare('SELECT id, name, rev, size, updated FROM projects WHERE user = ? ORDER BY updated DESC').bind(user.id).all();
    return json({ projects: results, max: MAX_ACCOUNT });
  }
  const id = /^\/projects\/([A-Za-z0-9_-]{1,64})$/.exec(path)?.[1];
  if (id && m === 'GET') return open(env, user.id, id);
  if (id && m === 'PUT') return save(req, env, user.id, id);
  if (id && m === 'DELETE') {
    const row = await rowOf(env, user.id, id);
    if (row) {
      await env.DB.prepare('DELETE FROM projects WHERE user = ? AND id = ?').bind(user.id, id).run();
      await env.FILES.delete(row.blob);
    }
    return json({});
  }
  return no('not found', 404);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      return await api(req, env, url);
    } catch (e) {
      console.error(e instanceof Error ? e.message : 'error');
      return no('server error', 500);
    }
  },
};
