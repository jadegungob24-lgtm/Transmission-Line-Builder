import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';

const mod = { exports: {} };
new Function('module', 'exports', buildSync({
  stdin: { contents: "export * from './src/core/criteria'; export * from './src/core/lineDesign'", resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false,
}).outputFiles[0].text)(mod, mod.exports);
const m = mod.exports;
const again = (d) => m.readDesign(JSON.parse(JSON.stringify(d)));

test('a design without the new values reads as before', () => {
  const d = again(m.EMPTY_DESIGN());
  for (const k of ['rowGap', 'basis', 'cases', 'record', 'library', 'wireOf']) assert.ok(!(k in d), k);
});

test('confirmed holds only while the value stays the same', () => {
  let d = { ...m.EMPTY_DESIGN(), objectGap: 4 };
  assert.equal(m.basisState(d, 'objectGap'), 'assumed');
  d = m.confirmCriterion(d, 'objectGap', true, 'A. Engineer');
  assert.equal(m.basisState(d, 'objectGap'), 'confirmed');
  assert.equal(m.basisState(again(d), 'objectGap'), 'confirmed', 'also after saving and opening');
  assert.equal(m.basisState({ ...d, objectGap: 5 }, 'objectGap'), 'changed');
  assert.equal(m.basisState({ ...d, surveyGap: 80 }, 'objectGap'), 'confirmed', 'another value does not matter');
  assert.equal(m.basisState(m.confirmCriterion(d, 'objectGap', false), 'objectGap'), 'assumed');
});

test('sag constants and clearances are confirmed apart', () => {
  let d = { ...m.EMPTY_DESIGN(), wires: { v230: { C: 1500, clearance: 9 } } };
  d = m.confirmCriterion(m.confirmCriterion(d, 'wires:v230', true), 'clearance', true);
  const taller = { ...d, wires: { v230: { C: 1500, clearance: 10 } } };
  assert.equal(m.basisState(taller, 'wires:v230'), 'confirmed');
  assert.equal(m.basisState(taller, 'clearance'), 'changed');
});

test('damaged values are left out, one case for each use', () => {
  const d = again({ ...m.EMPTY_DESIGN(), rowGap: -2, cases: [{ id: 'a', name: 'Hot', use: 'hot', temp: 80, state: 'final' }, { id: 'b', name: 'Other', use: 'hot', temp: 900 }, { id: 'a', name: 'Double' }],
    library: [{ id: 'w', name: 'X', kind: 'cond', area: 400 }], wireOf: { v230: { cond: 'w', bundle: 2.5 }, nonsense: { bundle: 2 } } });
  assert.deepEqual(d.cases, [{ id: 'a', name: 'Hot', temp: 80, state: 'final', use: 'hot' }, { id: 'b', name: 'Other', state: 'final' }]);
  assert.ok(!('rowGap' in d) && !('library' in d) && !('wireOf' in d));
});

test('a hot value has to be a real one', () => {
  const sp = { id: 'x', a: 'a', b: 'b', voltage: 'v230', slotsA: [], slotsB: [] };
  const with_ = (w) => ({ ...m.EMPTY_DESIGN(), wires: { v230: w } });
  assert.equal(m.hotKnown(sp, 'cond', with_({ C: 1500 })), false);
  assert.equal(m.hotKnown(sp, 'cond', with_({ C: 1500, hotC: 1200 })), true);
  assert.equal(m.hotKnown({ ...sp, C: 1000 }, 'cond', with_({ hotC: 1200 })), false, 'its own everyday wire hangs lower than the hot line');
  assert.equal(m.hotKnown({ ...sp, C: 1000, hotC: 900 }, 'cond', with_({})), true);
  assert.equal(m.hotKnown(sp, 'cond', with_({ C: 1500, hotC: 1600 })), false, 'less sag than everyday is a mistake');
  assert.equal(m.hotKnown({ ...sp, C: 1000, hotC: 1100 }, 'cond', with_({})), false);
});

test('one name for the conductor of a voltage', () => {
  const w = { id: 'w', name: 'Wire A', kind: 'cond', area: 400, dia: 28, weight: 1.6, modulus: 7000, expansion: 2e-5, strength: 14000 };
  const d = again({ ...m.EMPTY_DESIGN(), library: [w], wireOf: { v230: { cond: 'w', bundle: 4 } } });
  assert.equal(m.conductorName(d, 'v230'), '4 × Wire A');
  assert.equal(m.conductorName(m.EMPTY_DESIGN(), 'v230'), '2 × 795 MCM ACSR');
});

test('a confirmed clearance stays so in any order of voltages, and when only sag constants are added', () => {
  const d = m.confirmCriterion({ ...m.EMPTY_DESIGN(), wires: { v230: { clearance: 9 }, v69: { clearance: 8 } } }, 'clearance', true);
  assert.equal(m.basisState(again(d), 'clearance'), 'confirmed');
  assert.equal(m.basisState({ ...d, wires: { ...d.wires, v138: { C: 1400 } } }, 'clearance'), 'confirmed');
});
