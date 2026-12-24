// A picture as flat coloured shapes. A DWG can only point at a picture file, which is lost as
// soon as the drawing is sent to someone; shapes stay in the drawing.

type P = [x: number, y: number];
/** Painted in order, each over the ones before. Measured in widths of the picture, y down. */
export interface Art { h: number; fills: { color: number; rings: P[][] }[] }

const MAX_COLORS = 16;
/** Colours closer than this are painted as one. */
const NEAR = 44;
/** How far an outline may be off (pixels), and the smallest patch kept (square pixels). */
const TOL = 0.8;
const SPECK = 6;
const MAX_POINTS = 30_000;

/** The main colours, and which one each pixel gets; 255 where the picture is see-through. */
function reduce(px: Uint8ClampedArray, w: number): { colors: number[][]; of: Uint8Array } {
  const n = px.length / 4;
  const bins = new Map<number, number[]>();
  const solid = new Uint8Array(n);
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    if (px[i * 4 + 3] < 128) continue;
    solid[i] = 1;
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = px[i * 4 + c];
    const [r, g, b] = [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bin = bins.get(key);
    if (bin) { bin[0]++; bin[1] += r; bin[2] += g; bin[3] += b; } else bins.set(key, [1, r, g, b]);
  }
  const far = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const colors: number[][] = [];
  // the most used first, so the blends along an edge never become a colour of their own
  for (const [k, r, g, b] of [...bins.values()].sort((p, q) => q[0] - p[0])) {
    const c = [r / k, g / k, b / k];
    if (colors.length < MAX_COLORS && colors.every((q) => far(c, q) > NEAR) && (k > n * 0.002 || !colors.length)) colors.push(c);
  }
  const of = new Uint8Array(n).fill(255);
  const known = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    if (!solid[i]) continue;
    const c = [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]];
    const key = (c[0] << 16) | (c[1] << 8) | c[2];
    let best = known.get(key);
    if (best == null) {
      best = colors.reduce((m, q, j) => (far(c, q) < far(c, colors[m]) ? j : m), 0);
      known.set(key, best);
    }
    of[i] = best;
  }
  return { colors, of: sharp(rgb, colors, of, w) };
}

/** The soft edge between two colours goes to the nearer of the two, or it would become a thin line of a third. */
function sharp(rgb: Uint8Array, colors: number[][], of: Uint8Array, w: number): Uint8Array {
  const out = of.slice();
  const h = of.length / w;
  const ways = [2, 4, 6].flatMap((d) => [[d, 0], [0, d], [d, d], [d, -d]]);
  for (let i = 0; i < of.length; i++) {
    if (of[i] === 255) continue;
    const [x, y] = [i % w, Math.floor(i / w)];
    let most = 0;
    for (const [dx, dy] of ways) {
      if (x < dx || x + dx >= w || y < Math.abs(dy) || y + Math.abs(dy) >= h) continue;
      const [a, b] = [of[i + dy * w + dx], of[i - dy * w - dx]];
      if (a === b || a === 255 || b === 255 || a === of[i] || b === of[i]) continue;
      const [p, q] = [colors[a], colors[b]];
      let len = 0;
      let dot = 0;
      for (let c = 0; c < 3; c++) { len += (q[c] - p[c]) ** 2; dot += (rgb[i * 3 + c] - p[c]) * (q[c] - p[c]); }
      const k = dot / len;
      if (len <= most || k < 0 || k > 1) continue;
      let off = 0;
      for (let c = 0; c < 3; c++) off += (rgb[i * 3 + c] - p[c] - k * (q[c] - p[c])) ** 2;
      if (off < 30 ** 2) { most = len; out[i] = k < 0.5 ? a : b; }
    }
  }
  return out;
}

/** Outlines of the pixels that are in, holes included, corner by corner. */
function outlines(inside: (x: number, y: number) => boolean, w: number, h: number): P[][] {
  // each edge runs with the inside on its right; 0 east, 1 south, 2 west, 3 north
  const W = w + 1;
  const edges = new Uint8Array(W * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!inside(x, y)) continue;
    if (!inside(x, y - 1)) edges[y * W + x] |= 1;
    if (!inside(x + 1, y)) edges[y * W + x + 1] |= 2;
    if (!inside(x, y + 1)) edges[(y + 1) * W + x + 1] |= 4;
    if (!inside(x - 1, y)) edges[(y + 1) * W + x] |= 8;
  }
  const step = [1, W, -1, -W];
  const rings: P[][] = [];
  for (let s = 0; s < edges.length; s++) {
    while (edges[s]) {
      const ring: P[] = [];
      let at = s;
      let d = [0, 1, 2, 3].find((k) => edges[s] & (1 << k))!;
      let was = -1;
      do {
        edges[at] &= ~(1 << d);
        if (d !== was) ring.push([at % W, Math.floor(at / W)]);
        was = d;
        at += step[d];
        // right first, so patches that only touch at a corner stay apart
        const next = [(d + 1) % 4, d, (d + 3) % 4].find((k) => edges[at] & (1 << k));
        if (next == null) break;
        d = next;
      } while (at !== s || edges[at]);
      rings.push(ring);
    }
  }
  return rings;
}

const area = (r: P[]) => Math.abs(r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

/** A closed outline with fewer corners, never more than TOL off. */
function simpler(ring: P[]): P[] {
  const keep = new Uint8Array(ring.length + 1);
  const pts = [...ring, ring[0]];
  let mid = 0;
  pts.forEach((p, i) => { if (Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) > Math.hypot(pts[mid][0] - pts[0][0], pts[mid][1] - pts[0][1])) mid = i; });
  keep[0] = keep[mid] = 1;
  const todo = [[0, mid], [mid, pts.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop()!;
    const [dx, dy] = [pts[b][0] - pts[a][0], pts[b][1] - pts[a][1]];
    const len = Math.hypot(dx, dy) || 1;
    let far = TOL;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const off = Math.abs((pts[i][0] - pts[a][0]) * dy - (pts[i][1] - pts[a][1]) * dx) / len;
      if (off > far) { far = off; at = i; }
    }
    if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return ring.filter((_, i) => keep[i]);
}

/** Null when the picture is too busy to draw at this size, such as a photo: try it smaller. */
export function trace(px: Uint8ClampedArray, w: number, h: number): Art | null {
  const { colors, of } = reduce(px, w);
  const count = colors.map(() => 0);
  for (const c of of) if (c < 255) count[c]++;
  const order = colors.map((_, i) => i).filter((i) => count[i]).sort((a, b) => count[b] - count[a]);
  const rank = new Uint8Array(256).fill(0);
  order.forEach((c, i) => { rank[c] = i + 1; });
  let points = 0;
  const fills: Art['fills'] = [];
  for (const [i, c] of order.entries()) {
    // every colour also runs on under the later ones, so no gaps show between them
    const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && rank[of[y * w + x]] > i;
    const rings = outlines(inside, w, h).filter((r) => area(r) >= SPECK).map(simpler).filter((r) => r.length > 2);
    points += rings.reduce((n, r) => n + r.length, 0);
    if (points > MAX_POINTS) return null;
    const [r, g, b] = colors[c].map(Math.round);
    if (rings.length) fills.push({ color: (r << 16) | (g << 8) | b, rings: rings.map((q) => q.map(([x, y]): P => [x / w, y / w])) });
  }
  return { h: h / w, fills };
}
