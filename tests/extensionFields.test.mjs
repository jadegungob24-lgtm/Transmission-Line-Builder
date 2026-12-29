import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// Typing body and leg extensions in the schedule and in Properties. All values here are invented.

const none = () => null;
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: none, setItem: none, removeItem: none };
globalThis.addEventListener ??= none;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: none });
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, addEventListener: none, createElement: () => ({ style: {}, setAttribute: none, appendChild: none, getContext: none }) };
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/network/scheduleData';
    export * from './src/network/loadSpans';
    export * from './src/core/lineDesign';
    export * from './src/core/structureEdits';
    export { structureHeight } from './src/catalog/structures';
    export { undo, useStore } from './src/core/store';
    export * from './src/ui/schedule/columns';
    export * from './src/ui/schedule/edits';
    export * from './src/ui/schedule/files';
    export { ExtensionNote, StructureDetails } from './src/ui/StructureDetails';
    export { createElement } from 'react';
    export { renderToStaticMarkup } from 'react-dom/server';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const S = () => m.useStore.getState();
const st = (more = {}) => ({ id: 'a', no: 1, defId: 'dc-suspension', voltage: 'v230', lng: 121, lat: 15, elev: 10, rotation: 0, manualRot: false, builtAt: 0, ...more });
/** One structure, open in Properties; `saved` = as it was before the unsaved changes there. */
function use(now, { towers = [], saved = now } = {}) {
  m.useStore.setState({ structures: { a: now }, spans: {}, design: { ...m.EMPTY_DESIGN(), towers }, selected: { kind: 'structure', id: 'a' }, multi: [], edit: { id: 'a', base: { a: saved } } });
}
const edits = (cells) => Object.entries(cells).map(([col, text]) => ({ id: 'a', col, text }));
async function type(cells) {
  const plan = await m.planEdits(Array.isArray(cells) ? cells : edits(cells));
  m.savePlan(plan);
  return plan;
}
const now = () => S().structures.a;
const wires = (s) => { const a = s.attach ?? m.modelAttach(s); return [a.gw, a.top, a.mid, a.low]; };
const sizes = (s) => [m.structureHeight(s), ...wires(s)];
const near = (a, b, what = '') => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${what} ${a} is not ${b}`));
const up = (l, by) => l.map((v) => v + by);
const row = (all = { structures: S().structures, spans: {}, design: S().design, crs: S().crs, roads: {} }) => m.buildRows(all.structures, all, m.scheduleData(all.structures, {}, all.design, {}, all.crs, new Map()), null, String)[0];
const html = (C) => m.renderToStaticMarkup(m.createElement(C, { st: now() }));
const TYPED = { heightM: 42, attach: { gw: 41, top: 34, mid: 28, low: 22 } };
const LEGS = { leg0: '1.5', leg1: '3', leg2: '1.5', leg3: '4.5' };
const orders = (l) => (l.length < 2 ? [l] : l.flatMap((x, i) => orders([...l.slice(0, i), ...l.slice(i + 1)]).map((r) => [x, ...r])));

test('a body of 9 m raises the height and all wires by 9 m, typed or not', async () => {
  for (const more of [{}, TYPED, { heightM: 42 }, { attach: TYPED.attach }]) {
    use(st(more));
    const was = sizes(now());
    const plan = await type({ body: 'BTB+9.0BE' });
    assert.deepEqual([plan.refused, plan.changed, now().list.body], [[], 1, 'BTB+9.0BE']);
    near(sizes(now()), up(was, 9), JSON.stringify(more));
    assert.equal(now().heightM != null, more.heightM != null);
  }
});
test('legs raise by the shortest, and clearing brings the heights back', async () => {
  for (const more of [{}, TYPED]) {
    use(st(more));
    const was = sizes(now());
    await type({ leg0: '3' });
    near(sizes(now()), was);
    await type({ ...LEGS, body: '6' });
    near(sizes(now()), up(was, 7.5));
    await type({ body: '', leg0: '', leg1: '', leg2: '', leg3: '' });
    near(sizes(now()), was);
    assert.deepEqual([now().ext, now().list], [undefined, undefined]);
  }
});
test('the order of the cells does not matter, also through texts that are notes', async () => {
  const from = [
    [st(TYPED), { body: '9', leg0: '3', leg1: '3', type: 'dc-angle' }],
    [st({ ...TYPED, list: { body: '9' } }), { body: 'see drawing', leg0: '2', leg1: '2' }],
    [st({ ...TYPED, list: { body: '9', legs: ['x', '', '', ''] } }), { body: '6', leg0: '2', leg1: '2' }],
    [st({ ...TYPED, list: { body: '9' } }), { body: '6', leg0: '2', height: '50' }],
  ];
  for (const [s, cells] of from) {
    const got = [];
    for (const l of orders(edits(cells))) {
      use(s);
      const plan = await type(l);
      assert.deepEqual(plan.refused, []);
      const { list, ext, heightM, attach, defId } = now();
      got.push(JSON.stringify([list.body, list.legs, ext ?? null, heightM, attach, defId]));
    }
    assert.equal(new Set(got).size, 1, [...new Set(got)].join('\n'));
  }
});
test('a total height typed in the same go is the total', async () => {
  for (const more of [{}, { heightM: 42 }, TYPED, { ...TYPED, ext: { body: 3, legs: [0, 0, 0, 0] }, list: { body: '3' } }]) {
    for (const l of orders(edits({ height: '55.5', body: '9', leg0: '1.5' }))) {
      use(st(more));
      const { refused } = await type(l);
      assert.deepEqual(refused, []);
      assert.equal(m.structureHeight(now()), 55.5);
      assert.equal(now().ext.body, 9);
    }
  }
  // the height it already had, now with the extension inside it
  use(st({ heightM: 42 }));
  await type({ body: '9', height: '42' });
  assert.deepEqual([now().heightM, now().ext.body], [42, 9]);
  // an empty one follows the model
  use(st(TYPED));
  await type({ body: '9', height: '' });
  assert.equal(now().heightM, undefined);
});
test('a height that cannot be is refused, and the extension then moves the old one', async () => {
  use(st({ heightM: 42 }));
  const { refused } = await type({ height: '8', body: '9' });
  assert.deepEqual(refused.map((q) => q.col), ['height']);
  assert.match(refused[0].why, /extensions alone are 9 m/);
  assert.equal(now().heightM, 51);
  use(st({ heightM: 295 }));
  assert.deepEqual((await type({ body: '9' })).refused.map((q) => q.col), ['body']);
  assert.deepEqual([now().heightM, now().list], [295, undefined]);
  await type({ body: '9', height: '299' });
  assert.equal(now().heightM, 299);
});
test('a file that comes back unchanged changes nothing, and a changed total in it is the total', async () => {
  const quoted = /"((?:[^"]|"")*)"|([^,]*)/y;
  const cells = (l) => { const out = []; quoted.lastIndex = 0; for (;;) { const q = quoted.exec(l); out.push(q[1]?.replace(/""/g, '"') ?? q[2]); if (l[quoted.lastIndex] !== ',') return out; quoted.lastIndex++; } };
  const table = () => ({ rows: m.csvOf(m.COLS, [row()]).split('\r\n').map((l, i) => ({ n: i + 1, cells: cells(l) })), hidden: 0, cut: false });
  const at = (id) => m.COLS.findIndex((c) => c.id === id);
  for (const list of [{ body: 'BTB+4.5BE', legs: ['+1.5LE', '+1.5LE', '+3LE', '+3LE'] }, { body: 'see drawing' }]) {
    const old = st({ ...TYPED, list });
    use(old);
    assert.deepEqual(m.readFile(table(), [row()]).edits, []);
    // also when every cell is taken in again as it is
    const all = ['body', 'leg0', 'leg1', 'leg2', 'leg3', 'height', 'typeCode'].map((col) => ({ id: 'a', col, text: m.COL_BY_ID[col].edit.from(row()) }));
    const plan = await type(all);
    assert.deepEqual([plan.patches, plan.changed, now()], [{}, 0, old]);
    const t = table();
    for (const [c, v] of Object.entries({ body: '9', leg0: '3', leg1: '3', leg2: '3', leg3: '3', height: '60' })) t.rows[1].cells[at(c)] = v;
    await type(m.readFile(t, [row()]).edits);
    assert.deepEqual([now().heightM, now().ext], [60, { body: 9, legs: [3, 3, 3, 3] }]);
  }
});
test('a text that is no length raises nothing and is flagged', async () => {
  use(st(TYPED));
  await type({ body: 'see drawing', leg0: '3' });
  near(sizes(now()), sizes(st(TYPED)));
  assert.equal(now().ext, undefined);
  assert.match(m.COL_BY_ID.body.doubt(row()), /^Not a length/);
  assert.match(m.COL_BY_ID.leg0.doubt(row()), /another extension/);
  assert.match(html(m.ExtensionNote), /not a length/);
  use(st({ list: { body: '9' } }));
  assert.match(m.COL_BY_ID.body.doubt(row()), /Only a note/);
  await type({ body: '6' });
  assert.equal(m.COL_BY_ID.body.doubt(row()), undefined);
});
test('poles keep plain notes', async () => {
  use(st({ defId: 'pole-sc', heightM: 30 }));
  await type({ body: '9', height: '31' });
  assert.deepEqual([now().list, now().ext, now().heightM], [{ body: '9' }, undefined, 31]);
  assert.equal(m.COL_BY_ID.body.doubt(row()), undefined);
  assert.equal(html(m.ExtensionNote), '');
});
test('"Use them for the height" keeps typed totals and raises the others, as one step to undo', async () => {
  const list = { body: '4.5', legs: ['1.5', '3', '1.5', '3'] };
  const click = () => m.savePlan({ patches: { a: m.countWritten(now()).patch }, refused: [], changed: 1 });
  use(st({ list }));
  const was = sizes(now());
  assert.match(html(m.ExtensionNote), /will rise by 6 m.*Use them for the height/);
  assert.doesNotMatch(html(m.StructureDetails), /raise the tower/);
  await new Promise((r) => setTimeout(r, 300)); // changes close together are one step
  const steps = S().history.undo;
  click();
  near(sizes(now()), up(was, 6));
  assert.match(html(m.StructureDetails), /Body 4.5 m, legs 1.5 \/ 3 \/ 1.5 \/ 3 m\. They raise the tower by 6 m/);
  assert.equal(html(m.ExtensionNote), '');
  assert.equal(S().history.undo, steps + 1);
  m.undo();
  near(sizes(now()), was);
  use(st({ ...TYPED, list }));
  assert.match(html(m.ExtensionNote), /42 m and the typed wire heights stay/);
  click();
  near(sizes(now()), sizes(st(TYPED)));
  assert.equal(now().ext.body, 4.5);
  use(st({ heightM: 6, list }));
  assert.match(m.countWritten(now()).error, /less than the extensions/);
});
test('an unsaved height in Properties: Cancel goes back to the saved one, with the extension', async () => {
  use(st({ heightM: 50 }), { saved: st({ heightM: 42 }) });
  await type({ body: '9' });
  assert.equal(now().heightM, 59);
  S().cancelEdit();
  assert.deepEqual([now().heightM, now().ext.body, now().list.body], [51, 9, '9']);
  use(st({ heightM: 50 }), { saved: st() });
  await type({ body: '9' });
  S().cancelEdit();
  assert.deepEqual([now().heightM, now().ext.body], [undefined, 9]);
  // a total typed in the schedule in the same go is saved
  use(st({ heightM: 50 }), { saved: st({ heightM: 42 }) });
  await type({ body: '9', height: '57' });
  S().cancelEdit();
  assert.equal(now().heightM, 57);
  // nothing unsaved before: nothing unsaved after
  use(st(TYPED));
  await type({ body: '9' });
  const { edit, structures } = S();
  for (const k of ['heightM', 'attach', 'ext']) assert.equal(edit.base.a[k], structures.a[k]);
});
test('the tower entry is chosen where the type code fits several', async () => {
  const towers = [{ code: 'DA', project: 'North', wind: 300 }, { code: 'DA', project: 'South', duty: 'tension', wind: 400 }, { code: 'DB', wind: 500 }];
  const c = m.COL_BY_ID.limits;
  use(st({ typeCode: 'DA-1' }), { towers });
  assert.deepEqual(c.edit.options(row()).map((o) => o.label), ['Choose…', 'North · Any duty', 'South · Tension']);
  assert.deepEqual([c.value(row()), c.edit.off(row())], [null, undefined]);
  await type({ limits: 'south · tension' });
  assert.equal(m.towerTypeOf('DA-1', towers, now()).wind, 400);
  assert.equal(m.cellText(c, row()), 'South · Tension');
  assert.equal((await type({ limits: 'East' })).refused.length, 1);
  await type({ limits: '' });
  assert.equal(now().towerId, undefined);
  await type({ limits: m.towerKey(towers[0]) });
  // a key that no longer fits is ignored
  await type({ typeCode: 'DB' });
  assert.equal(m.cellText(c, row()), '');
  assert.match(c.edit.off(row()), /Nothing to choose/);
  // the type code first, whatever the order
  await type([{ id: 'a', col: 'limits', text: 'South · Tension' }, { id: 'a', col: 'typeCode', text: 'DA' }]);
  assert.equal(m.towerTypeOf(now().typeCode, towers, now()).project, 'South');
  assert.ok(!m.SETS[0].cols.includes('limits'));
});
