import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// Tower types that share a code: told apart by voltage, project and duty, and never guessed between.
// The project names and the numbers that are not limits of SC-A and DDs are invented.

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
    export { towerKey, towerMatches, towerTypeOf } from './src/network/loadSpans';
    export { scheduleData } from './src/network/scheduleData';
    export { lineTakeoff } from './src/network/lineTakeoff';
    export { DOUBLE_CIRCUIT_230, typeForAngle } from './src/core/takeoff';
    export { buildNgcpWorkbookSheets } from './src/core/excel';
    export { compareRevisions, makeRevision } from './src/core/revisions';
    export { EMPTY_SHEET } from './src/core/sheetInfo';
    export * from './src/core/crs';
    export * from './src/core/lineDesign';
    export { fingerprint } from './src/core/criteria';
    export { useStore } from './src/core/store';
    export { readTowers, towerDraft, towerDrafts } from './src/ui/towerDraft';
    export { TowerTypes } from './src/ui/TowerTypes';
    export { towerRows } from './src/ui/sheets/tables';
    export { createElement } from 'react';
    export { renderToStaticMarkup } from 'react-dom/server';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}', 'import.meta.url': '"file:///x"' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const CRS = 'prs92-3';
const at = (e, n) => m.unprojectEN(CRS, 431000 + e, 1652000 + n);
const byId = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
const ALL = { C: 1500, gwC: 1700, hotC: 1250, hotGwC: 1450, coldC: 1900, coldGwC: 2100, windC: 1600, windGwC: 1750 };
/** Three towers 400 m apart, so the one in the middle has a wind span of 400 m. */
function project(towers, more = {}, extra = {}, v = 'v230') {
  const st = (id, no, e, q = {}) => ({ id, no, name: id, defId: 'dc-deadend', voltage: v, ...at(e, 0), elev: 100, rotation: 90, manualRot: false, builtAt: 0, ...q });
  const sp = (id, a, b) => ({ id, a, b, voltage: v, slotsA: [], slotsB: [], builtAt: 0 });
  const design = { ...m.EMPTY_DESIGN(), wires: { [v]: { clearance: 9, ...ALL } }, towers, ...extra };
  const p = { structures: byId([st('A', 1, 0), st('B', 2, 400, more), st('C', 3, 800)]), spans: byId([sp('ab', 'A', 'B'), sp('bc', 'B', 'C')]), design, crossings: {}, zones: {}, notes: {}, crs: CRS, meta: {}, rowMinM: 0 };
  m.setActiveCrs(CRS);
  m.setActiveDesign(design);
  m.useStore.setState({ structures: p.structures, spans: p.spans, design, crs: CRS });
  return p;
}
const checksOf = (p) => (type) => m.projectChecks(p, m.lineIndex(p), new Map()).find((r) => r.type === type && r.sel?.id === 'B');
const clean = (r) => assert.doesNotMatch(JSON.stringify([r.what, r.detail, r.steps, r.source ?? ""]), /NaN|undefined|Infinity|null/);

const SC = [{ code: 'SC-A', kv: 'v69', wind: 300, weight: 2000, weightGw: 2000, angleMax: 5 }, { code: 'SC-A', kv: 'v115', wind: 450, weight: 2000, weightGw: 2000, angleMax: 5 }];
const LIMITS = { weight: 2000, weightGw: 2000, angleMax: 60 };
const DD = [{ code: 'DDs', project: 'North', duty: 'tension', wind: 500, ...LIMITS }, { code: 'DDs', project: 'North', duty: 'dead-end', wind: 250, ...LIMITS }];
const [TEN, END] = DD.map(m.towerKey);
const CHOOSE = 'Type code DDs fits 2 entries of the tower type table: North, tension; North, dead-end. Choose one in Properties.';

test('one code at two voltages: each structure has the limit of its own', () => {
  const low = checksOf(project(SC, { typeCode: 'SC-A-1' }, {}, 'v69'))('limits');
  const high = checksOf(project(SC, { typeCode: 'SC-A-1' }, {}, 'v115'))('limits');
  assert.equal(low.status, 'fail');
  assert.match(low.detail, /limit 300 m/);
  assert.match(low.source, /^Type SC-A \(69 kV\), /);
  assert.equal(high.status, 'pass');
  assert.equal(high.steps[0], 'Type SC-A (115 kV), by its code SC-A-1.');
  const other = checksOf(project(SC, { typeCode: 'SC-A' }))('limits');
  assert.equal(other.status, 'none');
  assert.equal(other.detail, 'Type SC-A is in the tower type table, but not for 230 kV.');
});

test('one code for two duties: not evaluated until one is chosen', () => {
  const open = checksOf(project(DD, { typeCode: 'DDs' }));
  for (const k of ['limits', 'angle']) {
    assert.equal(open(k).status, 'none');
    assert.equal(open(k).detail, CHOOSE);
    clean(open(k));
  }
  const ten = checksOf(project(DD, { typeCode: 'DDs', towerId: TEN }))('limits');
  assert.equal(ten.status, 'pass');
  assert.equal(ten.steps[0], 'Type DDs (North, tension), by its code DDs and chosen in Properties.');
  const end = checksOf(project(DD, { typeCode: 'DDs', towerId: END }))('limits');
  assert.equal(end.status, 'fail');
  assert.match(end.detail, /Wind span 400 m, limit 250 m/);
  assert.match(end.source, /^Type DDs \(North, dead-end\), /);
});

test('the schedule goes by the chosen entry too', () => {
  const issues = (towerId) => { const p = project(DD, { typeCode: 'DDs', towerId }); return [...m.scheduleData(p.structures, p.spans, p.design, {}, CRS, new Map()).on.get('B').values()][0].issues; };
  assert.deepEqual(issues(TEN), []);
  assert.deepEqual(issues(END), ['Wind span 400 m, limit 250 m']);
});

test('an old choice is not used, and does not let anything pass', () => {
  for (const towerId of ['NORTH||DDS|suspension', 'x']) {
    assert.equal(checksOf(project(DD, { typeCode: 'DDs', towerId }))('limits').detail, CHOOSE);
    // with one row left there is nothing to choose
    assert.equal(checksOf(project([DD[1]], { typeCode: 'DDs', towerId }))('limits').status, 'fail');
  }
  // chosen for another type code
  assert.equal(checksOf(project([...DD, { code: 'DX', wind: 100 }], { typeCode: 'DX', towerId: TEN }))('limits').status, 'fail');
});

test('uplift: a fault when no entry allows it, open when some do', () => {
  const lift = (up, more = {}) => {
    const p = project(DD.map((t, i) => ({ ...t, ...(up[i] == null ? {} : { uplift: up[i], upliftGw: up[i] }) })), { typeCode: 'DDs', ...more });
    p.structures.A = { ...p.structures.A, elev: 160 };
    p.structures.C = { ...p.structures.C, elev: 160 };
    const r = checksOf(p)('uplift');
    clean(r);
    return r;
  };
  assert.equal(lift([]).status, 'fail');
  assert.equal(lift([1, 2]).status, 'fail');
  assert.equal(lift([9000, 1]).status, 'none');
  assert.equal(lift([9000, 1]).detail, CHOOSE);
  assert.equal(lift([9000, 1], { towerId: TEN }).status, 'pass');
  assert.equal(lift([9000, 1], { towerId: END }).status, 'fail');
  // no uplift at all is the same for every entry
  assert.equal(checksOf(project(DD, { typeCode: 'DDs' }))('uplift').status, 'pass');
});

const { rules } = m.DOUBLE_CIRCUIT_230();
const COUNTED = { takeoff: { ...rules, sets: { DDs: { suspension: 0, tension: 12 } } } };
const byAngle = DD.map((t) => ({ ...t, over: 0 }));
const take = (p) => m.lineTakeoff([['A', 'B', 'C']], 0, p.structures, p.spans, p.design);

test('quantities go by the code, once for all its entries', () => {
  for (const more of [{ typeCode: 'DDs' }, { typeCode: 'DDs', towerId: END }, {}]) {
    const t = take(project(byAngle, more, COUNTED));
    assert.deepEqual(t.types, [{ code: 'DDs', count: 1 }]);
    assert.equal(t.towers, 1);
    assert.equal(t.rows[1].typeNote, null);
  }
  const agree = (more, towers = byAngle) => checksOf(project(towers, more, COUNTED))('agree');
  assert.equal(agree({ typeCode: 'DDs', towerId: END }).status, 'pass');
  assert.equal(agree({ typeCode: 'DDs' }).status, 'none');
  assert.equal(agree({ typeCode: 'DDs' }).detail, CHOOSE);
  assert.equal(agree({ typeCode: 'DQ' }, [...byAngle, { code: 'DQ' }]).status, 'warn');
});

test('the type by line angle is never one of another voltage', () => {
  const towers = [{ code: 'SC-B', kv: 'v69', over: 3 }, { code: 'SC-A', kv: 'v115', over: 0 }, { code: 'SC-A', over: 5 }];
  assert.equal(m.typeForAngle(4, towers, 'v115').code, 'SC-A');
  assert.equal(m.typeForAngle(4, towers, 'v69').code, 'SC-B');
  assert.equal(m.typeForAngle(9, towers, 'v115'), towers[1]);
  assert.equal(m.typeForAngle(4, towers, 'v230'), null);
  assert.equal(m.typeForAngle(9, towers), towers[2]);
});

test('the Excel schedule has one row for a code with several entries', () => {
  const p = project(byAngle, {}, COUNTED);
  const text = JSON.stringify(m.buildNgcpWorkbookSheets('P', p.structures, p.spans, {}, (routes, k) => ({ take: m.lineTakeoff(routes, k, p.structures, p.spans, p.design), rules: p.design.takeoff, towers: p.design.towers, typedLength: false })));
  assert.equal(text.split('"value":"DDs"').length - 1, 1);
  assert.match(text, /0°-60°/);
});

const read = (towers, rows) => m.readTowers(towers, rows);
test('repeated rows are refused, rows that differ in voltage, project or duty are not', () => {
  const errors = (...t) => Object.values(read([], m.towerDrafts(t)).errors).map((e) => e.code);
  assert.deepEqual(errors({ code: 'SC-A' }, { code: 'sc a' }), ['"SC-A" is in the table more than once', '"sc a" is in the table more than once']);
  assert.equal(errors(DD[0], { ...DD[0], project: 'NORTH' }).length, 2);
  assert.match(errors(DD[0], DD[0])[0], /with the same voltage, project and duty$/);
  assert.deepEqual(errors(...SC, ...DD, { code: 'DDs' }, { code: 'DDs', project: 'Example' }), []);
  // a row with nothing but a choice from a list is still empty
  assert.deepEqual(read([], [{ ...m.towerDraft(), kv: 'v69', duty: 'tension' }]), { towers: [], errors: {}, changed: false });
  assert.deepEqual(Object.values(read([], [{ ...m.towerDraft(), project: 'Example' }]).errors), [{ code: 'Enter a code' }]);
});

test('typed rows come back the same, also from a saved project', () => {
  const towers = [...SC, ...DD, { code: 'TB', over: 5 }];
  const r = read(towers, m.towerDrafts(towers));
  assert.deepEqual([r.towers, r.errors, r.changed], [towers, {}, false]);
  assert.deepEqual(m.readDesign(JSON.parse(JSON.stringify({ towers }))).towers, towers);
  assert.equal(read(towers, m.towerDrafts([{ ...SC[0], kv: 'v138' }, ...towers.slice(1)])).changed, true);
  assert.deepEqual(m.readDesign({ towers: [{ code: 'T', kv: 'v7', duty: 'other', project: ' ' }] }).towers, [{ code: 'T' }]);
});

test('the table shows the new columns as lists and text', () => {
  const rows = m.towerDrafts([{ ...DD[0], kv: 'v34' }]);
  const html = m.renderToStaticMarkup(m.createElement(m.TowerTypes, { rows, errors: {}, weightAt: 'both', onRows: none, onWeightAt: none }));
  assert.match(html, /<option value="v34" selected="">34\.5 kV<\/option>/);
  assert.match(html, /<option value="tension" selected="">Tension<\/option>/);
  assert.match(html, /maxLength="30"[^>]*value="North"/);
});

test('a design without the new fields reads, matches and fingerprints as before', () => {
  const saved = { towers: [{ code: 'SC-A', wind: 300, angleMax: 5 }, { code: 'SC-A-X', use: 'TEN', wind: 200 }], weightAt: 'both' };
  const d = m.readDesign(saved);
  assert.deepEqual(d.towers, saved.towers);
  assert.equal(m.fingerprint(d, 'towers'), '1qvfju01m2xdpc');
  for (const of of [undefined, { voltage: 'v69' }, { voltage: 'v230', towerId: 'gone' }]) {
    assert.equal(m.towerTypeOf('sc-a-1', d.towers, of), d.towers[0]);
    assert.equal(m.towerTypeOf('SC-A-X2', d.towers, of), d.towers[1]);
    assert.equal(m.towerTypeOf('DR', d.towers, of), null);
  }
  const r = checksOf(project([{ code: 'SC-A', wind: 300, ...LIMITS }], { typeCode: 'SC-A-1' }))('limits');
  assert.equal(r.what, 'B: past the limits of type SC-A');
  assert.equal(r.steps[0], 'Type SC-A, by its code SC-A-1.');
  assert.match(r.source, /^Type SC-A, /);
});

test('the sheet table has the new columns only where they are used', () => {
  assert.deepEqual(m.towerRows([{ code: 'T', wind: 300 }])[0], ['Type', 'Wind span (m)']);
  assert.deepEqual(m.towerRows([DD[0], { code: 'T', wind: 300, kv: 'v69' }]).map((r) => r.slice(0, 4)), [['Type', 'Voltage', 'Project', 'Duty'], ['DDs', '-', 'North', 'Tension'], ['T', '69 kV', '-', '-']]);
});

test('revisions tell entries of one code apart, and show the choice and the extension', () => {
  const revision = (towers, more) => {
    const { structures, spans, design } = project(towers, { typeCode: 'DDs', ...more });
    return m.makeRevision({ structures, spans, roads: {}, crs: CRS, design, crossings: {}, zones: {}, notes: {}, ground: [], sheet: m.EMPTY_SHEET(), explorer: { folders: {}, place: {}, lines: {}, hidden: {} } }, [], { name: 'Rev 1' });
  };
  const changes = (a, b) => m.compareRevisions(revision(...a), revision(...b)).changes.map((q) => [q.item || q.what, q.old, q.new]);
  assert.deepEqual(changes([DD], [[DD[0], { ...DD[1], wind: 260 }]]), [['Tower type DDs (North, dead-end), wind span (m)', '250', '260']]);
  const names = m.compareRevisions(revision(DD), revision([DD[0]])).changes.map((q) => q.what);
  assert.deepEqual(names, ['Tower type DDs (North, dead-end)']);
  const c = changes([DD], [DD, { towerId: TEN, ext: { body: 4.5, legs: [0, 0, 0, 0] } }]);
  assert.deepEqual(c.find(([k]) => k === 'Extension that counts'), ['Extension that counts', 'None', 'Body 4.5 m']);
  assert.deepEqual(c.find(([k]) => k === 'Chosen tower type entry'), ['Chosen tower type entry', 'None', 'DDS, NORTH, tension']);
});
