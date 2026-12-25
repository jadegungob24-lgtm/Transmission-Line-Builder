import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// The wire library: reading, export and import, and what other windows take from it.
// All names and wire values here are invented.

const none = () => null;
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: none, setItem: none, removeItem: none };
globalThis.addEventListener ??= none;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: none });
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, addEventListener: none, createElement: () => ({ style: {}, setAttribute: none, appendChild: none, getContext: none }) };
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/core/wires';
    export * from './src/core/criteria';
    export { EMPTY_DESIGN, readDesign } from './src/core/lineDesign';
    export { sagTable } from './src/core/sagTension';
    export { useStore } from './src/core/store';
    export { spanFacts } from './src/network/labelFacts';
    export { conductorRows } from './src/ui/sheets/tables';
    export { COL_BY_ID } from './src/ui/schedule/columns';
    export * from './src/ui/sagDraft';
    export * from './src/ui/wireDraft';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const data = { area: 410.5, dia: 27.9, weight: 1.523, modulus: 7100, expansion: 1.93e-5, strength: 11900 };
const thin = { area: 88.2, dia: 13.1, weight: 0.471, modulus: 12800, expansion: 1.42e-5, strength: 8300 };
const wire = (id, name, more = {}) => ({ id, name, kind: 'cond', ...data, ...more });
const library = [wire('a', 'Sample A', { source: 'Sheet 7', rev: '2', checkedBy: 'Checker' }), wire('g', 'Sample G', { kind: 'gw', ...thin })];
const sagOf = (cond, gw) => ({ cond: { ...cond, refBy: 'kg', ref: 2400 }, ...(gw && { gw: { ...gw, refBy: 'pct', ref: 18 } }), span: 310, refT: 25, hotT: 75, everydayT: 25, coldT: 5, wind: 40, windT: 20, creep: 3 });
const chosen = { ...m.EMPTY_DESIGN(), library, wireOf: { v230: { cond: 'a', gw: 'g', bundle: 3 } } };
const names = (list) => list.map((w) => w.name);
const strip = (list) => list.map(({ id: _id, ...w }) => w);

test('the same wire: rounding the last digit does not count, other data does', () => {
  assert.ok(m.sameWire(data, { ...data }));
  assert.ok(m.sameWire(data, { ...data, weight: 1.52, name: 'Other name' }));
  assert.ok(!m.sameWire(data, { ...data, weight: 1.53 }));
  assert.ok(!m.sameWire(data, { ...data, dia: 28 + 0.1 }));
  assert.ok(!m.sameWire({ ...data, weight: 1 }, { ...data, weight: 1.4 }));
  assert.ok(!m.sameWire({ ...data, expansion: 1.9e-5 }, { ...data, expansion: 2.3e-5 }));
  assert.ok(!m.sameWire({ ...data, strength: undefined }, data), 'incomplete data is no match');
  assert.deepEqual(m.differentNumbers({ area: 1, dia: 27.9 }, data), ['area']);
});

test('the library is read back from a saved project, and the wire of a voltage has to be of its kind', () => {
  assert.deepEqual(m.readDesign(JSON.parse(JSON.stringify(chosen))), { ...chosen, wires: chosen.wires });
  assert.equal(m.readLibrary([wire('x', 'Too heavy', { weight: 99 })]), undefined);
  assert.equal(m.readDesign({ library, wireOf: { v230: { cond: 'g' } } }).wireOf, undefined);
});

test('export and import bring back the same wires', () => {
  const got = m.readWireFile(m.wireFile(library));
  assert.deepEqual(got, { wires: strip(library), left: 0 });
  const into = m.addWires([], got.wires);
  assert.deepEqual(strip(into.wires), strip(library));
  assert.equal(new Set(into.wires.map((w) => w.id)).size, 2);
  const again = m.addWires(library, got.wires);
  assert.deepEqual([again.wires, again.same], [[], 2]);
});
test('other files are refused, and wires that cannot be read are counted', () => {
  for (const s of ['', 'null', '[]', '{"wires":[]}', '{"type":"tlb-wire-list","version":2,"wires":[]}', '{"type":"tlb-wire-list","version":1,"wires":[null]}']) assert.ok(m.readWireFile(s).error, s);
  const file = JSON.parse(m.wireFile(library));
  file.wires.push({ ...file.wires[0], area: 'x' }, { ...file.wires[0], name: 'No kind', kind: undefined }, null);
  const got = m.readWireFile(JSON.stringify(file));
  assert.deepEqual([names(got.wires), got.left], [['Sample A', 'Sample G'], 3]);
});
test('a name that is taken by other data: both are kept', () => {
  const other = { ...strip([wire('', ' sample a')])[0], strength: 12500 };
  const got = m.addWires(library, [other, { ...other, strength: 12600 }, { ...other, ...thin, kind: 'gw' }]);
  assert.deepEqual(names(got.wires), ['sample a (2)', 'sample a (3)', 'sample a']);
  assert.deepEqual(got.renamed[0], { from: 'sample a', to: 'sample a (2)' });
  assert.equal(got.wires[0].strength, 12500);
  const long = 'n'.repeat(40);
  const cut = m.addWires([wire('l', long)], [{ ...other, name: long }]).wires[0].name;
  assert.ok(cut.length === 40 && cut.endsWith(' (2)'));
});
test('no more wires than a project keeps', () => {
  const many = Array.from({ length: 65 }, (_, i) => strip([wire('', `W${i}`)])[0]);
  const got = m.addWires([], many);
  assert.deepEqual([got.wires.length, got.full], [60, 5]);
});
test('the wires of the sag calculation are taken over once', () => {
  const sag = { v230: sagOf({ ...data, name: 'Sample A' }, thin), v138: sagOf({ ...data, name: 'Sample A' }) };
  const from = m.sagWires({ sag });
  assert.ok(from.every((w) => !('ref' in w) && !('refBy' in w)));
  const got = m.addWires([], from, m.sameWire);
  assert.deepEqual(got.wires.map((w) => [w.name, w.kind]), [['Sample A', 'cond'], ['', 'gw']]);
  assert.equal(m.addWires(got.wires, from, m.sameWire).wires.length, 0);
  const { library: rows, errors } = m.readRows(got.wires.map((w) => m.wireRow(w)));
  assert.equal(rows.length, 2);
  assert.deepEqual(errors, { [got.wires[1].id]: { name: 'Enter a name' } });
});

test('the table reads back what it shows, with both ways of writing the expansion', () => {
  assert.deepEqual(m.readRows(library.map((w) => m.wireRow(w))), { library, errors: {} });
  const r = m.editRow(m.wireRow(library[1]), 'expansion', '14.2');
  assert.equal(m.readRows([r]).library[0].expansion, 1.42e-5);
});
test('mistakes in the table are pointed out', () => {
  const of = (...rows) => Object.values(m.readRows(rows).errors);
  assert.deepEqual(of(m.wireRow(library[0]), { ...m.wireRow(library[0]), id: 'b', name: 'SAMPLE A ' }).map((e) => Object.keys(e)), [['name'], ['name']]);
  assert.deepEqual(of(m.wireRow(library[0]), { ...m.wireRow(library[0]), id: 'b', kind: 'gw' }), []);
  assert.deepEqual(of({ ...m.wireRow(library[0]), dia: '0', expansion: '0.5' }).map((e) => Object.keys(e)), [['dia', 'expansion']]);
  const blank = m.wireRow();
  assert.deepEqual(m.readRows([blank]), { library: [], errors: {} });
  assert.equal(Object.keys(m.readRows([blank], new Set([blank.id])).errors[blank.id]).length, 7);
});
test('changing a number drops the checked mark at once, other fields do not', () => {
  const r = m.wireRow(library[0]);
  for (const k of m.WIRE_NUMBERS) {
    const next = m.editRow(r, k, `${r[k]}1`);
    assert.deepEqual([next.checkedBy, next.unchecked], ['', 'Checker'], k);
    assert.equal(m.editRow(r, k, '').checkedBy, '');
  }
  assert.equal(m.editRow(r, 'dia', '27.90').checkedBy, 'Checker', 'the same number');
  assert.equal(m.editRow(r, 'expansion', '19.3').checkedBy, 'Checker', 'the same number');
  assert.equal(m.editRow(r, 'source', 'Sheet 8').checkedBy, 'Checker');
  const again = m.editRow(m.editRow(r, 'dia', '28'), 'checkedBy', 'Second');
  assert.deepEqual([again.checkedBy, 'unchecked' in again], ['Second', false]);
});

test('a sag draft takes a wire and keeps the known tension', () => {
  const before = m.sagDraft(sagOf(thin));
  const cond = m.takeWire(before.cond, library[0]);
  assert.deepEqual([cond.name, cond.ref, cond.refBy], ['Sample A', '2400', 'kg']);
  assert.ok(m.sameWire(m.typedNumbers(cond), library[0]));
  const { design } = m.readSag({ ...before, cond });
  assert.deepEqual(m.sagTable(design, design.cond), m.sagTable(sagOf(data), sagOf(data).cond));
});
test('the weather cases fill what they have and leave the rest as typed', () => {
  const typed = m.sagDraft(sagOf(data)).cases;
  const cases = m.STARTING_CASES();
  const nothing = m.takeCases(typed, { cases });
  assert.deepEqual([nothing.cases, nothing.filled], [typed, 0]);
  assert.equal(m.takeCases(typed, {}).filled, 0);
  Object.assign(cases[0], { temp: 82 });
  Object.assign(cases[2], { temp: 0 });
  Object.assign(cases[3], { wind: 55 });
  const got = m.takeCases(typed, { cases });
  assert.deepEqual(got.cases, { ...typed, hotT: '82', coldT: '0', wind: '55' });
  assert.deepEqual(got.missing, ['everyday temperature', 'wind temperature']);
});

test('one conductor name in the schedule, the labels and the sheets', () => {
  const col = m.COL_BY_ID.conductor;
  const row = (design) => ({ def: { voltages: ['v230'] }, st: { voltage: 'v230' }, all: { design } });
  const plain = m.EMPTY_DESIGN();
  const usual = m.conductorName(plain, 'v230');
  const name = '3 × Sample A';
  assert.deepEqual([col.value(row(plain)), col.value(row(chosen))], [usual, name]);
  m.useStore.getState().setDesign(plain);
  assert.equal(m.spanFacts({ voltage: 'v230' }, 300).conductor, usual);
  m.useStore.getState().setDesign(chosen);
  assert.equal(m.spanFacts({ voltage: 'v230' }, 300).conductor, name);
  assert.equal(m.spanFacts({ voltage: 'v230' }, 300, plain).conductor, usual);

  const profile = { spans: [{ voltage: 'v230' }, { voltage: 'v230' }] };
  const sag = { v230: sagOf({ ...thin, name: 'Old wire' }, { ...thin, name: 'Old OPGW' }) };
  const rows = m.conductorRows(profile, { ...chosen, sag, wireOf: { v230: { cond: 'a', bundle: 3 } } });
  assert.deepEqual(rows.slice(0, 3), [['Conductor', 'Sample A'], ['Wires per phase', '3'], ['Area', '410.5 mm²']]);
  assert.deepEqual(rows.find(([k]) => k === 'OPGW'), ['OPGW', 'Old OPGW']);
  const before = m.conductorRows(profile, { ...plain, sag });
  assert.deepEqual([before.length, before[0], before[1]], [14, ['Conductor', 'Old wire'], ['Area', '88.2 mm²']]);
  assert.deepEqual(m.conductorRows(profile, plain), []);
  assert.equal(m.conductorRows({ spans: [{ voltage: 'v230' }, { voltage: 'v138' }] }, chosen)[0][0], 'Conductor, 230 kV');
});
