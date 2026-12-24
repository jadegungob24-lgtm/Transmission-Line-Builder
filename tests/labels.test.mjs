import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';

// the project store comes along with the line values, and expects a browser
globalThis.window ??= globalThis;
globalThis.addEventListener ??= () => {};
globalThis.document ??= { addEventListener() {} };

const m = {};
new Function('module', buildSync({
  stdin: { contents: `
    export * from './src/core/labels';
    export { fromLines, structureFacts, wiresEnd } from './src/network/labelFacts';
    export { scheduleData } from './src/network/scheduleData';
    export { EMPTY_EXPLORER, moveLabel, readExplorer } from './src/core/explorer';
    export { EMPTY_DESIGN } from './src/core/lineDesign';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, define: { 'import.meta.env.DEV': 'false' },
}).outputFiles[0].text)(m);
const L = m.exports;

// invented values
const facts = { name: 'T-004', code: 'XA-1', type: 'Angle', station: 1234.567, elev: 346.61, height: 45, angle: -9.24, wind: 372.5, voltage: '230 kV', place: { e: 500100.125, n: 1700200.5 }, remarks: ' near the farm road ' };
const all = L.STRUCTURE_FIELDS.map((f) => f.id);
const at = (id, x, y, more = {}) => ({ id, x, y, w: 50, h: 20, ...more });
const opt = { side: 'above', gap: 6, avoid: true, max: 400 };
const overlap = (p, q) => p.box.l < q.box.r && p.box.r > q.box.l && p.box.t < q.box.b && p.box.b > q.box.t;

test('a structure label has the chosen lines in a fixed order', () => {
  assert.deepEqual(L.structureLabel(facts, ['name']), ['T-004']);
  assert.deepEqual(L.structureLabel(facts, ['angle', 'station', 'name']), ['T-004', 'Sta. 1+234.57', 'Angle 9.2° L']);
  assert.deepEqual(L.structureLabel(facts, all), ['T-004', 'XA-1', 'Angle', 'Sta. 1+234.57', 'Ground 346.6 m', 'Height 45.0 m', 'Angle 9.2° L', 'Wind span 372.5 m', '230 kV', 'E 500100.13', 'N 1700200.50', 'near the farm road']);
});
test('a value the app does not have leaves its line out', () => {
  const none = { ...facts, code: 'Angle', station: null, elev: null, angle: 0.2, wind: null, voltage: null, place: null, remarks: '  ' };
  assert.deepEqual(L.structureLabel(none, all), ['T-004', 'Angle', 'Height 45.0 m']);
  assert.equal(L.structureLabel({ ...facts, remarks: 'x'.repeat(80) }, ['remarks'])[0].length, 40);
  assert.deepEqual(L.structureLabel(facts, []), []);
});
test('span labels', () => {
  const span = { length: 389.126, voltage: '230 kV', conductor: 'Sample wire' };
  assert.deepEqual(L.spanLabel(span, ['length']), ['389.1 m']);
  assert.deepEqual(L.spanLabel(span, ['voltage', 'length'], 2, ''), ['389.13', '230 kV']);
});

test('labels that would overlap are left out, the first in the list wins', () => {
  const list = [at('a', 0, 0), at('b', 30, 5), at('c', 200, 0)];
  assert.deepEqual(L.placeLabels(list, opt).map((p) => p.id), ['a', 'c']);
  assert.equal(L.placeLabels(list, { ...opt, avoid: false }).length, 3);
  assert.equal(L.placeLabels(list, { ...opt, max: 1 }).length, 1);
});
test('where there is room: the other sides are tried', () => {
  const got = L.placeLabels([at('a', 0, 0), at('b', 30, 5)], { ...opt, side: 'free' });
  assert.deepEqual(got.map((p) => p.side), ['above', 'right']);
  assert.ok(!overlap(got[0], got[1]));
});
test('one placed by hand stays put and the others keep clear of it', () => {
  const got = L.placeLabels([at('a', 0, 0), at('b', 100, 0, { moved: [-100, -16] })], opt);
  assert.deepEqual(got.map((p) => [p.id, p.side]), [['b', 'hand']]);
  assert.deepEqual(got[0].box, { l: -25, r: 25, t: -26, b: -6 });
});
test('the selected one shows, whatever is in the way; the others give way', () => {
  assert.deepEqual(L.placeLabels([at('a', 0, 0), at('b', 30, 5, { must: true })], opt).map((p) => p.id), ['b']);
  assert.deepEqual(L.placeLabels([at('a', 0, 0), at('b', 30, 5, { first: true })], opt).map((p) => p.id), ['b']);
});
test('span labels leave room for those of structures, also when they were there first', () => {
  const list = [at('a', 0, 0), at('b', 30, 5, { after: true })];
  assert.deepEqual(L.placeLabels(list, { ...opt, before: new Map([['b', 'above']]) }).map((p) => p.id), ['a']);
});
test('a label on show keeps its place while the map moves', () => {
  const before = new Map([['b', 'right']]);
  const got = L.placeLabels([at('a', 0, 0), at('b', 30, 5)], { ...opt, side: 'free', before });
  assert.equal(got.find((p) => p.id === 'b').side, 'right');
  assert.deepEqual(L.placeLabels([at('a', 0, 0), at('b', 30, 5)], { ...opt, before: new Map([['b', 'above']]) }).map((p) => p.id), ['b']);
});
test('2,000 labels: none overlap, and it is quick', () => {
  const rnd = ((s) => () => (s = (s * 16807) % 2147483647) / 2147483647)(7);
  const list = Array.from({ length: 2000 }, (_, i) => at(`s${i}`, rnd() * 1500, rnd() * 900));
  const t0 = performance.now();
  const got = L.placeLabels(list, { ...opt, side: 'free' });
  const ms = performance.now() - t0;
  assert.ok(got.length > 100 && got.length <= 400);
  got.forEach((p, i) => got.slice(i + 1).forEach((q) => assert.ok(!overlap(p, q))));
  assert.ok(ms < 100, `${ms} ms`);
});
test('a usual name takes the room it always did', () => {
  assert.deepEqual(L.labelSize(['T-001'], 12), { w: 45, h: 20 });
});

test('saved settings are checked', () => {
  assert.deepEqual(L.readLabels(null), L.STANDARD());
  const got = L.readLabels({ fields: ['angle', 'nonsense', 'name'], size: 900, gap: -5, color: 'red', side: 'up', avoid: 'no', back: 'box', from: NaN });
  assert.deepEqual(got, { ...L.STANDARD(), fields: ['name', 'angle'], size: 28, gap: 0, back: 'box' });
  assert.deepEqual(L.readLabels({ fields: [] }).fields, []);
  assert.deepEqual(L.readLabels(JSON.parse(JSON.stringify(got))), got);
});
test('keys move a label by hand and put it back', () => {
  assert.deepEqual(L.nudge('ArrowUp', false, [10, 10]), [10, 6]);
  assert.deepEqual(L.nudge('ArrowRight', true, [10, 10]), [26, 10]);
  assert.equal(L.nudge('Delete', false, [1, 1]), null);
  assert.equal(L.nudge('a', false, [1, 1]), undefined);
});
test('text colours that cannot be read are noticed', () => {
  assert.ok(L.readable('#ffffff', '#26282a') && !L.readable('#ffff99', '#f6f6f5') && !L.readable('#202020', '#26282a'));
  assert.ok(L.isLight(null) && L.isLight('#ffff00') && !L.isLight('#102040'));
});

test('hand positions are kept with the project, and leave no trace when they go', () => {
  const e = L.EMPTY_EXPLORER();
  assert.ok(!('labels' in e));
  let one = L.moveLabel(e, 's:a', 'map', [10.4, -20]);
  assert.deepEqual(one.labels, { 's:a': { map: [10, -20] } });
  one = L.moveLabel(one, 's:a', 'profile', [5000, 0]);
  assert.deepEqual(one.labels['s:a'], { map: [10, -20], profile: [600, 0] });
  one = L.moveLabel(L.moveLabel(one, 's:a', 'map', null), 's:a', 'profile', null);
  assert.deepEqual(one, e);
});
test('a project file is read with or without them', () => {
  const has = (k) => ['s:a', 'c:x'].includes(k);
  assert.ok(!('labels' in L.readExplorer({ hidden: { 's:a': true } }, has)));
  const labels = { 's:a': { map: [1, 2] }, 'c:x': { profile: [3, 4], map: ['1', 2] }, 's:gone': { map: [1, 1] }, 's:': 5, 'x:q': { map: [1, 1] } };
  assert.deepEqual(L.readExplorer(JSON.parse(JSON.stringify({ labels })), has).labels, { 's:a': { map: [1, 2] }, 'c:x': { profile: [3, 4] } });
  assert.ok(!('labels' in L.readExplorer({ labels: { 's:gone': { map: [1, 1] } } }, has)));
});

test('station, angle and wind span come from the line; on several lines there are none', () => {
  const tower = (id, lng, lat, defId = 'dc-suspension') => ({ id, no: +id.slice(1), lng, lat, elev: 10, defId, voltage: 'v230', rotation: 0, manualRot: false, builtAt: 0 });
  const structures = Object.fromEntries([tower('t1', 121, 14, 'dc-deadend'), tower('t2', 121.003, 14), tower('t3', 121.006, 14.001), tower('t4', 121.009, 14, 'dc-deadend'), tower('t5', 121.006, 14.004, 'dc-deadend')].map((s) => [s.id, s]));
  const link = (a, b) => ({ id: a + b, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0 });
  const run = (list) => {
    const spans = Object.fromEntries(list.map((s) => [s.id, s]));
    const got = L.fromLines(structures, spans);
    // the tower schedule says the same
    for (const [id, on] of L.scheduleData(structures, spans, L.EMPTY_DESIGN(), {}, 'auto', new Map()).on) {
      const q = [...on.values()][0];
      assert.deepEqual(got.get(id), on.size > 1 ? undefined : { station: q.station, angle: q.load.angle, wind: q.load.wind });
    }
    return got;
  };
  const got = run([link('t1', 't2'), link('t2', 't3'), link('t3', 't4')]);
  assert.equal(got.get('t1').station, 0);
  assert.ok(Math.abs(got.get('t2').station - 324) < 1 && got.get('t2').angle < 0 && got.get('t3').angle > 0);
  assert.ok(Math.abs(got.get('t2').wind - got.get('t3').station / 2) < 1e-6);
  // a closed ring has no start to count from
  assert.equal(L.fromLines(structures, { a: link('t2', 't3'), b: link('t3', 't4'), c: link('t4', 't2') }).size, 0);
  // a tee: its middle structure has three lines
  assert.ok(!run([link('t1', 't2'), link('t2', 't3'), link('t3', 't4'), link('t3', 't5')]).has('t3'));
  assert.ok(L.wiresEnd(structures.t1) && !L.wiresEnd(structures.t2));
});
