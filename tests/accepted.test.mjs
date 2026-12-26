import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// Accepting findings of the checks, the colours of the results on the map, and the design steps.
// Above all: what is accepted stays what it is, and nothing that is missing may look like a pass.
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
    export * from './src/network/accepted';
    export * from './src/network/resultColours';
    export * from './src/ui/acceptDraft';
    export * from './src/core/designSteps';
    export * from './src/core/crs';
    export * from './src/core/lineDesign';
    export * from './src/core/criteria';
    export { criteriaInUse } from './src/ui/criteriaDraft';
    export { EMPTY_SHEET } from './src/core/sheetInfo';
    export { redo, undo, useStore } from './src/core/store';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const CRS = 'prs92-3';
const ALL = { C: 1500, gwC: 1700, hotC: 1250, hotGwC: 1450, coldC: 1900, coldGwC: 2100, windC: 1600, windGwC: 1750 };
const D = (more = {}) => ({ ...m.EMPTY_DESIGN(), wires: { v230: { clearance: 9, ...ALL } }, ...more });
const st = (id, no, e, n = 0, more = {}) => { const p = m.unprojectEN(CRS, 431000 + e, 1652000 + n); return { id, no, name: id, defId: 'dc-suspension', voltage: 'v230', lng: p.lng, lat: p.lat, elev: 100, rotation: 90, manualRot: false, builtAt: 0, ...more }; };
const sp = (id, a, b, more = {}) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0, ...more });
const byId = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
const project = (sts, sps, design = D()) => {
  const p = { structures: byId(sts), spans: byId(sps), design, crossings: {}, zones: {}, notes: {}, crs: CRS, meta: {}, rowMinM: 0 };
  m.setActiveCrs(CRS);
  m.setActiveDesign(design);
  m.useStore.setState({ structures: p.structures, spans: p.spans, design, crs: CRS });
  return p;
};
const quick = (p) => m.projectChecks(p, m.lineIndex(p), new Map());

const rec = (key, status, more = {}) => ({ key, type: 'ground', status, what: `${key} what`, detail: 'd', steps: ['s'], ...more });
const fail = rec('ground-a', 'fail', { actual: '8.00 m', allowed: '9.00 m', spare: -1, governs: 'Hot', source: 'Own value', sel: { kind: 'span', id: 'a' } });
const warn = (id) => rec(`ground-${id}`, 'warn', { actual: '10.00 m', allowed: '9.00 m', spare: 1, reason: 'The ground is not surveyed.', sel: { kind: 'span', id } });
const Q = { by: ' Reviewer A ', reason: ' Fenced off ' };
const DAY = '2026-01-02';
const again = (d) => m.readDesign(JSON.parse(JSON.stringify(d)));

// ------------------------------------------------------------------ accepting

test('a Fail is accepted with name, reason and day, and stays a Fail', () => {
  const d = m.acceptFindings(D(), [fail], Q, DAY);
  assert.deepEqual(d.accepted, { 'ground-a': { by: 'Reviewer A', reason: 'Fenced off', date: DAY, of: m.findingCode(fail) } });
  assert.equal(m.acceptance(fail, d.accepted).now.by, 'Reviewer A');
  assert.equal(m.openStatus(fail, d.accepted), 'accepted');
  assert.equal(fail.status, 'fail');
  assert.deepEqual(again(d).accepted, d.accepted);
  assert.equal(m.lastName(d), 'Reviewer A');
  assert.equal(m.dayOf(new Date(2026, 0, 2, 23, 59)), DAY);
});

test('name and reason are both needed, and what was not evaluated is refused', () => {
  assert.deepEqual(Object.keys(m.acceptErrors({ by: ' ', reason: '' })), ['by', 'reason']);
  assert.equal(m.acceptFindings(D(), [fail], { by: 'A', reason: ' ' }, DAY), null);
  for (const s of ['none', 'pass']) {
    const r = rec('x', s);
    assert.equal(m.acceptFindings(D(), [r], Q, DAY), null, s);
    // not even with an entry that says so
    assert.deepEqual(m.acceptance(r, { x: { by: 'A', reason: 'r', date: DAY, of: m.findingCode(r) } }), {});
  }
});

test('when the finding changes it is open again, with what was said before', () => {
  const { accepted } = m.acceptFindings(D(), [fail], Q, DAY);
  for (const more of [{ actual: '7.00 m' }, { allowed: '9.50 m' }, { source: 'Another' }, { status: 'warn' }]) {
    const { now, old } = m.acceptance({ ...fail, ...more }, accepted);
    assert.ok(!now && old.reason === 'Fenced off', JSON.stringify(more));
    assert.notEqual(m.openStatus({ ...fail, ...more }, accepted), 'accepted');
  }
  // a second limit that is passed later, while the first number stays the same
  const lim = rec('limits-T', 'fail', { type: 'limits', actual: '450.0 m', allowed: '400 m', detail: 'Wind span 450 m, limit 400 m.' });
  const q = m.acceptFindings(D(), [lim], Q, DAY).accepted;
  assert.ok(m.acceptance(lim, q).now);
  assert.ok(m.acceptance({ ...lim, detail: `${lim.detail} OPGW hot weight span 700 m, limit 600 m.` }, q).old);
  // a warning without numbers is told by its detail
  const wire = rec('basis-wire-v230', 'warn', { type: 'basis', detail: 'Nobody has compared Wire A with the data sheet.' });
  const w = m.acceptFindings(D(), [wire], Q, DAY).accepted;
  assert.ok(m.acceptance({ ...wire, detail: 'Nobody has compared Wire B with the data sheet.' }, w).old);
});

test('counts leave out what is accepted and give it a count of its own', () => {
  const l = [fail, warn('b'), warn('c'), rec('n', 'none'), rec('p', 'pass')];
  assert.deepEqual(m.countOpen(l, undefined), { fail: 1, warn: 2, none: 1, pass: 1, accepted: 0 });
  const { accepted } = m.acceptFindings(D(), [fail, l[1]], Q, DAY);
  assert.deepEqual(m.countOpen(l, accepted), { fail: 0, warn: 1, none: 1, pass: 1, accepted: 2 });
});

test('several with the same result are accepted together, each under its own key', () => {
  const l = [warn('b'), warn('c'), warn('d'), rec('n', 'none')];
  const d = m.acceptFindings(D(), l, Q, DAY);
  assert.deepEqual(Object.keys(d.accepted), ['ground-b', 'ground-c', 'ground-d']);
  let [g] = m.groupOpen(l, d.accepted);
  assert.equal(g.accepted, 3);
  assert.deepEqual(g.rows.map((r) => r.records.length), [1, 3]);
  // one of them again for another reason: a row of its own
  const e = m.acceptFindings(d, [l[0]], { by: 'B', reason: 'Other' }, DAY);
  [g] = m.groupOpen(l, e.accepted);
  assert.deepEqual(g.rows.map((r) => r.records.length).sort(), [1, 1, 2]);
  assert.equal(m.lastName(e), 'B');
});

test('take back, and entries whose finding is gone', () => {
  const d = m.acceptFindings(D(), [fail, warn('b')], Q, DAY);
  const one = m.takeBack(d, ['ground-a']);
  assert.deepEqual(Object.keys(one.accepted), ['ground-b']);
  assert.ok(!('accepted' in m.takeBack(one, ['ground-b'])));
  assert.deepEqual(m.lostAcceptances(d.accepted, [fail]), ['ground-b']);
  assert.deepEqual(m.lostAcceptances(undefined, [fail]), []);
  assert.ok(d.accepted['ground-a'], 'the design before is not changed');
});

test('the checks do not run again for an acceptance, but do for any other value', () => {
  const d = D();
  const base = m.checkedDesign(d);
  const e = m.acceptFindings(d, [fail], Q, DAY);
  assert.equal(m.checkedDesign(e), base);
  assert.equal(m.checkedDesign(m.takeBack(e, ['ground-a'])), base);
  const f = { ...e, objectGap: 3 };
  assert.equal(m.checkedDesign(f), f);
  const { objectGap: _o, ...g } = f;
  assert.equal(m.checkedDesign(g), g);
});

test('accepting is one step to undo, and leaves the structures as they are', async () => {
  const { design, structures } = five();
  await new Promise((r) => setTimeout(r, 300)); // changes right after each other are one step
  m.useStore.setState({ design: m.acceptFindings(design, [fail, warn('b')], Q, DAY) });
  assert.equal(m.useStore.getState().structures, structures);
  assert.ok(m.undo());
  assert.equal(m.useStore.getState().design.accepted, undefined);
  assert.ok(m.redo());
  assert.equal(Object.keys(m.useStore.getState().design.accepted).length, 2);
});

test('keys stay the same after saving and opening', () => {
  const sts = [st('A', 1, 0), st('B', 2, 300), st('C', 3, 600), st('X', 4, 450, -100), st('Y', 5, 450, 100)];
  const p = project(sts, [sp('ab', 'A', 'B'), sp('bc', 'B', 'C'), sp('xy', 'X', 'Y')]);
  const keys = quick(p).map((r) => r.key).sort();
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.some((k) => k.startsWith('cross-')));
  assert.deepEqual(quick(project(...JSON.parse(JSON.stringify([sts, Object.values(p.spans), p.design])))).map((r) => r.key).sort(), keys);
});

// ------------------------------------------------------------------ colours

const five = () => project([st('A', 1, 0), st('B', 2, 300), st('C', 3, 600)], [sp('a', 'A', 'B'), sp('b', 'B', 'C')]);
const colours = (by, p, checks, accepted, hidden) => {
  const r = m.resultColours(by, { ...p, checks, accepted }, hidden);
  return { ...r, span: (id) => r.classes[r.spans.get(id)]?.name, st: (id) => r.classes[r.structures.get(id)]?.name };
};

test('the worst open result counts; accepted is shown as accepted, and nothing is no pass', () => {
  const p = five();
  const pass = rec('p', 'pass', { sel: { kind: 'span', id: 'a' } });
  const open = rec('n', 'none', { sel: { kind: 'span', id: 'a' } });
  assert.equal(colours('status', p, [pass, open, warn('a'), fail]).span('a'), 'Fail');
  assert.equal(colours('status', p, [pass, open]).span('a'), 'Not evaluated');
  assert.equal(colours('status', p, [pass]).span('a'), 'Pass');
  assert.equal(colours('status', p, [pass]).span('b'), 'No check result');
  const { accepted } = m.acceptFindings(D(), [fail], Q, DAY);
  assert.equal(colours('status', p, [pass, fail], accepted).span('a'), 'Accepted');
  assert.equal(colours('status', p, [pass, fail, open], accepted).span('a'), 'Not evaluated');
  assert.equal(colours('status', p, [{ ...fail, actual: '7 m' }], accepted).span('a'), 'Fail');
  // both lines of a crossing
  const cross = rec('cross-a×b', 'fail', { type: 'crossing', sel: { kind: 'span', id: 'a' }, other: 'b' });
  assert.equal(colours('status', p, [cross]).span('b'), 'Fail');
});

test('counts add up, hidden objects are left out, and every class but the good one has a letter', () => {
  const p = five();
  const r = colours('status', p, [fail], undefined, (k, id) => k === 's' && id === 'B');
  assert.equal(r.classes.reduce((n, c) => n + c.structures, 0), 2);
  assert.equal(r.classes.reduce((n, c) => n + c.spans, 0), 2);
  for (const by of ['status', 'share']) assert.deepEqual(colours(by, p, []).classes.filter((c) => !c.mark).length, 1);
});

test('share used, both ways round', () => {
  const near = (r, v) => assert.ok(Math.abs(m.shareUsed(r) - v) < 1e-6, `${m.shareUsed(r)} is not ${v}`);
  const r = (type, status, allowed, spare, more = {}) => rec('k', status, { type, allowed, spare, actual: 'x', ...more });
  // a smallest value: 9 m to keep, 12 m there
  near(r('ground', 'pass', '9.00 m', 3), 0.75);
  near(r('ground', 'fail', '9.00 m', -3), 1.5);
  near(r('crossing', 'warn', '2.00 m', -1), 2);
  near(r('row', 'fail', '15 m', -5), 1.5);
  assert.equal(m.shareUsed(r('ground', 'fail', '9.00 m', -10)), Infinity);
  // a largest value: 30° allowed, 24° there
  near(r('angle', 'pass', '30°', 6), 0.8);
  near(r('angle', 'fail', '30°', -6), 1.2);
  near(r('angle', 'fail', '10° or more', -5), 2);
  // uplift: 100 m allowed; 40 m of it, and none
  near(r('uplift', 'pass', '100 m uplift', 60), 0.4);
  near(r('uplift', 'pass', '100 m uplift', 350), 0);
  // the nearest in metres is not always the one that uses most
  near(r('limits', 'pass', '400 m', 100, { used: 0.89 }), 0.89);
  // no meaning, not known, and never against what the check says
  assert.equal(m.shareUsed(r('uplift', 'pass', 'No uplift', 350)), undefined);
  assert.equal(m.shareUsed(r('agree', 'warn', 'SC-C', 1)), undefined);
  assert.equal(m.shareUsed(r('angle', 'pass', '0°', 0)), undefined);
  assert.equal(m.shareUsed(r('ground', 'none', '9.00 m', undefined)), null);
  near(r('angle', 'pass', '30°', -0.04), 1);
  assert.ok(m.shareUsed(rec('k', 'fail', { type: 'objects', spare: -0.5 })) > 1);
});

test('the bands: a limit that is not known keeps an object out of the lowest one', () => {
  const p = five();
  const r = (spare, status = 'pass') => rec(`g${spare}`, status, { allowed: '9.00 m', spare, sel: { kind: 'span', id: 'a' } });
  const open = rec('n', 'none', { type: 'crossing', sel: { kind: 'span', id: 'a' } });
  assert.equal(colours('share', p, [r(9)]).span('a'), 'Up to 80 %');
  assert.equal(colours('share', p, [r(2.25)]).span('a'), 'Up to 80 %');
  assert.equal(colours('share', p, [r(9), r(1)]).span('a'), '80 to 100 %');
  assert.equal(colours('share', p, [r(0)]).span('a'), '80 to 100 %');
  assert.equal(colours('share', p, [r(9), open]).span('a'), 'Not known');
  assert.equal(colours('share', p, [r(1), open]).span('a'), '80 to 100 %');
  assert.equal(colours('share', p, [r(-1, 'fail'), open]).span('a'), 'Over 100 %');
  assert.equal(colours('share', p, []).span('a'), 'Not known');
});

test('the share of real records agrees with their steps', () => {
  const towers = [{ code: 'T', wind: 400, weight: 5000, weightGw: 5000, angleMin: 0, angleMax: 30, uplift: 100, upliftGw: 100 }];
  const p = project([st('A', 1, 0, 0, { typeCode: 'T' }), st('B', 2, 300, 0, { typeCode: 'T' }), st('C', 3, 600, 0, { typeCode: 'T' })], [sp('a', 'A', 'B'), sp('b', 'B', 'C')], D({ towers }));
  const lim = quick(p).find((r) => r.key === 'limits-B');
  assert.equal(lim.status, 'pass', lim.detail);
  assert.ok(Math.abs(m.shareUsed(lim) - 0.75) < 0.01, String(m.shareUsed(lim)));
});

test('sections run from strain structure to strain structure', () => {
  const end = { defId: 'dc-deadend' };
  const p = project(['A', 'B', 'C', 'D', 'E'].map((id, i) => st(id, i + 1, i * 300, 0, 'ACE'.includes(id) ? end : {})), [sp('1', 'A', 'B'), sp('2', 'B', 'C'), sp('3', 'C', 'D'), sp('4', 'D', 'E')]);
  const r = colours('section', p, []);
  assert.equal(r.span('1'), r.span('2'));
  assert.equal(r.span('3'), r.span('4'));
  assert.notEqual(r.span('2'), r.span('3'));
  assert.equal(r.st('B'), r.span('1'));
  assert.match(r.st('C'), /Between two sections/);
  assert.notEqual(r.classes[r.spans.get('2')].color, r.classes[r.spans.get('3')].color);
});

test('tower types by code', () => {
  const p = project([st('A', 1, 0, 0, { typeCode: 'T2' }), st('B', 2, 300, 0, { typeCode: 'T10' }), st('C', 3, 600)], [sp('a', 'A', 'B')]);
  const r = colours('type', p, []);
  assert.deepEqual(r.classes.map((c) => [c.name, c.mark, c.structures]), [['T2', 'A', 1], ['T10', 'B', 1], ['No type code', '?', 1]]);
  assert.equal(r.spans.size, 0);
});

test('2,000 structures are sorted quickly', () => {
  const sts = Array.from({ length: 2000 }, (_, i) => st(`s${i}`, i + 1, i * 200, 0, i % 10 ? {} : { defId: 'dc-deadend' }));
  const sps = sts.slice(1).map((s, i) => sp(`c${i}`, sts[i].id, s.id));
  const p = project(sts, sps);
  const checks = sps.flatMap((s) => Array.from({ length: 5 }, (_, k) => ({ ...warn(s.id), key: `k${k}-${s.id}` })));
  const { accepted } = m.acceptFindings(D(), checks.slice(0, 4000), Q, DAY);
  for (const by of ['status', 'share', 'section', 'type']) {
    const t = performance.now();
    colours(by, p, checks, accepted);
    assert.ok(performance.now() - t < 1000, `${by}: ${performance.now() - t} ms`);
  }
});

// ------------------------------------------------------------------ steps

const steps = (p, more = {}) => {
  const list = m.designSteps({ ...p, sheet: m.EMPTY_SHEET(), coverage: { pct: 0, length: 1 }, criteria: m.criteriaInUse(p.design, [...new Set(Object.values(p.spans).map((s) => s.voltage))]), checks: { fail: 0, warn: 0, none: 0, pass: 0, accepted: 0 }, ...more });
  for (const s of list) assert.ok(s.text && !/undefined|NaN|—/.test(s.text), s.id);
  return byId(list);
};

test('steps of an empty project: all open, none done', () => {
  const s = steps(project([], [], m.EMPTY_DESIGN()));
  assert.deepEqual(Object.keys(s), ['record', 'criteria', 'survey', 'route', 'wires', 'towers', 'checks', 'sheets', 'issue']);
  assert.ok(Object.values(s).every((q) => q.state === 'open'), JSON.stringify(s));
  assert.match(s.record.text, /^0 of 9 entered/);
});

test('steps of a project that is half way say what is open', () => {
  let d = D({ record: { line: 'Line A' }, towers: [{ code: 'T', wind: 400 }] });
  d = m.confirmCriterion(d, 'clearance', true, 'A');
  const p = project([st('A', 1, 0, 0, { typeCode: 'T' }), st('B', 2, 300), st('C', 3, 900, 0, { elev: 0 })], [sp('a', 'A', 'B')], d);
  const s = steps(p, { coverage: { pct: 40, length: 300 }, checks: { fail: 2, warn: 0, none: 5, pass: 3, accepted: 1 } });
  assert.deepEqual(Object.values(s).slice(0, 7).map((q) => q.state), Array(7).fill('started'));
  assert.equal(s.criteria.text, '1 of 8 criteria confirmed');
  assert.equal(s.survey.text, 'Ground 40 % surveyed, 1 structure has no ground elevation');
  assert.equal(s.route.text, '3 structures and 1 span, 1 structure without a span');
  assert.match(s.wires.text, /^No conductor chosen for 230 kV/);
  assert.match(s.towers.text, /^1 of 3 structures has a type from the table\. 1 of 1 tower type without/);
  assert.equal(s.checks.text, '2 Fail, 5 Not evaluated, 1 Accepted');
  // not worked out yet is not known, never done
  const w = steps(p, { coverage: null, checks: null });
  assert.deepEqual([w.survey.state, w.checks.state], ['unknown', 'unknown']);
});

test('steps of a complete project are done, apart from what is not followed', () => {
  const wire = { area: 400, dia: 28, weight: 1.6, modulus: 7000, expansion: 2e-5, strength: 12000, checkedBy: 'A' };
  let d = D({
    record: { line: 'L', stage: 'S', levels: 'V', surveyDate: DAY, surveyBy: 'B' }, towers: [{ code: 'T', wind: 400, weight: 800, weightGw: 800, angleMax: 30 }],
    library: [{ ...wire, id: 'w', name: 'Wire A', kind: 'cond' }, { ...wire, id: 'g', name: 'OPGW A', kind: 'gw' }], wireOf: { v230: { cond: 'w', gw: 'g' } },
  });
  const ids = m.criteriaInUse(d, ['v230']);
  for (const id of ids) d = m.confirmCriterion(d, id, true, 'A');
  const p = project([st('A', 1, 0, 0, { typeCode: 'T' }), st('B', 2, 300, 0, { typeCode: 'T1' })], [sp('a', 'A', 'B')], d);
  const sheet = { ...m.EMPTY_SHEET(), client: 'C', projectTitle: 'P', location: 'L', drawingNo: '1' };
  const full = { sheet, coverage: { pct: 100, length: 300 }, checks: { fail: 0, warn: 0, none: 0, pass: 9, accepted: 1 } };
  const s = steps(p, full);
  assert.deepEqual(Object.values(s).map((q) => q.state), [...Array(7).fill('done'), 'open', 'open'], JSON.stringify(s));
  assert.doesNotMatch(JSON.stringify(s), /correct|finished|complete/i);
  assert.equal(steps(p, { ...full, sheets: { state: 'started', text: '1 sheet set' } }).sheets.text, '1 sheet set');
  // the limit of the OPGW is needed where one is drawn
  const less = steps(project(Object.values(p.structures), Object.values(p.spans), { ...d, towers: [{ code: 'T', wind: 400, weight: 800, angleMax: 30 }] }), full).towers;
  assert.equal(less.state, 'started');
  assert.match(less.text, /OPGW/);
  // a wire without its check, and a hot value less
  assert.equal(steps(project(Object.values(p.structures), [sp('a', 'A', 'B', { C: 1500, hotC: 1600 })], d), full).wires.state, 'started');
});

test('an accepted "only assumed" or "not checked" opens again when the values behind it change', () => {
  const wire = { id: 'w', name: 'Wire A', kind: 'cond', area: 400, dia: 28, weight: 1.6, modulus: 7000, expansion: 2e-5, strength: 12000 };
  const make = (more, own = {}) => project([st('A', 1, 0, 0), st('B', 2, 300, 0)], [sp('a', 'A', 'B', own)], { ...D({ library: [wire], wireOf: { v230: { cond: 'w' } } }), ...more });
  const base = make({});
  const all = quick(base).filter((r) => r.type === 'basis' && r.status === 'warn');
  const ok = Object.fromEntries(all.map((r) => [r.key, { by: 'A', reason: 'r', date: DAY, of: m.findingCode(r) }]));
  const now = (p, key) => m.openStatus(quick(p).find((r) => r.key === key), ok);
  for (const k of ['basis-clearance', 'basis-wires:v230', 'basis-wire-v230']) assert.equal(now(base, k), 'accepted', k);
  const w = base.design.wires.v230;
  assert.equal(now(make({ wires: { v230: { ...w, clearance: 3 } } }), 'basis-clearance'), 'warn');
  assert.equal(now(make({ wires: { v230: { ...w, hotC: 4000 } } }), 'basis-wires:v230'), 'warn');
  assert.equal(now(make({}, { hotC: 1300 }), 'basis-wires:v230'), 'warn');
  assert.equal(now(make({ library: [{ ...wire, weight: 0.2 }] }), 'basis-wire-v230'), 'warn');
});

test('a limit that is not among the first ones named still opens the finding again', () => {
  const r = { key: 'limits-B', type: 'limits', status: 'fail', what: 'w', detail: 'a. b. c. d. And 1 more.', actual: '300 m', allowed: '100 m', steps: [] };
  assert.notEqual(m.findingCode({ ...r, basis: 'a|b|c|d|OPGW 10 m over' }), m.findingCode({ ...r, basis: 'a|b|c|d|OPGW 150 m over' }));
  const towers = (weightGw) => [{ code: 'T', wind: 100, weight: 100, weightGw, angleMin: 0, angleMax: 30, uplift: 100, upliftGw: 100 }];
  const code = (g) => m.findingCode(quick(project([st('A', 1, 0, 0, { typeCode: 'T' }), st('B', 2, 300, 0, { typeCode: 'T' }), st('C', 3, 600, 0, { typeCode: 'T' })], [sp('a', 'A', 'B'), sp('b', 'B', 'C')], D({ towers: towers(g) }))).find((q) => q.key === 'limits-B'));
  assert.notEqual(code(290), code(150));
});
