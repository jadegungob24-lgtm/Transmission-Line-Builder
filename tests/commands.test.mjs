import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';

const m = {};
new Function('module', buildSync({ entryPoints: ['./src/ui/findCommands.ts'], bundle: true, platform: 'node', format: 'cjs', write: false }).outputFiles[0].text)(m);
const { findCommands } = m.exports;
const read = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8');

const list = [
  { label: 'Clearance tables', where: 'Project tab', words: 'ngcp pec' },
  { label: 'Design criteria', where: 'Project tab', words: 'ground clearance' },
  { label: 'Clear map…', where: 'Project name menu', words: 'start over', careful: true },
  { label: 'Delete', where: 'Build tab', words: 'demolish remove' },
  { label: 'AutoCAD', where: 'Export tab', words: 'export dwg' },
  { label: 'Angle tower', where: 'Build tab' },
];
const names = (q, n) => findCommands(list, q, n).map((c) => c.label);

test('a tool is found by its name, other words for it, and its place', () => {
  assert.equal(names('delete')[0], 'Delete');
  assert.deepEqual(names('demol'), ['Delete']);
  assert.deepEqual(names('DWG'), ['AutoCAD']);
  assert.deepEqual(names('export'), ['AutoCAD']);
  assert.deepEqual(names('tables project'), ['Clearance tables']);
  assert.deepEqual(names('clear map'), ['Clear map…']);
});
test('names come before other words', () => {
  assert.deepEqual(names('clearance'), ['Clearance tables', 'Design criteria']);
  assert.equal(names('clear', 1).length, 1);
});
test('what takes things away does not come first by chance', () => {
  assert.notEqual(names('clear')[0], 'Clear map…');
  assert.equal(names('clear map')[0], 'Clear map…');
});
test('names of places do not bring up tools', () => {
  for (const q of ['', ' ', 'a', 'Angeles', 'Laguna de Bay', '14.58, 121.03', '???']) assert.deepEqual(names(q), []);
});

/** Text that is in the list of tools, in any way it is written there. */
const commands = read('commands.ts');
const known = (label) => commands.includes(`'${label}'`) || commands.includes(`'${label} `);
test('every tool of the tabs is in the search', () => {
  const ribbon = read('Ribbon.tsx');
  const labels = [...ribbon.matchAll(/<(?:Tool|Check)\b[^\n]*?\blabel=(?:"([^"]+)"|\{busy === '\w+' \? 'Exporting…' : '([^']+)'\})/g)].map((q) => q[1] ?? q[2]);
  assert.ok(labels.length >= 28, `only ${labels.length} tools found`);
  assert.deepEqual(labels.filter((l) => !known(l)), []);
  const map = [...read('NavWidget.tsx').matchAll(/aria-label="([^"]+)"/g)].map((q) => q[1]);
  assert.deepEqual(map, ['Ground view', 'Ruler', 'Draw shapes']);
  assert.deepEqual(['Ground view', 'Ruler', 'Shapes'].filter((l) => !known(l)), []);
});
test('places named in the search are places of the app', () => {
  const tabs = [...read('Ribbon.tsx').matchAll(/\{ id: '\w+', label: '(\w+)' \}/g)].map((q) => q[1]);
  assert.deepEqual(tabs, ['Project', 'Build', 'Design', 'View']);
  const named = [...commands.matchAll(/'(\w[\w ]*) tab\b/g)].map((q) => q[1]);
  assert.ok(named.length > 30);
  assert.deepEqual([...new Set(named)].filter((t) => !tabs.includes(t)), []);
});
test('what left a toolbar still has a place', () => {
  assert.match(read('Projects.tsx'), /Clear map…/);
  assert.match(read('Profile.tsx'), /Close this line/);
  assert.match(read('PlacingBar.tsx'), /Connect to the last tower[\s\S]*Turn crossarms to the line/);
  for (const l of ['Clouds', 'Rain', 'Terrain height', 'Help']) assert.ok(read('Panels.tsx').includes(l), l);
  assert.match(read('Criteria.tsx') + read('criteriaDraft.ts'), /rowGap/);
  for (const l of ['Circuit-kilometres', 'Route length', 'Open findings']) assert.ok(read('Panels.tsx').includes(l), l);
});
test('a value of the whole project is typed in one window', () => {
  const line = read('LineSettings.tsx');
  assert.doesNotMatch(line, /weightAt|TowerTypes[^']|circuits/);
  assert.doesNotMatch(read('QuantityRules.tsx'), /rows\[i\]\.over/);
  for (const k of ['projectTitle', 'projectId', 'location', 'drawingTitle', 'drawingNo', 'client', 'clientAddress']) {
    assert.ok(!read('sheets/SheetDetails.tsx').includes(`field('${k}'`), k);
    assert.ok(read('ProjectRecord.tsx').includes(`sheet('${k}'`), k);
  }
});
test('the ready column set has all details of the structure list', () => {
  const columns = read('schedule/columns.ts');
  const set = columns.slice(columns.indexOf("id: 'list'"));
  for (const id of ['body', 'leg0', 'leg1', 'leg2', 'leg3', 'soil', 'remarks']) assert.ok(set.slice(0, 400).includes(`'${id}'`), id);
  assert.match(set.slice(0, 400), /QTY_COLUMNS/);
});
test('one name for each layer of the map', () => {
  const all = ['Ribbon.tsx', 'objectMenu.ts', 'Panels.tsx', 'Shell.tsx', 'Labels.tsx', 'commands.ts'].map(read).join('\n');
  for (const old of ['Tower names', 'Place labels" v=', 'ROW corridor overlay', 'ROW corridors\'', 'Alignment centreline', 'Line centerlines']) assert.ok(!all.includes(old), old);
});
