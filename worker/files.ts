import type { Bucket, Database } from './index';

// Keeps the projects in the database instead of R2, which wants a payment card. A value in
// D1 can be 2 MB at most, so a project is cut into pieces.

const PIECE = 600_000; // characters, at most 3 bytes each

export const filesInDatabase = (db: Database): Bucket => ({
  async put(key, v) {
    const text = new TextDecoder().decode(v);
    const pieces: string[] = [];
    for (let i = 0; i < text.length;) {
      let to = Math.min(text.length, i + PIECE);
      const c = text.charCodeAt(to - 1);
      if (to < text.length && c >= 0xd800 && c <= 0xdbff) to--; // never cut one character in two
      pieces.push(text.slice(i, to));
      i = to;
    }
    await db.batch(pieces.map((p, n) => db.prepare('INSERT INTO files (key, n, data) VALUES (?, ?, ?)').bind(key, n, p)));
  },
  async get(key) {
    const { results } = await db.prepare('SELECT data FROM files WHERE key = ? ORDER BY n').bind(key).all<{ data: string }>();
    return results.length ? { body: new Response(results.map((r) => r.data).join('')).body! } : null;
  },
  async delete(keys) {
    const list = [keys].flat();
    if (list.length) await db.batch(list.map((k) => db.prepare('DELETE FROM files WHERE key = ?').bind(k)));
  },
  async list({ prefix }) {
    const { results } = await db.prepare('SELECT DISTINCT key FROM files WHERE substr(key, 1, ?) = ? LIMIT 50').bind(prefix.length, prefix).all<{ key: string }>();
    return { objects: results, truncated: false };
  },
});
