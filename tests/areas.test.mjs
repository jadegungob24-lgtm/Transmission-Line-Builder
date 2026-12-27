import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// Restricted areas: what lies in them, and what the check says. All coordinates, names and values here are invented.

const none = () => null;
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: none, setItem: none, removeItem: none };
globalThis.addEventListener ??= none;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: none });
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, addEventListener: none, createElement: () => ({ style: {}, setAttribute: none, appendChild: none, getContext: none }) };
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/network/areas';
    export * from './src/network/checks';
    export * from './src/core/crs';
    export * from './src/ui/areaDraft';
    export { trackLines } from './src/network/corridor';
    export { useStore } from './src/core/store';
    export * from './src/core/lineDesign';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const CRS = 'prs92-3';
const at = (e, n) => m.unprojectEN(CRS, 431000 + e, 1652000 + n);
const st = (id, no, e, n, more = {}) => { const p = at(e, n); return { id, no, name: id, defId: 'dc-deadend', voltage: 'v230', lng: p.lng, lat: p.lat, elev: 100, rotation: 90, manualRot: false, builtAt: 0, ...more }; };
const sp = (id, a, b, more = {}) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0, ...more });
const byId = (l) => Object.fromEntries(l.map((x) => [x.id, x]));

const p = (lng, lat) => ({ lng, lat });
const area = (id, kind, corners, more = {}) => ({ id, kind, name: `Area ${id}`, ring: corners.map(([e, n]) => at(e, n)), ...more });
const box = (e, n, w, h) => [[e, n], [e + w, n], [e + w, n + h], [e, n + h]];
function run(areas, sts = [st('A', 1, 0, 0), st('B', 2, 300, 0), st('C', 3, 600, 0)]) {
  m.setActiveCrs(CRS);
  const q = { structures: byId(sts), spans: byId(sts.slice(1).map((s, i) => sp(`s${i}`, sts[i].id, s.id))), design: { ...m.EMPTY_DESIGN(), ...(areas ? { areas } : {}) }, crossings: {}, zones: {}, notes: {}, crs: CRS, meta: {}, rowMinM: 0 };
  m.useStore.setState({ structures: q.structures, spans: q.spans, design: q.design, crs: CRS });
  return { q, l: m.areaChecks(q, m.lineIndex(q)) };
}

test('a place in a ring: concave, on the edge, on a corner', () => {
  const u = [p(0, 0), p(6, 0), p(6, 6), p(4, 6), p(4, 2), p(2, 2), p(2, 6), p(0, 6)];
  for (const [x, y, inside] of [[1, 5, true], [5, 5, true], [3, 1, true], [3, 5, false], [3, 2, true], [4, 4, true], [0, 0, true], [6, 6, true], [3, 6, false], [-1, 0, false], [7, 2, false], [-1, 2, false], [-1, 6, false]]) {
    assert.equal(m.inRing(p(x, y), u), inside, `${x}, ${y}`);
    assert.equal(m.inRing(p(x, y), [...u].reverse()), inside, `${x}, ${y} the other way round`);
    assert.equal(m.areasAt(p(x, y), [{ id: 'u', kind: 'no', name: 'U', ring: u }]).length, inside ? 1 : 0);
  }
  assert.ok(m.inRing(m.labelPoint(u), u));
  assert.equal(m.crossesItself(u), false);
  assert.equal(m.crossesItself([p(0, 0), p(1, 1), p(1, 0), p(0, 1)]), true);
});

test('of several areas at a place, the one without structures comes first', () => {
  const ring = [p(0, 0), p(1, 0), p(1, 1)];
  assert.deepEqual(m.areasAt(p(0.9, 0.5), [{ id: 'a', kind: 'cost', name: 'a', ring }, { id: 'b', kind: 'no', name: 'b', ring }]).map((a) => a.id), ['b', 'a']);
  assert.deepEqual(m.areasAt(p(0, 0), undefined), []);
});

test('no areas, no records', () => {
  assert.deepEqual(run(undefined).l, []);
  assert.deepEqual(run([]).l, []);
});

test('fail, warning and what is missing', () => {
  const { l, q } = run([area('n', 'no', box(-20, -20, 40, 40), { reason: 'Fish pond' }), area('c', 'cost', box(280, -20, 40, 40), { reason: 'Rock' }), area('m', 'must', box(1000, 0, 50, 50)), area('k', 'must', box(580, -20, 40, 40))]);
  assert.deepEqual(l.map((r) => [r.key, r.status]), [['area-n-A', 'fail'], ['area-c-B', 'warn'], ['area-m', 'warn']]);
  assert.match(l[0].detail, /Fish pond/);
  assert.match(l[1].detail, /Rock/);
  assert.equal(l[0].line, 's0');
  assert.deepEqual(l[0].sel, { kind: 'structure', id: 'A' });
  for (const r of l) {
    assert.equal(r.type, 'area');
    assert.ok(r.place && r.steps.some((s) => /Only the centre/.test(s)));
    assert.doesNotMatch(JSON.stringify(r), /undefined|NaN|—/);
  }
  // they are part of all checks
  assert.equal(m.projectChecks(q, m.lineIndex(q), new Map()).filter((r) => r.type === 'area').length, 3);
});

test('one pass record when no area without structures is broken', () => {
  const far = [area('n', 'no', box(100, 100, 50, 50)), area('o', 'no', box(100, 300, 50, 50))];
  assert.deepEqual(run(far).l.map((r) => [r.key, r.status]), [['area', 'pass']]);
  // nothing was checked without structures, and a warning about cost is no pass for it
  assert.deepEqual(run(far, []).l, []);
  assert.deepEqual(run([area('c', 'cost', box(100, 100, 50, 50))]).l, []);
});

test('the ring along a line, and shapes that can be used', () => {
  const { q } = run([]);
  const [t] = m.trackLines(q.structures, q.spans);
  const r = m.stretchRing(t, q.spans, 100, 500, 30, 10);
  assert.ok(m.inRing(at(200, 29), r.ring) && m.inRing(at(200, -9), r.ring));
  assert.ok(!m.inRing(at(200, 31), r.ring) && !m.inRing(at(200, -11), r.ring) && !m.inRing(at(99, 0), r.ring) && !m.inRing(at(501, 0), r.ring));
  assert.ok(m.stretchRing(t, q.spans, 100, 500, 0, 0).error);
  const it = (kind, coords) => ({ id: 'i', kind, name: 'Pond — 2 ha', coords });
  const ring = [[121, 15], [121.1, 15], [121.1, 15.1], [121, 15]];
  assert.equal(m.shapeRing(it('area', [ring])).ring.length, 3);
  assert.equal(m.shapeRing(it('line', ring)).ring.length, 3);
  assert.equal(m.shapeRing(it('line', ring.slice(0, 3))), null);
  assert.equal(m.shapeRing(it('pin', [121, 15])), null);
  assert.match(m.shapeRing(it('area', [Array.from({ length: 5001 }, (_, i) => [121 + Math.cos(i / 800) / 9, 15 + Math.sin(i / 800) / 9])])).error, /5001 corners/);
  assert.equal(m.closedShapes([{ id: 'o', name: 'File', visible: true, items: [it('area', [ring, ring])], bounds: [0, 0, 0, 0] }])[0].name, 'Pond');
});

test('2,000 structures with 50 areas stay quick', () => {
  const sts = Array.from({ length: 2000 }, (_, i) => st(`T${i}`, i + 1, i * 50, 0));
  const areas = Array.from({ length: 50 }, (_, i) => area(`a${i}`, ['no', 'cost', 'must'][i % 3], Array.from({ length: 200 }, (_, k) => [i * 2000 + 300 * Math.cos((k / 200) * 2 * Math.PI), 300 * Math.sin((k / 200) * 2 * Math.PI)])));
  const { q } = run(areas, sts);
  const idx = m.lineIndex(q);
  const t0 = performance.now();
  const l = m.areaChecks(q, idx);
  const ms = performance.now() - t0;
  assert.ok(l.length > 100);
  console.log(`      ${ms.toFixed(0)} ms`);
  assert.ok(ms < 1000, `${ms} ms`);
});

test('an area along a line holds the structures at both its ends', () => {
  const { q } = run([], [st('A', 1, 0, 0), st('B', 2, 263.7, 91.3), st('C', 3, 541.1, 240.9), st('D', 4, 803.3, 251.7)]);
  const [t] = m.trackLines(q.structures, q.spans);
  for (let i = 0; i < t.x.length; i++) for (let j = i + 1; j < t.x.length; j++) {
    const { ring } = m.stretchRing(t, q.spans, t.x[i], t.x[j], 20, 20);
    assert.deepEqual(t.route.filter((id) => m.inRing(q.structures[id], ring)), t.route.slice(i, j + 1), `${i} to ${j}`);
  }
});
