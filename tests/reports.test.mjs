import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// The reports: every number is that of its check, an accepted finding is never a pass, and what is not
// known says so. All coordinates, names and values here are invented.

const none = () => null;
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: none, setItem: none, removeItem: none };
globalThis.addEventListener ??= none;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: none });
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, addEventListener: none, createElement: () => ({ style: {}, setAttribute: none, appendChild: none, getContext: none }) };
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/core/reports';
    export * from './src/core/reportCrossings';
    export { reportSheets } from './src/ui/reports/xlsx';
    export { printCss } from './src/ui/reports/Print';
    export { criteriaInUse } from './src/ui/criteriaDraft';
    export * from './src/network/checks';
    export { findingCode } from './src/network/accepted';
    export { zonesOnSpans } from './src/network/zones';
    export { findCrossings } from './src/network/crossings';
    export * from './src/core/crs';
    export * from './src/core/lineDesign';
    export { EMPTY_SHEET } from './src/core/sheetInfo';
    export { useStore } from './src/core/store';
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { Paper } from './src/ui/reports/Paper';
    export const html = (report, max) => renderToStaticMarkup(createElement(Paper, { report, max }));
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const CRS = 'prs92-3';
const ALL = { C: 1500, gwC: 1700, hotC: 1250, hotGwC: 1450, coldC: 1900, coldGwC: 2100, windC: 1600, windGwC: 1750 };
const D = (more = {}, wire = {}) => ({ ...m.EMPTY_DESIGN(), wires: { v230: { clearance: 9, ...ALL, ...wire } }, ...more });
const at = (e, n) => m.placeEN(CRS, 431000 + e, 1652000 + n);
const st = (id, no, e, n, more = {}) => { const p = at(e, n); return { id, no, name: id, defId: 'dc-deadend', voltage: 'v230', lng: p.lng, lat: p.lat, elev: 100, rotation: 90, manualRot: false, builtAt: 0, ...more }; };
const sp = (id, a, b, more = {}) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0, ...more });
const byId = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
const flat = () => 100;

/** A project with its checks worked out, as the app hands them to the reports. */
function project(sts, sps, design = D(), more = {}, checks) {
  const p = { structures: byId(sts), spans: byId(sps), design, crossings: {}, zones: {}, notes: {}, crs: CRS, meta: {}, rowMinM: 0, ground: flat, sheet: m.EMPTY_SHEET(), project: 'Trial', ...more };
  m.setActiveCrs(CRS);
  m.setActiveDesign(design);
  m.useStore.setState({ structures: p.structures, spans: p.spans, design, crs: CRS });
  const idx = m.lineIndex(p);
  const map = m.zonesOnSpans(p.structures, p.spans, p.zones);
  p.checks = checks ?? [...Object.values(p.spans).map((s) => m.groundCheck(s, p, map, p.ground, idx.ofSpan.get(s.id)?.key)), ...m.projectChecks(p, idx, new Map())].filter(Boolean);
  return p;
}
const opts = (p, more = {}) => ({ line: '', revision: '', made: new Date(2026, 0, 2, 3, 4), criteria: m.criteriaInUse(p.design, ['v230']), passes: true, steps: true, ...more });
const three = (more = {}) => [st('A', 1, 0, 0, more), st('B', 2, 300, 0, more), st('C', 3, 600, 0, more)];
const two = [sp('ab', 'A', 'B'), sp('bc', 'B', 'C')];
const text = (c) => (typeof c === 'string' ? c : c.text);
const tables = (r) => r.blocks.filter((b) => b.kind === 'table');
const table = (r, title, only) => tables(r).find((b) => b.title === title && (!only || b.only === only));
const fact = (r, name) => { const f = r.blocks.filter((b) => b.kind === 'facts').flatMap((b) => b.rows).find(([k]) => k === name); return f && text(f[1]); };
const cellsOf = (b) => b.rows.map((r) => Object.fromEntries(b.cols.map((c, i) => [c.label, text(r.cells[i])])));

const rec = (key, type, status, more = {}) => ({ key, type, status, what: `${key} what`, name: key, detail: `${key} detail`, steps: ['One.', 'Two.'], ...more });
const numbers = (spare) => ({ actual: `${(9 + spare).toFixed(2)} m`, allowed: '9.00 m', margin: `${Math.abs(spare).toFixed(2)} m ${spare < 0 ? 'short' : 'to spare'}`, spare, governs: 'Hot, lowest conductor', source: 'Own value' });

// ------------------------------------------------------------------ design checks

test('accepted findings are counted by themselves, and a changed one is open again', () => {
  const list = [
    rec('f1', 'ground', 'fail', numbers(-0.5)), rec('f2', 'ground', 'fail', numbers(-1.25)), rec('f3', 'ground', 'fail', numbers(-0.1)),
    rec('w1', 'ground', 'warn', numbers(1)), rec('w2', 'ground', 'warn', numbers(2)), rec('p1', 'ground', 'pass', numbers(3)), rec('n1', 'ground', 'none'), rec('n2', 'ground', 'none'),
  ];
  const ok = (r, of = m.findingCode(r)) => ({ by: 'Reviewer', reason: `Reason ${r.key}`, date: '2026-01-02', of });
  const accepted = { f2: ok(list[1]), f3: ok(list[2], 'before'), w1: ok(list[3]), p1: ok(list[5]), n2: ok(list[7]) };
  const p = project(three(), two, D({ accepted }), {}, list);
  const r = m.checksReport(p, opts(p));
  const [row] = cellsOf(table(r, 'Summary by check'));
  assert.deepEqual([row.Pass, row.Warning, row['Warning, accepted'], row.Fail, row['Fail, accepted'], row['Not evaluated']], ['1', '1', '1', '2', '1', '2']);
  assert.match(row['Governing case'], /^f2\. Hot, lowest conductor \(fail, accepted\)$/);
  assert.equal(row.Margin, '1.25 m short');
  assert.deepEqual(['Fail', 'Warning', 'Not evaluated', 'Accepted, not counted above'].map((k) => fact(r, k)), ['2', '1', '2', '2']);
  const held = cellsOf(table(r, 'Accepted findings'));
  assert.deepEqual(held.map((q) => [q.Object, q.Status, q['Accepted by'], q.Reason, q.Date]), [['f2', 'Fail, accepted', 'Reviewer', 'Reason f2', '2026-01-02'], ['w1', 'Warning, accepted', 'Reviewer', 'Reason w1', '2026-01-02']]);
  assert.deepEqual(cellsOf(table(r, 'Accepted before, changed since')).map((q) => [q.Object, q.Status]), [['f3', 'Fail, accepted before, changed since'], ['n2', 'Not evaluated, accepted before, changed since']]);
  const details = cellsOf(table(r, 'Ground clearance'));
  assert.ok(!details.some((q) => /^n/.test(q.Object)), 'what is not evaluated has a list of its own');
  assert.equal(details.find((q) => q.Object === 'f2').Status, 'Fail, accepted');
  assert.deepEqual(cellsOf(table(r, 'Not evaluated', 'paper')).map((q) => [q.Reason, q.Number]), [['n1 detail', '1'], ['n2 detail', '1']]);
  assert.doesNotMatch(m.html(r), /design passes|all checks passed/i);
});

test('each report row has the numbers of its check, on paper and in Excel', () => {
  const p = project(three(), two, D({ standard: 'pec' }));
  const r = m.checksReport(p, opts(p));
  const rows = new Map(tables(r).filter((b) => b.sheet === 'Results').flatMap((b) => cellsOf(b).map((c, i) => [`${b.title}|${c.Object}|${b.rows[i].note}`, { c, row: b.rows[i] }])));
  let n = 0;
  for (const q of p.checks.filter((c) => c.status !== 'none')) {
    const got = rows.get(`${m.CHECK_TYPES[q.type]}|${q.name ?? q.what}|${q.detail}`);
    assert.ok(got, `no row for ${q.key}`);
    assert.deepEqual([got.c.Actual, got.c.Allowed, got.c.Margin, got.c['Governed by'], got.c['Source of the limit']], [q.actual, q.allowed, q.margin, q.governs, q.source].map((v) => v ?? '–'), q.key);
    assert.deepEqual(got.row.steps, q.steps);
    if (q.spare != null && typeof got.row.cells[5] !== 'string') { assert.ok(Math.abs(got.row.cells[5].v - q.spare) <= 0.05 + 1e-9, q.key); n++; }
  }
  assert.ok(n >= 2);
  const sheet = m.reportSheets(r).find((s) => s.sheet === 'Results');
  const nums = sheet.data.flat().filter((c) => c?.type === Number);
  assert.ok(nums.length >= n * 2 && nums.every((c) => Number.isFinite(c.value) && c.format));
  assert.ok(nums.some((c) => c.format === '0.00" m"'));
});

test('a value is a number only when it is one', () => {
  assert.deepEqual(m.quantity('8.40 m'), { v: 8.4, text: '8.40 m', format: '0.00" m"' });
  assert.deepEqual(m.quantity('0.60 m short'), { v: -0.6, text: '0.60 m short', format: '0.00" m to spare";0.00" m short"' });
  assert.equal(m.quantity('-12.30 m weight span').v, -12.3);
  assert.equal(m.quantity('1.5°').v, 1.5);
  for (const t of ['less than 0.01 m', '2X4', 'No uplift', '0.00 m short']) assert.equal(m.quantity(t), t);
  assert.equal(m.quantity(undefined), '–');
});

test('passes and steps can be left out, and the report says so', () => {
  const list = [rec('p1', 'ground', 'pass', numbers(3)), rec('f1', 'ground', 'fail', numbers(-1))];
  const p = project(three(), two, D(), {}, list);
  const r = m.checksReport(p, opts(p, { passes: false, steps: false }));
  const t = table(r, 'Ground clearance');
  assert.deepEqual(cellsOf(t).map((q) => q.Object), ['f1']);
  assert.equal(t.rows[0].steps, undefined);
  assert.match(m.html(r), /Passed checks are counted in the summary \(1\) and not listed here/);
  assert.match(m.html(r), /Without any result, so nothing is said about them: .*line crossings/);
});

test('fields that are empty print "Not entered", and those that are not print as they are', () => {
  const p = project(three(), two);
  for (const make of [m.checksReport, m.crossingsReport, m.structuresReport]) {
    const r = make(p, opts(p));
    for (const k of ['Client', 'Revision', 'Project title', 'Vertical datum of the levels', 'Survey date', 'Stage']) assert.equal(fact(r, k), 'Not entered', k);
    assert.equal(fact(r, 'Project'), 'Trial');
    assert.equal(fact(r, 'Made'), '2026-01-02 03:04');
    assert.equal(fact(r, 'Made with'), 'Transmission Line Builder');
    assert.match(fact(r, 'Coordinate system'), /^PRS92 \/ PTM Zone III/);
    const c = cellsOf(table(r, 'Design criteria used'));
    assert.deepEqual([c[0].Criterion, c[0].Value, c[0].Source, c[0].State], ['Ground clearance', '230 kV: 9 m', 'Not entered', 'Assumed']);
    assert.equal(c.find((q) => q.Criterion === 'Weather cases').Value, 'Not entered');
    assert.match(m.html(r), /design aid\. An engineer has to review/);
    assert.doesNotMatch(m.html(r), /undefined|NaN|\[object/);
  }
  const q = project(three(), two, D({ record: { levels: 'Mean sea level' }, basis: { clearance: { source: 'Rule A', clause: '3' } } }), { sheet: { ...m.EMPTY_SHEET(), client: 'Client X' } });
  const r = m.checksReport(q, opts(q, { revision: 'B' }));
  assert.deepEqual([fact(r, 'Client'), fact(r, 'Revision'), fact(r, 'Vertical datum of the levels')], ['Client X', 'B', 'Mean sea level']);
  assert.equal(cellsOf(table(r, 'Design criteria used'))[0].Source, 'Rule A, 3');
});

// ------------------------------------------------------------------ crossings

const over = [st('P', 11, 150, -200, { elev: 130 }), st('Q', 12, 250, 200, { elev: 130 })];
const page = (r, i = 0) => r.blocks.filter((b) => b.kind === 'crossing')[i].item;
const on = (item, k) => { const f = item.facts.find(([q]) => q === k); return f && text(f[1]); };

test('a crossing entered by hand: the numbers of the check, and no made-up angle', () => {
  const c = { id: 'x1', ...at(120, 0), z: 170, kv: 69, min: 5, owner: 'Utility A' };
  const p = project(three(), two, D(), { crossings: { x1: c, far: { id: 'far', ...at(100, 900), z: 150, kv: 69 } } });
  const q = p.checks.find((r) => r.key === 'cross-x1');
  const r = m.crossingsReport(p, opts(p));
  assert.equal(r.blocks.filter((b) => b.kind === 'crossing').length, 1);
  const item = page(r);
  assert.deepEqual([on(item, 'Gap'), on(item, 'Smallest gap to keep'), on(item, 'Margin'), on(item, 'Governed by'), on(item, 'Source of the smallest gap')], [q.actual, q.allowed ?? 'Not entered', q.margin ?? 'Not worked out', q.governs, q.source]);
  assert.deepEqual([on(item, 'Crossing angle'), on(item, 'Owner'), on(item, 'Line crossed'), on(item, 'Their wire, above sea level')], ['Not entered', 'Utility A', '69 kV', '170.00 m']);
  assert.ok(Math.abs(Math.abs(q.place.z[0] - q.place.z[1]) - parseFloat(on(item, 'Gap'))) < 0.011);
  assert.ok(Math.abs(parseFloat(on(item, 'Distance along our line')) - 120) < 0.5);
  assert.equal(item.plan.theirs, null);
  // our wire in the sketch is where the check has it
  const { profile: s } = item;
  const near = s.wires.map((w) => { const k = w.pts.findIndex((v) => v.x >= s.cross.x); const [a, b] = [w.pts[k - 1], w.pts[k]]; return a.z + ((b.z - a.z) * (s.cross.x - a.x)) / (b.x - a.x); });
  assert.ok(Math.min(...near.map((z) => Math.abs(z - s.cross.ours))) < 0.5);
  assert.deepEqual(cellsOf(table(r, 'Entered crossings that are not on any line')).map((w) => w.Owner), ['Not entered']);
  assert.match(m.html(r), /direction of the other line is not entered/);
  const x = project(three(), two, D(), { crossings: { x1: { ...c, owner: undefined } } });
  assert.equal(on(page(m.crossingsReport(x, opts(x))), 'Owner'), 'Not entered');
});

test('two lines of the project: one page, with the angle, the wires and the other line', () => {
  const p = project([...three(), ...over], [...two, sp('pq', 'P', 'Q')], D({ crossMin: { 230: 4 } }));
  const q = p.checks.filter((r) => r.type === 'crossing');
  assert.equal(q.length, 1);
  const lines = m.lineIndex(p).lines;
  for (const line of ['', ...lines.map((l) => l.key)]) {
    const r = m.crossingsReport(p, opts(p, { line }));
    assert.equal(r.blocks.filter((b) => b.kind === 'crossing').length, 1, line);
    const item = page(r);
    assert.equal(on(item, 'Gap'), q[0].actual);
    assert.equal(on(item, 'Status'), m.STATUS_WORD[q[0].status]);
    const heights = ['Our wire, above sea level', 'Their wire, above sea level'].map((k) => parseFloat(on(item, k)));
    assert.ok(Math.abs(Math.abs(heights[0] - heights[1]) - parseFloat(q[0].actual)) < 0.011, `${heights} against ${q[0].actual}`);
    assert.ok(Math.abs(parseFloat(on(item, 'Crossing angle')) - (Math.atan2(400, 100) * 180) / Math.PI) < 0.1);
    assert.match(on(item, 'Owner'), /^Line of this project: /);
    assert.ok(item.plan.theirs && m.html(r).includes('Dashed line: span of the other line'));
  }
});

test('one line hot and the other cold: the wire heights belong to the gap', () => {
  // the smallest gap lies between what both hot or both cold give and what the mixed case gives
  // the other line comes after ours by its id, and before it
  for (const other of ['pq', '0']) {
  const make = (min) => project([...three(), ...over], [...two, sp(other, 'P', 'Q')], D({ crossMin: { 230: min } }));
  const base = make(0.1);
  const gap = (...c) => m.findCrossings(base.structures, base.spans, {}, ...c)[0].gap;
  const same = Math.min(gap('hot'), gap('cold'), gap('everyday'));
  const mixed = Math.min(gap('hot', 'cold'), gap('cold', 'hot'));
  assert.ok(mixed < same - 0.05);
  const p = make((same + mixed) / 2);
  const q = p.checks.find((r) => r.type === 'crossing');
  assert.equal(q.status, 'warn');
  const item = page(m.crossingsReport(p, opts(p)));
  const [a, b] = ['Our wire, above sea level', 'Their wire, above sea level'].map((k) => parseFloat(on(item, k)));
  assert.ok(Math.abs(Math.abs(a - b) - parseFloat(q.actual)) < 0.011, `${a}, ${b} against ${q.actual}`);
  assert.match(item.profile.at, /^our line (hot|cold), the other line (hot|cold)$/);
  }
});

test('a crossing whose heights are not known has no profile and no numbers', () => {
  const sts = [...three(), ...over];
  sts[1].elev = 0;
  const p = project(sts, [...two, sp('pq', 'P', 'Q')], D({ crossMin: { 230: 4 } }));
  const item = page(m.crossingsReport(p, opts(p)));
  assert.deepEqual([on(item, 'Status'), on(item, 'Gap'), on(item, 'Our wire, above sea level')], ['Not evaluated', 'Not known', 'Not known']);
  assert.match(item.profile, /not known/);
});

// ------------------------------------------------------------------ positions and heights

test('heights above, at and below the limit, and without one', () => {
  const sts = [st('A', 1, 0, 0, { heightM: 60.5 }), st('B', 2, 300, 0, { heightM: 60 }), st('C', 3, 600, 0, { heightM: 59.99 })];
  const p = project(sts, two, D({ heightRule: { m: 60, source: 'Rule H' } }));
  const r = m.structuresReport(p, opts(p));
  const t = tables(r).find((b) => b.sheet === 'Structures');
  assert.deepEqual(cellsOf(t).map((q) => q['Against the 60 m limit']), ['Above by 0.50 m', 'At the limit', 'Below']);
  assert.deepEqual([fact(r, 'Limit above ground'), fact(r, 'Source'), fact(r, 'Structures above the limit')], ['60.00 m', 'Rule H', '1 of 3']);
  const q = project(sts, two);
  const no = m.structuresReport(q, opts(q));
  assert.equal(fact(no, 'Limit above ground'), 'No height limit entered');
  assert.ok(!tables(no).find((b) => b.sheet === 'Structures').cols.some((c) => /limit/.test(c.label)));
});

test('positions, levels and distances, and where the ground level is from', () => {
  const sts = three();
  sts[0].survey = { z: 101.5, lng: sts[0].lng, lat: sts[0].lat };
  sts[0].heightM = 40;
  sts[2].elev = 0;
  const p = project([...sts, st('Z', 9, 0, 5000)], two);
  const r = m.structuresReport(p, opts(p));
  const [line, alone] = tables(r).filter((b) => b.sheet === 'Structures').map(cellsOf);
  assert.deepEqual(line.map((q) => [q.Number, q['Easting (m)'], q['Northing (m)'], q['Ground from'], q['Distance along the line (m)']]), [
    ['A', '431000.000', '1652000.000', 'Survey', '0.00'], ['B', '431300.000', '1652000.000', 'Terrain model', '300.00'], ['C', '431600.000', '1652000.000', '–', '600.00']]);
  assert.deepEqual([line[0]['Ground level (m)'], line[0]['Height from'], line[0]['Top level (m)']], ['101.50', 'Entered', '141.50']);
  assert.deepEqual([line[1]['Height from'], line[2]['Ground level (m)'], line[2]['Top level (m)']], ['Drawn structure', 'Not known', 'Not known']);
  assert.equal(line[0]['Latitude (°)'], sts[0].lat.toFixed(6));
  assert.deepEqual(alone.map((q) => [q.Number, q['Distance along the line (m)']]), [['Z', '–']]);
});

test('degrees, minutes and seconds never show 60', () => {
  assert.equal(m.dms(14.5, 'N', 'S'), `14°30'00.00"N`);
  assert.equal(m.dms(120.9999999999, 'E', 'W'), `121°00'00.00"E`);
  assert.equal(m.dms(-1.2625, 'N', 'S'), `1°15'45.00"S`);
});

// ------------------------------------------------------------------ paper, files, size

test('a name can not break the style of the printed page', () => {
  const css = m.printCss({ title: 'T', project: 'A"; } body { x\n\\', line: 'L', revision: '', landscape: true, blocks: [] });
  assert.ok(css.includes('content: "A\\"; } body { x \\\\ · T · L"'));
  assert.match(css, /size: A4 landscape/);
});

test('every report makes worksheets without empty names or broken cells', () => {
  const p = project([...three(), ...over], [...two, sp('pq', 'P', 'Q')], D({ crossMin: { 230: 4 } }));
  for (const make of [m.checksReport, m.crossingsReport, m.structuresReport]) {
    const sheets = m.reportSheets(make(p, opts(p)));
    assert.equal(sheets[0].sheet, 'Report');
    assert.equal(new Set(sheets.map((s) => s.sheet)).size, sheets.length);
    for (const c of sheets.flatMap((s) => s.data.flat())) assert.ok(c == null || (c.type === Number ? Number.isFinite(c.value) : c.value == null || typeof c.value === 'string'));
  }
  const full = m.reportSheets(m.crossingsReport(p, opts(p))).find((s) => s.sheet === 'Crossings');
  assert.ok(full.data.flat().some((c) => c?.value === 'Crossing angle'));
});

test('2,000 structures: the data of each report in under a second', () => {
  const n = 2000;
  const sts = Array.from({ length: n }, (_, i) => st(`T${i}`, i + 1, (i % 200) * 300, Math.floor(i / 200) * 3000));
  const sps = sts.slice(1).flatMap((s, i) => ((i + 1) % 200 ? [sp(`s${i}`, sts[i].id, s.id)] : []));
  const crossings = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`x${i}`, { id: `x${i}`, ...at(100 + i * 300, 0), z: 175, kv: 69, min: 3 }]));
  const p = project(sts, sps, D({ heightRule: { m: 45 } }), { crossings });
  assert.ok(p.checks.length > n);
  for (const make of [m.checksReport, m.crossingsReport, m.structuresReport]) {
    const t = performance.now();
    make(p, opts(p));
    const ms = performance.now() - t;
    assert.ok(ms < 1000, `${make.name}: ${ms.toFixed(0)} ms`);
  }
});

test('half a unit is rounded up, as Excel does, also below zero', () => {
  assert.deepEqual([44.675, 1.005, -1.005, 0, 103].map((v) => m.num(v, 2).text), ['44.68', '1.01', '-1.01', '0.00', '103.00']);
  assert.equal(m.num(44.675, 2).v, 44.675);
});
