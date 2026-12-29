import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// Body and leg extensions raise the tower as a whole. Without them everything stands as it did.
// All coordinates and values here are invented.

const none = () => null;
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: none, setItem: none, removeItem: none };
globalThis.addEventListener ??= none;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: none });
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, addEventListener: none, createElement: () => ({ style: {}, setAttribute: none, appendChild: none, getContext: none }) };
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/core/extensions';
    export * from './src/core/structureEdits';
    export * from './src/catalog/structures';
    export { layoutSpan, endAttachments } from './src/conductors/spanWires';
    export { computeProfile } from './src/network/profile';
    export { loadSpans } from './src/network/loadSpans';
    export { copyOf } from './src/network/spotting';
    export { sanitize, useStore } from './src/core/store';
    export { EMPTY_DESIGN } from './src/core/lineDesign';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}', 'import.meta.url': '"file:///x"' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const near = (a, b, by = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not ${b}`);
const tower = (id, no, lng, more = {}) => ({ id, no, lng, lat: 14, elev: 10, defId: 'dc-suspension', voltage: 'v230', rotation: 90, manualRot: false, builtAt: 0, ...more });
const wire = (id, a, b) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0 });
const ext = (body, ...legs) => ({ body, legs: legs.length === 4 ? legs : Array(4).fill(legs[0] ?? 0) });
const wires = (st) => m.endAttachments(st, { lng: st.lng + 0.003, lat: st.lat }, []);
const zs = (st) => { const w = wires(st); return [...w.circuits.flat(), ...w.gws].map((p) => p.z); };
const LATTICE = m.STRUCTURE_DEFS.filter((d) => m.canExtend(d.id));

test('9 m of body raises the top and every wire by 9 m, for every lattice tower and voltage', () => {
  assert.equal(LATTICE.length, 6);
  for (const d of LATTICE) for (const voltage of d.voltages) {
    const a = tower('a', 1, 121, { defId: d.id, voltage });
    const b = { ...a, ext: ext(9) };
    near(m.structureHeight(b) - m.structureHeight(a), 9, 1e-9, d.id);
    const [p, q] = [wires(a), wires(b)];
    [...p.circuits.flat(), ...p.gws].forEach((w, i) => {
      const v = [...q.circuits.flat(), ...q.gws][i];
      near(v.z - w.z, 9, 1e-9, d.id);
      near(v.x, w.x, 1e-9); near(v.y, w.y, 1e-9);
    });
  }
});

test('without extensions the model is the very same one as before', () => {
  for (const d of m.STRUCTURE_DEFS) {
    const voltage = d.voltages === 'any' ? 'v230' : d.voltages[0];
    assert.equal(m.modelOf({ defId: d.id, voltage }), m.getModel(d.id, voltage));
    if (d.role === 'line') near(m.heightScale({ defId: d.id, voltage, heightM: 50 }), 50 / m.getModel(d.id, voltage).height);
  }
});

test('legs count by the shortest, and add to the body', () => {
  assert.equal(m.riseOf(ext(4.5, 1.5)), 6);
  assert.equal(m.riseOf(ext(4.5, 0, 1.5, 3, 4.5)), 4.5);
  assert.equal(m.riseOf(undefined), 0);
  near(m.structureHeight(tower('a', 1, 121, { ext: ext(0, 1.5, 3, 3, 1.5) })) - m.structureHeight(tower('a', 1, 121)), 1.5);
});

test('a typed total height contains the extensions', () => {
  const st = tower('a', 1, 121, { heightM: 60, ext: ext(9) });
  assert.equal(m.structureHeight(st), 60);
  assert.equal(m.heightScale(st), 1);
  near(m.modelOf(st).height, 60);
  near(Math.max(...zs(st)), 60, 0.05);
});

test('changing an extension moves typed heights by the difference', () => {
  const st = tower('a', 1, 121, { heightM: 50, attach: { gw: 49, top: 42, mid: 35.5, low: 29 } });
  const up = m.extensionPatch(st, ext(9));
  assert.deepEqual([up.heightM, up.attach], [59, { gw: 58, top: 51, mid: 44.5, low: 38 }]);
  const next = { ...st, ...up };
  zs(next).forEach((z, i) => near(z - zs(st)[i], 9));
  const back = m.extensionPatch(next, undefined);
  assert.deepEqual({ ...next, ...back }, { ...st, ext: undefined });
  assert.deepEqual(m.extensionPatch(st, undefined), {});
});

test('a typed total keeps the spacing when it grows with the extension', () => {
  const st = tower('a', 1, 121, { heightM: 50 });
  const next = { ...st, ...m.extensionPatch(st, ext(9)) };
  zs(next).forEach((z, i) => near(z - zs(st)[i], 9));
});

test('the wires on the map, the profile and the weight spans follow', () => {
  const make = (e) => ({ a: tower('a', 1, 121), b: tower('b', 2, 121.003, { ext: e }), c: tower('c', 3, 121.006) });
  const spans = { s: wire('s', 'a', 'b'), t: wire('t', 'b', 'c') };
  const [was, now] = [make(), make(ext(9))];
  const ends = (o) => m.layoutSpan(spans.s, o.a, o.b).wires.map((w) => [w.a.z, w.b.z]);
  ends(now).forEach(([a, b], i) => { near(a, ends(was)[i][0]); near(b - ends(was)[i][1], 9); });
  const top = (o) => m.computeProfile(['a', 'b', 'c'], o, spans, () => 10, new Map()).stations.map((s) => s.top);
  const [t, u] = [top(was), top(now)];
  near(u[0], t[0]); near(u[1] - t[1], 9); near(u[2], t[2]);
  const load = (o) => m.loadSpans(['a', 'b', 'c'], o, spans, m.EMPTY_DESIGN())[1];
  if (load(was)) near(load(now).wind, load(was).wind, 1e-9, 'wind span');
});

test('the drawing stands on its feet and reaches its height', () => {
  for (const d of LATTICE) for (const e of [ext(9), ext(0, 3), ext(4.5, 0, 1.5, 3, 4.5)]) {
    const st = tower('a', 1, 121, { defId: d.id, ext: e });
    const g = m.modelOf(st).geometry;
    g.computeBoundingBox();
    const basic = m.getModel(d.id, 'v230').geometry;
    basic.computeBoundingBox();
    near(g.boundingBox.max.z - basic.boundingBox.max.z, m.riseOf(e), 1e-3, d.id);
    // the lowest footing goes as far down as the longest leg is longer than the shortest
    near(basic.boundingBox.min.z - g.boundingBox.min.z, Math.max(...e.legs) - Math.min(...e.legs), 1e-3, d.id);
    assert.ok([...g.attributes.position.array].every(Number.isFinite));
    assert.ok(m.modelOf(st).lod.attributes.position.count > 0);
    assert.equal(m.modelOf(st), m.modelOf({ ...st, id: 'z' }), 'shared by structures that are alike');
  }
});

test('poles, the diving gantry and stations are not raised', () => {
  for (const defId of ['pole-dc', 'diving', 'substation-230']) {
    const voltage = defId === 'pole-dc' ? 'v69' : 'v230';
    assert.equal(m.structureHeight(tower('a', 1, 121, { defId, voltage, ext: ext(9) })), m.structureHeight(tower('a', 1, 121, { defId, voltage })));
  }
});

test('a type that cannot be extended takes the extension out of typed heights', () => {
  const st = tower('a', 1, 121, { voltage: 'v69', heightM: 39, ext: ext(9) });
  const p = m.typePatch(st, 'pole-dc');
  assert.deepEqual([p.defId, p.ext, p.heightM], ['pole-dc', undefined, 30]);
  assert.ok(!('ext' in m.typePatch(st, 'dc-angle')));
});

test('lengths as they are written on schedules', () => {
  for (const [t, v] of [['', 0], [undefined, 0], ['-', 0], ['BTB', 0], ['4.5', 4.5], ['+4.5', 4.5], ['4.5 m', 4.5], ['BTB+4.5BE', 4.5], ['btb + 4.5 be', 4.5], ['+1.5 L.E.', 1.5], ['0', 0]]) assert.equal(m.readLength(t, 60), v, String(t));
  for (const t of ['4500', '-1.5', '4,5', 'see drawing', 'BTB+4.5BE+3', '4.5/6', '61']) assert.equal(m.readLength(t, 60), null, t);
});

test('typed texts: read together, notes raise nothing', () => {
  let st = tower('a', 1, 121);
  const h = m.structureHeight(st);
  st = { ...st, ...m.readExtensionText(st, 'body', 'BTB+4.5BE').patch };
  assert.equal(st.list.body, 'BTB+4.5BE');
  near(m.structureHeight(st), h + 4.5);
  for (let i = 0; i < 4; i++) { st = { ...st, ...m.readExtensionText(st, i, '+1.5').patch }; near(m.structureHeight(st), h + (i < 3 ? 4.5 : 6)); }
  const note = { ...st, ...m.readExtensionText(st, 2, 'see dwg').patch };
  assert.equal(note.ext, undefined);
  near(m.structureHeight(note), h);
  assert.ok(m.isNote(note, 2) && !m.isNote(note, 'body'));
  assert.match(m.readExtensionText(st, 'body', 'x'.repeat(31)).error, /30 characters/);
});

test('an old project with extension texts stands as it did until it is asked to use them', () => {
  const old = { a: tower('a', 1, 121, { heightM: 45.8, list: { body: 'BTB+4.5BE', legs: ['+1.5', '+1.5', '+1.5', '+1.5'] } }), b: tower('b', 2, 121.003, { list: { body: '4.5' } }) };
  const back = m.sanitize({ structures: old, spans: {} }).structures;
  for (const id of ['a', 'b']) {
    assert.equal(back[id].ext, undefined);
    near(m.structureHeight(back[id]), m.structureHeight({ ...old[id], list: undefined }));
    assert.ok(m.unusedExtension(back[id]));
  }
  // a typed total already contains what the texts say
  const used = m.extensionPatch(back.a, m.unusedExtension(back.a));
  assert.deepEqual(used, { ext: ext(4.5, 1.5) });
  const b = { ...back.b, ...m.extensionPatch(back.b, m.unusedExtension(back.b)) };
  near(m.structureHeight(b) - m.structureHeight(back.b), 4.5);
  // the same text typed again changes no height
  assert.deepEqual(m.readExtensionText(back.b, 'body', '4.5').patch, { list: back.b.list });
});

test('saved and opened again, and damaged values are left out', () => {
  const a = tower('a', 1, 121, { ext: ext(4.5, 0, 1.5, 3, 4.5), towerId: 'X|v230|DB|' });
  const back = m.sanitize(JSON.parse(JSON.stringify({ structures: { a }, spans: {} }))).structures.a;
  assert.deepEqual([back.ext, back.towerId], [a.ext, a.towerId]);
  for (const bad of ['9', { body: -3 }, { body: 900 }, { body: NaN, legs: 'x' }, null, { body: 0, legs: [0, 0, 0, 0] }]) assert.equal(m.readExtension(bad), undefined);
  assert.deepEqual(m.readExtension({ body: 9, legs: [1.5, 'x', -2, 99] }), ext(9, 1.5, 0, 0, 0));
});

test('heights that cannot be are refused', () => {
  const st = tower('a', 1, 121, { ext: ext(9) });
  const typed = (heightM) => m.readDetails(st, { ...m.detailsDraft(st), heightM });
  assert.match(typed('9').errors.heightM, /extensions alone are 9 m/);
  assert.equal(typed('60').patch.heightM, 60);
  assert.match(m.readExtensionText(tower('a', 1, 121, { heightM: 295 }), 'body', '9').error, /300 m/);
});

test('a copy has the extensions and the words for them, not the other list entries', () => {
  const st = tower('a', 1, 121, { ext: ext(4.5), list: { body: '4.5', soil: 'rock', remarks: 'x' } });
  const c = m.copyOf(st);
  assert.deepEqual([c.ext, c.list], [st.ext, { body: '4.5' }]);
});

test('two thousand extended towers are quick', () => {
  const t0 = performance.now();
  let sum = 0;
  for (let i = 0; i < 2000; i++) sum += m.structureHeight(tower(`t${i}`, i, 121, { heightM: 45 + (i % 50) / 10, ext: ext(4.5 * (i % 4), 1.5) }));
  assert.ok(sum > 0);
  assert.ok(performance.now() - t0 < 1000);
});
