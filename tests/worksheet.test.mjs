import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';

// The line quantities against a worksheet that was checked by hand. The worksheet belongs to a real
// project, so its values are never kept here: they are read from a file outside the repository, and
// without that file the test is skipped. Only sizes of differences are printed, no coordinates.
//   TLB_WORKSHEET = path of the file; the usual place is ../private/worksheet.json

const FILE = process.env.TLB_WORKSHEET ?? '../private/worksheet.json';
const skip = existsSync(FILE) ? false : 'the private worksheet is not on this computer';

const mod = { exports: {} };
new Function('module', 'exports', buildSync({
  stdin: { contents: `
    export * from './src/core/takeoff';
    export { towerTypeOf, loadSpans } from './src/network/loadSpans';
    export { setActiveCrs, unprojectEN } from './src/core/crs';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false,
}).outputFiles[0].text)(mod, mod.exports);
const m = mod.exports;

const sheet = skip ? null : JSON.parse(readFileSync(FILE, 'utf8'));
const run = () => {
  const { rules, towers } = m.DOUBLE_CIRCUIT_230();
  const points = sheet.rows.map((r) => ({
    id: String(r.row), e: r.e, n: r.n, code: towers.some((t) => t.code === r.type) ? r.type : undefined, ownsSpan: true,
    // the two columns the app works out by itself are left out, so they are really compared
    typed: Object.fromEntries(Object.entries(r.qty).filter(([k, v]) => v != null && k !== 'jumperSpacer' && k !== 'spacerDamper')),
  }));
  return m.takeoff(points, rules, towers, m.towerTypeOf, { used: Number(sheet.cells.E74) });
};
const worst = (pairs) => pairs.filter(([a, b]) => a != null && b != null).reduce((w, [a, b]) => Math.max(w, Math.abs(a - b)), 0);

test('stations, spans, wind spans and line angles', { skip }, () => {
  const t = run();
  assert.equal(t.rows.length, sheet.rows.length);
  assert.ok(worst(t.rows.map((r, i) => [r.span, sheet.rows[i].span])) < 1e-5, 'spans');
  assert.ok(worst(t.rows.map((r, i) => [r.wind, sheet.rows[i].wind])) < 1e-5, 'wind spans');
  // the worksheet uses a rounded value of pi
  assert.ok(worst(t.rows.map((r, i) => [r.angle, sheet.rows[i].angle])) < 0.001, 'angles');
  let km = 0;
  assert.ok(worst(t.rows.map((r, i) => { const w = sheet.rows[i]; if (w.km != null) km = w.km; return [r.station - km * 1000, w.station]; })) < 1e-5, 'stations');
  assert.ok(Math.abs(t.length - Number(sheet.cells.E72)) < 1e-4, 'length');
});

test('tower types: only the three known typed ones differ from the rule', { skip }, () => {
  const t = run();
  const differ = t.rows.filter((r) => r.typeNote === 'differs').map((r) => Number(r.id));
  assert.deepEqual(differ, [10, 22, 68]);
  assert.equal(t.towers, Number(sheet.cells.L86));
  t.types.forEach((q, i) => { const n = sheet.cells[`L${80 + i}`]; if (sheet.cells[`K${80 + i}`] === q.code && n != null) assert.equal(q.count, Number(n), q.code); });
});

test('counted hardware at every structure, and all totals', { skip }, () => {
  const t = run();
  t.rows.forEach((r, i) => {
    for (const k of ['jumperSpacer', 'spacerDamper']) { const w = sheet.rows[i].qty[k]; if (w != null) assert.equal(r.qty[k], w, `row ${r.id} ${k}`); }
  });
  const col = { suspension: 'N', tension: 'O', jumperString: 'P', jumperSpacer: 'Q', spacerDamper: 'R', gwSuspension: 'S', gwTension: 'T', jointBox: 'U', gwDamper: 'V', g1: 'W', g2: 'X', danger: 'Y', groundPatrol: 'Z' };
  for (const [k, c] of Object.entries(col)) assert.equal(t.totals[k], Number(sheet.cells[`${c}74`]), k);
});

test('insulators, conductor and OPGW lengths', { skip }, () => {
  const t = run();
  assert.equal(t.insulators.suspension.total, Number(sheet.cells.N75));
  assert.equal(t.insulators.tension.total, Number(sheet.cells.O75));
  assert.equal(t.insulators.jumper.total, Number(sheet.cells.P75));
  assert.ok(Math.abs(t.conductor.length - Number(sheet.cells.E75)) < 1e-6);
  assert.ok(Math.abs(t.conductor.total - Number(sheet.cells.E76)) < 1e-6);
  assert.ok(Math.abs(t.opgw.length - Number(sheet.cells.E80)) < 1e-6);
});

test('the same line placed on the map gives the same spans and angles', { skip }, () => {
  m.setActiveCrs('prs92-3');
  const structures = {};
  const spans = {};
  const ids = sheet.rows.map((r) => {
    const id = `s${r.row}`;
    structures[id] = { id, defId: 'dc-suspension', rotation: 0, voltage: 'v230', elev: 1, ...m.unprojectEN('prs92-3', r.e, r.n) };
    return id;
  });
  ids.slice(1).forEach((b, i) => { spans[b] = { id: b, a: ids[i], b, slotsA: [], slotsB: [], voltage: 'v230' }; });
  const loads = m.loadSpans(ids, structures, spans);
  assert.ok(worst(loads.map((l, i) => [l.ahead, sheet.rows[i].span])) < 1e-4, 'spans');
  assert.ok(worst(loads.map((l, i) => [l.angle == null ? null : Math.abs(l.angle), sheet.rows[i].angle])) < 0.001, 'angles');
});
