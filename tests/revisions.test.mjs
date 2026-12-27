import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// Named revisions: making and reading one, what differs between two, the storage (a fake one in
// memory) and the backup file. All coordinates, names and values here are invented.

const none = () => null;
const kept = new Map();
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); } };
globalThis.addEventListener ??= none;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: none });
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, addEventListener: none, createElement: () => ({ style: {}, setAttribute: none, appendChild: none, getContext: none }) };
globalThis.confirm = () => true;
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/core/revisions';
    export * from './src/core/criteria';
    export { unprojectEN, getActiveCrs, gridLine } from './src/core/crs';
    export { allBack } from './src/core/backup';
    export { DOUBLE_CIRCUIT_230 } from './src/core/takeoff';
    export { EMPTY_DESIGN } from './src/core/lineDesign';
    export { EMPTY_SHEET, readSheetInfo } from './src/core/sheetInfo';
    export { useStore } from './src/core/store';
    export { useDraw } from './src/map/drawTools';
    export { backupText, loadBackup, useRestored } from './src/ui/actions';
    export * from './src/ui/revisionStore';
    export { setShelf } from './src/ui/revisionDb';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;
const S = () => m.useStore.getState();
const plain = (v) => JSON.parse(JSON.stringify(v));

/** Storage in memory, as the browser has it: an id can be added only once. */
function memory() {
  const items = new Map();
  const key = (p, id) => `${p}/${id}`;
  return {
    items,
    heads: async (p) => [...items.values()].filter((q) => q.head.project === p).map((q) => ({ ...q.head })),
    body: async (p, id) => items.get(key(p, id))?.body,
    put: async (l) => { for (const q of l) { const k = key(q.head.project, q.head.id); if (items.has(k)) throw new Error('twice'); items.set(k, q); } },
    remove: async (p, id) => { items.delete(key(p, id)); },
    drop: async (p) => { for (const [k, q] of items) if (q.head.project === p) items.delete(k); },
  };
}
let shelf = memory();
const fresh = () => { shelf = memory(); m.setShelf(shelf); };
fresh();

const CRS = 'prs92-3';
const { rules, towers } = m.DOUBLE_CIRCUIT_230();
const at = (e, n = 0) => m.unprojectEN(CRS, 431000 + e, 1652000 + n);
const st = (id, no, e, n = 0, more = {}) => ({ id, no, defId: 'dc-deadend', voltage: 'v230', ...at(e, n), elev: 12, rotation: 90, manualRot: false, builtAt: 5, ...more });
const sp = (id, a, b, more = {}) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 5, ...more });
const byId = (l) => Object.fromEntries(l.map((q) => [q.id, q]));
const design = (more = {}) => ({ ...m.EMPTY_DESIGN(), wires: { v230: { C: 1500, hotC: 1250, clearance: 9 } }, objectGap: 4, towers, takeoff: rules, ...more });
const project = (more = {}) => ({
  structures: byId([st('a', 1, 0), st('b', 2, 300), st('c', 3, 650), st('d', 4, 1000)]), spans: byId([sp('p', 'a', 'b'), sp('q', 'b', 'c'), sp('r', 'c', 'd')]), roads: {}, crs: CRS, design: design(),
  crossings: { x: { id: 'x', ...at(150), kv: 69, z: 40 } }, zones: {}, notes: { n: { id: 'n', kind: 'tree', a: at(300), height: 12 } }, ground: [[at(0).lng, at(0).lat, 11]],
  sheet: { ...m.EMPTY_SHEET(), client: 'Example Client', clientLogo: 'data:image/png;base64,AAAA' }, explorer: { folders: {}, place: {}, lines: { p: { name: 'Line one' } }, hidden: {} }, ...more,
});
const check = (key, status, more = {}) => ({ key, type: 'ground', status, what: `Check ${key}`, detail: 'Detail', steps: ['Step'], actual: '8.00 m', allowed: '9.00 m', sel: { kind: 'span', id: 'p' }, ...more });
const make = (p = project(), checks = [], name = 'Rev 1', date = new Date('2030-01-02T03:04:05Z')) => m.makeRevision(p, checks, { name, note: 'First issue', by: 'Person A', date });
const rows = (c, kind) => c.changes.filter((q) => q.kind === kind);
const row = (c, what, item) => c.changes.find((q) => q.what === what && (item == null || q.item === item));
const qty = (c, key) => c.quantities.find((q) => q.key === key);
const with_ = (id, p) => { const q = project(); q.structures[id] = { ...q.structures[id], ...p }; return q; };

// ------------------------------------------------------------------ making and reading

test('a revision has the data without the logo, and the results', () => {
  const r = make(project(), [check('g', 'fail')]);
  assert.equal(r.data.sheet.clientLogo, '');
  assert.equal(r.data.sheet.client, 'Example Client');
  const item = (k) => r.results.items.find((i) => i.key === k);
  assert.equal(item('structures').value, 4);
  assert.ok(Math.abs(item('lineM').value - 1000) < 0.01);
  assert.equal(item('line:p').label, 'Length of Line one');
  assert.ok(Math.abs(item('q:cond').value - 1000 * rules.phases * rules.bundle) < 0.5);
  assert.ok(item('q:suspension').empty > 0, 'fields left empty are said');
  assert.deepEqual(r.results.checks, [{ key: 'g', type: 'ground', status: 'fail', what: 'Check g', actual: '8.00 m', allowed: '9.00 m', sel: { kind: 'span', id: 'p' } }]);
  const { takeoff: _t, ...bare } = design();
  assert.ok(!make(project({ design: bare })).results.items.some((i) => i.group === 'quantities'), 'no rules, no quantities');
});

test('a revision comes back the same from its text, and leaves the project alone', () => {
  const p = project();
  const was = plain(p);
  const crs = m.getActiveCrs();
  const r = make(p, [check('g', 'fail')]);
  assert.deepEqual(plain(m.readRevision(plain(r))), plain(r));
  assert.deepEqual(plain(p), was);
  assert.equal(m.getActiveCrs(), crs);
});

test('a damaged revision is refused', () => {
  const good = plain(make(project(), [check('g', 'fail')]));
  const bad = (f) => { const r = structuredClone(good); f(r); const out = m.readRevision(r); assert.equal(typeof out, 'string'); return out; };
  assert.equal(typeof m.readRevision(null), 'string');
  assert.equal(typeof m.readRevision([]), 'string');
  bad((r) => { r.name = ' '; });
  bad((r) => { r.date = 'soon'; });
  bad((r) => { delete r.data.structures; });
  bad((r) => { r.data.structures.b.defId = 'no-such-tower'; });
  bad((r) => { r.data.crossings.x.z = null; });
  bad((r) => { r.data.design.towers[1].wind = 'far'; });
  bad((r) => { r.results.checks[0].status = 'fine'; });
  bad((r) => { r.results.items[0].value = 'many'; });
  // a missing part would be read as the defaults of a new project
  for (const k of ['design', 'crossings', 'zones', 'notes', 'roads', 'sheet', 'explorer', 'ground']) bad((r) => { delete r.data[k]; });
  bad((r) => { r.data.crossings = null; });
  bad((r) => { r.data.crossings.x.owner = 12345; });
  bad((r) => { r.data.explorer.lines[Object.keys(r.data.spans)[0]] = { name: 'L', length: 'bad' }; });
  assert.match(bad((r) => { r.format = 99; }), /newer/);
  const { good: g, damaged } = m.readRevisions([good, { name: 'Broken' }, 5]);
  assert.deepEqual([g.length, damaged.map((d) => d.name)], [1, ['Broken', 'Number 3']]);
});

test('names', () => {
  assert.equal(m.nextRevName(['Rev 1', 'rev 2']), 'Rev 3');
  assert.match(m.nameProblemOf(' rev 1 ', ['Rev 1']), /already/);
  assert.match(m.nameProblemOf(' ', []), /Enter/);
  assert.equal(m.nameProblemOf('Rev 1', []), null);
  assert.equal(m.freeRevName('Rev 1', ['Rev 1', 'Rev 1 (2)']), 'Rev 1 (3)');
  assert.ok(m.freeRevName('A'.repeat(20), ['A'.repeat(20)]).length <= 20);
});

// ------------------------------------------------------------------ comparing

test('nothing changed is no difference', () => {
  const c = m.compareRevisions(make(), make());
  assert.ok(c.same);
  assert.deepEqual(c.changes, []);
  assert.ok(c.counts.every((q) => q.n === 0));
});

test('structures added, removed and moved, with the spans', () => {
  const p = project();
  p.structures.b = { ...p.structures.b, ...at(300 + 3, 4) };
  delete p.structures.d;
  delete p.spans.r;
  p.structures.e = st('e', 5, 650, 300, { name: 'New one' });
  p.spans.s = sp('s', 'c', 'e');
  const c = m.compareRevisions(make(), make(p));
  assert.equal(row(c, 'New one', 'Added').old, '–');
  assert.equal(row(c, 'T-004', 'Removed').new, '–');
  assert.match(row(c, 'T-002', 'Moved').diff, /^5\.00 m to the northeast \(36\.9°\)$/);
  assert.match(row(c, 'T-002', 'Moved').old, /^E 431300\.00, N 1652000\.00$/);
  assert.equal(row(c, 'T-001 – T-002', 'Length').old, '300.00 m');
  assert.ok(row(c, 'T-003 – New one', 'Added') && row(c, 'T-003 – T-004', 'Removed'));
  assert.equal(row(c, 'T-003', 'Line angle').old, '0.00°');
  assert.deepEqual(row(c, 'T-002', 'Moved').sel, { kind: 'structure', ids: ['b'] });
  assert.equal(c.counts.find((q) => q.label === 'Structures moved').n, 1);
});

test('a move of less than a centimetre is none', () => {
  const near = m.compareRevisions(make(), make(with_('b', at(300.005))));
  assert.ok(!near.changes.some((q) => q.item === 'Moved'));
  assert.ok(m.compareRevisions(make(), make(with_('b', at(300.02)))).changes.some((q) => q.item === 'Moved'));
});

test('what changed on a structure is named', () => {
  const c = m.compareRevisions(make(), make(with_('b', { typeCode: 'DS4', heightM: 42, defId: 'dc-suspension', no: 9, elev: 15.5, list: { body: 'BTB+3', legs: ['+1', '', '', '+2'] } })));
  const of = (item) => { const q = c.changes.find((r) => r.kind === 'structures' && r.item === item); return q && [q.old, q.new, q.diff]; };
  assert.deepEqual(of('Type code'), ['Not entered', 'DS4', '']);
  assert.deepEqual(of('Height (m)'), ['Height of the drawn type', '42', '']);
  assert.deepEqual(of('Ground level (m)'), ['12.00', '15.50', '+3.50']);
  assert.deepEqual(of('Body extension'), ['Not entered', 'BTB+3', '']);
  assert.deepEqual(of('Leg extensions'), ['Not entered', '+1 / 0 / 0 / +2', '']);
  assert.deepEqual(of('Number'), ['2', '9', '']);
  assert.ok(of('Drawn type'));
});

test('a span strung again between the same structures is the same span', () => {
  const p = project();
  delete p.spans.q;
  p.spans.new = sp('new', 'c', 'b', { C: 1400 });
  const c = m.compareRevisions(make(), make(p));
  assert.deepEqual(rows(c, 'spans').map((q) => [q.item, q.old, q.new]), [['Own sag constant, Conductor, everyday (m)', 'As the line', '1400']]);
  assert.deepEqual(rows(c, 'spans')[0].sel.ids, ['new', 'q']);
});

test('criteria and wires are named in words, old and new', () => {
  const next = design({
    wires: { v230: { C: 1600, hotC: 1250, clearance: 9.5, uses: { road: 10 } } }, objectGap: undefined, rowGap: 0, weightAt: 'hot', takeoff: { ...rules, bundle: 2 }, crossMin: { '138': 3 },
    cases: [{ id: 'hot', name: 'Hot', temp: 75, state: 'final', use: 'hot' }], towers: [{ ...towers[0], angleMax: 2 }, ...towers.slice(2)], record: { stage: 'Tender' },
    areas: [{ id: 'k', kind: 'no', name: 'School', ring: [at(0), at(10), at(10, 10)] }],
  });
  const c = m.compareRevisions(make(), make(project({ design: next })));
  const v = (what) => { const q = row(c, what); return q && [q.kind, q.old, q.new]; };
  assert.deepEqual(v('Ground clearance, own value, 230 kV (m)'), ['criteria', '9', '9.5']);
  assert.deepEqual(v('Ground clearance, own value, 230 kV, road or street (m)'), ['criteria', 'Not entered', '10']);
  assert.deepEqual(v('Smallest gap below the conductors to trees and buildings (m)'), ['criteria', '4', 'None, not checked']);
  assert.deepEqual(v("Smallest distance to another line's centerline (m)"), ['criteria', 'Not set for the project', '0, half the right-of-way of the other line']);
  assert.deepEqual(v('Weight span limits apply'), ['criteria', 'Hot and cold', 'Hot only']);
  assert.deepEqual(v('Own minimum gap to a crossing line of 138 kV (m)'), ['criteria', '2.34', '3']);
  assert.deepEqual(v('Tower type DQ4, angle max (°)'), ['criteria', '1', '2']);
  assert.deepEqual(v('Tower type DR4'), ['criteria', 'In the table', 'Not in the table']);
  assert.ok(!v('Tower type DR4, angle max (°)'), 'its limits went with it');
  assert.deepEqual(v('Weather case Hot'), ['criteria', 'Not there', 'Hot']);
  assert.deepEqual(v('Quantity rules, wires per phase'), ['criteria', '4', '2']);
  assert.deepEqual(v('Sag constant H/w, 230 kV, Conductor, everyday (m)'), ['wires', '1500', '1600']);
  assert.deepEqual(v('Project information, stage'), ['other', 'Not entered', 'Tender']);
  assert.deepEqual(v('Area School'), ['other', 'Not there', 'No structures, 3 corners']);
});

test('confirming a value, and an order that changed, are differences too', () => {
  const confirmed = m.compareRevisions(make(), make(project({ design: m.confirmCriterion(design(), 'objectGap', true, 'Person B') })));
  assert.deepEqual([row(confirmed, 'Confirmation, Trees and buildings').old, row(confirmed, 'Confirmation, Trees and buildings').new], ['Assumed', 'Confirmed']);
  const ok = m.compareRevisions(make(project(), [check('g', 'fail')]), make(project({ design: design({ accepted: { g: { by: 'Person C', reason: 'Agreed with the owner', date: '2030-02-01', of: 'x' } } }) }), [check('g', 'fail')]));
  assert.equal(row(ok, 'Accepted finding: Check g').new, 'Agreed with the owner (Person C, 2030-02-01)');
  const turned = m.compareRevisions(make(), make(project({ design: design({ towers: [...towers].reverse() }) })));
  assert.equal(row(turned, 'Tower types').diff, 'Order or details changed');
});

test('crossings, notes, the survey and the sheets', () => {
  const p = project({ crossings: { x: { id: 'x', ...at(150), kv: 69, z: 41 } }, notes: {}, ground: [], sheet: { ...project().sheet, client: 'Other Client', paper: 'A1', hide: ['legend', 'map'] } });
  const c = m.compareRevisions(make(), make(p));
  assert.deepEqual([row(c, 'Crossing, 69 kV line').old, row(c, 'Crossing, 69 kV line').new], ['Wire at 40.00 m', 'Wire at 41.00 m']);
  assert.equal(row(c, 'Note, Tree').item, 'Removed');
  assert.equal(row(c, 'Surveyed ground levels').old, '1');
  assert.equal(row(c, 'Sheet details, client').new, 'Other Client');
  assert.deepEqual([row(c, 'Sheet details, paper').old, row(c, 'Sheet details, left out of the sheets').new], ['A3', 'Legend, Plan strip under the profile']);
  const moved = m.compareRevisions(make(), make(project({ crossings: { x: { id: 'x', ...at(160), kv: 69, z: 40 } } })));
  assert.equal(row(moved, 'Crossing, 69 kV line').diff, 'Place or details changed', 'the same words, another place');
});

test('quantities, old, new and difference', () => {
  const p = project();
  p.structures.d = { ...p.structures.d, ...at(1100), typeCode: 'DU4' };
  const c = m.compareRevisions(make(), make(p));
  assert.equal(qty(c, 'lineM').diff, 100);
  assert.equal(m.quantityText(qty(c, 'lineM'), 'new'), '1100.00 m');
  assert.equal(m.quantityDiff(qty(c, 'lineM')), '+100.00 m');
  assert.equal(qty(c, 'type:DU4').old, 0);
  assert.equal(qty(c, 'structures').differs, false);
  const { takeoff: _t, ...bare } = design();
  const off = m.compareRevisions(make(), make(project({ design: bare })));
  assert.equal(m.quantityText(qty(off, 'q:cond'), 'new'), 'Not worked out', 'missing is not 0');
  assert.equal(qty(off, 'q:cond').diff, null);
});

test('checks: new, gone and another status', () => {
  const a = make(project(), [check('1', 'pass'), check('2', 'fail'), check('3', 'none'), check('4', 'warn'), check('5', 'fail'), check('6', 'pass')]);
  const b = make(project(), [check('1', 'fail'), check('2', 'pass'), check('3', 'fail'), check('4', 'warn'), check('7', 'none')]);
  const c = m.compareRevisions(a, b);
  assert.deepEqual(rows(c, 'checks').map((q) => [q.what.slice(-1), q.item]).sort(), [['1', 'New finding'], ['2', 'Finding gone'], ['3', 'Status changed'], ['5', 'Finding gone'], ['7', 'New finding']]);
  assert.equal(rows(c, 'checks').find((q) => q.what.endsWith('5')).new, 'Not checked', 'not said to pass');
  assert.equal(rows(c, 'checks').find((q) => q.what.endsWith('1')).old, 'Pass, 8.00 m, 9.00 m allowed');
  assert.deepEqual(c.findings.find((q) => q.status === 'fail'), { status: 'fail', old: 2, new: 2 });
});

test('the other way round gives the mirror image', () => {
  const p = project({ design: design({ objectGap: 5, cases: [{ id: 'hot', name: 'Hot', state: 'final' }] }) });
  p.structures.b = { ...p.structures.b, ...at(330, 40), heightM: 40 };
  delete p.structures.d; delete p.spans.r;
  p.structures.e = st('e', 5, 650, 300);
  p.spans.s = sp('s', 'c', 'e');
  const [x, y] = [make(project(), [check('1', 'pass'), check('2', 'fail')]), make(p, [check('1', 'fail')])];
  const [f, g] = [m.compareRevisions(x, y), m.compareRevisions(y, x)];
  const flip = { Added: 'Removed', Removed: 'Added', 'New finding': 'Finding gone', 'Finding gone': 'New finding' };
  const list = (c, turn) => c.changes.map((q) => (turn ? [q.key, flip[q.item] ?? q.item, q.new, q.old] : [q.key, q.item, q.old, q.new]).join('~')).sort();
  assert.deepEqual(list(g, true), list(f, false));
  for (const q of f.quantities) assert.deepEqual([qty(g, q.key).old, qty(g, q.key).new, qty(g, q.key).diff], [q.new, q.old, q.diff == null ? null : -q.diff || 0], q.key);
  assert.match(row(f, 'T-002', 'Moved').diff, /^50\.00 m to the northeast/);
  assert.match(row(g, 'T-002', 'Moved').diff, /^50\.00 m to the southwest/);
});

test('another coordinate system is said, and nothing counts as moved', () => {
  const a = make();
  const b = make(project({ crs: 'utm-51' }));
  const c = m.compareRevisions(a, b);
  assert.ok(c.systems && !c.same);
  assert.match(m.systemsNote(c.systems), /differ/);
  assert.deepEqual([rows(c, 'structures'), rows(c, 'spans')], [[], []]);
  assert.ok(row(c, 'Coordinate system'));
  assert.notEqual(qty(c, 'lineM').old, qty(c, 'lineM').new, 'each length in its own system');
  const real = with_('b', at(310));
  assert.match(row(m.compareRevisions(a, make({ ...real, crs: 'utm-51' })), 'T-002', 'Moved').diff, /^10\.00 m to the east/, 'a real move still shows');
});

test('the table for a file has everything', () => {
  const c = m.compareRevisions(make(project(), [check('1', 'pass')]), make(with_('b', { heightM: 40 }), [check('1', 'fail')]));
  const t = m.comparisonTable(c);
  assert.ok(t.every((r) => r.length === 6));
  assert.equal(t.length, 1 + c.counts.length + c.findings.length + c.quantities.length + c.changes.length);
});

test('2,000 structures are compared within a second', () => {
  const big = (shift) => {
    const sts = Array.from({ length: 2000 }, (_, i) => st(`s${i}`, i + 1, i * 300 % 60000 + (i % 7 ? 0 : shift), Math.floor(i / 200) * 2000));
    return project({ structures: byId(sts), spans: byId(sts.slice(1).flatMap((s, i) => ((i + 1) % 200 ? [sp(`p${i}`, sts[i].id, s.id)] : []))), notes: {}, crossings: {}, explorer: { folders: {}, place: {}, lines: {}, hidden: {} } });
  };
  const checks = (status) => Array.from({ length: 4000 }, (_, i) => check(`k${i}`, i % 3 ? 'pass' : status));
  const [a, b] = [make(big(0), checks('fail')), make(big(5), checks('warn'))];
  const t = performance.now();
  const c = m.compareRevisions(a, b);
  const took = performance.now() - t;
  assert.equal(c.counts.find((q) => q.label === 'Structures moved').n, 286);
  assert.ok(took < 1000, `${took.toFixed(0)} ms`);
});

// ------------------------------------------------------------------ the sheets

test('the revision row of the sheets', () => {
  const r = { name: 'Rev 2', note: 'For approval', date: '2030-01-02T12:00:00Z' };
  assert.deepEqual(m.withSheetRow([], r).rows, [{ rev: 'Rev 2', text: 'For approval', date: '2030-01-02' }]);
  assert.equal(m.withSheetRow([], { ...r, name: 'Revision 12' }).row.rev, '12');
  const long = m.withSheetRow([], { ...r, name: 'As built, part 1', note: 'n'.repeat(80) });
  assert.ok(long.shortened);
  const full = ['0', '1', '2', '3'].map((rev) => ({ rev, text: '', date: '' }));
  const q = m.withSheetRow(full, r);
  assert.deepEqual([q.rows.length, q.dropped, q.rows[3].rev], [4, [full[0]], 'Rev 2']);
  for (const o of [q, long]) assert.deepEqual(m.readSheetInfo({ revisions: o.rows }).revisions, o.rows, 'saved as it is shown');
});

// ------------------------------------------------------------------ storage

test('kept, listed newest first, read and deleted', async () => {
  fresh();
  const one = make();
  await m.saveRevision('P', one);
  await m.saveRevision('P', make(project(), [], 'Rev 2', new Date('2031-01-01')));
  await m.saveRevision('Q', make());
  await assert.rejects(m.saveRevision('P', make(project(), [], 'rev 1')), /already/);
  const l = await m.listRevisions('P');
  assert.deepEqual(l.map((h) => h.name), ['Rev 2', 'Rev 1']);
  assert.ok(l[1].structures === 4 && Math.abs(l[1].lineM - 1000) < 0.01 && l[1].by === 'Person A');
  const { body } = [...shelf.items.values()][0];
  assert.ok(body instanceof ArrayBuffer && body.byteLength < l[1].size / 2, 'compressed');
  assert.deepEqual(plain(await m.loadRevision('P', one.id)), plain(one));
  assert.deepEqual(await m.revisionFacts('P'), { count: 2, last: { name: 'Rev 2', date: '2031-01-01T00:00:00.000Z' } });
  assert.deepEqual(await m.revisionFacts('none'), { count: 0, last: null });
  await m.removeRevision('P', one.id);
  assert.equal((await m.revisionFacts('P')).count, 1);
  await assert.rejects(m.loadRevision('P', one.id), /no longer/);
});

test('without compression, and with a damaged one', async () => {
  fresh();
  const was = globalThis.CompressionStream;
  globalThis.CompressionStream = undefined;
  const r = make();
  try { await m.saveRevision('P', r); } finally { globalThis.CompressionStream = was; }
  const [item] = [...shelf.items.values()];
  assert.equal(typeof item.body, 'string');
  assert.equal((await m.loadRevision('P', r.id)).name, 'Rev 1');
  item.body = item.body.slice(0, 50);
  await assert.rejects(m.loadRevision('P', r.id), /damaged/);
  item.body = new Uint8Array([1, 2, 3]).buffer;
  await assert.rejects(m.loadRevision('P', r.id), /damaged/);
});

test('blocked storage is said, and is not the same as none', async () => {
  const no = async () => { throw new Error('Blocked here'); };
  m.setShelf({ heads: no, body: no, put: no, remove: no, drop: no });
  await assert.rejects(m.listRevisions('P'), /Blocked here/);
  assert.equal(await m.revisionFacts('P'), null);
  S().newProject('Deleted without storage');
  S().deleteProject(S().projectId);
  fresh();
});

test('deleting a project deletes its revisions, renaming keeps them', async () => {
  fresh();
  S().newProject('With revisions');
  const id = S().projectId;
  await m.saveRevision(id, make());
  await m.saveRevision('other', make());
  S().renameProject(id, 'Another name');
  assert.equal((await m.revisionFacts(id)).count, 1);
  S().deleteProject(id);
  await new Promise((ok) => setTimeout(ok, 5));
  assert.equal((await m.revisionFacts(id)).count, 0);
  assert.equal((await m.revisionFacts('other')).count, 1);
});

// ------------------------------------------------------------------ backup

async function restore(text) {
  m.useRestored.setState({ report: null });
  await m.loadBackup(text, 'test.json');
  return m.useRestored.getState().report;
}
const openProject = (name) => { S().newProject(name); S().set(project()); return S().projectId; };

test('a backup without revisions is as before', async () => {
  fresh();
  openProject('Plain');
  const file = JSON.parse(m.backupText());
  assert.ok(!('revisions' in file) && !('revisions' in file.contents));
  const r = await restore(JSON.stringify(file));
  assert.ok(m.allBack(r) && !r.revisions);
});

test('a backup with revisions brings them back, once', async () => {
  fresh();
  openProject('Source');
  const revs = [make(), make(with_('b', { heightM: 40 }), [check('1', 'fail')], 'Rev 2')];
  const text = m.backupText(revs);
  assert.equal(JSON.parse(text).contents.revisions, 2);
  S().newProject('Target');
  const id = S().projectId;
  let r = await restore(text);
  assert.deepEqual(r.revisions, { had: 2, now: 2, damaged: [], renamed: [] });
  assert.ok(m.allBack(r));
  assert.equal(Object.keys(S().structures).length, 4);
  assert.deepEqual(plain(await m.loadRevision(id, revs[1].id)), plain(revs[1]));
  r = await restore(text);
  assert.ok(m.allBack(r));
  assert.equal((await m.listRevisions(id)).length, 2, 'not twice');
  // another one with a name that is taken
  r = await restore(m.backupText([make(with_('c', { heightM: 30 }))]));
  assert.deepEqual(r.revisions.renamed, [['Rev 1', 'Rev 1 (2)']]);
  assert.equal((await m.listRevisions(id)).length, 3);
  // one that got another id and name here is known again
  const twin = m.backupText([{ ...revs[0], note: 'Another note' }]);
  for (let i = 0; i < 3; i++) await restore(twin);
  assert.equal((await m.listRevisions(id)).length, 4);
});

test('a damaged revision in a backup is left out and named', async () => {
  fresh();
  openProject('Broken');
  const file = JSON.parse(m.backupText([make(), make(project(), [], 'Rev 2')]));
  file.revisions[1].data.structures.b.defId = 'no-such-tower';
  S().newProject('Broken target');
  const r = await restore(JSON.stringify(file));
  assert.deepEqual([r.revisions.had, r.revisions.now, r.revisions.damaged.map((d) => d.name)], [2, 1, ['Rev 2']]);
  assert.ok(!m.allBack(r));
  assert.equal(Object.keys(S().structures).length, 4, 'the project itself came back');
});

test('revisions that can not be stored are said, and the project still comes back', async () => {
  openProject('Blocked');
  const text = m.backupText([make()]);
  S().newProject('Blocked target');
  const no = async () => { throw new Error('Blocked here'); };
  m.setShelf({ heads: no, body: no, put: no, remove: no, drop: no });
  const r = await restore(text);
  fresh();
  assert.deepEqual([r.revisions.now, r.revisions.error], [0, 'Blocked here']);
  assert.ok(!m.allBack(r));
  assert.equal(Object.keys(S().structures).length, 4);
});

test('the reader of a project does not mind revisions in the file', () => {
  // versions before the revisions read a backup with importSave and the lists they know only
  openProject('Older');
  const plainFile = m.backupText();
  const text = m.backupText([make()]);
  const { revisions, contents, ...rest } = JSON.parse(text);
  assert.equal(revisions.length, 1);
  assert.deepEqual(contents.totals, JSON.parse(plainFile).contents.totals, 'the totals older versions compare are the same');
  S().newProject('Older target');
  assert.equal(S().importSave(text), true);
  const { overlays: _o, ...now } = JSON.parse(S().exportSave());
  assert.ok(!('revisions' in now));
  for (const k of ['structures', 'spans', 'design', 'crossings', 'sheet']) assert.deepEqual(Object.keys(now[k]).sort(), Object.keys(rest[k]).sort(), k);
});
