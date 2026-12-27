import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// The length of the wires along their curve, against a numeric integration of the catenary, and that
// it changes nothing in the approved quantities. All values here are invented.

const none = () => null;
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: none, setItem: none, removeItem: none };
globalThis.addEventListener ??= none;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: none });
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, addEventListener: none, createElement: () => ({ style: {}, setAttribute: none, appendChild: none, getContext: none }) };
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/network/wireLengths';
    export { lineTakeoff } from './src/network/lineTakeoff';
    export { traceLines } from './src/network/lines';
    export { layoutSpan } from './src/conductors/spanWires';
    export { DOUBLE_CIRCUIT_230 } from './src/core/takeoff';
    export * from './src/core/crs';
    export * from './src/core/lineDesign';
    export { useStore } from './src/core/store';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const CRS = 'prs92-3';
const { rules, towers } = m.DOUBLE_CIRCUIT_230();
const design = { ...m.EMPTY_DESIGN(), wires: { v230: { C: 1500, gwC: 1700, hotC: 1250, hotGwC: 1450 } }, takeoff: rules, towers };
const st = (id, no, e, n, elev, more = {}) => { const p = m.unprojectEN(CRS, 431000 + e, 1652000 + n); return { id, no, name: id, defId: 'dc-deadend', voltage: 'v230', lng: p.lng, lat: p.lat, elev, rotation: 90, manualRot: false, builtAt: 0, ...more }; };
const sp = (id, a, b, more = {}) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0, ...more });
const byId = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
function use(sts, sps, d = design) {
  const [structures, spans] = [byId(sts), byId(sps)];
  m.setActiveCrs(CRS);
  m.setActiveDesign(d);
  m.useStore.setState({ structures, spans, design: d, crs: CRS });
  return { structures, spans, own: m.traceLines(structures, spans)[0].spans, d };
}
const lengths = (p, bundle = 4) => m.wireLengths(p.own, p.structures, p.spans, p.d, bundle);
/** Length of a wire between supports `h` apart in height: the low point by halving, then the slope summed over small steps. */
function integrated(L, h, C) {
  const rise = (x0) => C * (Math.cosh((L - x0) / C) - Math.cosh(x0 / C));
  let [a, b] = [-20000, 20000];
  for (let i = 0; i < 200; i++) { const q = (a + b) / 2; if (rise(q) > h) a = q; else b = q; }
  const N = 20000;
  let sum = 0;
  for (let i = 0; i <= N; i++) sum += (i === 0 || i === N ? 1 : i % 2 ? 4 : 2) * Math.sqrt(1 + Math.sinh(((L * i) / N - a) / C) ** 2);
  return (sum * L) / N / 3;
}
const hilly = () => [st('A', 1, 0, 0, 100), st('B', 2, 320, 40, 165), st('C', 3, 900, -60, 90)];
const two = [sp('ab', 'A', 'B'), sp('bc', 'B', 'C', { C: 1100 })];

test('conductor and OPGW lengths agree with a numeric integration', () => {
  const p = use(hilly(), two);
  let [cond, gw] = [0, 0];
  for (const s of two) {
    const wires = m.layoutSpan(s, p.structures[s.a], p.structures[s.b]).wires;
    for (const w of wires) {
      const len = integrated(w.len, w.b.z - w.a.z, w.kind ? 1700 : s.C ?? 1500);
      // the drawing has its own number of wires in each of the six phases; the quantities count four
      if (w.kind) gw += len; else cond += (len * 4) / (wires.filter((q) => !q.kind).length / 6);
    }
  }
  const got = lengths(p);
  assert.ok(Math.abs(got.conductor - cond) < 1e-4, `${got.conductor} is not ${cond}`);
  assert.ok(Math.abs(got.opgw - gw) < 1e-4, `${got.opgw} is not ${gw}`);
  assert.deepEqual([got.phases, got.usualC, got.usualGw, got.missing], [{ min: 6, max: 6 }, 0, 0, []]);
  assert.ok(got.gw.min === got.gw.max && got.gw.min > 0);
});

test('the wires in a phase are counted by the number the quantities use', () => {
  const p = use(hilly(), two);
  assert.ok(Math.abs(lengths(p, 2).conductor * 2 - lengths(p, 4).conductor) < 1e-6);
  assert.equal(lengths(p, 2).opgw, lengths(p, 4).opgw);
});

test('everyday sag: the hot values do not count, and usual ones are pointed out', () => {
  const p = use(hilly(), two);
  const { hotC: _h, hotGwC: _g, ...everyday } = design.wires.v230;
  assert.equal(lengths(use(hilly(), two, { ...design, wires: { v230: everyday } })).conductor, lengths(p).conductor);
  const bare = lengths(use(hilly(), two, { ...design, wires: {} }));
  assert.deepEqual([bare.usualC, bare.usualGw], [1, 2]);
});

test('a missing ground elevation gives no length', () => {
  const sts = hilly();
  sts[1].elev = 0;
  const got = lengths(use(sts, two));
  assert.deepEqual([got.conductor, got.opgw, got.missing], [null, null, ['B']]);
});

test('the approved quantities stay as they are', () => {
  const p = use(hilly(), two);
  const take = () => m.lineTakeoff([p.structures && ['A', 'B', 'C']], 0, p.structures, p.spans, p.d);
  const before = structuredClone(take());
  const frozen = JSON.stringify([p.structures, p.spans, p.d]);
  lengths(p);
  assert.deepEqual(take(), before);
  assert.equal(JSON.stringify([p.structures, p.spans, p.d]), frozen);
  // length on the ground, six phases of four, and 5%
  const L = Math.hypot(320, 40) + Math.hypot(580, 100);
  assert.ok(Math.abs(before.conductor.total - L * 24 * 1.05) < 0.01);
  assert.ok(Math.abs(before.opgw.total - L * 2 * 1.05) < 0.01);
});
