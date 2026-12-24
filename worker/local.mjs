// Runs the online part on this computer: `npm run trial`. The database is a SQLite file and
// the projects are files, both in .trial; nothing goes to Cloudflare. The real site uses D1
// and R2, which answer the same calls.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const port = Number(process.env.PORT ?? 5173);
const dir = path.resolve(process.env.TRIAL_DIR ?? '.trial');
const files = path.join(dir, 'files');
fs.mkdirSync(files, { recursive: true });
const config = JSON.parse(fs.readFileSync('wrangler.trial.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));

const db = new DatabaseSync(path.join(dir, 'accounts.sqlite'));
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'users'").get()) db.exec(fs.readFileSync('worker/migrations/0001_accounts.sql', 'utf8'));
db.exec(fs.readFileSync('worker/migrations/0002_files.sql', 'utf8'));
const prepare = (sql) => {
  const st = db.prepare(sql);
  let args = [];
  const s = {
    bind: (...v) => { args = v; return s; },
    first: async () => st.get(...args) ?? null,
    all: async () => ({ results: st.all(...args) }),
    run: async () => ({ meta: { changes: Number(st.run(...args).changes) } }),
  };
  return s;
};
const DB = {
  prepare,
  batch: async (list) => {
    db.exec('BEGIN');
    try { const out = []; for (const s of list) out.push(await s.run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
  },
};
const at = (key) => path.join(files, encodeURIComponent(key));
const FILES = {
  put: async (key, v) => fs.writeFileSync(at(key), Buffer.from(v)),
  get: async (key) => (fs.existsSync(at(key)) ? { body: Readable.toWeb(fs.createReadStream(at(key))) } : null),
  delete: async (keys) => { for (const k of [keys].flat()) fs.rmSync(at(k), { force: true }); },
  list: async ({ prefix }) => ({ objects: fs.readdirSync(files).map(decodeURIComponent).filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
};
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', png: 'image/png', svg: 'image/svg+xml', woff2: 'font/woff2', json: 'application/json' };
const ASSETS = {
  fetch: async (req) => {
    const root = path.resolve(process.env.DIST ?? 'dist');
    let f = path.resolve(root, `.${decodeURIComponent(new URL(req.url).pathname)}`);
    if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(root, 'index.html');
    return new Response(fs.readFileSync(f), { headers: { 'Content-Type': TYPES[f.split('.').pop()] ?? 'application/octet-stream' } });
  },
};

const out = path.join(dir, 'worker.mjs');
await build({ entryPoints: ['worker/index.ts'], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'error' });
const worker = (await import(pathToFileURL(out).href)).default;
const env = { ASSETS, DB, ...(process.env.FILES_IN_DB ? {} : { FILES }), ...(process.env.MAX_USERS ? { MAX_USERS: process.env.MAX_USERS } : {}), ...config.vars, ...(process.env.GOOGLE_CERTS ? { GOOGLE_CERTS: process.env.GOOGLE_CERTS } : {}) };

http.createServer(async (q, r) => {
  try {
    const parts = [];
    for await (const c of q) parts.push(c);
    const body = q.method === 'GET' || q.method === 'HEAD' ? undefined : Buffer.concat(parts);
    const res = await worker.fetch(new Request(`http://${q.headers.host}${q.url}`, { method: q.method, headers: q.headers, body }), env);
    r.writeHead(res.status, Object.fromEntries(res.headers));
    if (res.body) Readable.fromWeb(res.body).pipe(r); else r.end();
  } catch (e) {
    console.error(e);
    r.writeHead(500).end();
  }
}).listen(port, 'localhost', () => console.log(`Accounts trial: http://localhost:${port}`));
