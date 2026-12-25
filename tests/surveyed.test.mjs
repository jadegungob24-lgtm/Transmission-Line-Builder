import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// The profile view: how much of the ground is surveyed, which line opens by itself, whether hot
// values are there, and where a marked place lies. All coordinates and values here are invented.

const none = () => null;
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: none, setItem: none, removeItem: none };
globalThis.addEventListener ??= none;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: none });
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, addEventListener: none, createElement: () => ({ style: {}, setAttribute: none, appendChild: none, getContext: none }) };
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/network/surveyed';
    export { computeProfile } from './src/network/profile';
    export * from './src/core/surveyGround';
    export * from './src/core/lineDesign';
    export * from './src/ui/profile/at';
    export * from './src/ui/profile/autoOpen';
    export { PAPER, ProfileLayers } from './src/ui/profile/draw';
    export { sheetPrims } from './src/core/svgToDwg';
    export { createElement } from 'react';
    export { renderToStaticMarkup } from 'react-dom/server';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}', 'import.meta.url': '"file:///x"' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const near = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const byId = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
const tower = (id, no, lng, survey = false) => ({ id, no, lng, lat: 14, elev: 10, defId: 'dc-suspension', voltage: 'v230', rotation: 90, manualRot: false, builtAt: 0, ...(survey ? { survey: { lng, lat: 14, z: 10 } } : {}) });
const wire = (id, a, b, more = {}) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0, ...more });
const profileOf = (route, sts, sps) => m.computeProfile(route, sts, sps, () => 10, new Map());
/** Survey points every 0.0001° (about 11 m) between two longitudes. */
const levels = (from, to) => Array.from({ length: Math.round((to - from) / 1e-4) + 1 }, (_, i) => [from + i * 1e-4, 14, 10]);
const withGround = (g, run) => { try { m.setActiveGround(g); run(); } finally { m.setActiveGround([]); } };
const pts = (...l) => ({ pts: l.map(([x, surveyed]) => ({ x, surveyed, ground: 10 })) });

test('a stretch is surveyed when both of its ends are, by length', () => {
  const c = m.surveyCoverage({ spans: [
    { id: 'a', ...pts([0, true], [10, true], [40, false], [100, false]) },
    { id: 'b', ...pts([100, false], [150, true], [250, true], [300, true]) },
  ] });
  assert.deepEqual(c.runs.map((r) => [r.x0, r.x1, r.surveyed]), [[0, 10, true], [10, 150, false], [150, 300, true]]);
  near(c.spans.get('a').pct, 10);
  near(c.spans.get('b').pct, 75);
  near(c.pct, (160 / 300) * 100);
  // a sheet that shows part of the line
  near(m.coverageOf(c.runs, 100, 200).pct, 50);
  assert.equal(m.coverageOf(c.runs, 400, 500).pct, 0);
});

test('percentages are not rounded to none or all', () => {
  assert.deepEqual([0, 0.2, 39.6, 99.7, 100].map((pct) => m.pctText({ pct })), ['0%', 'under 1%', '40%', 'over 99%', '100%']);
});

test('coverage of a real profile: none, all, part, and either way round', () => {
  const bare = byId([tower('a', 1, 121), tower('b', 2, 121.002)]);
  const pinned = byId([tower('a', 1, 121, true), tower('b', 2, 121.002, true)]);
  const s = { s: wire('s', 'a', 'b') };
  assert.equal(m.surveyCoverage(profileOf(['a', 'b'], bare, s)).pct, 0);
  // surveyed footings alone say nothing about the ground between them
  const feet = profileOf(['a', 'b'], pinned, s);
  assert.equal(m.surveyCoverage(feet).pct, 0);
  assert.match(m.groundText(feet, 0, 1000), /not surveyed \(0%/);
  withGround(levels(121.0001, 121.0019), () => {
    const p = profileOf(['a', 'b'], pinned, s);
    near(m.surveyCoverage(p).pct, 100);
    assert.equal(m.groundText(p, 0, 1000), 'Ground between structures is surveyed (100% of the length on this sheet).');
  });
  withGround([[121.001, 14, 12]], () => {
    const p = profileOf(['a', 'b'], bare, s);
    assert.equal(m.surveyCoverage(p).pct, 0);
    assert.match(m.groundText(p, 0, 1000), /single points only \(0%/);
  });
  withGround(levels(121.0001, 121.0005), () => {
    const there = profileOf(['a', 'b'], pinned, s);
    const back = profileOf(['b', 'a'], pinned, s);
    const [c, d] = [m.surveyCoverage(there), m.surveyCoverage(back)];
    near(c.pct, 25, 0.1);
    near(d.pct, c.pct, 0.1);
    assert.deepEqual([c.runs.map((r) => r.surveyed), d.runs.map((r) => r.surveyed)], [[true, false], [false, true]]);
    near(d.runs[1].x0, there.length - c.runs[0].x1, 0.01);
    assert.match(m.groundText(there, 0, 1000), /in part \(25%/);
  });
});

test('terrain ground is dashed on the drawing, and the dashes reach the DWG', () => {
  const pinned = byId([tower('a', 1, 121, true), tower('b', 2, 121.002, true)]);
  withGround(levels(121.0001, 121.0005), () => {
    const p = profileOf(['a', 'b'], pinned, { s: wire('s', 'a', 'b') });
    const f = { x0: 0, x1: p.length, left: 10, right: 200, z0: 0, z1: 60, top: 0, bottom: 100, u: 1.9, pal: m.PAPER };
    const html = m.renderToStaticMarkup(m.createElement('svg', null, m.createElement(m.ProfileLayers, { f, p, o: { wires: false, clearance: false, crossings: [], lengths: false } })));
    const lines = [...html.matchAll(/<polyline data-layer="Ground Line Profile"([^>]*)>/g)].map(([, a]) => Object.fromEntries([...a.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v])));
    assert.deepEqual(lines.map((a) => a['stroke-dasharray']), [undefined, '1.33 0.76']);
    const prims = m.sheetPrims({ tag: 'svg', attrs: {}, kids: lines.map((attrs) => ({ tag: 'polyline', attrs: { ...attrs, fill: 'none' }, kids: [] })) }, { layer: 'x', measure: () => 1 });
    assert.deepEqual(prims.map((q) => [q.k, q.dash]), [['line', []], ['line', [1.33, 0.76]]]);
  });
});

test('the line that opens by itself', () => {
  const structures = byId([tower('a', 1, 121), tower('b', 2, 121.002), tower('c', 3, 121.004), tower('d', 4, 121.02), tower('e', 5, 121.022), tower('lone', 6, 121.05)]);
  const one = byId([wire('s1', 'a', 'b'), wire('s2', 'b', 'c')]);
  const two = { ...one, s3: wire('s3', 'd', 'e') };
  const st = (id) => ({ kind: 'structure', id });
  const sp = (id) => ({ kind: 'span', id });
  const ask = (o) => m.lineToOpen({ shown: true, open: false, cleared: null, selected: null, structures, spans: two, ...o });
  assert.deepEqual(ask({ selected: st('b') }), st('b'));
  assert.deepEqual(ask({ selected: sp('s3') }), sp('s3'));
  // several lines and nothing suitable selected: the message stays
  assert.equal(ask({}), null);
  assert.equal(ask({ selected: st('lone') }), null);
  assert.deepEqual(ask({ spans: one }), sp('s1'));
  assert.deepEqual(ask({ spans: one, selected: st('lone') }), sp('s1'));
  assert.equal(ask({ spans: {} }), null);
  // never out of sight, and never in place of an open line
  assert.equal(ask({ selected: st('b'), shown: false }), null);
  assert.equal(ask({ selected: st('b'), open: true }), null);
  // after Clear: not with the same selection or none, but with another one
  assert.equal(ask({ selected: st('b'), cleared: 'structure:b' }), null);
  assert.equal(ask({ spans: one, cleared: '' }), null);
  assert.equal(ask({ spans: one, cleared: 'structure:b' }), null);
  assert.deepEqual(ask({ selected: st('d'), cleared: 'structure:b' }), st('d'));
  assert.deepEqual(ask({ selected: st('d'), cleared: '' }), st('d'));
  assert.equal(m.stillCleared('structure:b', st('d')), null);
  assert.equal(m.selectionKey(st('b')), 'structure:b');
});

test('hotValues says the same as hotKnown for every span', () => {
  const sts = byId([tower('a', 1, 121), tower('b', 2, 121.002), tower('c', 3, 121.004)]);
  const of = (wires, x, y) => {
    const d = { ...m.EMPTY_DESIGN(), wires: { v230: wires } };
    const sps = byId([wire('s1', 'a', 'b', x), wire('s2', 'b', 'c', y)]);
    const known = Object.values(sps).filter((s) => m.hotKnown(s, 'cond', d)).length;
    const got = m.hotValues(profileOf(['a', 'b', 'c'], sts, sps), sps, d);
    assert.equal(got, ['none', 'some', 'all'][known]);
    return got;
  };
  assert.equal(of({ C: 1500 }), 'none');
  assert.equal(of({ C: 1500, hotC: 1200 }), 'all');
  assert.equal(of({ C: 1500 }, { hotC: 1100 }), 'some');
  // a span with a slacker constant of its own takes nothing from the line's hot value
  assert.equal(of({ C: 1500, hotC: 1200 }, { C: 900 }), 'some');
  assert.equal(of({ C: 1500, hotC: 1200 }, { C: 900 }, { C: 1000 }), 'none');
  assert.equal(of({ C: 1500, hotC: 1200 }, { C: 900, hotC: 800 }), 'all');
});

test('a marked place is found on a span drawn either way', () => {
  const sts = byId([tower('a', 1, 121), tower('b', 2, 121.002), tower('c', 3, 121.004)]);
  const sps = byId([wire('s1', 'a', 'b'), wire('s2', 'c', 'b')]);
  const p = profileOf(['a', 'b', 'c'], sts, sps);
  const [x, y] = p.spans;
  near(m.markStation({ span: 's1', t: 0.25 }, p, sps), x.length * 0.25);
  near(m.markStation({ span: 's2', t: 0.25 }, p, sps), y.x0 + y.length * 0.75);
  near(m.markStation({ structure: 'c' }, p, sps), p.length);
  assert.equal(m.markStation({ span: 'other', t: 0.5 }, p, sps), null);
});
