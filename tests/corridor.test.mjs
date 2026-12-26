import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// The corridor with its own widths by stretch: where the stretches lie, its outline, area and coordinates. All coordinates, names and values here are invented.

const none = () => null;
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: none, setItem: none, removeItem: none };
globalThis.addEventListener ??= none;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: none });
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, addEventListener: none, createElement: () => ({ style: {}, setAttribute: none, appendChild: none, getContext: none }) };
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/network/corridor';
    export * from './src/core/crs';
    export * from './src/core/row';
    export { buildNgcpWorkbookSheets } from './src/core/excel';
    export { projectChecks, lineIndex } from './src/network/checks';
    export { readPlanning } from './src/core/planning';
    export * from './src/ui/corridorDraft';
    export { buildKml } from './src/core/kmz';
    export { buildDwgBytes } from './src/core/dwg';
    export { useStore, structureTag } from './src/core/store';
    export { EMPTY_DESIGN } from './src/core/lineDesign';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const CRS = 'prs92-3';
const at = (e, n) => m.placeEN(CRS, 431000 + e, 1652000 + n);
const st = (id, no, e, n, more = {}) => { const p = at(e, n); return { id, no, name: id, defId: 'dc-deadend', voltage: 'v230', lng: p.lng, lat: p.lat, elev: 100, rotation: 90, manualRot: false, builtAt: 0, ...more }; };
const sp = (id, a, b, more = {}) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0, ...more });
const byId = (l) => Object.fromEntries(l.map((x) => [x.id, x]));

/** A line through the places given, with its stretches as [from, to, left, right] in stations. */
function line(places, stretches = [], more = {}) {
  m.setActiveCrs(CRS);
  const sts = places.map(([e, n], i) => st(`T${i + 1}`, i + 1, e, n));
  const structures = byId(sts);
  const spans = byId(places.slice(1).map((_, i) => (more.flip?.includes(i) ? sp(`s${i}`, `T${i + 2}`, `T${i + 1}`) : sp(`s${i}`, `T${i + 1}`, `T${i + 2}`))));
  const [t] = m.trackLines(structures, spans);
  const parts = stretches.map(([a, b, left, right], i) => ({ id: `k${i}`, a: m.placeAt(t, structures, a), b: m.placeAt(t, structures, b), left, right }));
  const design = { ...m.EMPTY_DESIGN(), corridor: parts };
  m.useStore.setState({ structures, spans, design, crs: CRS });
  return { structures, spans, t, parts, on: m.corridorOn(structures, spans, parts) };
}
const shape = (q) => m.shapeOf(m.piecesOf(q.t, q.spans, q.on.on.get(q.t.first)));
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what ?? ''} ${a} is not ${b} (within ${tol})`);
/** Area by counting small squares whose middle is within the width of some part of the line, or in a mitred corner. */
function counted(q, step) {
  const pieces = m.piecesOf(q.t, q.spans, q.on.on.get(q.t.first));
  const { ring } = m.shapeOf(pieces);
  const xs = ring.map((p) => p.x); const ys = ring.map((p) => p.y);
  let n = 0;
  for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) {
    for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) {
      // how often the outline goes round it: anything but 0 is inside
      let w = 0;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [a, b] = [ring[j], ring[i]];
        const s = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
        if (a.y <= y && b.y > y && s > 0) w++; else if (a.y > y && b.y <= y && s < 0) w--;
      }
      if (w) n++;
    }
  }
  return n * step * step;
}

test('widths by station, in both directions of the spans', () => {
  for (const flip of [[], [0], [1], [0, 1]]) {
    const q = line([[0, 0], [300, 0], [600, 0]], [[100, 400, 10, 30]], { flip });
    const list = q.on.on.get(q.t.first);
    const w = (x) => { const r = m.widthsAt(q.t, q.spans, list, x); return [r.left, r.right]; };
    assert.deepEqual(w(50), [20, 20]);
    assert.deepEqual(w(100), [10, 30]);
    assert.deepEqual(w(399), [10, 30]);
    assert.deepEqual(w(400), [20, 20]);
    assert.deepEqual(w(600), [20, 20]);
    // on the map the left of a line going east is north
    const [c] = m.buildRowCorridorsGeo(q.structures, q.spans);
    const n = c.left.map((p) => m.projectLL(p.lng, p.lat, CRS).northing - 1652000);
    near(Math.min(...n), 10, 0.01); near(Math.max(...n), 20, 0.01);
    const s = c.right.map((p) => m.projectLL(p.lng, p.lat, CRS).northing - 1652000);
    near(Math.min(...s), -30, 0.01); near(Math.max(...s), -20, 0.01);
  }
});

test('a stretch to the end of the line holds there too', () => {
  const q = line([[0, 0], [300, 0]], [[100, 300, 10, 30]]);
  assert.equal(m.widthsAt(q.t, q.spans, q.on.on.get(q.t.first), q.t.length).left, 10);
});

test('renumbering a line keeps each width on its own side of the ground', () => {
  const q = line([[0, 0], [300, 0], [600, 0]], [[100, 400, 10, 30]]);
  const turned = byId(Object.values(q.structures).map((s) => ({ ...s, no: 4 - s.no })));
  const on = m.corridorOn(turned, q.spans, q.parts);
  const s = on.on.get(on.tracks[0].first)[0];
  assert.deepEqual([s.left, s.right], [30, 10]);
  near(s.x0, 200, 0.001); near(s.x1, 500, 0.001);
  for (const [id, [w]] of q.on.spans) {
    const [v] = on.spans.get(id);
    assert.deepEqual([v.left, v.right], [w.left, w.right]);
    near(v.t0, w.t0, 1e-9); near(v.t1, w.t1, 1e-9);
  }
});

test('area of a straight line is exact, in total and by stretch', () => {
  const q = line([[0, 0], [300, 0], [600, 0]], [[100, 400, 10, 30], [400, 450, 0, 12]]);
  const s = shape(q);
  near(s.by.get('k0'), 300 * 40, 0.05); near(s.by.get('k1'), 50 * 12, 0.05); near(s.by.get(''), 250 * 40, 0.05);
  near(s.area, 300 * 40 + 600 + 250 * 40, 0.05);
  near([...s.by.values()].reduce((a, b) => a + b, 0), s.area, 1e-6);
});

test('left and right are not swapped, and the edges step where the width changes', () => {
  const q = line([[0, 0], [600, 0]], [[100, 400, 10, 30]]);
  const { edges } = shape(q);
  assert.deepEqual(edges.map((e) => [Math.round(e.x), e.leftM, e.rightM]), [[0, 20, 20], [100, 20, 20], [100, 10, 30], [400, 10, 30], [400, 20, 20], [600, 20, 20]]);
  for (const e of edges) { near(e.left.y - 1652000, e.leftM, 0.01); near(e.right.y - 1652000, -e.rightM, 0.01); }
});

test('at a bend the area agrees with counting small squares', () => {
  for (const [places, stretches] of [
    [[[0, 0], [300, 0], [500, 200]], [[0, 300, 10, 35]]],
    [[[0, 0], [300, 0], [350, 260]], [[250, 330, 30, 5]]],
    // the stretch ends so near the bend that the inside cannot be mitred
    [[[0, 0], [300, 0], [330, 280]], [[290, 310, 40, 15]]],
    // sharper than the mitre limit, and running back over itself
    [[[0, 0], [300, 0], [20, 60]], [[0, 300, 25, 25]]],
  ]) {
    const q = line(places, stretches);
    const s = shape(q);
    const c = counted(q, 0.5);
    near(s.area, c, c * 0.003, JSON.stringify(places));
    near([...s.by.values()].reduce((a, b) => a + b, 0), s.area, 1e-6);
  }
});

test('a mitred bend keeps each edge at its width from both spans', () => {
  const q = line([[0, 0], [300, 0], [500, 200]], [[0, 300, 10, 35], [300, 500, 10, 35]]);
  const e = shape(q).edges.filter((x) => Math.abs(x.x - 300) < 0.01);
  assert.equal(e.length, 1);
  const p = { x: e[0].left.x - 431000, y: e[0].left.y - 1652000 };
  near(p.y, 10, 0.01);
  near((-(p.x - 300) + p.y) / Math.SQRT2, 10, 0.01);
});

test('exact area of polygons that lie over each other', () => {
  const box = (x, y, w, h) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  near(m.unionArea([box(0, 0, 10, 10), box(5, 5, 10, 10)]), 175, 1e-9);
  near(m.unionArea([box(0, 0, 10, 10), box(2, 2, 3, 3)]), 100, 1e-9);
  near(m.unionArea([box(500000, 1600000, 10, 10), [{ x: 500000, y: 1600000 }, { x: 500020, y: 1600000 }, { x: 500000, y: 1600020 }]]), 200, 1e-6);
});

test('a stretch stays in place when a structure moves', () => {
  const q = line([[0, 0], [300, 0], [600, 0]], [[100, 400, 10, 30]]);
  const p = at(330, 15);
  const structures = { ...q.structures, T2: { ...q.structures.T2, lng: p.lng, lat: p.lat } };
  const on = m.corridorOn(structures, q.spans, q.parts);
  assert.equal(on.lost.length, 0);
  const [s] = on.on.get(on.tracks[0].first);
  const a = m.placeAt(on.tracks[0], structures, s.x0);
  const g = m.projectLL(a.lng, a.lat, CRS);
  near(g.easting - 431000, 100, 1); near(g.northing - 1652000, 0, 5);
});

test('stretches that share an end still share it after a move', () => {
  const q = line([[0, 0], [300, 0], [600, 0]], [[0, 300, 10, 30], [300, 600, 15, 5]]);
  const p = at(310, 25);
  const structures = { ...q.structures, T2: { ...q.structures.T2, lng: p.lng, lat: p.lat } };
  const on = m.corridorOn(structures, q.spans, q.parts);
  const [a, b] = on.on.get(on.tracks[0].first);
  assert.equal(a.x1, b.x0);
});

test('a stretch the line has left is lost, not drawn', () => {
  const q = line([[0, 0], [300, 0], [600, 0]], [[100, 200, 10, 30]]);
  const move = (id, e, n) => { const p = at(e, n); return { ...q.structures[id], lng: p.lng, lat: p.lat }; };
  const structures = { T1: move('T1', 0, 500), T2: move('T2', 300, 500), T3: move('T3', 600, 500) };
  const on = m.corridorOn(structures, q.spans, q.parts);
  assert.deepEqual(on.lost, ['k0']);
  assert.equal(on.spans.size, 0);
  assert.deepEqual(m.corridorOn(q.structures, {}, q.parts).lost, ['k0']);
});

test('typed stretches: overlap, wrong stations and widths are refused', () => {
  const q = line([[0, 0], [300, 0], [600, 0]]);
  const tag = (id) => m.structureTag(q.structures[id]);
  const row = (id, from, to, left = '10', right = '20') => ({ id, line: q.t.first, from, to, left, right, note: '' });
  const read = (...rows) => m.readDraft(rows, q.t, tag);
  assert.deepEqual(read(row('a', '0', '0+300'), row('b', '250', '400')).overlap, ['a', 'b']);
  // one inside another, with a third between them
  assert.ok(read(row('a', '0', '500'), row('b', '10', '20'), row('c', '100', '200')).overlap);
  const good = read(row('a', '0', 't2'), row('b', 'T2', '0+600.00'));
  assert.equal(good.overlap, null);
  assert.deepEqual(good.errors, {});
  assert.equal(good.list[0].x1, q.t.x[1]);
  assert.equal(good.list[1].x1, q.t.length);
  const bad = read(row('a', '', '700'), row('b', '200', '100'), row('c', '0', '10', '', '501')).errors;
  assert.ok(bad.a.from && bad.a.to && bad.b.to && bad.c.left && bad.c.right);
});

test('saving: an unchanged stretch keeps its places, a changed end moves alone', () => {
  const q = line([[0, 0], [300, 0], [600, 0]], [[100.0037, 400.0021, 10, 30]]);
  const tag = (id) => m.structureTag(q.structures[id]);
  const rows = m.draftRows(q.on, q.parts, q.structures);
  const save = (r) => m.partsOf(r, m.readDraft(r, q.t, tag).list, q.t, q.structures);
  assert.deepEqual(save(rows), q.parts);
  const [p] = save([{ ...rows[0], to: '500' }]);
  assert.deepEqual(p.a, q.parts[0].a);
  assert.notDeepEqual(p.b, q.parts[0].b);
  // the same after the line was renumbered to run the other way
  const turned = byId(Object.values(q.structures).map((s) => ({ ...s, no: 4 - s.no })));
  const on = m.corridorOn(turned, q.spans, q.parts);
  const [r] = m.draftRows(on, q.parts, turned);
  const [k] = m.partsOf([{ ...r, left: '31' }], m.readDraft([{ ...r, left: '31' }], on.tracks[0], tag).list, on.tracks[0], turned);
  assert.deepEqual([k.a, k.b, k.left, k.right], [q.parts[0].b, q.parts[0].a, 31, 10]);
});

test('files: the widths are in both exports, and without stretches nothing changes', () => {
  const q = line([[0, 0], [300, 0], [500, 200]], [[100, 400, 10, 30]]);
  const kml = m.buildKml('P', q.structures, q.spans);
  assert.match(kml, /Left of centerline<\/b><\/td><td>10.0 to 20.0 m/);
  assert.match(kml, /Right of centerline<\/b><\/td><td>20.0 to 30.0 m/);
  assert.doesNotMatch(kml, /±20/);
  assert.ok(m.buildDwgBytes('P', q.structures, q.spans).length > 1000);
  const plain = m.buildRowCorridorsGeo(q.structures, q.spans, new Map());
  assert.ok(!plain[0].own);
  assert.equal(plain[0].left.length, 3);
  m.useStore.setState({ design: m.EMPTY_DESIGN() });
  assert.deepEqual(m.buildRowCorridorsGeo(q.structures, q.spans), plain);
  assert.match(m.buildKml('P', q.structures, q.spans), /±20.0 m/);
});

test('hiding a span on the map does not lose the stretch across it', () => {
  const q = line([[0, 0], [300, 0], [600, 0], [900, 0]], [[100, 800, 10, 30]]);
  const { s1: _gone, ...shown } = q.spans;
  const c = m.buildRowCorridorsGeo(q.structures, shown);
  assert.equal(c.length, 2);
  assert.ok(c.every((x) => x.own));
});

test('coordinate table', () => {
  const q = line([[0, 0], [300, 0]], [[100, 300, 10, 30]]);
  const rows = m.edgeCsv(q.t, shape(q), (id) => (id === 'T1' ? '=A,"1"' : id), { crs: 'System', line: 'L' }).split('\r\n');
  assert.equal(rows.length, 5 + 4);
  assert.equal(rows[5], '0.000,"\'=A,""1""",20,431000.000,1652020.000,20,431000.000,1651980.000');
  assert.match(rows[8], /^300.000,T2,10,431300.000,1652010.000,30,431300.000,1651970.000$/);
});

test('2,000 structures with 200 stretches stay quick', () => {
  const places = Array.from({ length: 2000 }, (_, i) => [i * 100, (i % 7) * 12]);
  const q0 = line(places);
  const q = line(places, Array.from({ length: 200 }, (_, i) => [q0.t.length * (i / 200), q0.t.length * ((i + 0.5) / 200), 10 + (i % 5), 25]));
  const t0 = performance.now();
  const on = m.corridorOn({ ...q.structures }, q.spans, q.parts);
  assert.equal(on.lost.length, 0);
  m.useStore.setState({ structures: { ...q.structures } });
  const [c] = m.buildRowCorridorsGeo(q.structures, q.spans);
  const ms = performance.now() - t0;
  assert.ok(c.areaM2 > 0);
  console.log(`      ${ms.toFixed(0)} ms`);
  assert.ok(ms < 4000, `${ms} ms`);
});

/** One stretch typed on a line, saved, and read back as the project file does. */
const typed = (S, P, first, from, to, left, right) => {
  m.setActiveCrs(CRS);
  const t = m.trackLines(S, P).find((q) => q.first === first);
  const row = { id: 'k', line: first, from: m.stationText(from), to: m.stationText(to ?? t.length), left: String(left), right: String(right), note: '' };
  const parts = m.partsOf([row], m.readDraft([row], t, (id) => m.structureTag(S[id])).list, t, S);
  return m.readPlanning(JSON.parse(JSON.stringify({ corridor: parts }))).corridor;
};
const twoRoutes = () => [
  byId([st('S1', 1, 0, 0, { defId: 'substation' }), st('S2', 2, 1200, 0, { defId: 'substation' }), st('A1', 3, 400, 100), st('A2', 4, 800, 100), st('B1', 5, 400, -100), st('B2', 6, 800, -100)]),
  byId([sp('a0', 'S1', 'A1'), sp('a1', 'A1', 'A2'), sp('a2', 'A2', 'S2'), sp('b0', 'S1', 'B1'), sp('b1', 'B1', 'B2'), sp('b2', 'B2', 'S2')]),
];

test('of two lines between the same ends, a stretch stays on its own', () => {
  const [S, P] = twoRoutes();
  for (const [first, ids] of [['a0', ['a0', 'a1', 'a2']], ['b0', ['b0', 'b1', 'b2']]]) {
    const parts = typed(S, P, first, 0, null, 10, 25);
    assert.ok(parts[0].mid);
    const on = m.corridorOn(S, P, parts);
    assert.deepEqual([...on.spans.keys()], ids);
    assert.deepEqual([on.on.get(first)[0].left, on.on.get(first)[0].right], [10, 25]);
    // its line is taken away: lost, and not moved to the other one
    const rest = Object.fromEntries(Object.entries(P).filter(([id]) => !ids.includes(id)));
    const gone = m.corridorOn(S, rest, parts);
    assert.deepEqual([gone.lost, gone.spans.size], [['k'], 0]);
  }
});

test('a stretch saved without a place inside it works as before', () => {
  const [S, P] = twoRoutes();
  const [{ mid: _mid, ...old }] = typed(S, P, 'a0', 0, null, 10, 25);
  assert.deepEqual([...m.corridorOn(S, P, [old]).spans.keys()], ['a0', 'a1', 'a2']);
  assert.ok(!('mid' in m.readPlanning({ corridor: [{ ...old, mid: { lng: 'x' } }] }).corridor[0]));
});

test('a structure moved far leaves a stretch that ends inside the line in place', () => {
  const q = line([[0, 0], [300, 0], [600, 0]]);
  const parts = typed(q.structures, q.spans, 's0', 100, 500, 10, 30);
  const on = m.corridorOn({ ...q.structures, T2: { ...q.structures.T2, ...at(300, 80) } }, q.spans, parts);
  assert.equal(on.lost.length, 0);
});

test('on a ring, renumbering keeps a stretch on its own ground and sides', () => {
  const S = byId([st('A', 1, 0, 0), st('B', 2, 300, 0), st('C', 3, 300, 300), st('D', 4, 0, 300)]);
  const P = byId([sp('ab', 'A', 'B'), sp('bc', 'B', 'C'), sp('cd', 'C', 'D'), sp('da', 'D', 'A')]);
  /** What each span has on its own left and right; the start of the ring does not matter for that. */
  const ground = (SS, parts) => Object.fromEntries([...m.corridorOn(SS, P, parts).spans].sort().map(([id, l]) => [id, l.map((w) => [w.t0.toFixed(4), w.t1.toFixed(4), w.left, w.right]).sort()]));
  for (const [from, to] of [[300, 900], [350, 700], [0, 450], [900, null], [0, null]]) {
    const parts = typed(S, P, 'ab', from, to, 5, 20);
    const want = ground(S, parts);
    for (const id of 'ABCD') {
      for (const id2 of 'ABCD') {
        const T = { ...S, [id]: { ...S[id], no: 0 } };
        T[id2] = { ...T[id2], no: T[id2].no - 0.5 };
        const got = ground(T, parts);
        // a run cut at the start of the ring can be in two pieces on one span
        const flat = (g) => Object.entries(g).map(([k, l]) => [k, l.map((w) => w.slice(2)).flat().filter((v, i, a) => a.length < 3 || i < 2), l.reduce((n, w) => n + (w[1] - w[0]), 0).toFixed(3)]);
        assert.deepEqual(flat(got), flat(want), `${from} to ${to}, ${id} first, then ${id2}`);
      }
    }
  }
  // cut in two by the start: two rows with an id each, that cover the same ground when saved
  const parts = typed(S, P, 'ab', 300, 900, 5, 20);
  const T = { ...S, C: { ...S.C, no: 0 } };
  const on = m.corridorOn(T, P, parts);
  assert.equal([...on.on.values()][0].length, 2);
  const rows = m.draftRows(on, parts, T);
  assert.equal(new Set(rows.map((r) => r.id)).size, 2);
  const saved = m.partsOf(rows, m.readDraft(rows, on.tracks[0], (id) => id).list, on.tracks[0], T);
  assert.equal(saved.length, 2);
  assert.deepEqual(ground(T, saved), ground(T, parts));
});

test('a lost stretch is a warning in the checks', () => {
  const q = line([[0, 0], [300, 0], [600, 0]], [[0, 300, 10, 25]]);
  const run = (structures) => {
    const p = { structures, spans: q.spans, design: { ...m.EMPTY_DESIGN(), corridor: q.parts }, crossings: {}, zones: {}, notes: {}, crs: CRS, meta: {}, rowMinM: 0 };
    return m.projectChecks(p, m.lineIndex(p), new Map()).filter((r) => r.key.startsWith('corridorlost'));
  };
  assert.deepEqual(run(q.structures), []);
  const [r, ...more] = run({ ...q.structures, T2: { ...q.structures.T2, ...at(300, 60) }, T1: { ...q.structures.T1, ...at(0, 60) } });
  assert.equal(more.length, 0);
  assert.deepEqual([r.type, r.status, r.action.do, r.action.dialog], ['place', 'warn', 'dialog', 'corridor']);
  assert.match(r.detail, /usual width .* is drawn and exported there/);
  assert.ok(r.place);
});

test('files name both ends in full, also with brackets and dashes in the names', () => {
  const q = line([[0, 0], [300, 0]], [[0, 300, 10, 25]]);
  const S = { T1: { ...q.structures.T1, name: 'T-1 (old) – x' }, T2: { ...q.structures.T2, name: 'T-2 (new)' } };
  m.useStore.setState({ structures: S });
  assert.match(m.buildKml('P', S, q.spans), /Seen from T-1 \(old\) – x to T-2 \(new\)</);
  const co = new Map(Object.values(S).map((s) => { const c = m.projectLL(s.lng, s.lat, CRS); return [s.id, { x: c.easting, y: c.northing }]; }));
  const { from, to } = m.buildRowCorridorsPlan(S, q.spans, co)[0].own;
  assert.deepEqual([from, to], ['T-1 (old) – x', 'T-2 (new)']);
});

test('own widths in the workbook and the properties; unchanged without them', () => {
  const q = line([[0, 0], [300, 0], [600, 0]], [[100, 300, 10, 25]], { flip: [0] });
  const text = () => JSON.stringify(m.buildNgcpWorkbookSheets('P', q.structures, q.spans).find((s) => /Coordinates/.test(s.sheet)).data);
  assert.match(text(), /Left 10.0 to 20.0 m, right 20.0 to 25.0 m/);
  assert.match(text(), /Usual ROW of the voltage \(±m\)/);
  assert.equal(m.ownText(['T1', 'T2', 'T3'], ['s0', 's1'], q.spans), 'Left 10.0 to 20.0 m, right 20.0 to 25.0 m');
  assert.equal(m.ownText(['T2', 'T1'], ['s0'], q.spans), 'Left 20.0 to 25.0 m, right 10.0 to 20.0 m');
  assert.equal(m.ownText(['T2', 'T3'], ['s1'], q.spans), null);
  m.useStore.setState({ design: m.EMPTY_DESIGN() });
  assert.doesNotMatch(text(), /own widths|Usual ROW|Left 1/);
  assert.equal(text().match(/"ROW \(±m\)"/g).length, 2);
});
