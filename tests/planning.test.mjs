import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';

const mod = { exports: {} };
new Function('module', 'exports', buildSync({
  stdin: { contents: "export * from './src/core/planning'; export * from './src/core/lineDesign'; export * from './src/network/accepted'", resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false,
}).outputFiles[0].text)(mod, mod.exports);
const m = mod.exports;
const again = (d) => m.readDesign(JSON.parse(JSON.stringify(d)));
const p = (lng, lat) => ({ lng, lat });

test('a design without these values reads as before', () => {
  for (const k of ['corridor', 'areas', 'accepted', 'heightRule']) assert.ok(!(k in again(m.EMPTY_DESIGN())), k);
});

test('they come back as saved, and damaged ones are left out', () => {
  const good = {
    corridor: [{ id: 'c', a: p(121, 15), b: p(121.1, 15), left: 15, right: 20 }], heightRule: { m: 60, source: 'Rule A' },
    areas: [{ id: 'q', kind: 'no', name: 'Pond', ring: [p(121, 15), p(121.1, 15), p(121.1, 15.1)] }],
    accepted: { 'ground-x': { by: 'A', reason: 'Fence', date: '2026-01-02', of: 'abc' } },
  };
  const d = again({ ...m.EMPTY_DESIGN(), ...good });
  for (const k of Object.keys(good)) assert.deepEqual(d[k], good[k], k);
  const bad = again({ ...m.EMPTY_DESIGN(), corridor: [{ ...good.corridor[0], left: -1 }], areas: [{ ...good.areas[0], ring: [p(1, 1)] }, { ...good.areas[0], kind: 'toString' }], accepted: { x: { by: 'A', date: '2026-01-02', of: 'b' } }, heightRule: { m: 'x' } });
  for (const k of Object.keys(good)) assert.ok(!(k in bad), k);
});

test('an acceptance holds only for the same finding, and never for one not evaluated', () => {
  const r = { key: 'k', type: 'ground', status: 'fail', what: 'w', detail: 'd', actual: '8 m', allowed: '9 m', steps: [] };
  const q = { k: { by: 'A', reason: 'r', date: '2026-01-02', of: m.findingCode(r) } };
  assert.ok(m.acceptance(r, q).now);
  assert.ok(m.acceptance({ ...r, actual: '7 m' }, q).old);
  assert.deepEqual(m.acceptance({ ...r, status: 'none' }, q), {});
  assert.deepEqual(m.acceptance(r, undefined), {});
});

test('the owner of a crossed line is kept', () => {
  const c = { id: 'x', lng: 121, lat: 15, z: 100, kv: 69, note: 'n', owner: ' Utility B ' };
  assert.equal(m.readCrossings({ x: c }).x.owner, 'Utility B');
  assert.ok(!('owner' in m.readCrossings({ x: { ...c, owner: 5 } }).x));
});
