import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// The tower schedule against independent calculations and against the other parts of the app.
// All coordinates, names and wire values here are invented.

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
    export * from './src/network/lineTakeoff';
    export * from './src/network/lines';
    export * from './src/network/connectivity';
    export * from './src/network/profile';
    export * from './src/core/structureList';
    export { traceAlignmentChains } from './src/core/row';
    export * from './src/core/takeoff';
    export * from './src/core/crs';
    export * from './src/core/lineDesign';
    export { surveyedElev } from './src/core/terrain';
    export { structureTag, useStore } from './src/core/store';
    export * from './src/ui/schedule/columns';
    export * from './src/ui/schedule/edits';
    export * from './src/ui/schedule/files';
    export { runtime } from './src/map/runtime';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const CRS = 'prs92-3';
const { rules, towers } = m.DOUBLE_CIRCUIT_230();
const design = { ...m.EMPTY_DESIGN(), wires: { v230: { C: 1500, gwC: 1700, hotC: 1250, hotGwC: 1450, coldC: 1900, coldGwC: 2100, windC: 1600, windGwC: 1750 } }, takeoff: rules, towers };
const st = (id, no, p, more = {}) => ({ id, no, defId: 'dc-deadend', voltage: 'v230', lng: p.lng, lat: p.lat, elev: 10 + ((no * 29) % 50), rotation: 0, manualRot: false, builtAt: 0, ...more });
const sp = (id, a, b, more = {}) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0, ...more });
const byId = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
/** Hand a project to the app, as the store would have it. */
function use(structures, spans, d = design, crs = CRS) {
  m.setActiveCrs(crs);
  m.setActiveDesign(d);
  m.useStore.setState({ structures, spans, design: d, crs });
  return { structures, spans, design: d, crs };
}
const dataOf = (p, cache = new Map()) => m.scheduleData(p.structures, p.spans, p.design, {}, p.crs, cache);
const rowsOf = (p, line = null, data = dataOf(p)) => m.buildRows(p.structures, { ...p, roads: {} }, data, line, (k) => `Line ${k + 1}`);
const cell = (r, id) => m.cellText(m.COL_BY_ID[id], r);
const close = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
/** A line through turns (° to the right at each inner structure) and spans (m). */
function lineOf(turns, lengths, more = () => ({}), at = [431000.25, 1652000.5], heading = 20) {
  const places = [at];
  let h = heading;
  lengths.forEach((l, i) => {
    if (i) h += turns[i - 1];
    const [e, n] = places[i];
    places.push([e + l * Math.sin((h * Math.PI) / 180), n + l * Math.cos((h * Math.PI) / 180)]);
  });
  const list = places.map(([e, n], i) => st(`s${i + 1}`, i + 1, m.unprojectEN(CRS, e, n), more(i)));
  return { places, structures: byId(list), spans: byId(lengths.map((_, i) => sp(`c${i + 1}`, `s${i + 1}`, `s${i + 2}`))) };
}
const seeded = (s) => () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };

// ------------------------------------------------------------------ against own calculations

const TURNS = [13.3, 0.62, -41.26, 1.9, -7.3, 68.2, -0.4, 3.9];
const LENGTHS = [141.3, 322.4, 331.7, 347.123, 298.6, 351.2, 305.05, 287.4, 118.9];

test('station, spans, wind span, angle, type and spacers follow the coordinates', () => {
  const l = lineOf(TURNS, LENGTHS);
  const p = use(l.structures, l.spans);
  const rows = rowsOf(p);
  const last = LENGTHS.length;
  let station = 0;
  rows.forEach((r, i) => {
    if (i) station += LENGTHS[i - 1];
    close(r.on.station, station, 1e-4, 'station');
    if (i) close(r.on.back, LENGTHS[i - 1], 1e-4, 'back span'); else assert.equal(r.on.back, null);
    if (i < last) close(r.on.ahead, LENGTHS[i], 1e-4, 'ahead span'); else assert.equal(r.on.ahead, null);
    // half of the only span at the ends
    close(r.on.load.wind, ((LENGTHS[i - 1] ?? 0) + (LENGTHS[i] ?? 0)) / 2, 1e-4, 'wind span');
    if (i && i < last) {
      close(r.on.load.angle, TURNS[i - 1], 1e-5, 'angle, + to the right');
      close(r.angle, Math.abs(TURNS[i - 1]), 1e-5, 'angle shown');
      const a = Math.abs(TURNS[i - 1]);
      assert.equal(cell(r, 'byAngle'), a > 60 ? 'DV4' : a > 30 ? 'DU4' : a > 10 ? 'DT4' : a > 5 ? 'DS4' : a > 1 ? 'DR4' : 'DQ4');
    } else assert.equal(cell(r, 'angle') + cell(r, 'byAngle') + cell(r, 'dms'), '');
    assert.equal(cell(r, 'hw-jumperSpacer'), i && i < last ? '78' : '39');
    assert.equal(cell(r, 'hw-spacerDamper'), i < last ? String(Math.ceil((LENGTHS[i] / 30) * 6)) : '');
  });
  assert.equal(cell(rows[3], 'dms'), `41° 15' 36"`);
});
test('a tower type starts above its limit, and a straight line has the first one', () => {
  const at = (a) => m.typeForAngle(a, towers)?.code;
  for (const [limit, below, above] of [[1, 'DQ4', 'DR4'], [5, 'DR4', 'DS4'], [10, 'DS4', 'DT4'], [30, 'DT4', 'DU4'], [60, 'DU4', 'DV4']]) {
    assert.equal(at(limit), below);
    assert.equal(at(limit + 1e-9), above);
  }
  assert.equal(at(0), 'DQ4');
});
test('seconds never show as 60, metres never as 1000', () => {
  assert.equal(m.angleText(9.99999), `10° 00' 00"`);
  assert.equal(m.angleText(-0.5), `-0° 30' 00"`);
  const l = lineOf([0, 0], [499.998, 499.999, 300]);
  assert.equal(cell(rowsOf(use(l.structures, l.spans))[2], 'station'), '1+000.00');
});
test('spans are rounded once, and dampers get no extra step from a division', () => {
  const l = lineOf([0, 0], [300.0049, 300, 330]);
  const [a, b, c] = rowsOf(use(l.structures, l.spans));
  assert.equal(cell(a, 'ahead'), '300.00');
  assert.equal(cell(b, 'wind'), '300.00');
  assert.equal(m.takeoff([0, 330, 660].map((e, i) => ({ id: `${i}`, e, n: 0, typed: {}, ownsSpan: true })), rules, towers, none).rows[0].qty.spacerDamper, 66);
  assert.ok(c.on.ahead);
});
test('counts add up and half of the neighbour goes to each end', () => {
  const l = lineOf(TURNS, LENGTHS, (i) => ({ typeCode: i === 3 ? 'DQ4' : undefined, list: { hw: { suspension: i === 3 ? 6 : 0, tension: i === 3 ? 0 : 12, jumperString: i === 3 ? 0 : 6, ...(i === 1 ? { jumperSpacer: 50 } : {}) } } }));
  const p = use(l.structures, l.spans);
  const [r0, , , r3] = rowsOf(p);
  assert.equal(cell(r0, 'hw-jumperSpacer'), '25');
  assert.equal(cell(r3, 'hw-jumperSpacer'), '78');
  assert.match(m.COL_BY_ID['hw-jumperSpacer'].bad(r3), /no jumper strings/);
  const q = use(l.structures, l.spans, { ...design, takeoff: { ...rules, spacerAtSuspension: false } });
  assert.equal(cell(rowsOf(q)[3], 'hw-jumperSpacer'), '0');
});
test('weight spans agree with a catenary solved by halving', () => {
  // suspension towers on a straight line: the wires go from centre to centre
  const l = lineOf([0, 0], [310, 285, 340], () => ({ defId: 'dc-suspension', rotation: 20, attach: { gw: 41, top: 36, mid: 30, low: 24 } }));
  const p = use(l.structures, l.spans);
  /** Distance from the first support to the low point: z = C cosh((x - x0) / C). */
  const lowFrom = (L, rise, C) => {
    let [a, b] = [-20000, 20000];
    for (let i = 0; i < 200; i++) {
      const x = (a + b) / 2;
      // the rise falls as the low point moves on
      if (C * (Math.cosh((L - x) / C) - Math.cosh(x / C)) > rise) a = x; else b = x;
    }
    return a;
  };
  const elev = Object.values(p.structures).map((s) => s.elev);
  rowsOf(p).forEach((r, i) => {
    const L = [310, 285, 340];
    for (const [when, wire, C] of [['hot', 'cond', 1250], ['cold', 'cond', 1900], ['windy', 'cond', 1600], ['hot', 'gw', 1450], ['cold', 'gw', 2100]]) {
      const back = i ? L[i - 1] - lowFrom(L[i - 1], elev[i] - elev[i - 1], C) : 0;
      const ahead = i < 3 ? lowFrom(L[i], elev[i + 1] - elev[i], C) : 0;
      // the wires are as long as the ground, the grid is 0.99995 of it or a little more
      close(r.on.load[when][wire], back + ahead, 0.05, `${when} ${wire} at ${i}`);
    }
  });
});

// ------------------------------------------------------------------ against the rest of the app

/** Lines with a tee, a station, a ring, a loose structure and typed values. */
function network(seed) {
  const r = seeded(seed);
  const S = {};
  const P = {};
  let no = 0;
  let c = 0;
  const add = (x, y, more = {}) => { no++; S[`s${no}`] = st(`s${no}`, no, { lng: x, lat: y }, { defId: ['dc-suspension', 'sc-suspension', 'dc-angle', 'dc-deadend', 'sc-deadend', 'diving'][Math.floor(r() * 6)], ...more }); return `s${no}`; };
  const link = (a, b) => { c++; const bays = (id) => (S[id].defId === 'substation-230' ? [c % 8, (c + 1) % 8] : []); const [p, q] = r() < 0.5 ? [a, b] : [b, a]; P[`c${c}`] = sp(`c${c}`, p, q, { slotsA: bays(p), slotsB: bays(q) }); };
  const chain = (x, y, dx, dy, n, from) => { const ids = []; for (let i = 0; i < n; i++) { ids.push(add(x + dx * i + (r() - 0.5) * 6e-4, y + dy * i + (r() - 0.5) * 6e-4, r() < 0.5 ? { list: { hw: { suspension: 6, gwDamper: 2, spacerDamper: 40 } }, typeCode: r() < 0.5 ? 'DT4+3' : undefined } : {})); if (ids[i - 1] ?? from) link(ids[i - 1] ?? from, ids[i]); } return ids; };
  const a = chain(120.985, 14, 0.003, 0, 8);
  chain(120.997, 14.003, 0, 0.003, 4, a[4]);
  const ring = chain(120.985, 14.05, 0.003, 0.001, 4);
  link(ring[3], ring[0]);
  const yard = add(120.981, 14, { defId: 'substation-230' });
  link(yard, a[0]);
  add(121.2, 14);
  return { structures: S, spans: P, ring, yard, tee: a[4] };
}

test('the schedule shows what the quantities, the Structure List, the profile and the properties say', () => {
  const n = network(5);
  const p = use(n.structures, n.spans);
  const data = dataOf(p);
  const traced = m.traceLines(p.structures, p.spans);
  const sheets = m.buildStructureListSheets('X', p.structures, p.spans, () => [], {});
  assert.equal(data.lines.length, traced.length);
  data.lines.forEach((l, k) => {
    const rows = rowsOf(p, k, data);
    const take = m.lineTakeoff(data.lines.map((q) => q.route), k, p.structures, p.spans, p.design);
    const profile = m.computeProfile(l.route, p.structures, p.spans, none, new Map());
    close(l.length, take.length, 1e-6, 'length');
    const loop = l.route[0] === l.route[l.route.length - 1];
    rows.forEach((r, i) => {
      close(r.on.station, take.rows[i].station, 1e-6, 'station and quantities');
      close(r.on.station, profile.stations[i].x, 1e-6, 'station and profile');
      if (take.rows[i].angle != null) close(r.angle, take.rows[i].angle, 1e-5, 'angle and quantities');
      for (const c of m.QTY_COLUMNS) assert.equal(m.COL_BY_ID[`hw-${c.key}`].value(r), take.rows[i].qty[c.key], c.key);
      // the properties work out the wind and weight spans from the spans at this structure only
      const route = m.neighbours(r.id, p.spans).length > 2 || r.id === n.yard ? null : m.lineRoute({ kind: 'structure', id: r.id }, p.structures, p.spans);
      if (route) {
        const j = route.indexOf(r.id);
        const near = m.loadSpans(route.slice(Math.max(0, j - 1), j + 2), p.structures, p.spans).find((q) => q.id === r.id);
        for (const when of m.WEIGHT_CASES) for (const wire of ['cond', 'gw']) near[when][wire] == null ? assert.equal(r.on.load[when][wire], null) : close(r.on.load[when][wire], near[when][wire], 1e-6, `${when} ${wire}`);
        close(r.on.load.wind, near.wind, 1e-6, 'wind span and properties');
      }
      if (loop && !i) return; // the Structure List treats the start of a ring as an end
      const cells = sheets[k].data[4 + 2 * i];
      const below = sheets[k].data[5 + 2 * i];
      const at = (v) => v?.value ?? null;
      close((at(cells[1]) ?? Math.floor(Math.round(r.on.station * 100) / 1e5)) * 1000 + at(cells[2]), r.on.station, 0.0051, 'station in the list');
      if (r.on.ahead != null) close(at(below[3]), r.on.ahead, 0.0051, 'span in the list');
      close(at(cells[4]), r.on.load.wind, 0.0051, 'wind span in the list');
      close(at(cells[5]), r.on.load.cold.cond, 0.051, 'cold weight span in the list');
      close(at(cells[6]), r.on.load.hot.cond, 0.051, 'hot weight span in the list');
      if (r.on.load.angle != null) assert.equal(at(cells[8]).replace('-', ''), cell(r, 'dms'));
    });
  });
});
test('strings follow the drawing where there are no quantity rules, as in the Structure List', () => {
  const l = lineOf([4], [300, 300]);
  const p = use(l.structures, l.spans, { ...design, takeoff: undefined });
  assert.deepEqual(rowsOf(p).map((r) => cell(r, 'hw-tension')), ['6', '12', '6']);
});
test('counts of a span show only where the span is', () => {
  const hw = { list: { hw: { gwDamper: 4 } } };
  const l = lineOf([0, 0], [300, 300, 300], () => hw);
  const tap = st('t1', 9, m.unprojectEN(CRS, l.places[1][0] + 300, l.places[1][1] - 40), hw);
  const p = use({ ...l.structures, t1: tap }, { ...l.spans, t: sp('t', 's2', 't1') });
  const data = dataOf(p);
  const dampers = m.COL_BY_ID['hw-gwDamper'];
  const shown = data.lines.flatMap((q, k) => rowsOf(p, k, data).map((r) => dampers.value(r) ?? 0));
  // three structures have a next span: the tee is counted on one of the two lines that start there
  assert.equal(shown.reduce((a, b) => a + b), 12);
  const second = rowsOf(p, 2, data)[0];
  assert.equal(second.id, 's2');
  assert.match(dampers.edit.off(second), /another line/);
});
test('a ring is not a line end: spans and angle on both sides at the structure it is counted from', () => {
  const l = lineOf([85, 95, 100], [300, 310, 320, 330]);
  const { s5: _s, ...structures } = l.structures;
  const p = use(structures, { ...l.spans, c4: sp('c4', 's4', 's1') });
  const data = dataOf(p);
  assert.equal(data.lines.length, 1);
  assert.equal(data.lines[0].spans.length, 4);
  for (const r of rowsOf(p, 0, data)) {
    close(r.on.load.wind, (r.on.back + r.on.ahead) / 2, 1e-9, 'wind span');
    assert.ok(r.on.load.angle != null && r.on.load.hot.cond != null);
  }
});
test('a loop back to a tee or a station is one line with every span once', () => {
  const l = lineOf([85, 95, 100], [300, 310, 320, 330]);
  const { s5: _s, ...structures } = l.structures;
  const tap = st('t1', 9, m.unprojectEN(CRS, l.places[0][0] - 280, l.places[0][1] - 90));
  for (const yard of [false, true]) {
    const S = { ...structures, t1: tap, ...(yard ? { s1: { ...structures.s1, defId: 'substation-230' } } : {}) };
    const slot = (n) => (yard ? { slotsA: [n] } : {});
    const p = use(S, { c1: sp('c1', 's1', 's2', slot(0)), c2: l.spans.c2, c3: l.spans.c3, c4: sp('c4', 's1', 's4', slot(1)), ...(yard ? {} : { t: sp('t', 's1', 't1') }) });
    const lines = dataOf(p).lines;
    assert.deepEqual(lines.flatMap((q) => q.spans).sort(), Object.keys(p.spans).sort());
    assert.deepEqual(lines.find((q) => q.route.length > 2).route, ['s1', 's2', 's3', 's4', 's1']);
  }
});

// ------------------------------------------------------------------ the same answer in every list

/** Three lines from a tee, the spans entered in the order given. */
function teeOf(order) {
  const l = lineOf([0, 0], [300, 300, 300], () => ({ list: { hw: { gwDamper: 4 } } }));
  const [e, n] = l.places[1];
  const S = { ...l.structures, t1: st('t1', 9, m.unprojectEN(CRS, e + 300, n - 40)), t2: st('t2', 7, m.unprojectEN(CRS, e - 280, n + 90)) };
  const all = { ...l.spans, t: sp('t', 's2', 't1'), u: sp('u', 's2', 't2') };
  return { S, P: Object.fromEntries(order.map((k) => [k, all[k]])) };
}
test('the counts of a shared structure go to the same line in the quantities, the lists and the exports', () => {
  for (const order of [['c1', 'c2', 'c3', 't', 'u'], ['u', 't', 'c3', 'c2', 'c1'], ['t', 'c1', 'u', 'c3', 'c2']]) {
    const { S, P } = teeOf(order);
    const next = (lines) => { const k = m.spanOwners(lines, S).get('s2'); return lines[k][1]; };
    const quantities = m.traceLines(S, P).map((q) => q.route);
    assert.equal(next(quantities), 's3', order.join());
    assert.equal(next(m.structureLines(S, P)), 's3');
    assert.equal(next(m.traceAlignmentChains(S, P).map((q) => q.structureIds)), 's3');
    const totals = quantities.map((r, k) => [r.join(), m.lineTakeoff(quantities, k, S, P, design).totals]).sort();
    const list = m.structureLines(S, P);
    assert.deepEqual(list.map((r, k) => [r.join(), m.lineTakeoff(list, k, S, P, design).totals]).sort(), totals);
  }
});
test('the Structure List has a loop back to a tee as one line with its last span', () => {
  const l = lineOf([85, 95, 100], [300, 310, 320, 330]);
  const { s5: _s, ...ring } = l.structures;
  const S = { ...ring, t1: st('t1', 9, m.unprojectEN(CRS, l.places[0][0] - 280, l.places[0][1] - 90)) };
  const P = { ...l.spans, c4: sp('c4', 's4', 's1'), t: sp('t', 's1', 't1') };
  assert.deepEqual(m.structureLines(S, P), [['s1', 's2', 's3', 's4', 's1'], ['s1', 't1']]);
  assert.equal(m.buildStructureListSheets('P', S, P, () => [], {}).length, 2);
  // the profile is the whole loop, whichever of its spans or structures it is opened from
  const whole = ['s1', 's2', 's3', 's4', 's1'];
  for (const sel of ['c1', 'c2', 'c3', 'c4'].map((id) => ({ kind: 'span', id })).concat(['s2', 's3', 's4'].map((id) => ({ kind: 'structure', id })))) {
    const r = m.lineRoute(sel, S, P);
    assert.ok(r.join() === whole.join() || r.join() === [...whole].reverse().join(), `${sel.id}: ${r}`);
  }
  // a station with only the loop
  const Y = { ...ring, s1: { ...ring.s1, defId: 'substation-230' } };
  const { t: _t, ...Q } = P;
  assert.equal(m.lineRoute({ kind: 'structure', id: 's1' }, Y, Q).length, 5);
});
test('a span of an exact multiple of the damper distance counts no extra damper', () => {
  for (const heading of [20, 73.3, 141.7, 268.9]) for (const at of [[431000.25, 1652000.5], [512345.678, 1123456.789]]) {
    const l = lineOf([0, 0, 0], [330, 300, 335, 330.001], undefined, at, heading);
    const p = use(l.structures, l.spans);
    assert.deepEqual(rowsOf(p).map((r) => cell(r, 'hw-spacerDamper')), ['66', '60', '67', '67', '']);
  }
});
test('a station rounds to the next kilometre', () => {
  assert.equal(m.chainage(999.996, 2), '1+000.00');
  assert.equal(m.chainage(999.99, 2), '0+999.99');
  assert.equal(m.chainage(1999.6), '2+000');
  assert.equal(m.chainage(0, 1), '0+000.0');
  assert.equal(m.chainage(12345.6, 1), '12+345.6');
});
test('typed coordinates come back as they were typed, in every system', () => {
  const r = seeded(5);
  for (const { id } of m.CRS_LIST.filter((c) => c.id !== 'auto')) for (let i = 0; i < 200; i++) {
    const e = Math.round((300000 + r() * 400000) * 1000) / 1000;
    const n = Math.round((600000 + r() * 1400000) * 1000) / 1000;
    const p = m.placeEN(id, e, n);
    const q = m.projectLL(p.lng, p.lat, id);
    close(q.easting, e, 1e-5, id);
    close(q.northing, n, 1e-5, id);
  }
});

// ------------------------------------------------------------------ the kept results

const plain = (d) => ({ lines: d.lines, on: [...d.on].map(([id, q]) => [id, [...q]]) });

test('kept results equal a fresh calculation after any run of edits', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const r = seeded(seed * 77);
    const pick = (a) => a[Math.floor(r() * a.length)];
    let { structures: S, spans: P } = network(seed);
    let [d, crs, next] = [design, 'auto', 100];
    const cache = new Map();
    for (let i = 0; i < 45; i++) {
      const id = pick(Object.keys(S));
      const c = pick(Object.keys(P));
      const put = (p) => { S = { ...S, [id]: { ...S[id], ...p } }; };
      const what = pick(['move', 'type', 'height', 'elev', 'unread', 'counts', 'code', 'span', 'design', 'rules', 'norules', 'crs', 'add', 'remove', 'cut', 'join', 'number']);
      if (what === 'move') put({ lng: S[id].lng + (r() - 0.5) * 0.03, lat: S[id].lat + (r() - 0.5) * 0.001 });
      if (what === 'type' && S[id].defId !== 'substation-230') put({ defId: pick(['dc-suspension', 'sc-suspension', 'dc-deadend', 'sc-deadend', 'diving']) });
      if (what === 'height') put({ heightM: 30 + r() * 25 });
      if (what === 'elev') put({ elev: 1 + r() * 80 });
      if (what === 'unread') put({ elev: 0 });
      if (what === 'counts') put({ list: { hw: { tension: pick([0, 6]), suspension: pick([0, 6]), gwDamper: 3 } } });
      if (what === 'code') put({ typeCode: pick([undefined, 'DT4', 'DQ4']) });
      if (what === 'span') P = { ...P, [c]: { ...P[c], C: 1100 + r() * 800, coldC: pick([undefined, 2000]) } };
      if (what === 'design') d = { ...d, wires: { v230: { C: 1300 + r() * 400, coldC: 1800 } }, towers: towers.map((t) => ({ ...t, wind: 300, weight: 280 })) };
      if (what === 'rules') d = { ...d, takeoff: { ...rules, jumperSpacer: Math.floor(r() * 60) } };
      if (what === 'norules') d = { ...d, takeoff: undefined };
      if (what === 'crs') crs = pick(['auto', 'prs92-3', 'prs92-4', 'utm-51']);
      if (what === 'number') put({ no: 100 + Math.floor(r() * 900) });
      if (what === 'add') { next++; S = { ...S, [`n${next}`]: st(`n${next}`, next, { lng: S[id].lng + 0.002, lat: S[id].lat + 0.002 }) }; if (r() < 0.8 && S[id].defId !== 'substation-230') P = { ...P, [`n${next}`]: sp(`n${next}`, id, `n${next}`) }; }
      if (what === 'remove' && Object.keys(S).length > 8) { const { [id]: _g, ...rest } = S; S = rest; P = Object.fromEntries(Object.entries(P).filter(([, q]) => q.a !== id && q.b !== id)); }
      if (what === 'cut' && Object.keys(P).length > 4) { const { [c]: _g, ...rest } = P; P = rest; }
      if (what === 'join') { const o = pick(Object.keys(S)); if (o !== id && S[o].defId !== 'substation-230' && S[id].defId !== 'substation-230' && !m.neighbours(id, P).some((q) => q.other === o)) { next++; P = { ...P, [`j${next}`]: sp(`j${next}`, id, o) }; } }
      const p = use(S, P, d, crs);
      assert.deepEqual(plain(dataOf(p, cache)), plain(dataOf(p)), `seed ${seed}, step ${i}: ${what}`);
    }
  }
});
test('a line is worked out again when only the line it joins changed', () => {
  // the strings at a tee follow the circuits of every span there
  const l = lineOf([0, 0], [300, 300, 300]);
  const tap = st('t1', 9, m.unprojectEN(CRS, l.places[1][0] + 300, l.places[1][1] - 40));
  const spans = { ...l.spans, t: sp('t', 's2', 't1') };
  const cache = new Map();
  const tee = (S) => { const q = dataOf(use(S, spans), cache); return q.on.get('s2').get(0).take.qty.tension; };
  assert.equal(tee({ ...l.structures, t1: tap }), 18);
  assert.equal(tee({ ...l.structures, t1: { ...tap, defId: 'sc-deadend' } }), 15);
  // with an automatic zone, all connected lines share the zone most structures are in
  const west = [0, 1, 2].map((i) => st(`w${i}`, i + 1, { lng: 119.99 + i * 0.003, lat: 15 }));
  const east = (x) => [0, 1, 2, 3].map((i) => st(`e${i}`, i + 5, { lng: x + i * 0.003, lat: 15.003 }));
  const Q = byId([sp('a', 'w0', 'w1'), sp('b', 'w1', 'w2'), sp('t', 'w1', 'e0'), sp('c', 'e0', 'e1'), sp('d', 'e1', 'e2'), sp('e', 'e2', 'e3')]);
  const kept = new Map();
  const ids = byId(west);
  for (const x of [119.985, 120.001]) {
    const p = use({ ...ids, ...byId(east(x)) }, Q, design, 'auto');
    assert.deepEqual(plain(dataOf(p, kept)), plain(dataOf(p)));
  }
});

// ------------------------------------------------------------------ typing, pasting and files

const edit = (id, col, text) => ({ id, col, text });
/** A map that lets every move through, on ground of 7 m, except the ids named. */
const map = (...no) => { m.runtime.ctrl = { checkMoves: async (to) => ({
  problems: Object.fromEntries(no.filter((id) => to[id]).map((id) => [id, 'Too close'])),
  patches: Object.fromEntries(Object.entries(to).filter(([id]) => !no.includes(id)).map(([id, p]) => [id, { ...p, elev: 7 }])),
}) }; };
const small = (more) => { const l = lineOf([4, 4], [300, 300, 300], more); return use(l.structures, l.spans); };

test('names stay different: swaps go through, doubles do not', async () => {
  const p = small((i) => (i < 2 ? { name: 'AB'[i] } : {}));
  const tags = (plan) => Object.values(p.structures).map((s) => m.structureTag({ ...s, ...plan.patches[s.id] }).toLowerCase());
  const swap = await m.planEdits([edit('s1', 'name', 'B'), edit('s2', 'name', 'A')]);
  assert.equal(swap.refused.length, 0);
  assert.deepEqual(tags(swap).slice(0, 2), ['b', 'a']);
  for (const e of [
    [edit('s1', 'name', 'x'), edit('s2', 'name', 'X'), edit('s3', 'name', 'x ')], [edit('s1', 'name', 't-004')], [edit('s3', 'name', 'a')],
    // s1 cannot have the name of s4, so it keeps the one s2 wants
    [edit('s2', 'name', 'A'), edit('s1', 'name', 'T-004')],
  ]) {
    const plan = await m.planEdits(e);
    assert.ok(plan.refused.length);
    assert.equal(new Set(tags(plan)).size, 4);
    assert.equal(plan.changed + plan.refused.length, e.length);
  }
  assert.equal(m.structureTag({ ...p.structures.s1, ...(await m.planEdits([edit('s1', 'name', '')])).patches.s1 }), 'T-001');
});
test('values that cannot be are refused, and numbers may have thousands separators', async () => {
  small((i) => (i ? {} : { attach: { gw: 40, top: 35, mid: 30, low: 25 }, heightM: 42 }));
  for (const [id, col, text] of [
    ['s1', 'height', '39'], ['s1', 'height', '0'], ['s1', 'height', 'abc'], ['s2', 'height', '301'], ['s2', 'elev', '0,500'], ['s2', 'elev', '4000'], ['s2', 'hw-tension', '1.5'],
    ['s2', 'hw-tension', '-1'], ['s2', 'type', 'Nothing'], ['s2', 'type', 'Dist. Pole'], ['s2', 'ins', '40'], ['s2', 'typeCode', 'x'.repeat(41)], ['s2', 'easting', ''],
  ]) {
    const plan = await m.planEdits([edit(id, col, text)]);
    assert.deepEqual([Object.keys(plan.patches).length, plan.refused.length], [0, 1], `${col} ${text}`);
  }
  const plan = await m.planEdits([edit('s2', 'elev', ' 1,234.5 '), edit('s2', 'station', '5')]);
  assert.equal(plan.patches.s2.survey.z, 1234.5);
  assert.equal(plan.refused.length, 0);
});
test('a new type drops an insulator length it cannot have, whatever the order of the cells', async () => {
  const p = small(() => ({ insLen: 4.4 }));
  const same = (await m.planEdits([edit('s1', 'type', 'DC Suspension')])).patches.s1;
  assert.deepEqual([same.defId, 'insLen' in same], ['dc-suspension', false]);
  const pole = { ...p.structures.s1, voltage: 'v34', insLen: 0.9 };
  m.useStore.setState({ structures: { ...p.structures, s1: pole } });
  const drop = (await m.planEdits([edit('s1', 'type', 'Dist. Pole')])).patches.s1;
  assert.deepEqual([drop.defId, 'insLen' in drop, drop.insLen], ['pole-dist', true, undefined]);
  for (const e of [[edit('s1', 'ins', '0.4'), edit('s1', 'type', 'Dist. Pole')], [edit('s1', 'type', 'Dist. Pole'), edit('s1', 'ins', '0.4')]])
    assert.equal((await m.planEdits(e)).patches.s1.insLen, 0.4);
});
test('an elevation typed with a move is for the new place', async () => {
  const p = small(() => ({}));
  const [e, n] = [m.projectSt(p.structures.s2).easting, m.projectSt(p.structures.s2).northing];
  const go = [edit('s2', 'easting', (e + 5).toLocaleString('en-US', { minimumFractionDigits: 3 })), edit('s2', 'elev', '55.5')];
  map();
  const at = async (l) => { const plan = await m.planEdits(l); return { plan, st: { ...m.useStore.getState().structures.s2, ...plan.patches.s2 } }; };
  let q = await at(go);
  close(m.projectSt(q.st).easting, Number((e + 5).toFixed(3)), 1e-5, 'easting, to the digit typed');
  close(m.projectSt(q.st).northing, n, 1e-5, 'northing');
  assert.deepEqual([m.surveyedElev(q.st), q.st.elev], [55.5, 55.5]);
  // a move by itself reads the ground again
  q = await at([go[0]]);
  assert.deepEqual([m.surveyedElev(q.st), q.st.elev], [null, 7]);
  // the same elevation typed again still counts for the new place
  m.useStore.setState({ structures: { ...p.structures, s2: { ...p.structures.s2, elev: 55.5, survey: { z: 55.5, lng: p.structures.s2.lng, lat: p.structures.s2.lat } } } });
  q = await at(go);
  assert.deepEqual([m.surveyedElev(q.st), q.st.elev], [55.5, 55.5]);
  // removed together with a move
  q = await at([go[0], edit('s2', 'elev', '')]);
  assert.deepEqual([m.surveyedElev(q.st), q.st.elev], [null, 7]);
  // not moved, so not surveyed either
  map('s2');
  q = await at([go[0], edit('s2', 'elev', '60')]);
  assert.deepEqual([q.plan.patches, q.plan.refused.map((x) => x.col), q.plan.changed], [{}, ['easting', 'elev'], 0]);
  m.runtime.ctrl = null;
});
test('a file of the schedule changes nothing when it comes back, and only what was changed in it', async () => {
  const p = small((i) => ({ heightM: 40.04 + i, elev: 1200.128 + i, list: { remarks: i ? '-check "x", y' : undefined, hw: { tension: 12 } }, name: i === 2 ? 'Gate 3' : undefined, typeCode: i ? undefined : 'DT4' }));
  const rows = rowsOf(p);
  const quoted = /"((?:[^"]|"")*)"|([^,]*)/y;
  const cells = (l) => { const out = []; quoted.lastIndex = 0; for (;;) { const q = quoted.exec(l); out.push(q[1]?.replace(/""/g, '"') ?? q[2]); if (l[quoted.lastIndex] !== ',') return out; quoted.lastIndex++; } };
  const table = () => ({ rows: m.csvOf(m.COLS, rows).split('\r\n').map((l, i) => ({ n: i + 1, cells: cells(l) })), hidden: 0, cut: false });
  assert.deepEqual(m.readFile(table(), rows).edits, []);
  const t = table();
  const col = (id) => m.COLS.findIndex((c) => c.id === id);
  t.rows[2].cells[col('height')] = 41.01; // shown as 41.0
  t.rows[2].cells[col('elev')] = '1,201.13'; // the same as shown
  t.rows[3].cells[col('station')] = 5; // calculated
  t.rows[4].cells[col('remarks')] = ''; // left as it is
  t.rows.push({ n: 9, cells: ['Nowhere'] }, { n: 10, cells: ['t-001'] });
  const read = m.readFile(t, rows);
  assert.deepEqual(read.edits, [edit('s2', 'height', '41.01')]);
  assert.deepEqual([read.found, read.missing, read.twice], [4, ['Nowhere'], ['t-001']]);
  assert.ok(read.calculated.includes('Station'));
});

// ------------------------------------------------------------------ large projects

test('two thousand structures: the same lines, without looking through all spans for each', () => {
  const S = {};
  const P = {};
  for (let i = 0; i < 2000; i++) {
    S[`s${i}`] = st(`s${i}`, i + 1, { lng: 121 + 0.02 * Math.floor(i / 500), lat: 14 + 0.0028 * (i % 500) });
    if (i % 500) P[`c${i}`] = sp(`c${i}`, `s${i - 1}`, `s${i}`);
  }
  const t = performance.now();
  const lines = m.structureLines(S, P);
  // about 4 ms; looking through all spans took over a second
  assert.ok(performance.now() - t < 500);
  assert.deepEqual(lines.map((l) => l.length), [500, 500, 500, 500]);
  const at = m.spansAt(P);
  for (const id of ['s0', 's7', 's499', 's500']) assert.deepEqual(at.get(id), m.neighbours(id, P));
});

test('a hot weight span says so when it is worked out at everyday sag', () => {
  const doubt = (d) => {
    const p = use(byId([st('a', 1, { lng: 121, lat: 15 }), st('b', 2, { lng: 121.003, lat: 15 }), st('c', 3, { lng: 121.006, lat: 15 })]), byId([sp('ab', 'a', 'b'), sp('bc', 'b', 'c')]), d);
    return m.COL_BY_ID['w-hot-cond'].doubt(rowsOf(p).find((r) => r.id === 'b'));
  };
  assert.equal(doubt(design), undefined);
  const { hotC: _h, ...rest } = design.wires.v230;
  assert.match(doubt({ ...design, wires: { v230: rest } }), /everyday sag/);
});
