import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

// Run the actual geometry, survey, zone and warning code without browser storage.
const result = await build({
  stdin: { contents: `
    export { computeProfile, lowSpan } from './src/network/profile';
    export { setActiveGround } from './src/core/surveyGround';
    export { pointAt } from './src/ui/profile/at';
  `, resolveDir: process.cwd() },
  plugins: [{
    name: 'test-labels',
    setup(api) {
      api.onLoad({ filter: /core[\\/]store\.ts$/ }, () => ({ contents: 'export const structureTag = s => s.id' }));
    },
  }],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { computeProfile, lowSpan, setActiveGround, pointAt } =
  await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));

const tower = (id, lng) => ({ id, lng, lat: 14, elev: 10, defId: 'dc-suspension', voltage: 'v230', rotation: 90 });
const ends = { a: tower('a', 121), b: tower('b', 121.002) };
const span = { id: 's', a: 'a', b: 'b', voltage: 'v230', slotsA: [], slotsB: [] };
const zones = { on: new Map(), lost: [] };
const flat = () => 10;
const gap = lng => lng > 121.0013 && lng < 121.0017;
const partial = lng => gap(lng) ? null : 10;
const ridge = lng => lng > 121.0003 && lng < 121.0006 ? 35 : partial(lng);
const profile = (ground, route = ['a', 'b'], map = zones, cache = new Map()) =>
  computeProfile(route, ends, { s: span }, ground, cache, { zones: map });

test('complete terrain needs no warning', () => {
  assert.deepEqual(lowSpan(span, ends, zones, flat), []);
  assert.ok(profile(flat).minClear);
});
test('unknown ground cannot pass or generate a fictional shortfall', () => {
  for (const ground of [partial, () => null]) {
    const rows = lowSpan(span, ends, zones, ground);
    assert.deepEqual(rows.map(r => r.incomplete), [true]);
  }
  assert.equal(profile(() => null).minClear, null);
  assert.equal(profile(() => null).below, 0);
});
test('a known violation survives missing data elsewhere', () => {
  const rows = lowSpan(span, ends, zones, ridge);
  assert.deepEqual(rows.map(r => r.incomplete), [true, false]);
  assert.ok(rows[1].clear < rows[1].target);
  const p = profile(ridge);
  assert.equal(p.below, 1);
  assert.equal(p.minClear.pt.clear, rows[1].clear);
  assert.equal(pointAt(p, p.length * .75).pt.known, false);
});
test('retry replaces missing samples in the profile cache', () => {
  const cache = new Map();
  const read = g => profile(g, ['a', 'b'], zones, cache).spans[0];
  assert.equal(read(partial).incomplete, true);
  assert.equal(read(flat).incomplete, false);
});
test('missing support elevation prevents a clearance verdict', () => {
  const st = { ...ends, a: { ...ends.a, elev: 0 } };
  assert.deepEqual(lowSpan(span, st, zones, flat).map(r => r.incomplete), [true]);
});
test('fully surveyed intervals work offline and isolated survey points still count', () => {
  const st = structuredClone(ends);
  for (const s of Object.values(st)) s.survey = { lng: s.lng, lat: s.lat, z: 10 };
  try {
    setActiveGround([1,2,3,4].map(i => [121 + i * .0004, 14, 10]));
    assert.deepEqual(lowSpan(span, st, zones, () => null), []);
    setActiveGround([[121.001, 14, 35]]);
    assert.deepEqual(lowSpan(span, st, zones, () => null).map(r => r.incomplete), [true, false]);
  } finally { setActiveGround([]); }
});
test('narrow zone is checked in both directions with a separate terrain gap', () => {
  const z = { id: 'z', t0: .212, t1: .213, clearance: 40, use: 'road' };
  const map = { on: new Map([['s', [z]]]), lost: [] };
  for (const route of [['a','b'], ['b','a']]) {
    const p = profile(partial, route, map);
    assert.equal(p.minClear.pt.need, 40);
    assert.equal(p.below, 1);
    assert.equal(p.spans[0].incomplete, true);
  }
});
