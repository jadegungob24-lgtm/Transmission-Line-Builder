import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';

// Reading the Design criteria window. All values and names here are invented.

const mod = { exports: {} };
new Function('module', 'exports', buildSync({
  stdin: { contents: "export * from './src/core/criteria'; export * from './src/core/lineDesign'; export * from './src/ui/criteriaDraft'", resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false,
}).outputFiles[0].text)(mod, mod.exports);
const m = mod.exports;

const LINES = ['v230'];
const again = (d) => m.readDesign(JSON.parse(JSON.stringify(d)));
const base = (more = {}) => ({ ...m.EMPTY_DESIGN(), wires: { v230: { C: 1500, clearance: 9, uses: { road: 10 } } }, ...more });
const read = (d, change = {}, lines = LINES) => m.readCriteriaDraft(d, { ...m.criteriaDraft(d, lines), ...change }, lines);
/** The basis of a group with the confirmation asked for. */
const ask = (d, id, more = {}) => ({ [id]: { ...m.basisDraft(d, id), ok: 'confirm', ...more } });
const filled = (d, temps, more = {}) => m.criteriaDraft(d, LINES).cases.map((c) => ({ ...c, temp: temps[c.use] ?? '', ...more[c.use] }));

test('nothing typed changes nothing', () => {
  const d = base();
  const r = read(d);
  assert.equal(r.changed, false);
  assert.deepEqual(r.errors, {});
  assert.deepEqual(r.next, d);
  assert.ok(!('cases' in r.next), 'the starting cases are not saved');
  assert.deepEqual(m.criteriaDraft(d, LINES).cases.map((c) => c.temp), ['', '', '', '']);
});

test('valid values are read into the design', () => {
  const r = read(base(), { ground: { v230: '9.5' }, cross: { 138: '3' }, objectGap: ' 4 ', surveyGap: '80', rowGap: '0' });
  assert.deepEqual(r.errors, {});
  assert.equal(r.changed, true);
  assert.deepEqual(r.next.wires.v230, { C: 1500, clearance: 9.5, uses: { road: 10 } });
  assert.equal(r.next.crossMin['138'], 3);
  assert.deepEqual([r.next.objectGap, r.next.surveyGap, r.next.rowGap], [4, 80, 0]);
  assert.deepEqual(again(r.next), again(again(r.next)));
});

test('values that can not be read are pointed out', () => {
  const r = read(base(), { ground: { v230: 'x' }, cross: { 138: '-1' }, objectGap: '0', surveyGap: '0.5', rowGap: '1001', cases: filled(base(), { hot: '900' }, { wind: { wind: '-3' }, cold: { name: ' ' } }) });
  assert.deepEqual(Object.keys(r.errors).sort(), ['cases.0.temp', 'cases.2.name', 'cases.3.wind', 'clearance.v230', 'crossings.138', 'objectGap', 'rowGap', 'surveyGap']);
});

test('emptied values are taken away, or go back to the standard one', () => {
  const r = read(base({ objectGap: 4, rowGap: 12, surveyGap: 80 }), { ground: { v230: '' }, cross: { 138: '' }, objectGap: '', surveyGap: '', rowGap: ' ' });
  assert.deepEqual(r.errors, {});
  assert.ok(!('objectGap' in r.next) && !('rowGap' in r.next) && !('clearance' in r.next.wires.v230));
  assert.equal(r.next.wires.v230.C, 1500);
  assert.equal(r.next.surveyGap, m.EMPTY_DESIGN().surveyGap);
  assert.equal(again(r.next).crossMin['138'], 0, 'does not come back as the default');
});

test('what is confirmed are the values being saved', () => {
  const d = base({ objectGap: 4 });
  const r = read(d, { name: 'A. Engineer', objectGap: '5', basis: ask(d, 'objectGap', { source: ' Manual A ', edition: '2' }) });
  assert.deepEqual(r.states.objectGap, { now: 'assumed', next: 'confirmed' });
  assert.equal(m.basisState(r.next, 'objectGap'), 'confirmed');
  assert.equal(m.basisState(again(r.next), 'objectGap'), 'confirmed');
  const { ok, ...rest } = r.next.basis.objectGap;
  assert.ok(ok);
  assert.deepEqual(rest, { source: 'Manual A', edition: '2', by: 'A. Engineer' });
  assert.equal(m.basisState({ ...r.next, objectGap: 4 }, 'objectGap'), 'changed');
  assert.equal(m.criteriaDraft(r.next, LINES).name, 'A. Engineer', 'offered the next time');
});

test('editing a confirmed value shows that it becomes changed', () => {
  const d = m.confirmCriterion(base({ objectGap: 4 }), 'objectGap', true, 'A');
  assert.deepEqual(read(d, { objectGap: '5' }).states.objectGap, { now: 'confirmed', next: 'changed' });
  assert.deepEqual(read(d, { objectGap: 'x' }).states.objectGap, { now: 'confirmed', next: 'changed' });
  assert.deepEqual(read(d, { surveyGap: '80' }).states.objectGap, { now: 'confirmed', next: 'confirmed' });
  const off = read(d, { basis: { objectGap: { ...m.basisDraft(d, 'objectGap'), ok: 'clear' } } });
  assert.equal(off.states.objectGap.next, 'assumed');
  assert.deepEqual(off.next.basis.objectGap, { by: 'A' });
});

test('clearances stay confirmed after opening, whatever order they were entered in', () => {
  const d = base({ wires: { v230: { clearance: 9 }, v69: { clearance: 8 }, v138: {} } });
  const r = read(d, { name: 'A', basis: ask(d, 'clearance') });
  assert.equal(m.basisState(again(r.next), 'clearance'), 'confirmed');
});

test('a name is needed, and none is an answer only for the optional gaps', () => {
  const d = base({ crossMin: { '34.5': 0, 138: 0 } });
  assert.ok(read(d, { basis: ask(d, 'objectGap') }).errors.name);
  for (const id of ['objectGap', 'rowGap']) assert.equal(read(d, { name: 'A', basis: ask(d, id) }).states[id].next, 'confirmed', id);
  for (const id of ['crossings', 'cases']) assert.ok(read(d, { name: 'A', basis: ask(d, id) }).errors[`${id}.confirm`], id);
  assert.ok(read(d, { name: 'A', basis: ask(d, 'clearance') }, ['v230', 'v138']).errors['clearance.confirm'], 'a voltage without its own value');
  assert.ok(read(d, { name: 'A', basis: ask(d, 'wires:v138') }, ['v230', 'v138']).errors['wires:v138.confirm']);
  assert.equal(read(d, { name: 'A', basis: ask(d, 'wires:v230') }).states['wires:v230'].next, 'confirmed');
});

test('a standard is the source, and hides the own values without losing them', () => {
  const d = base({ basis: { clearance: { source: 'Manual A', clause: '3' } } });
  const first = m.criteriaDraft(d, LINES);
  const std = m.withStandard(d, { ...first, ground: { v230: 'x' }, cross: { 138: 'x' } }, 'pec');
  const r = m.readCriteriaDraft(d, std, LINES);
  assert.deepEqual(r.errors, {});
  assert.equal(r.next.standard, 'pec');
  assert.equal(r.next.wires.v230.clearance, 9);
  assert.deepEqual(r.next.basis.clearance, { source: 'PEC 2020 minimum', own: { source: 'Manual A', clause: '3' } });
  // after Save and opening again, the source of the own values comes back with them
  const saved = m.readDesign(JSON.parse(JSON.stringify(r.next)));
  assert.deepEqual(m.readCriteriaDraft(saved, m.withStandard(saved, m.criteriaDraft(saved, LINES), undefined), LINES).next.basis.clearance, { source: 'Manual A', clause: '3' });
  // and what was only typed comes back within the window
  const typed = { ...first, basis: { clearance: { ...m.basisDraft(d, 'clearance'), source: 'Manual B' } } };
  assert.equal(m.withStandard(d, m.withStandard(d, typed, 'pec'), undefined).basis.clearance.source, 'Manual B');
  const back = m.readCriteriaDraft(d, m.withStandard(d, m.withStandard(d, first, 'pec'), undefined), LINES);
  assert.equal(back.changed, false);
  assert.ok(!('standard' in m.readCriteriaDraft(r.next, m.withStandard(r.next, m.criteriaDraft(r.next, LINES), undefined), LINES).next));
});

test('one case for each use', () => {
  const d = base();
  const cases = [...filled(d, {}), { ...m.newCase(filled(d, {})), name: 'Second', use: 'hot' }];
  assert.ok(read(d, { cases }).errors['cases.4.use']);
  cases[4] = { ...cases[4], use: '' };
  const r = read(d, { cases });
  assert.deepEqual(r.errors, {});
  assert.equal(r.next.cases.length, 5);
  assert.ok(!('use' in r.next.cases[4]));
  assert.equal(new Set(r.next.cases.map((c) => c.id)).size, 5);
});

test('hot, everyday and cold are in order', () => {
  const d = base();
  const bad = (t) => Object.keys(read(d, { cases: filled(d, t) }).errors);
  assert.deepEqual(bad({ hot: '20', everyday: '25' }), ['cases.0.temp']);
  assert.deepEqual(bad({ everyday: '25', cold: '30' }), ['cases.2.temp']);
  assert.deepEqual(bad({ hot: '20', cold: '30' }), ['cases.2.temp']);
  assert.deepEqual(bad({ hot: '25', everyday: '25', cold: '25' }), []);
  assert.deepEqual(bad({ hot: '20' }), []);
});

test('cases are saved once something is typed, in their order', () => {
  const d = base();
  const typed = filled(d, { hot: '70' }, { wind: { wind: '40' } }).reverse();
  const r = read(d, { cases: typed });
  assert.deepEqual(again(r.next).cases, [
    { id: 'wind', name: 'Maximum wind', wind: 40, state: 'final', use: 'wind' }, { id: 'cold', name: 'Minimum temperature', state: 'initial', use: 'cold' },
    { id: 'everyday', name: 'Everyday', state: 'final', use: 'everyday' }, { id: 'hot', name: 'Maximum temperature', temp: 70, state: 'final', use: 'hot' },
  ]);
  assert.equal(read(r.next).changed, false);
  assert.ok(!('cases' in read(r.next, { cases: [] }).next));
});

test('the other values of the design are kept', () => {
  const wire = { id: 'w', name: 'Wire A', kind: 'cond', area: 400, dia: 28, weight: 1.6, modulus: 7000, expansion: 2e-5, strength: 14000 };
  const d = base({ record: { line: 'Line A' }, library: [wire], wireOf: { v230: { cond: 'w' } }, towers: [{ code: 'T1' }], weightAt: 'hot', basis: { towers: { source: 'List B' }, surveyGap: { by: 'B' } } });
  const r = read(d, { objectGap: '4', basis: ask(d, 'surveyGap'), name: 'A' });
  for (const k of ['record', 'library', 'wireOf', 'towers', 'weightAt', 'wires']) assert.deepEqual(r.next[k], d[k], k);
  assert.deepEqual(r.next.basis.towers, { source: 'List B' });
  assert.equal(d.objectGap, undefined, 'the saved design itself is not touched');
});

// ---------------------------------------- what used to be typed in the Line settings

const row = (more = {}) => ({ id: 901, code: '', config: '', use: '', over: '', angleMin: '', angleMax: '', wind: '', weight: '', weightGw: '', uplift: '', upliftGw: '', ...more });
const draft = (d) => m.criteriaDraft(d, LINES);

test('clearances by land use, circuits and sag constants are read by voltage', () => {
  const d = base();
  const was = draft(d);
  const r = read(d, { uses: { v230: { ...was.uses.v230, road: '', rail: '11' } }, single: ['v230'], wires: { v230: { ...was.wires.v230, hotC: '1300', C: '' } } });
  assert.deepEqual(r.errors, {});
  assert.deepEqual(r.next.wires.v230, { clearance: 9, uses: { rail: 11 }, circuits: 1, hotC: 1300 });
  assert.deepEqual(d.wires.v230, { C: 1500, clearance: 9, uses: { road: 10 } }, 'the saved design is not touched');
  assert.deepEqual(again(r.next), again(again(r.next)));
  const back = read(r.next, { single: [], uses: { v230: { ...draft(r.next).uses.v230, rail: '' } } });
  assert.deepEqual(back.next.wires.v230, { clearance: 9, hotC: 1300 });
});

test('tower types and where their weight limits apply are read', () => {
  const d = base({ towers: [{ code: 'TA', weight: 500 }] });
  const r = read(d, { towers: [...draft(d).towers, row({ code: 'TB', over: '5', wind: '400' }), row()], weightAt: 'hot' });
  assert.deepEqual(r.errors, {});
  assert.deepEqual(r.next.towers, [{ code: 'TA', weight: 500 }, { code: 'TB', over: 5, wind: 400 }]);
  assert.equal(r.next.weightAt, 'hot');
  assert.equal(read(d, { towers: [] }).next.towers.length, 0);
});

test('mistakes in them are pointed out in their own group, and stop only what can be seen', () => {
  const d = base();
  const was = draft(d);
  const uses = { v230: { ...was.uses.v230, rail: '99' } };
  const r = read(d, { uses, wires: { v230: { ...was.wires.v230, hotC: '3' } }, towers: [row({ weight: '5' })] });
  assert.deepEqual(Object.keys(r.errors).sort(), ['clearance.v230.rail', 'towers.901.code', 'wires:v230.hotC']);
  assert.deepEqual(read(d, { uses, standard: 'pec' }).errors, {}, 'a clearance hidden by a standard');
});

test('changing them takes back their confirmation, and they are confirmed in the same step', () => {
  const ok = m.confirmCriterion(m.confirmCriterion(base({ towers: [{ code: 'TA' }] }), 'clearance', true, 'A'), 'wires:v230', true, 'A');
  const was = draft(ok);
  assert.equal(read(ok, { uses: { v230: { ...was.uses.v230, rail: '11' } } }).states.clearance.next, 'changed');
  assert.equal(read(ok, { wires: { v230: { ...was.wires.v230, hotC: '1300' } } }).states['wires:v230'].next, 'changed');
  assert.equal(read(ok, { wires: { v230: { ...was.wires.v230, hotC: '1300' } } }).states.clearance.next, 'confirmed', 'only their own group');
  const first = base();
  const r = read(first, { towers: [row({ code: 'TA' })], name: 'A', basis: ask(first, 'towers') });
  assert.deepEqual(r.errors, {});
  assert.equal(r.states.towers.next, 'confirmed');
});
