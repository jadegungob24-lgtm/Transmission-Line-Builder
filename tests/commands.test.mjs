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
  assert.ok(labels.length > 30, `only ${labels.length} tools found`);
  // called otherwise in the list: the tabs for Plan and 3D view, and the button that draws roads
  const OTHER = { Top: 'Plan view', '3D': '3D view', 'Draw and edit': 'Access roads' };
  assert.deepEqual(labels.filter((l) => !known(OTHER[l] ?? l)), []);
});
test('what left a toolbar still has a place', () => {
  assert.match(read('Projects.tsx'), /Clear map…/);
  assert.match(read('Profile.tsx'), /Close this line/);
  assert.match(read('PlacingBar.tsx'), /Connect to the last tower[\s\S]*Turn crossarms to the line/);
  for (const l of ['Clouds', 'Rain', 'Terrain height', 'Help']) assert.ok(read('Panels.tsx').includes(l), l);
  assert.match(read('Criteria.tsx') + read('criteriaDraft.ts'), /rowGap/);
  for (const l of ['Circuit-kilometres', 'Route length', 'Open findings']) assert.ok(read('Panels.tsx').includes(l), l);
});
test('one name for each layer of the map', () => {
  const all = ['Ribbon.tsx', 'objectMenu.ts', 'Panels.tsx', 'Shell.tsx', 'Labels.tsx', 'commands.ts'].map(read).join('\n');
  for (const old of ['Tower names', 'Place labels" v=', 'ROW corridor overlay', 'ROW corridors\'', 'Alignment centreline', 'Line centerlines']) assert.ok(!all.includes(old), old);
});
