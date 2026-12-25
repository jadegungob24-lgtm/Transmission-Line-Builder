import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// Project templates and the content list of the backup file. All values, names and places are invented.

const none = () => null;
const kept = new Map();
let full = false;
globalThis.window ??= globalThis;
globalThis.localStorage = {
  getItem: (k) => kept.get(k) ?? null, removeItem: (k) => { kept.delete(k); },
  setItem: (k, v) => { if (full) throw new Error('QuotaExceededError'); kept.set(k, String(v)); },
};
globalThis.addEventListener ??= none;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: none });
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, addEventListener: none, createElement: () => ({ style: {}, setAttribute: none, appendChild: none, getContext: none }) };
let answer = true;
globalThis.confirm = () => answer;
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/core/templates';
    export * from './src/core/backup';
    export * from './src/core/criteria';
    export * from './src/core/crs';
    export { DOUBLE_CIRCUIT_230 } from './src/core/takeoff';
    export { EMPTY_DESIGN, conductorC } from './src/core/lineDesign';
    export { EMPTY_SHEET } from './src/core/sheetInfo';
    export { useStore, undo } from './src/core/store';
    export { useDraw } from './src/map/drawTools';
    export { backupText, loadBackup, useRestored } from './src/ui/actions';
    export * from './src/ui/projectData';
    export { useView } from './src/ui/schedule/view';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;
const S = () => m.useStore.getState();
const plain = (v) => JSON.parse(JSON.stringify(v));

const wire = { area: 400, dia: 28, weight: 1.4, modulus: 7000, expansion: 1.9e-5, strength: 12000 };
const { rules, towers } = m.DOUBLE_CIRCUIT_230();
function design() {
  let d = {
    ...m.EMPTY_DESIGN(), standard: 'ngcp', wires: { v230: { C: 1500, hotC: 1250, clearance: 9, uses: { road: 10 } }, v69: { circuits: 1 } }, objectGap: 4, rowGap: 25, surveyGap: 80, crossMin: { '69': 3 }, towers, weightAt: 'all', takeoff: rules,
    sag: { v230: { cond: { ...wire, name: 'Wire A', refBy: 'kg', ref: 3000 }, span: 350, refT: 25, hotT: 75, everydayT: 25, coldT: 10, wind: 40, windT: 20, creep: 0 } },
    library: [{ id: 'w1', name: 'Wire A', kind: 'cond', ...wire, source: 'Data sheet 1', checkedBy: 'PERSON-CHECK' }], wireOf: { v230: { cond: 'w1', bundle: 4 } },
    cases: [{ id: 'hot', name: 'Hot', temp: 75, state: 'final', use: 'hot' }],
    record: { line: 'RECORD-LINE', surveyBy: 'PERSON-SURVEY', notes: 'RECORD-NOTE' }, basis: { objectGap: { source: 'Design manual', clause: '3.2', by: 'PERSON-BASIS' }, surveyGap: { by: 'PERSON-BASIS' } },
  };
  for (const id of ['objectGap', 'towers', 'wires:v230', 'quantities']) d = m.confirmCriterion(d, id, true, 'PERSON-CONFIRM');
  return d;
}
const sheet = () => ({
  ...m.EMPTY_SHEET(), company: 'Example Works', client: 'Example Client', clientLogo: 'data:image/png;base64,AAAA', spotting: 'Type | Angle', scaleH: 2000,
  projectTitle: 'PROJECT-TITLE', projectId: 'PROJECT-ID', location: 'PROJECT-PLACE', drawingNo: 'PROJECT-NO', prepared: 'PERSON-P', checked: 'PERSON-C', approved: 'PERSON-A', revisions: [{ rev: '0', text: 'REVISION', date: '' }],
});
const columns = () => ({ order: ['name', 'angle', 'station'], shown: ['name', 'angle'], width: { angle: 90 } });
const source = () => ({ design: design(), sheet: sheet(), crs: 'prs92-3', columns: columns() });

/** A project with one of everything, at invented coordinates. */
function project() {
  const at = (id, no, e) => ({ id, no, defId: 'dc-deadend', voltage: 'v230', ...m.unprojectEN('prs92-3', 431000 + e, 1652000), elev: 12, rotation: 0, manualRot: false, builtAt: 5 });
  const structures = { a: at('a', 1, 0), b: at('b', 2, 300), c: at('c', 3, 650.5) };
  const p = (q) => ({ lng: structures[q].lng, lat: structures[q].lat });
  const span = (id, a, b) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 5 });
  S().set({
    structures, spans: { p: span('p', 'a', 'b'), q: span('q', 'b', 'c') }, crs: 'prs92-3', design: design(), sheet: sheet(),
    roads: { r: { id: 'r', no: 1, cls: 'proposed', widthM: 4, pts: [p('a'), p('b')] } }, crossings: { x: { id: 'x', ...p('b'), kv: 69, z: 40 } }, zones: { z: { id: 'z', use: 'road', a: p('a'), b: p('b') } },
    notes: { n: { id: 'n', kind: 'tree', a: p('b'), height: 12 } }, ground: [[p('a').lng, p('a').lat, 11], [p('b').lng, p('b').lat, 12]],
    explorer: { folders: {}, place: {}, lines: { p: { name: 'Line one' } }, hidden: {} },
    overlays: [{ id: 'o', name: 'Drawing', visible: true, bounds: [0, 0, 1, 1], items: [{ id: 'i', kind: 'pin', name: 'Pin', folder: '', coords: [121, 15], color: '#ffffff', opacity: 1, width: 2, fillColor: '#ffffff', fillOpacity: 0.4, fill: false, outline: true, pinColor: '#ffffff', pinScale: 1 }] }],
  });
  m.useDraw.setState({ rulers: [{ id: 'k', n: 1, points: [p('a'), p('b')], total: 300 }], rulerSel: [] });
}
/** Restore a file and give the report the window shows. */
function restore(text) {
  m.useRestored.setState({ report: null });
  m.loadBackup(typeof text === 'string' ? text : JSON.stringify(text), 'test.json');
  return m.useRestored.getState().report;
}
const row = (r, key) => r.rows.find((q) => q.key === key);

// ------------------------------------------------------------------ templates

test('a template goes to a file and back unchanged', () => {
  const t = m.makeTemplate('  Double circuit ', m.PARTS, source());
  assert.equal(t.name, 'Double circuit');
  const back = m.readTemplateFile(m.templateFile(t), 'x.json');
  assert.equal(typeof back, 'object', String(back));
  assert.notEqual(back.id, t.id);
  assert.deepEqual({ ...plain(back), id: 0 }, { ...plain(t), id: 0 });
  const d = design();
  for (const k of ['standard', 'objectGap', 'rowGap', 'surveyGap', 'towers', 'weightAt', 'takeoff', 'sag', 'wireOf', 'cases', 'wires']) assert.deepEqual(plain(t.design[k]), plain(d[k]), k);
  assert.deepEqual(t.columns, columns());
  assert.equal(t.crs, 'prs92-3');
});

test('a template has nothing of the project and no names of people', () => {
  project();
  const t = m.makeTemplate('T', m.PARTS, m.templateSource());
  const text = m.templateFile(t);
  assert.doesNotMatch(text, /PERSON|PROJECT-|RECORD|REVISION/);
  for (const k of ['structures', 'spans', 'ground', 'notes', 'zones', 'overlays', 'ok', 'by', 'checkedBy', 'record', 'lng', 'lat']) assert.ok(!text.includes(`"${k}":`), k);
  assert.deepEqual(plain(t.design.basis), { objectGap: { source: 'Design manual', clause: '3.2' } }, 'the source stays');
});

test('parts left out are not in the template and are not touched by it', () => {
  const t = m.makeTemplate('T', ['criteria'], source());
  assert.deepEqual([t.sheet, t.columns, t.crs, t.design.takeoff, t.design.library, t.design.cases], Array(6).fill(undefined));
  assert.deepEqual(plain(t.design.wires), { v230: { clearance: 9, uses: { road: 10 } }, v69: { circuits: 1 } });
  let own = { ...m.EMPTY_DESIGN(), objectGap: 7, wires: { v230: { C: 1800, clearance: 8 }, v138: { C: 900 } }, takeoff: { ...rules, bundle: 2 }, record: { line: 'Own' } };
  own = m.confirmCriterion(m.confirmCriterion(own, 'wires:v230', true), 'objectGap', true);
  const { design: d, ...rest } = m.applyTemplate(t, { design: own, sheet: sheet(), crs: 'auto' });
  assert.deepEqual(rest, {});
  assert.deepEqual(plain(d.wires), { v230: { C: 1800, clearance: 9, uses: { road: 10 } }, v138: { C: 900 }, v69: { circuits: 1 } });
  assert.equal(d.takeoff.bundle, 2);
  assert.deepEqual(d.record, { line: 'Own' });
  assert.equal(m.basisState(d, 'wires:v230'), 'confirmed', 'not replaced, so still confirmed');
  assert.equal(m.basisState(d, 'objectGap'), 'assumed');
});

test('a damaged or foreign template file is refused', () => {
  const good = JSON.parse(m.templateFile(m.makeTemplate('T', m.PARTS, source())));
  const refused = (change, what) => { const f = plain(good); change(f); const r = m.readTemplateFile(JSON.stringify(f), 'x.json'); assert.equal(typeof r, 'string', what); return r; };
  assert.equal(typeof m.readTemplateFile('{"type":', 'x.json'), 'string');
  assert.match(m.readTemplateFile('{"structures":{},"spans":{}}', 'x.json'), /backup/);
  refused((f) => { f.type = 'other'; }, 'type');
  assert.match(refused((f) => { f.version = 2; }, 'version'), /newer/);
  refused((f) => { delete f.template; }, 'no template');
  refused((f) => { f.template.name = ' '; }, 'no name');
  refused((f) => { delete f.template.design; }, 'no design');
  refused((f) => { f.template.crs = 'moon'; }, 'coordinate system');
  assert.match(refused((f) => { f.template.design.sag.v230.cond.area = -1; }, 'wire'), /damaged/);
  refused((f) => { f.template.design.towers[1].wind = 'far'; }, 'tower');
  refused((f) => { delete f.template.design.takeoff.damperSet; }, 'rules');
});

test('templates are kept, limited in number, and a full storage changes nothing', () => {
  kept.clear();
  const t = m.makeTemplate('T', ['crs'], source());
  const add = (q) => m.changeTemplates((k) => ({ ...k, list: [q, ...k.list] }));
  assert.equal(add(t), null);
  assert.deepEqual(m.loadTemplates().list, [plain(t)]);
  full = true;
  assert.match(add({ ...t, id: 'u' }), /full/);
  full = false;
  assert.equal(m.loadTemplates().list.length, 1);
  for (let i = 1; i < m.MAX_TEMPLATES; i++) assert.equal(add({ ...t, id: `n${i}` }), null);
  assert.match(add({ ...t, id: 'last' }), /30/);
  assert.equal(m.freeName('T', m.loadTemplates().list), 'T (2)');
  // what cannot be read is not lost by the next change
  const [key] = [...kept.keys()];
  kept.set(key, JSON.stringify([plain(t), { name: 'Broken' }]));
  assert.equal(m.changeTemplates((k) => ({ ...k, list: [] })), null);
  assert.deepEqual(m.loadTemplates(), { list: [], unread: [{ name: 'Broken' }] });
  kept.set(key, '{oops');
  assert.deepEqual(m.loadTemplates(), { list: [], unread: ['{oops'] });
});

test('a new project has the values of its template from the start', () => {
  const t = m.makeTemplate('T', m.PARTS, source());
  S().newProject('From template', m.startFrom(t));
  const saved = JSON.parse(kept.get(`phgrid.project.${S().projectId}`));
  for (const d of [saved, plain({ design: S().design, sheet: S().sheet, crs: S().crs, structures: S().structures })]) {
    assert.deepEqual(d.design.towers, plain(towers));
    assert.equal(d.design.objectGap, 4);
    assert.ok(!d.design.record);
    assert.equal(d.sheet.client, 'Example Client');
    assert.equal(d.sheet.projectTitle, '');
    assert.equal(d.crs, 'prs92-3');
    assert.deepEqual(d.structures, {});
  }
  assert.equal(m.basisState(S().design, 'objectGap'), 'assumed');
  assert.equal(m.conductorC('v230'), 1500, 'the wire calculations use it');
  S().newProject('Empty');
  assert.deepEqual(plain(S().design), plain(m.EMPTY_DESIGN()));
  assert.equal(S().crs, 'auto');
});

test('applying a template is one step to undo, and keeps the project itself', async () => {
  S().newProject('Apply');
  project();
  S().set({ design: { ...m.EMPTY_DESIGN(), record: { line: 'Own line' } } });
  await new Promise((ok) => setTimeout(ok, 300));
  const steps = S().history.undo;
  const was = S().design;
  m.putProject(m.applyTemplate(m.makeTemplate('T', m.PARTS, { ...source(), crs: 'utm-51' }), S()));
  assert.equal(S().history.undo, steps + 1);
  assert.equal(S().crs, 'utm-51');
  assert.equal(S().sheet.projectTitle, 'PROJECT-TITLE');
  assert.deepEqual(S().design.record, { line: 'Own line' });
  assert.equal(Object.keys(S().structures).length, 3);
  assert.equal(m.undo(), true);
  assert.equal(S().design, was);
  assert.equal(S().crs, 'prs92-3');
});

test('schedule columns of a template keep only what exists', () => {
  m.putColumns({ order: ['gone', 'angle', 'name'], shown: ['angle', 'gone'], width: { angle: 5000, gone: 50 } });
  const v = m.useView.getState();
  assert.equal(v.order[0], 'name');
  assert.ok(!v.order.includes('gone') && new Set(v.order).size === v.order.length);
  assert.deepEqual(Object.keys(v.shown), ['name', 'angle']);
  assert.deepEqual(Object.keys(v.width), ['angle']);
  assert.ok(v.width.angle < 5000);
});

// ------------------------------------------------------------------ backup

test('the totals in a backup are what comes back', () => {
  S().newProject('Backup');
  project();
  const text = m.backupText();
  const { contents } = JSON.parse(text);
  assert.equal(contents.app, 'Transmission Line Builder');
  assert.ok(!isNaN(Date.parse(contents.saved)));
  assert.ok(Math.abs(contents.totals.lineM - 650.5) < 0.01, `${contents.totals.lineM}`);
  const { lineM: _m, ...rest } = contents.totals;
  assert.deepEqual(rest, {
    structures: 3, spans: 2, roads: 1, crossings: 1, zones: 1, notes: 1, ground: 2, drawings: 1, shapes: 1, rulers: 1, towers: 6, wires: 1, cases: 1, sag: 1, folders: 0, lineNames: 1, sheet: 12, logo: 1,
  });
  S().newProject('Restored');
  const r = restore(text);
  assert.deepEqual([r.lost, r.rows.filter((q) => q.differs), r.absent, r.older, r.newer], [[], [], [], false, false]);
  assert.ok(m.allBack(r));
  assert.equal(r.saved, contents.saved);
  assert.equal(m.basisState(S().design, 'towers'), 'confirmed');
  assert.ok(!('contents' in JSON.parse(S().exportSave())), 'not kept in the project');
});

test('nothing is replaced when the question is answered with no', () => {
  const was = S().structures;
  answer = false;
  assert.equal(restore({ structures: {}, spans: {} }), null);
  answer = true;
  assert.equal(S().structures, was);
});

test('a broken item in a backup is reported with both numbers', () => {
  const file = JSON.parse(m.backupText());
  file.structures.c.defId = 'no-such-tower';
  file.crossings.x.z = null;
  file.design.sag.v230.span = -5;
  file.design.towers[2].wind = 'far';
  file.zones.z.clearance = 900;
  const r = restore(file);
  assert.ok(!m.allBack(r));
  for (const [key, had, now] of [['structures', 3, 2], ['spans', 2, 1], ['crossings', 1, 0], ['sag', 1, 0]]) assert.deepEqual(row(r, key), { key, had, now, differs: true });
  assert.ok(row(r, 'lineM').differs && Math.abs(row(r, 'lineM').now - 300) < 0.01);
  assert.ok(!row(r, 'towers').differs);
  const lost = Object.fromEntries(r.lost.map((q) => [q.what, q.n]));
  assert.equal(lost['Tower types'], 1);
  assert.equal(lost['Land-use zones'], 1);
  assert.equal(lost['Sag calculation'], 1);
});

test('an old backup without totals is compared with its own lists', () => {
  S().newProject('Old');
  project();
  const { contents: _c, overlays: _o, rulers: _r, sheet: _s, ...old } = JSON.parse(m.backupText());
  let r = restore(old);
  assert.ok(r.older && m.allBack(r), JSON.stringify(r));
  assert.deepEqual(r.absent, ['drawings', 'shapes', 'rulers']);
  assert.equal(row(r, 'lineM').had, null);
  assert.equal(m.useDraw.getState().rulers.length, 1, 'the project keeps its own');
  old.spans.q.voltage = 'v1';
  r = restore(old);
  assert.deepEqual(row(r, 'spans'), { key: 'spans', had: 2, now: 1, differs: true });
});

test('a backup that is not a project is refused', () => {
  const was = S().structures;
  assert.equal(restore('{"spans":{}}'), null);
  assert.equal(restore('not json'), null);
  assert.equal(S().structures, was);
});
