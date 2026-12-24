// Checks the signed proof ("ID token") that Google gives the browser after a sign-in:
// signed by Google, made for this app, and still valid.

const CERTS = 'https://www.googleapis.com/oauth2/v3/certs';
type Key = JsonWebKey & { kid?: string };
let keys: Key[] = [];
let until = 0;
let asked = 0;

async function keyOf(kid: string, certs: string): Promise<Key | undefined> {
  const now = Date.now();
  const found = now < until ? keys.find((k) => k.kid === kid) : undefined;
  // Google changes its keys now and then; an unknown one is looked up at most every 10 s
  if (found || (now < until && now - asked < 10_000)) return found;
  asked = now;
  const r = await fetch(certs);
  if (!r.ok) throw new Error('Google keys unavailable');
  keys = ((await r.json()) as { keys: Key[] }).keys;
  until = now + Number(/max-age=(\d+)/.exec(r.headers.get('Cache-Control') ?? '')?.[1] ?? 3600) * 1000;
  return keys.find((k) => k.kid === kid);
}

const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const part = (s: string) => JSON.parse(new TextDecoder().decode(bytes(s)));

export async function verifyGoogle(token: string, clientId: string, certs = CERTS): Promise<{ id: string; email: string; name: string } | null> {
  const p = token.split('.');
  if (p.length !== 3) return null;
  let head: any, d: any, sig: Uint8Array;
  try { head = part(p[0]); d = part(p[1]); sig = bytes(p[2]); } catch { return null; }
  if (head?.alg !== 'RS256' || typeof head.kid !== 'string') return null;
  const key = await keyOf(head.kid, certs);
  if (!key) return null;
  const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const k = await crypto.subtle.importKey('jwk', { kty: key.kty, n: key.n, e: key.e }, rsa, false, ['verify']);
  if (!(await crypto.subtle.verify(rsa, k, sig as BufferSource, new TextEncoder().encode(`${p[0]}.${p[1]}`)))) return null;
  const now = Date.now() / 1000;
  if (d.iss !== 'https://accounts.google.com' && d.iss !== 'accounts.google.com') return null;
  if (d.aud !== clientId || typeof d.exp !== 'number' || d.exp < now || typeof d.iat !== 'number' || d.iat > now + 300) return null;
  if (typeof d.sub !== 'string' || !/^\d{1,40}$/.test(d.sub) || typeof d.email !== 'string' || d.email_verified !== true) return null;
  return { id: d.sub, email: d.email, name: typeof d.name === 'string' && d.name ? d.name.slice(0, 100) : d.email };
}
