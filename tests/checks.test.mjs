import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// The design checks: each rule with a fail, a warning, a "not evaluated" and a pass. Above all, a check
// that misses a value may never pass, and a real shortfall may never be hidden by what is missing.
// All coordinates, names and values here are invented.

const none = () => null;
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: none, setItem: none, removeItem: none };
globalThis.addEventListener ??= none;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: none });
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, addEventListener: none, createElement: () => ({ style: {}, setAttribute: none, appendChild: none, getContext: none }) };
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/network/checks';
    export { lowSpan } from './src/network/profile';
    export { zonesOnSpans } from './src/network/zones';
    export { findCrossings } from './src/network/crossings';
    export { findTowersInRow } from './src/network/rowOverlap';
    export { computeNetwork } from './src/network/connectivity';
    export { DOUBLE_CIRCUIT_230 } from './src/core/takeoff';
    export * from './src/core/crs';
    export * from './src/core/lineDesign';
    export * from './src/core/criteria';
    export { setActiveGround } from './src/core/surveyGround';
    export { useStore } from './src/core/store';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const CRS = 'prs92-3';
const HOT = { C: 1500, gwC: 1700, hotC: 1250, hotGwC: 1450 };
const ALL = { ...HOT, coldC: 1900, coldGwC: 2100, windC: 1600, windGwC: 1750 };
const EVERYDAY = { C: 1500, gwC: 1700 };
const D = (wire = ALL, more = {}) => ({ ...m.EMPTY_DESIGN(), wires: { v230: { clearance: 9, ...wire } }, ...more });
const at = (e, n) => m.unprojectEN(CRS, 431000 + e, 1652000 + n);
const st = (id, no, e, n, more = {}) => { const p = at(e, n); return { id, no, name: id, defId: 'dc-deadend', voltage: 'v230', lng: p.lng, lat: p.lat, elev: 100, rotation: 90, manualRot: false, builtAt: 0, ...more }; };
const sp = (id, a, b, more = {}) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0, ...more });
const byId = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
const project = (sts, sps, design = D(), more = {}) => {
  const p = { structures: byId(sts), spans: byId(sps), design, crossings: {}, zones: {}, notes: {}, crs: CRS, meta: {}, rowMinM: 0, ...more };
  m.setActiveCrs(CRS);
  m.setActiveDesign(design);
  m.useStore.setState({ structures: p.structures, spans: p.spans, design, crs: CRS });
  return p;
};
const quick = (p) => m.projectChecks(p, m.lineIndex(p), new Map());
const of = (l, type) => l.filter((r) => r.type === type);
const flat = () => 100;
const three = (more = {}) => [st('A', 1, 0, 0, more), st('B', 2, 300, 0, more), st('C', 3, 600, 0, more)];
const two = [sp('ab', 'A', 'B'), sp('bc', 'B', 'C')];
const ground = (p, id = 'ab', g = flat) => m.groundCheck(p.spans[id], p, m.zonesOnSpans(p.structures, p.spans, p.zones), g);
/** Surveyed ground along A to C. */
function surveyed(run, z = 100) {
  m.setActiveGround(Array.from({ length: 39 }, (_, i) => { const p = at((i + 1) * 15, 0); return [p.lng, p.lat, z]; }));
  try { return run(); } finally { m.setActiveGround([]); }
}
const real = (e) => { const s = three(); return s.map((q) => ({ ...q, survey: { lng: q.lng, lat: q.lat, z: 100 }, ...e })); };

const complete = (r) => {
  assert.ok(r.key && r.what && r.detail && r.steps.length, `incomplete record ${r.key}`);
  assert.doesNotMatch(JSON.stringify([r.what, r.detail, r.steps, r.actual, r.allowed, r.margin, r.governs, r.source]), /NaN|undefined|Infinity|—/, r.key);
  if (r.status === 'pass' || r.status === 'fail') assert.ok(!r.actual || r.margin != null || r.allowed == null || r.type === 'agree', r.key);
};

// ------------------------------------------------------------------ ground clearance

test('ground clearance: pass on surveyed ground, warning on the terrain model', () => {
  const p = project(three(), two);
  const w = ground(p);
  complete(w);
  assert.equal(w.status, 'warn');
  assert.match(w.detail, /not surveyed/);
  assert.ok(w.spare > 0 && /to spare/.test(w.margin));
  const r = surveyed(() => ground(project(real(), two)));
  complete(r);
  assert.equal(r.status, 'pass');
  assert.equal(r.source, 'Own value');
  assert.ok(Math.abs(r.place.z[0] - r.place.z[1] - r.spare - 9) < 1e-9);
  assert.ok(r.place.t > 0 && r.place.t < 1 && r.place.span === 'ab');
});

test('a missing hot value never passes, whatever the ground', () => {
  const own = [{}, EVERYDAY, { ...EVERYDAY, coldC: 1900 }];
  for (const w of own) for (const z of [100, 95, 60]) {
    const r = surveyed(() => ground(project(real(), two, D(w))), z);
    assert.equal(r.status, 'none');
    assert.match(r.detail, /^No usable hot value is entered\. At .* the clearance would be [\d.]+ m, which is not a hot check\.$/);
    assert.equal(r.spare, undefined);
  }
  // a span with its own everyday value that the hot value of the line does not cover
  const p = project(real(), [sp('ab', 'A', 'B', { C: 1000 }), two[1]]);
  assert.equal(surveyed(() => ground(p)).status, 'none');
  assert.equal(surveyed(() => ground(p, 'bc')).status, 'pass');
});

test('a real shortfall fails without a hot value and with ground missing', () => {
  const p = project(three(), two, D(EVERYDAY));
  const mid = p.structures.A.lng + (p.structures.B.lng - p.structures.A.lng) / 2;
  const hill = (lng) => (Math.abs(lng - mid) < 2e-4 ? 125 : lng > mid + 8e-4 ? null : 100);
  const r = ground(p, 'ab', hill);
  complete(r);
  assert.equal(r.status, 'fail');
  assert.ok(r.spare < 0 && /short/.test(r.margin) && r.place.bad);
  assert.match(r.detail, /No usable hot value is entered/);
  assert.match(r.detail, /not loaded/);
  // the same finding as before
  const low = m.lowSpan(p.spans.ab, p.structures, m.zonesOnSpans(p.structures, p.spans, {}), hill).find((l) => !l.incomplete);
  assert.equal(low.clear - low.target, r.spare);
});

test('missing ground, structures or wires is not evaluated and says why', () => {
  const p = project(three(), two);
  assert.equal(ground(p, 'ab', none).status, 'none');
  assert.match(ground(p, 'ab', none).detail, /not loaded/);
  const q = project([st('A', 1, 0, 0, { elev: 0 }), ...three().slice(1)], two);
  const r = ground(q);
  assert.equal(r.status, 'none');
  assert.match(r.detail, /ground elevation of A is missing/);
  assert.equal(r.action.do, 'terrain');
});

test('land use zones and standards give the allowed value and its source', () => {
  const zone = { z: { id: 'z', use: 'road', a: at(100, 0), b: at(200, 0), clearance: 30 } };
  const p = project(three(), two, D(), { zones: zone });
  const r = ground(p);
  assert.equal(r.status, 'fail');
  assert.equal(r.allowed, '30.00 m');
  assert.equal(r.source, 'Own value of the land use zone');
  assert.equal(ground(project(three(), two, D(ALL, { standard: 'pec' }))).source, 'PEC 2020 minimum');
  const based = D(ALL, { basis: { clearance: { source: 'Client criteria', clause: '4.2' } } });
  assert.equal(ground(project(three(), two, based)).source, 'Client criteria, 4.2');
});

// ------------------------------------------------------------------ trees and buildings

test('trees and buildings', () => {
  const tree = (height, more = {}) => ({ notes: { t: { id: 't', kind: 'tree', a: at(150, 0), height, ...more } } });
  const run = (p, g = flat) => m.objectChecks(p, m.lineIndex(p), g)[0];
  const gap = { objectGap: 4 };
  const model = run(project(three(), two, D(ALL, gap), tree(2)));
  complete(model);
  assert.equal(model.status, 'warn', 'the gap depends on the ground level, which is not surveyed');
  const ok = surveyed(() => run(project(real(), two, D(ALL, gap), tree(2))));
  complete(ok);
  assert.equal(ok.status, 'pass');
  assert.equal(ok.sel.id, 'ab');
  const bad = run(project(three(), two, D(EVERYDAY, gap), tree(60)));
  complete(bad);
  assert.equal(bad.status, 'fail');
  assert.match(bad.what, /reaches the conductor/);
  const touch = run(project(three(), two, D(ALL), tree(60)));
  assert.equal(touch.status, 'fail', 'touching the wire is too close even with no gap entered');
  assert.ok(touch.steps.length && touch.sel);
  const wrong = { v230: { ...D(ALL).wires.v230, C: 1000, hotC: 1200 } };
  assert.equal(run(project(three(), two, { ...D(ALL, gap), wires: wrong }, tree(2))).status, 'none', 'a hot value tighter than everyday is not used');
  const cold = run(project(three(), two, D(EVERYDAY, gap), tree(2)));
  assert.equal(cold.status, 'none');
  assert.match(cold.detail, /No usable hot value/);
  assert.match(run(project(three(), two, D(ALL), tree(2))).detail, /No smallest gap/);
  assert.equal(run(project(three(), two, D(ALL, gap), tree(2)), none).status, 'none');
  // over two spans, one of which has no hot value of its own
  const wide = project(three(), [two[0], sp('bc', 'B', 'C', { C: 1000 })], D(ALL, gap), tree(2, { b: at(450, 0) }));
  assert.equal(run(wide).status, 'none');
  // nothing with a height: no record
  assert.deepEqual(m.objectChecks(project(three(), two, D(), tree(undefined)), m.lineIndex(wide), flat), []);
});

// ------------------------------------------------------------------ crossings

test('a crossing below ours needs the hot value, one above ours the cold value', () => {
  const run = (wire, z, more = {}) => {
    const p = project(three(), two, D(wire), { crossings: { x: { id: 'x', ...at(150, 0), kv: 69, z, min: 3, ...more } } });
    const l = of(quick(p), 'crossing');
    assert.equal(l.length, 1);
    complete(l[0]);
    return l[0];
  };
  assert.equal(run(ALL, 105).status, 'pass');
  assert.equal(run(HOT, 105).status, 'pass'); // no cold value is needed below
  const noHot = run({ ...EVERYDAY, coldC: 1900, coldGwC: 2100 }, 105);
  assert.equal(noHot.status, 'none');
  assert.match(noHot.detail, /hot value of the 230 kV conductor/);
  assert.equal(run(ALL, 200).status, 'pass');
  const noCold = run(HOT, 200);
  assert.equal(noCold.status, 'none');
  assert.match(noCold.detail, /cold value/);
  // low stays low, whatever is missing
  const z = noHot.place.z[0] - 1;
  assert.equal(run(EVERYDAY, z).status, 'fail');
  assert.equal(run(ALL, 105, { min: undefined, kv: 12 }).status, 'none');
  assert.match(run(ALL, 105, { min: undefined, kv: 12 }).detail, /No smallest gap/);
});

test('two lines of the project that cross are one record, and unknown ground gives no verdict', () => {
  const other = (elev) => [st('P', 4, 150, -150, { elev, rotation: 0 }), st('Q', 5, 150, 150, { elev, rotation: 0 })];
  const all = [...two, sp('pq', 'P', 'Q')];
  const run = (elev, wire = ALL) => of(quick(project([...three(), ...other(elev)], all, D(wire, { crossMin: { 230: 4 } }))), 'crossing');
  for (const [elev, wire, want] of [[180, ALL, 'pass'], [102, ALL, 'fail'], [102, EVERYDAY, 'fail'], [0, ALL, 'none'], [180, HOT, 'none'], [180, { ...EVERYDAY, coldC: 1900, coldGwC: 2100 }, 'none']]) {
    const l = run(elev, wire);
    assert.equal(l.length, 1);
    complete(l[0]);
    assert.equal(l[0].status, want, `${elev} ${JSON.stringify(wire)} ${l[0].detail}`);
  }
  // the same record whichever line it is seen from, with both spans named
  const seen = [180, 102, 0].map((elev) => run(elev)[0]);
  assert.deepEqual([...new Set(seen.map((r) => r.key))].length, 1);
  for (const r of seen) assert.equal(r.key, `cross-${[r.sel.id, r.other].sort().join('×')}`);
});

test('one line hot and the other cold is pointed out, not passed', () => {
  const run = (min) => of(quick(project([...three(), st('P', 4, 150, -150, { elev: 140, rotation: 0 }), st('Q', 5, 150, 150, { elev: 140, rotation: 0 })], [...two, sp('pq', 'P', 'Q')], D(ALL, { crossMin: { 230: min } }))), 'crossing')[0];
  // the smallest gap of all, and the smallest with both lines in one condition
  const same = Number(/([\d.]+) m/.exec(run(0.01).actual)[1]);
  let seen = null;
  for (let min = same; min > 0 && !seen; min -= 0.05) { const r = run(min); complete(r); if (r.status === 'warn') seen = r; }
  assert.ok(seen, 'there is a limit only the mixed condition misses');
  assert.match(seen.detail, /one hot and the other cold/);
  // too close in one condition already: the number of that one stays, and the smaller gap is said with it
  const fail = run(same + 1);
  assert.equal(fail.status, 'fail');
  assert.match(fail.detail, new RegExp(`With our line (hot|cold) and the other line (hot|cold), the gap would be only ${seen.actual.replace('.', '\\.')}`));
  assert.ok(seen.spare < 0);
});

test('entering a hot value does not hide what is wrong at everyday sag', () => {
  // a wire above ours comes nearer the tighter ours is
  const over = (wire, z) => of(quick(project(three(), two, D(wire), { crossings: { x: { id: 'x', ...at(150, 0), kv: 69, z, min: 3 } } })), 'crossing')[0];
  const top = Math.max(...over(EVERYDAY, 500).place.z.filter((z) => z < 400));
  assert.equal(over(EVERYDAY, top + 2.9).status, 'fail');
  assert.equal(over({ ...EVERYDAY, hotC: 700, hotGwC: 800 }, top + 2.9).status, 'fail');
  const dip = (wire) => of(quick(project([st('A', 1, 0, 0, { elev: 130 }), st('B', 2, 300, 0, { defId: 'dc-suspension' }), st('C', 3, 600, 0, { elev: 130 })], two, D(wire))), 'uplift').find((r) => r.sel.id === 'B');
  assert.equal(dip(EVERYDAY).status, 'fail');
  const hot = dip({ ...EVERYDAY, hotC: 900, hotGwC: 1000 });
  complete(hot);
  assert.equal(hot.status, 'fail');
  assert.match(hot.detail, /everyday/);
});

test('hot and cold values that can not be right are not used', () => {
  // no everyday value is entered: the usual one of the class is drawn
  assert.equal(surveyed(() => ground(project(real(), two, D({ hotC: 3000 })))).status, 'none');
  assert.equal(surveyed(() => ground(project(real(), two, D({ hotC: 1250 })))).status, 'pass');
  const r = of(quick(project(three(), two, D({ ...ALL, coldC: 200 }))), 'uplift').find((q) => q.sel.id === 'B');
  assert.equal(r.status, 'none');
  assert.match(r.detail, /cold value of the conductor \(the one entered cannot be used/);
});

// ------------------------------------------------------------------ structures

const TYPE = { code: 'TX', wind: 400, weight: 600, weightGw: 700, uplift: 5, upliftGw: 5, angleMin: 0, angleMax: 10 };
const typed = (type, wire = ALL, more = {}) => project(three({ typeCode: 'TX-1' }), two, D(wire, { towers: type ? [type] : [], ...more }));

test('tower limits: pass, fail, and exactly what is missing', () => {
  const b = (p) => of(quick(p), 'limits').find((r) => r.sel.id === 'B');
  complete(b(typed(TYPE)));
  assert.equal(b(typed(TYPE)).status, 'pass');
  // 300 m of a 200 m wind span limit is the largest share, however close another limit is in metres
  assert.ok(Math.abs(b(typed({ ...TYPE, wind: 200 })).used - 1.5) < 0.01);
  assert.match(b(typed({ ...TYPE, wind: 200 })).detail, /Wind span 300 m, limit 200 m/);
  assert.equal(b(typed({ ...TYPE, wind: 200 }, {})).status, 'fail');
  assert.equal(b(typed({ ...TYPE, weight: 100 }, EVERYDAY)).status, 'fail');
  for (const [p, why] of [
    [() => typed(TYPE, { ...EVERYDAY, coldC: 1900, coldGwC: 2100 }), /^Not entered: the hot value of the conductor, the hot value of the OPGW\.$/],
    [() => typed(TYPE, HOT), /^Not entered: the cold value of the conductor, the cold value of the OPGW\.$/],
    [() => typed(TYPE, { ...ALL, windC: undefined, windGwC: undefined }, { weightAt: 'all' }), /^Not entered: the wind value/],
    [() => typed({ ...TYPE, wind: undefined }), /^Not entered: the wind span limit of type TX\.$/],
    [() => typed(null), /Type TX-1 is not in the tower type table/],
    [() => project(three(), two), /No type code/],
    [() => project(three({ typeCode: 'TX', elev: 0 }), two, D(ALL, { towers: [TYPE] })), /ground elevation/],
  ]) { const r = b(p()); assert.equal(r.status, 'none'); assert.match(r.detail, why); }
});

test('uplift needs cold values to pass and fails without them where it is found', () => {
  const b = (p) => of(quick(p), 'uplift').find((r) => r.sel.id === 'B');
  const ok = b(project(three(), two));
  complete(ok);
  assert.equal(ok.status, 'pass');
  assert.equal(b(project(three(), two, D(HOT))).status, 'none');
  assert.match(b(project(three(), two, D({ ...HOT, coldC: 1900 }))).detail, /cold value of the OPGW/);
  const dip = [st('A', 1, 0, 0, { elev: 160 }), st('B', 2, 300, 0, { defId: 'dc-suspension' }), st('C', 3, 600, 0, { elev: 160 })];
  const up = b(project(dip, two, D(EVERYDAY)));
  complete(up);
  assert.equal(up.status, 'fail');
  assert.match(up.what, /uplift on a suspension tower/);
  assert.ok(up.spare < 0);
  assert.equal(b(project([{ ...dip[0], elev: 0 }, ...dip.slice(1)], two)).status, 'none');
});

test('line angle by the tower type, else by what is drawn', () => {
  const bent = (more) => [st('A', 1, 0, 0), st('B', 2, 300, 0, more), st('C', 3, 560, 150)];
  const run = (more, towers = []) => of(quick(project(bent(more), two, D(ALL, { towers }))), 'angle');
  const drawn = run({ defId: 'dc-suspension' });
  assert.equal(drawn.length, 1);
  complete(drawn[0]);
  assert.equal(drawn[0].status, 'fail');
  assert.ok('B' in m.computeNetwork(byId(bent({ defId: 'dc-suspension' })), byId(two)).angleWarnings);
  assert.equal(run({})[0].status, 'pass');
  assert.equal(run({ typeCode: 'TX' }, [TYPE])[0].status, 'fail');
  assert.equal(run({ typeCode: 'TX' }, [{ ...TYPE, angleMax: 45 }])[0].status, 'pass');
  assert.equal(run({ typeCode: 'TX' }, [{ ...TYPE, angleMin: 40, angleMax: 60 }])[0].status, 'fail');
  assert.match(run({ typeCode: 'TX' }, [{ ...TYPE, angleMax: undefined }])[0].detail, /Not entered: the largest line angle/);
});

test('the drawn, the typed and the ruled tower type are compared, not at the ends', () => {
  const { rules, towers } = m.DOUBLE_CIRCUIT_230();
  const run = (more, extra = { takeoff: rules, towers }) => of(quick(project([st('A', 1, 0, 0), st('B', 2, 300, 0, more), st('C', 3, 600, 3)], two, D(ALL, extra))), 'agree');
  const one = (more) => { const l = run(more); assert.equal(l.length, 1); assert.equal(l[0].sel.id, 'B'); complete(l[0]); return l[0]; };
  assert.equal(one({ defId: 'dc-suspension', typeCode: 'DQ4' }).status, 'pass');
  const code = one({ defId: 'dc-deadend', typeCode: 'DR4' });
  assert.equal(code.status, 'warn');
  assert.match(code.detail, /Drawn as Dead-End \(tension\), type code DR4, type by line angle DQ4 \(suspension\)\. Nothing was changed\./);
  assert.equal(one({ defId: 'dc-deadend' }).status, 'warn');
  assert.equal(one({ defId: 'dc-suspension', typeCode: 'ZZ' }).status, 'none');
  assert.deepEqual(run({ typeCode: 'DQ4' }, {}).map((r) => r.status), ['none']);
  assert.deepEqual(run({}, {}), []);
});

// ------------------------------------------------------------------ the others

test('right-of-way: the distance of the project counts before that of the browser', () => {
  const near = [st('P', 4, 0, 60), st('Q', 5, 300, 60)];
  const run = (design, rowMinM = 0) => of(quick(project([...three(), ...near], [...two, sp('pq', 'P', 'Q')], design, { rowMinM })), 'row');
  assert.deepEqual(run(D()).map((r) => r.status), ['pass']);
  const bad = run(D(), 70);
  assert.equal(bad.length, m.findTowersInRow(byId([...two, sp('pq', 'P', 'Q')]), byId([...three(), ...near]), 70).length);
  bad.forEach(complete);
  assert.ok(bad.length && bad.every((r) => r.status === 'fail' && r.source === 'Setting of this browser' && r.spare < 0));
  assert.deepEqual(run(D(ALL, { rowGap: 50 }), 70).map((r) => r.status), ['pass']);
  assert.deepEqual(run(D(ALL, { rowGap: 0 }), 70).map((r) => r.status), ['pass']);
  assert.ok(run(D(ALL, { rowGap: 70 })).every((r) => r.status === 'fail' && r.source === 'Own value'));
  assert.deepEqual(of(quick(project(three(), two)), 'row'), []);
});

test('missing elevations and lost things keep their actions', () => {
  const far = at(300, 5000);
  const p = project([st('A', 1, 0, 0, { elev: 0 }), ...three().slice(1)], two, D(), {
    notes: { n: { id: 'n', kind: 'tree', a: far, height: 5 }, u: { id: 'u', kind: 'underground', st: 'B', length: 100 }, v: { id: 'v', kind: 'underground', st: 'C', length: 100 } },
    crossings: { x: { id: 'x', ...far, kv: 69, z: 120 } }, zones: { z: { id: 'z', use: 'farm', a: far, b: at(400, 5000) } },
  });
  const l = quick(p);
  assert.deepEqual(of(l, 'elev').map((r) => [r.status, r.action.do]), [['none', 'terrain']]);
  assert.deepEqual(of(quick({ ...p, terrain: { busy: true, failed: false } }), 'elev'), []);
  assert.deepEqual(of(l, 'place').map((r) => [r.status, r.action.do, r.action.id]), [['warn', 'removeNote', 'n'], ['warn', 'removeNote', 'u'], ['warn', 'removeCrossing', 'x'], ['warn', 'removeZone', 'z']]);
});

test('design basis: assumed, changed and confirmed', () => {
  const state = (d) => Object.fromEntries(of(quick(project(three(), two, d)), 'basis').map((r) => [r.key, r.status]));
  const d = D();
  assert.equal(state(d)['basis-clearance'], 'warn');
  const ok = m.confirmCriterion(m.confirmCriterion(d, 'clearance', true, 'Engineer A'), 'wires:v230', true);
  assert.equal(state(ok)['basis-clearance'], 'pass');
  assert.equal(state(ok)['basis-wires:v230'], 'pass');
  const changed = { ...ok, wires: { v230: { ...ok.wires.v230, clearance: 8 } } };
  assert.equal(state(changed)['basis-clearance'], 'warn');
  assert.equal(state(changed)['basis-wires:v230'], 'pass');
  // confirmed says nothing about a voltage without a value, or about spans with values of their own
  const more = Object.fromEntries(of(quick(project(three(), [two[0], { ...two[1], voltage: 'v138' }], ok)), 'basis').map((r) => [r.key, r]));
  assert.equal(more['basis-clearance'].status, 'warn');
  assert.match(more['basis-clearance'].what, /138 kV/);
  const own = of(quick(project(three(), [sp('ab', 'A', 'B', { C: 1400, hotC: 1200 }), two[1]], ok)), 'basis').find((r) => r.key === 'basis-wires:v230');
  assert.equal(own.status, 'warn');
  assert.match(own.what, /1 span has/);
  assert.ok(!('basis-crossings' in state(d)) && !('basis-towers' in state(d)));
  assert.equal(state(D(ALL, { towers: [TYPE] }))['basis-towers'], 'warn');
});

test('weather cases, wire data and wires in each phase are held against each other', () => {
  const data = { area: 400, dia: 28, weight: 1.5, modulus: 8000, expansion: 2e-5, strength: 13000 };
  const lib = [{ id: 'w', name: 'Wire W', kind: 'cond', ...data }];
  const sag = { cond: { ...data, refBy: 'kg', ref: 2000 }, span: 300, refT: 25, hotT: 75, everydayT: 25, coldT: 5, wind: 60, windT: 20, creep: 0 };
  const cases = [{ id: 'h', name: 'Hot', state: 'final', use: 'hot', temp: 80 }, { id: 'c', name: 'Cold', state: 'final', use: 'cold', temp: 5 }];
  const run = (more) => { const l = of(quick(project(three(), two, D(ALL, more))), 'basis'); l.forEach(complete); return Object.fromEntries(l.map((r) => [r.key, r])); };
  const a = run({ sag: { v230: sag }, cases });
  assert.equal(a['basis-cases-v230'].status, 'warn');
  assert.match(a['basis-cases-v230'].detail, /^Hot: 75 °C in the sag calculation, 80 °C in the weather case\.$/);
  assert.equal(a['basis-wire-v230'].status, 'none');
  assert.equal(a['basis-wire-v230'].action.dialog, 'wires');
  const b = run({ sag: { v230: { ...sag, hotT: 80 } }, cases, library: lib, wireOf: { v230: { cond: 'w', bundle: 2 } }, takeoff: m.DOUBLE_CIRCUIT_230().rules });
  assert.equal(b['basis-cases-v230'].status, 'pass');
  assert.equal(b['basis-wire-v230'].status, 'warn');
  assert.equal(b['basis-sagwire-v230'].status, 'pass');
  assert.equal(b['basis-bundle-v230'].status, 'warn');
  const c = run({ sag: { v230: { ...sag, cond: { ...sag.cond, dia: 30 } } }, library: [{ ...lib[0], checkedBy: 'Engineer A' }], wireOf: { v230: { cond: 'w', bundle: 4 } }, takeoff: m.DOUBLE_CIRCUIT_230().rules });
  assert.equal(c['basis-wire-v230'].status, 'pass');
  assert.match(c['basis-sagwire-v230'].detail, /diameter \(mm\) 30, library 28/);
  assert.equal(c['basis-bundle-v230'].status, 'pass');
});

test('the same reason is one row, and the counts stay whole', () => {
  const l = quick(project(three(), two, D(HOT)));
  const g = m.groupChecks(l);
  assert.equal(g.reduce((n, q) => n + q.rows.reduce((k, r) => k + r.records.length, 0), 0), l.length);
  assert.equal(g.find((q) => q.type === 'uplift').rows.length, 1);
  assert.equal(g.find((q) => q.type === 'uplift').rows[0].records.length, 3);
  assert.equal(new Set(l.map((r) => r.key)).size, l.length);
  const all = m.countOf(l);
  assert.equal(all.fail + all.warn + all.none + all.pass, l.length);
});

test('two thousand structures are quick', () => {
  const sts = Array.from({ length: 2000 }, (_, i) => st(`S${i}`, i + 1, (i % 1000) * 300, i < 1000 ? 0 : 3000));
  const sps = sts.slice(1).flatMap((s, i) => (i === 999 ? [] : [sp(`c${i}`, sts[i].id, s.id)]));
  const p = project(sts, sps);
  const t = performance.now();
  const l = quick(p);
  const q = performance.now();
  const zones = m.zonesOnSpans(p.structures, p.spans, {});
  const near = sps.map((s) => m.groundCheck(s, p, zones, flat));
  const u = performance.now();
  m.groupChecks([...l, ...near]);
  console.log(`2,000 structures: ${(q - t).toFixed(0)} ms, ground ${(u - q).toFixed(0)} ms, grouping ${(performance.now() - u).toFixed(0)} ms`);
  assert.ok(q - t < 5000 && u - q < 5000);
});
