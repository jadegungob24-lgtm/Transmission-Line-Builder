import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';

const m = {};
new Function('module', buildSync({ entryPoints: ['./src/ui/dock/model.ts'], bundle: true, platform: 'node', format: 'cjs', write: false }).outputFiles[0].text)(m);
const { defaultTree, move, show, fold, hide, tidy, isShown, spotOf, raise, PANEL_IDS, SIDES } = m.exports;
/** Every panel is in one place only, and every group has a tab of its own in front. */
const sound = (t) => {
  const groups = [...SIDES.map((s) => t.places[s]), ...t.floats];
  assert.deepEqual([...groups.flatMap((g) => g.tabs), ...Object.keys(t.hidden)].sort(), [...PANEL_IDS].sort());
  for (const g of groups) assert.ok(g.tabs.length ? g.tabs.includes(g.on) : g.on === null);
  assert.ok(t.floats.every((f) => f.tabs.length));
  assert.equal(new Set(t.floats.map((f) => f.id)).size, t.floats.length);
};

test('panels move between places, tabs and windows', () => {
  let t = move(defaultTree(), ['checks'], 'left', 0);
  assert.deepEqual(t.places.left.tabs, ['checks', 'explorer']);
  assert.ok(isShown(t, 'checks') && !isShown(t, 'explorer'));
  t = move(t, ['checks'], 'left', 2);
  assert.deepEqual(t.places.left.tabs, ['explorer', 'checks']);
  t = move(t, ['profile'], { x: 10, y: 20, w: 400, h: 300 });
  t = move(t, ['checks'], { float: t.floats[0].id });
  assert.deepEqual(t.floats[0].tabs, ['profile', 'checks']);
  sound(t);
  assert.equal(move(t, ['explorer'], { float: 'gone' }), t);
  t = move(t, t.floats[0].tabs, 'top');
  assert.equal(t.floats.length, 0);
  assert.equal(t.places.top.on, 'checks');
  sound(t);
});
test('hidden panels come back where they were', () => {
  const r = { x: 10, y: 20, w: 400, h: 300 };
  let t = hide(move(defaultTree(), ['profile'], r), 'profile');
  sound(t);
  assert.equal(spotOf(t, 'profile'), null);
  t = show(t, 'profile');
  assert.ok(isShown(t, 'profile'));
  assert.deepEqual([t.floats[0].x, t.floats[0].w], [10, 400]);
  t = hide(t, 'properties');
  assert.equal(t.places.right.on, null);
  assert.equal(spotOf(show(t, 'properties'), 'properties'), 'right');
  assert.equal(fold(t, 'checks'), t); // not in front: nothing to fold
});
test('the window used last is in front', () => {
  let t = move(move(defaultTree(), ['profile'], { x: 0, y: 0, w: 300, h: 300 }), ['checks'], { x: 0, y: 0, w: 300, h: 300 });
  t = raise(t, spotOf(t, 'profile').id);
  assert.ok(spotOf(t, 'profile').z > spotOf(t, 'checks').z);
  assert.equal(raise(t, spotOf(t, 'profile').id), t);
});
test('damaged and unknown layouts are put right', () => {
  for (const raw of [null, 1, 'x', [], {}, { places: null }, { places: 5 }, { places: {} }, { places: { left: [] }, floats: 'x', hidden: [] },
    { places: { left: { tabs: ['ghost', 'checks', 'checks'], on: 'ghost' }, top: { tabs: ['checks'] } }, floats: [null, { tabs: ['schedule'], x: NaN, w: -5 }, { tabs: ['ghost'] }], hidden: { profile: 'moon', ghost: 'left' } }]) sound(tidy(raw));
  assert.deepEqual(tidy({}), defaultTree());
  const good = hide(move(defaultTree(), ['profile'], { x: 10, y: 20, w: 400, h: 300 }), 'checks');
  assert.deepEqual(tidy(JSON.parse(JSON.stringify(good))), good);
});
