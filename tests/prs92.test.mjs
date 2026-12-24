import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: { contents: `
    export * from './src/core/crs';
    export * from './src/core/prs92';
    export { readGroundRows } from './src/core/surveyImport';
  `, resolveDir: process.cwd() },
  plugins: [{
    name: 'omit-browser-store',
    setup(api) {
      api.onLoad({ filter: /core[\\/]store\.ts$/ }, () => ({ contents: 'export const MAX_NAME = 40, structureTag = s => s.id' }));
    },
  }],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { projectLL, projectSt, unprojectEN, toPrs92, fromPrs92, setNet, gridLine, readGroundRows } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

// Synthetic points from PROJ 9.8.1, EPSG:4326 to 3121-3125, always_xy.
// Last two columns are independent inverse results at zero ellipsoid height.
// These tolerances check software agreement, not field accuracy.
const references = [
  [1, 116.6, 9, 455853.553651, 995298.241652, 116.59999998599, 9.00000000259],
  [1, 117, 9, 499835.258746, 995272.955845, 116.99999998611, 9.00000000277],
  [1, 117.4, 9, 543816.964206, 995295.709582, 117.39999998623, 9.00000000295],
  [2, 118.6, 16, 457045.597038, 1769670.396191, 118.59999998998, 16.00000000873],
  [2, 119, 16, 499857.783657, 1769627.957176, 118.99999999011, 16.00000000899],
  [2, 119.4, 16, 542669.972732, 1769667.910911, 119.39999999025, 16.00000000925],
  [3, 120.6, 15, 456836.143959, 1659014.284247, 120.59999999007, 15.00000000949],
  [3, 121, 15, 499854.823458, 1658974.164644, 120.99999999021, 15.00000000974],
  [3, 121.4, 15, 542873.505135, 1659011.783921, 121.39999999034, 15.00000000998],
  [4, 122.6, 12, 456285.922824, 1327110.534642, 122.59999998918, 12.00000000842],
  [4, 123, 12, 499845.554734, 1327077.653636, 122.99999998932, 12.00000000865],
  [4, 123.4, 12, 543405.187941, 1327108.006898, 123.39999998946, 12.00000000887],
  [5, 124.6, 8, 455737.287011, 884679.502782, 124.59999998813, 8.00000000501],
  [5, 125, 8, 499833.26952, 884656.807919, 124.99999998826, 8.00000000518],
  [5, 125.4, 8, 543929.252089, 884676.963249, 125.3999999884, 8.00000000536],
];

for (let z = 1; z <= 5; z++) {
  test('PRS92 zone ' + z + ' fixed, automatic, inverse and survey import', () => {
    const id = 'prs92-' + z;
    for (const [, lng, lat, e, n, lon2, lat2] of references.filter(r => r[0] === z)) {
      for (const p of [projectLL(lng, lat, id), projectLL(lng, lat, 'auto'), toPrs92(lng, lat)]) {
        assert.equal((p.crs ?? p.zone).epsg, 3120 + z);
        const delta = Math.hypot(p.easting - e, p.northing - n);
        assert.ok(delta < 0.001, 'Grid difference in metres = ' + delta);
      }
      const imported = readGroundRows([{ n: 1, cells: [e, n, 123] }],
        { columns: { e: 0, n: 1, z: 2 }, crs: id, form: 'en', mark: '.' });
      assert.deepEqual(imported.bad, []);
      const [x, y, height] = imported.points[0];
      assert.equal(height, 123);
      for (const p of [unprojectEN(id, e, n), fromPrs92(z, n, e), { lng: x, lat: y }]) {
        const diff = Math.hypot(p.lng - lon2, p.lat - lat2);
        assert.ok(diff < 8e-9, 'Inverse difference in degrees = ' + diff);
      }
    }
  });
}

test('Philippines WGS 84 (Deg) to PRS92 / Philippines zone 3 at h=0 matches Tool Online', () => {
  const p = projectSt({ lng: 121, lat: 15 }, 'prs92-3');
  assert.equal(p.easting.toFixed(3), '499854.823');
  assert.equal(p.northing.toFixed(3), '1658974.165');
});

test('automatic line stays on one grid across a zone boundary without moving towers', () => {
  const a = Object.freeze({ id: 'a', lng: 119.999, lat: 15 });
  const b = Object.freeze({ id: 'b', lng: 120.001, lat: 15 });
  const c = Object.freeze({ id: 'c', lng: 120.002, lat: 15 });
  const network = { structures: { a, b, c }, spans: { ab: { a: 'a', b: 'b' }, bc: { a: 'b', b: 'c' } } };
  setNet(() => network);
  for (const st of [a, b, c]) assert.equal(projectSt(st, 'auto').crs.id, 'prs92-3');
  assert.ok(Math.abs(gridLine(a, b).length - 215) < 1);
  assert.equal(projectLL(a.lng, a.lat, 'auto').crs.id, 'prs92-2');
});
