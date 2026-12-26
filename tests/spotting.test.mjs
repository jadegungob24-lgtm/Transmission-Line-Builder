import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// Placing structures on the profile: what is shown while something is dragged has to be what the normal
// calculation gives once it is really there. All coordinates, names and values here are invented.

const none = () => null;
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: none, setItem: none, removeItem: none };
globalThis.addEventListener ??= none;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: none });
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, addEventListener: none, createElement: () => ({ style: {}, setAttribute: none, appendChild: none, getContext: none }) };
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/network/spotting';
    export * from './src/network/profile';
    export { loadSpans } from './src/network/loadSpans';
    export { lineIndex, projectChecks } from './src/network/checks';
    export { zonesOnSpans } from './src/network/zones';
    export { traceLines } from './src/network/lines';
    export * from './src/core/crs';
    export * from './src/core/lineDesign';
    export { undo, useStore } from './src/core/store';
    export { applyNow } from './src/ui/StructureListDialog';
    export { applyInsert, unsaved } from './src/ui/profile/spotApply';
    export { useSpot } from './src/ui/profile/Spot';
    export { createElement, useState } from 'react';
    export { renderToString } from 'react-dom/server';
    export { layoutSpan } from './src/conductors/spanWires';
    export { conditionState, governing } from './src/ui/profile/conditions';
    export { nearestOnPath } from './src/map/profileProbe';
    export { BUILT_IN } from './src/ui/dock/presets';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const CRS = 'prs92-3';
const WIRE = { C: 1500, gwC: 1700, hotC: 1250, hotGwC: 1450, coldC: 1900, coldGwC: 2100 };
const D = (more = {}, wire = WIRE) => ({ ...m.EMPTY_DESIGN(), wires: { v230: { clearance: 9, ...wire } }, ...more });
const at = (e, n) => m.unprojectEN(CRS, 431000 + e, 1652000 + n);
const st = (id, no, e, n, more = {}) => { const p = at(e, n); return { id, no, name: id, defId: 'dc-suspension', voltage: 'v230', lng: p.lng, lat: p.lat, elev: ground(p.lng, p.lat), rotation: 90, manualRot: false, builtAt: 0, ...more }; };
const sp = (id, a, b, more = {}) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0, ...more });
const byId = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
/** Rolling ground, so a wrong place gives a wrong level. */
function ground(lng, lat) { return 100 + 8 * Math.sin(lng * 3000) + 5 * Math.cos(lat * 2500); }
const opts = (design, more = {}) => ({ design, crs: CRS, rowMinM: 0, orient: true, ground, ...more });
/** A to E straight to the east, with a turn at D. The spans do not all run the same way. */
function line({ design = D(), last = [1100, 90], own = {}, no = (k) => k + 1 } = {}) {
  m.setActiveCrs(CRS);
  m.setActiveDesign(design);
  const structures = byId([st('A', no(0), 0, 0, { defId: 'dc-deadend' }), st('B', no(1), 280, 0), st('C', no(2), 560, 0), st('D', no(3), 830, 0, { defId: 'dc-angle' }), st('E', no(4), ...last, { defId: 'dc-deadend' })]);
  const spans = byId([sp('ab', 'A', 'B'), sp('cb', 'C', 'B', own), sp('cd', 'C', 'D'), sp('de', 'D', 'E')]);
  m.useStore.setState({ structures, spans, design, crs: CRS, zones: {}, selected: null, edit: null, autoOrient: true });
  const s = m.useStore.getState();
  return { full: { structures: s.structures, spans: s.spans }, route: m.lineRoute({ kind: 'span', id: 'ab' }, structures, spans), design };
}
const close = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
const tryAt = (p, id, d, o = opts(p.design), zones = {}) => {
  const i = p.route.indexOf(id);
  return m.tryMove(p.full, m.cutOut(p.full, p.route, i - 1, i + 1, zones), p.route.slice(i - 1, i + 2), d, o);
};
const insertAt = (p, i, d, like = null, o = opts(p.design), zones = {}) => {
  const [a, b] = p.route.slice(i, i + 2);
  const span = Object.values(p.full.spans).find((s) => [s.a, s.b].sort().join() === [a, b].sort().join()).id;
  return m.tryInsert(p.full, m.cutOut(p.full, p.route, i, i + 1, zones), [a, b], m.planInsert(p.full, [{ span, from: a, d }], like, ground), o);
};
/** The two views of the same spans: while it is tried, and by the normal calculation of the whole line afterwards. */
function sameAs(t, net, route, design, zones = {}) {
  const whole = m.computeProfile(route, net.structures, net.spans, ground, new Map(), { zones: m.zonesOnSpans(net.structures, net.spans, zones) });
  for (const f of t.spans) {
    const s = whole.spans.find((q) => q.from === f.from && q.to === f.to);
    assert.ok(s, `${f.from}-${f.to} is there`);
    close(f.length, s.length, 1e-6, 'length');
    close(f.clear, s.minClear.clear, 1e-6, 'clearance');
    assert.equal(f.need, s.minClear.need);
  }
  const loads = byId(m.loadSpans(route, net.structures, net.spans));
  const input = { ...net, design, crossings: {}, zones: {}, notes: {}, crs: CRS, meta: {}, rowMinM: 0 };
  const checks = Object.fromEntries(m.projectChecks(input, m.lineIndex(input), new Map()).map((c) => [c.key, c]));
  for (const id of t.stretch.slice(1, -1)) {
    const l = t.loads.find((q) => q.id === id);
    close(l.wind, loads[id].wind, 1e-6, 'wind span');
    close(l.angle, loads[id].angle, 1e-6, 'line angle');
  }
  for (const c of t.checks) assert.deepEqual([c.status, c.what, c.detail], [checks[c.key].status, checks[c.key].what, checks[c.key].detail], c.key);
  assert.ok(t.checks.length);
}

test('a moved structure stays on its line, with the right station in both directions', () => {
  for (const no of [undefined, (k) => 5 - k]) {
    const p = line({ no });
    assert.deepEqual(p.route, no ? ['E', 'D', 'C', 'B', 'A'] : ['A', 'B', 'C', 'D', 'E']);
    const [prev, , next] = p.route.slice(p.route.indexOf('B') - 1);
    for (const d of [150, 280, 281, 400.25]) {
      const t = tryAt(p, 'B', d);
      assert.equal(t.problem, null);
      const [P, Q] = [p.full.structures[prev], p.full.structures[next]];
      close(m.gridLine(P, t.to).length, d, 1e-4, 'station');
      close(m.gridLine(P, t.to).length + m.gridLine(t.to, Q).length, m.gridLine(P, Q).length, 1e-4, 'on the line');
      close(t.loads[1].angle, 0, 0.001, 'angle');
      assert.deepEqual(p.full.structures.B, line({ no }).full.structures.B, 'the project is not changed');
    }
  }
});

test('it stops before its neighbours, and spans past the limits of the voltage are refused', () => {
  const p = line();
  close(tryAt(p, 'B', -50).d, 1, 1e-9);
  close(tryAt(p, 'B', 5000).d, 559, 0.01);
  assert.match(tryAt(p, 'B', 20).problem, /too short|Too close/i);
  const long = line({ last: [1100, 0] });
  const far = { ...long.full, structures: { ...long.full.structures, C: st('C', 3, 1500, 0) } };
  assert.match(tryAt({ ...long, full: far }, 'B', 600).problem, /Span too long/);
});

test('an angle structure and the ends do not move, and it is said why', () => {
  const p = line();
  assert.match(m.whyFixed(p.route, 'D', p.full.structures), /turns 18\.4° at D/);
  assert.match(m.whyFixed(p.route, 'A', p.full.structures), /end of the line/);
  assert.equal(m.whyFixed(p.route, 'B', p.full.structures), null);
  assert.match(m.whyFixed(p.route, 'gone', p.full.structures), /not on the open line/);
});

test('areas, right-of-way and unknown ground are refused', () => {
  const ring = [at(290, -50), at(390, -50), at(390, 50), at(290, 50)];
  const area = (kind) => ({ areas: [{ id: 'q', kind, name: 'Pond', ring }] });
  const p = line({ design: D(area('no')) });
  assert.match(tryAt(p, 'B', 340).problem, /No structures in "Pond"/);
  assert.equal(tryAt(p, 'B', 250).problem, null);
  assert.match(insertAt(p, 1, [60]).problem, /No structures in "Pond"/);
  assert.equal(tryAt(line({ design: D(area('cost')) }), 'B', 340).problem, null);
  const q = line();
  const other = { structures: { ...q.full.structures, X: st('X', 8, 330, -150), Y: st('Y', 9, 330, 150) }, spans: { ...q.full.spans, xy: sp('xy', 'X', 'Y') } };
  assert.match(tryAt({ ...q, full: other }, 'B', 335).problem, /centerline of X – Y/);
  assert.match(tryAt(q, 'B', 340, opts(q.design, { ground: none })).problem, /not loaded/);
  assert.equal(tryAt(q, 'B', 340, opts(q.design, { ground: none })).spans[0].clear, null, 'unknown ground gives no clearance');
});

test('what is shown while dragging is what the project gives after the move', () => {
  const towers = [{ code: 'S', wind: 270, weight: 400, weightGw: 400, angleMax: 2 }];
  const design = D({ towers });
  const zones = { z: { id: 'z', use: 'road', a: at(100, 0), b: at(700, 0), clearance: 11 } };
  const p = line({ design, own: { C: 1400, hotC: 1100 } });
  for (const id of ['B', 'C']) p.full.structures[id] = { ...p.full.structures[id], typeCode: 'S1' };
  m.useStore.setState({ structures: { ...p.full.structures } });
  const t = tryAt(p, 'B', 331.5, opts(design), zones);
  assert.equal(t.problem, null);
  assert.ok(t.spans.every((s) => s.need === 11), 'the land use counts');
  assert.ok(t.checks.some((c) => c.status === 'fail'));
  m.applyNow({ B: { ...t.to, elev: t.moved.elev } });
  const now = m.useStore.getState();
  sameAs(t, now, p.route, design, zones);
});

test('hot is only claimed where a hot value was entered', () => {
  const p = line({ design: D({}, { C: 1500 }) });
  assert.deepEqual(tryAt(p, 'B', 300).spans.map((s) => s.hot), [false, false]);
  assert.deepEqual(tryAt(line({ design: D({}, { C: 1500 }), own: { hotC: 1200 } }), 'B', 300).spans.map((s) => s.hot), [false, true]);
});

test('a new structure splits its span, with the same wires, as one step to undo', async () => {
  const own = { C: 1400, hotC: 1100, gwC: 1600, slotsA: [], slotsB: [] };
  const p = line({ own });
  await new Promise((done) => setTimeout(done, 300)); // changes close together count as one step
  const before = m.useStore.getState();
  const t = insertAt(p, 1, [130]);
  assert.equal(t.problem, null);
  m.applyInsert(t.plan);
  const s = m.useStore.getState();
  const id = t.plan[0].items[0].id;
  assert.equal(Object.keys(s.structures).length, 6);
  assert.equal(Object.keys(s.spans).length, 5);
  const parts = Object.values(s.spans).filter((q) => q.a === id || q.b === id);
  assert.equal(parts.length, 2);
  for (const q of parts) assert.deepEqual([q.voltage, q.C, q.hotC, q.gwC], ['v230', 1400, 1100, 1600]);
  assert.ok(parts.some((q) => q.id === 'cb'), 'the span keeps its id, so the line keeps its name');
  assert.equal(s.structures[id].no, 6);
  assert.equal(s.structures[id].defId, 'dc-suspension');
  const route = m.lineRoute({ kind: 'span', id: 'ab' }, s.structures, s.spans);
  assert.deepEqual(route, ['A', 'B', id, 'C', 'D', 'E']);
  close(m.gridLine(s.structures.B, s.structures[id]).length, 130, 1e-4);
  sameAs(t, s, route, p.design);
  assert.equal(m.traceLines(s.structures, s.spans)[0].first, 'ab');
  assert.ok(m.undo());
  assert.equal(m.useStore.getState().spans, before.spans);
  assert.equal(m.useStore.getState().structures, before.structures);
});

test('bays at a station stay with the part that ends there', () => {
  const p = line();
  p.full.spans.ab = { ...p.full.spans.ab, slotsA: [2, 3], slotsB: [] };
  const net = m.insertIn(p.full, m.planInsert(p.full, [{ span: 'ab', from: 'A', d: [90, 180] }], null, ground), true);
  const own = Object.values(net.spans).slice(0, 3);
  assert.deepEqual(own.map((s) => s.slotsA), [[2, 3], [], []]);
  assert.equal(own[2].b, 'B');
});

test('another line with the same stretch numbers gets its own part of the project', () => {
  m.setActiveCrs(CRS);
  const design = D();
  m.setActiveDesign(design);
  const end = { defId: 'dc-deadend' };
  const structures = byId([st('A1', 1, 0, 0, end), st('A2', 2, 900, 0, end), st('B1', 3, 0, 3000, end), st('B2', 4, 900, 3000, end)]);
  const spans = byId([sp('a', 'A1', 'A2'), sp('b', 'B1', 'B2')]);
  const [full, none_] = [{ structures, spans }, {}];
  const keep = m.cutKeeper();
  const first = keep(full, ['A1', 'A2'], 0, 1, none_);
  assert.equal(keep(full, ['A1', 'A2'], 0, 1, none_), first, 'kept while nothing changes');
  assert.deepEqual(Object.keys(keep(full, ['B1', 'B2'], 0, 1, none_).spans), ['b']);

  // the same in the panel: Repeat stays on while another line is opened
  const pick = (id) => { m.useStore.setState({ structures, spans, design, crs: CRS, zones: {}, multi: [], selected: { kind: 'structure', id } }); Object.assign(m.useStore.getInitialState(), m.useStore.getState()); };
  const lines = { A: ['A1', 'A2'], B: ['B1', 'B2'] };
  const hot = Object.fromEntries(Object.entries(lines).map(([k, r]) => [k, m.computeProfile(r, structures, spans, ground, new Map())]));
  pick('A1');
  let step = 0;
  const seen = [];
  const Panel = () => {
    const [k, setK] = m.useState('A');
    const s = m.useSpot({ hot: hot[k], route: lines[k], shown: true, svg: { current: null }, tick: 0 });
    if (step === 0) { step = 1; s.toggle(true); s.setMode('repeat'); s.setEvery('300'); } else if (step === 1) { step = 2; seen.push(s.repeat); pick('B1'); setK('B'); } else seen.push(s.repeat);
    return null;
  };
  const wait = globalThis.setTimeout;
  globalThis.setTimeout = () => 0; // the focus it asks for: nothing is on screen here
  try { m.renderToString(m.createElement(Panel)); } finally { globalThis.setTimeout = wait; }
  assert.deepEqual(seen.map((r) => r.r.stretch), [['A1', 'A2'], ['B1', 'B2']]);
  assert.deepEqual(seen[1].t.stretch.filter((id) => structures[id]), ['B1', 'B2']);
});

test('repeat reports what fails and what is not evaluated, not only the clearance', () => {
  const hill = (lng, lat) => 100 + 60 * Math.abs(Math.sin(((m.projectLL(lng, lat, CRS).easting - 431000) / 300) * (Math.PI / 2)));
  const design = D({}, { ...WIRE, clearance: 2 });
  m.setActiveCrs(CRS);
  m.setActiveDesign(design);
  const on = (id, no, e) => { const s = st(id, no, e, 0, { defId: 'dc-deadend' }); return { ...s, elev: hill(s.lng, s.lat) }; };
  const full = { structures: byId([on('A', 1, 0), on('B', 2, 1200)]), spans: byId([sp('a', 'A', 'B')]) };
  const like = { defId: 'dc-suspension', voltage: 'v230' };
  const r = m.repeatFrom(full, ['A', 'B'], 'A', 300, like);
  const t = m.tryInsert(full, m.cutOut(full, ['A', 'B'], 0, 1, {}), r.stretch, m.planInsert(full, r.at, like, hill), opts(design, { ground: hill }));
  assert.equal(t.problem, null);
  assert.ok(t.profile.minClear.pt.clear >= 2, 'the clearance alone looks fine');
  const { fails, open } = m.foundIn(t.checks);
  assert.ok(fails.some((c) => /uplift on a suspension tower/.test(c.what)));
  assert.ok(open.some((c) => /tower limits not evaluated/.test(c.what)));
});

test('nothing is added over unsaved changes in Properties; a move leaves them unsaved', () => {
  const p = line();
  const s = () => m.useStore.getState();
  s().choose('s:B');
  assert.equal(m.unsaved(), null);
  s().patchStructure('B', { heightM: 55 });
  const before = s();
  assert.match(m.applyInsert(insertAt({ ...p, full: before }, 1, [130]).plan), /Save or cancel the changes in Properties first/);
  assert.equal(s().structures, before.structures);
  assert.equal(s().spans, before.spans);
  const t = tryAt({ ...p, full: before }, 'B', 300);
  m.applyNow({ B: { ...t.to, elev: t.moved.elev } });
  assert.match(m.unsaved(), /Save or cancel/);
  s().choose(null);
  assert.equal(s().structures.B.heightM, undefined, 'the height was never saved');
  close(m.gridLine(s().structures.A, s().structures.B).length, 300, 1e-4, 'the move stays');
});

test('areas of extra cost are named, and do not stop anything', () => {
  const ring = [at(290, -50), at(390, -50), at(390, 50), at(290, 50)];
  const p = line({ design: D({ areas: [{ id: 'q', kind: 'cost', name: 'Paddy', reason: 'soft ground', ring }] }) });
  const t = tryAt(p, 'B', 340);
  assert.deepEqual([t.problem, m.costText(t.cost)], [null, 'Extra cost in "Paddy" (soft ground).']);
  assert.deepEqual(tryAt(p, 'B', 250).cost, []);
  assert.equal(m.costText([]), '');
  const two = insertAt(p, 1, [60, 200]);
  assert.equal(m.costText(two.cost, 2), 'Extra cost in "Paddy" (soft ground), 1 of 2 structures.');
});

test('a single circuit beside a station takes the bay the store would take, from either end', () => {
  m.setActiveCrs(CRS);
  m.setActiveDesign(D());
  const structures = byId([st('S', 1, 0, 0, { defId: 'substation-230' }), st('C', 2, 600, 0, { defId: 'dc-deadend' })]);
  const state = () => m.useStore.getState();
  for (const [a, b, slots] of [['S', 'C', 'slotsA'], ['C', 'S', 'slotsB']]) {
    m.useStore.setState({ structures, spans: {}, crs: CRS, selected: null, edit: null });
    assert.equal(state().connect(a, b), null);
    const full = { structures: state().structures, spans: state().spans };
    const old = Object.values(full.spans)[0];
    assert.equal(old[slots].length, 2);
    const plan = (defId) => m.planInsert(full, [{ span: old.id, from: 'S', d: [300] }], { defId, voltage: 'v230' }, ground);
    const bays = (net) => Object.values(net.spans).find((s) => s.a === 'S' || s.b === 'S')[slots];
    assert.deepEqual(bays(m.insertIn(full, plan('dc-suspension'), true)), old[slots]);
    const one = plan('sc-suspension');
    const net = m.insertIn(full, one, true);
    const id = one[0].items[0].id;
    m.useStore.setState({ structures: { ...full.structures, [id]: net.structures[id] }, spans: {} });
    assert.equal(state().connect(...(a === 'S' ? ['S', id] : [id, 'S'])), null);
    assert.deepEqual(bays(net), bays(state()));
    assert.equal(bays(net).length, 1);
  }
});

test('a copy leaves out the place, the number and what was typed for the lists', () => {
  const from = { ...st('B', 2, 0, 0), typeCode: 'S1', heightM: 48, insLen: 2.5, attach: { gw: 47, top: 40, mid: 33, low: 26 }, survey: { z: 1, lng: 1, lat: 1 }, list: { soil: 'rock' } };
  assert.deepEqual(m.copyOf(from), { defId: 'dc-suspension', voltage: 'v230', typeCode: 'S1', heightM: 48, insLen: 2.5, attach: from.attach });
});

test('repeat goes to the next angle, and the count begins again at each structure', () => {
  const p = line();
  const r = m.repeatFrom(p.full, p.route, 'A', 100, null);
  assert.equal(r.problem, null);
  assert.deepEqual(r.stretch, ['A', 'B', 'C', 'D']);
  const x = new Map([['A', 0], ['B', 280], ['C', 560], ['D', 830]]);
  assert.equal(r.count, m.stationsOfPlan(r.at, x).length);
  assert.deepEqual(m.stationsOfPlan(r.at, x), r.left ? [100, 380, 660] : [100, 200, 380, 480, 660, 760]);
  const plan = m.planInsert(p.full, r.at, null, ground);
  assert.ok(plan.flatMap((q) => q.items).every((s) => s.defId === 'dc-deadend'), 'the type of the structure it starts from');
  const t = m.tryInsert(p.full, m.cutOut(p.full, p.route, 0, 3, {}), r.stretch, plan, opts(p.design));
  assert.equal(t.spans.length, 3 + r.count);
  const net = m.insertIn(p.full, plan, true);
  sameAs(t, net, m.routeWith(p.route, plan, p.full.spans), p.design);
  assert.match(m.repeatFrom(p.full, p.route, 'E', 100, null).problem, /span after it/);
  assert.match(m.repeatFrom(p.full, p.route, 'A', 0.5, null).problem, /more than 200/);
  assert.match(m.repeatFrom(p.full, p.route, 'A', 900, null).problem, /No place/);
  const short = m.repeatFrom(p.full, p.route, 'A', 10, null);
  const tried = m.tryInsert(p.full, m.cutOut(p.full, p.route, 0, 3, {}), short.stretch, m.planInsert(p.full, short.at, null, ground), opts(p.design));
  assert.match(tried.problem, /Too close|too short/);
});

test('the condition with the least clearance to spare governs, among those entered', () => {
  const by = (p) => Object.fromEntries(['hot', 'everyday', 'cold'].map((c) => [c, m.computeProfile(p.route, p.full.structures, p.full.spans, ground, new Map(), { at: c })]));
  const p = line();
  const g = m.governing(by(p), p.full.spans, p.design);
  assert.deepEqual(g.map((q) => [q.at, q.hot]), Array(4).fill(['hot', true]));
  const q = line({ design: D({}, { C: 1500, coldC: 1900 }) });
  assert.deepEqual(m.governing(by(q), q.full.spans, q.design).map((r) => [r.at, r.hot]), Array(4).fill(['everyday', false]));
  const e = line({ design: D({}, {}) });
  assert.deepEqual(m.governing(by(e), e.full.spans, e.design), []);
  assert.deepEqual(m.conditionState(by(e).hot, e.full.spans, e.design, 'hot'), { n: 0, note: 'no value entered' });
  const o = line({ design: D({}, { C: 1500 }), own: { hotC: 1200 } });
  assert.deepEqual(m.conditionState(by(o).hot, o.full.spans, o.design, 'hot'), { n: 1, note: 'value on 1 of 4 spans' });
  const w = line({ design: D({}, { C: 1500, hotC: 1800 }) });
  assert.equal(m.conditionState(by(w).hot, w.full.spans, w.design, 'hot').note, 'value entered can not be used');
});

test('the pointer on the map is read along the drawn path', () => {
  const path = [{ x: 0, y: 0, t: 0 }, { x: 100, y: 0, t: 0.5 }, { x: 100, y: 100, t: 1 }];
  assert.deepEqual(m.nearestOnPath({ x: 50, y: 7 }, path), { d: 7, t: 0.25 });
  assert.deepEqual(m.nearestOnPath({ x: 103, y: 50 }, path), { d: 3, t: 0.75 });
});

test('the Design workspace has the profile in front, and a drag step stays quick on a long line', () => {
  globalThis.innerHeight = 900; globalThis.innerWidth = 1500;
  const a = m.BUILT_IN.find((b) => b.id === 'design').layout();
  assert.deepEqual([a.places.bottom.on, a.places.bottom.open, a.places.left.open, a.places.right.open], ['profile', true, true, true]);
  globalThis.innerWidth = 1100;
  assert.equal(m.BUILT_IN.find((b) => b.id === 'design').layout().places.left.open, false);

  const p = line();
  const n = 2000;
  const structures = byId(Array.from({ length: n }, (_, k) => st(`s${k}`, k + 1, (k % 200) * 280, Math.floor(k / 200) * 900)));
  const spans = byId(Array.from({ length: n - 1 }, (_, k) => sp(`c${k}`, `s${k}`, `s${k + 1}`)).filter((_, k) => k % 200 !== 199));
  m.useStore.setState({ structures, spans });
  const full = { structures, spans };
  const route = m.lineRoute({ kind: 'span', id: 'c5' }, structures, spans);
  const zones = { z: { id: 'z', use: 'road', a: at(200, 0), b: at(9000, 0) } };
  const cut = m.cutOut(full, route, 9, 11, zones);
  const t0 = performance.now();
  for (let k = 0; k < 20; k++) assert.equal(m.tryMove(full, cut, route.slice(9, 12), 200 + k, opts(p.design)).problem, null);
  const each = (performance.now() - t0) / 20;
  assert.ok(each < 250, `${each} ms`);
});
