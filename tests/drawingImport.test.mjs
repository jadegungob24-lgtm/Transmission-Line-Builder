import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { deflateRawSync } from 'node:zlib';
import { buildSync } from 'esbuild';

// Reading DXF drawings and shapefiles, what they become in the project, and saved import
// settings. Every file is made here; all coordinates, names and levels are invented.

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
const mod = { exports: {} };
new Function('module', 'exports', 'require', buildSync({
  stdin: { contents: `
    export * from './src/core/drawingRead';
    export * from './src/core/dxfRead';
    export * from './src/core/shpRead';
    export * from './src/core/importSettings';
    export * from './src/core/crs';
    export { itemsBounds } from './src/core/kmlImport';
    export { readOverlays } from './src/core/drawings';
    export { useStore, undo } from './src/core/store';
    export { DrawingImport } from './src/ui/DrawingImport';
    export { createElement } from 'react';
    export { renderToString } from 'react-dom/server';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}', 'import.meta.url': '"file:///x"' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;

const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
const bytes = (s) => new TextEncoder().encode(s);
const EN = { crs: 'prs92-3', unit: 'm', swap: false };

// ---------------------------------------------------------------- DXF

/** Pairs to the text of a file. */
const list = (p) => (Array.isArray(p[0]) || !p.length ? p.flatMap(list) : [p]);
const pairs = (...p) => list(p).map(([c, v]) => `${String(c).padStart(3)}\r\n${v}\r\n`).join('');
const sec = (name, ...p) => [[0, 'SECTION'], [2, name], ...p.flat(), [0, 'ENDSEC']];
const dxf = ({ header = [], layers = [], blocks = [], ents = [] }) => pairs(
  sec('HEADER', header),
  sec('TABLES', [[0, 'TABLE'], [2, 'LAYER']], ...layers.map(([n, c, f = 0]) => [[0, 'LAYER'], [2, n], [70, f], [62, c]]), [[0, 'ENDTAB']]),
  sec('BLOCKS', blocks), sec('ENTITIES', ents), [[0, 'EOF']],
);
const ent = (type, layer, ...p) => [[0, type], [8, layer], ...p];
const xyz = (x, y, z, k = 10) => [[k, x], [k + 10, y], ...(z == null ? [] : [[k + 20, z]])];
const readDxf = (o) => m.readDxf(bytes(typeof o === 'string' ? o : dxf(o)));
const corners = (o) => o.parts[0].reduce((a, v, i) => (i % 3 ? a[a.length - 1].push(v) : a.push([v]), a), []);

test('lines, points, texts and polylines keep their corners, levels, layer and colour', async () => {
  const r = await readDxf({
    header: [[9, '$INSUNITS'], [70, 6]], layers: [['Fence', 1], ['Old', -3]],
    ents: [
      ent('LINE', 'Fence', ...xyz(1, 2, 3), ...xyz(4, 5, 6, 11)),
      ent('POINT', 'Old', ...xyz(7, 8, 9)),
      ent('TEXT', 'Fence', ...xyz(1, 1, 0), [1, 'Gate %%d \\U+00D1'], [62, 5]),
      ent('MTEXT', 'Fence', ...xyz(2, 2, 0), [3, '{\\fArial|b0;Row'], [1, ' one}\\PPlot 5; \\S1/2; \\C1;red']),
      ent('LWPOLYLINE', 'Fence', [90, 3], [70, 1], [38, 12], ...xyz(0, 0), ...xyz(10, 0), ...xyz(10, 5)),
      ent('POLYLINE', 'Fence', [70, 8], ...xyz(0, 0, 0)), ent('VERTEX', 'Fence', ...xyz(0, 0, 1)), ent('VERTEX', 'Fence', ...xyz(3, 0, 2)), [[0, 'SEQEND']],
      ent('HATCH', 'Fence', ...xyz(0, 0, 0)), ent('SPLINE', 'Fence'), ent('SPLINE', 'Fence'),
    ],
  });
  const [line, pt, text, mt, lw, pl] = r.objects;
  assert.equal(r.objects.length, 6);
  assert.deepEqual(line, { kind: 'line', layer: 'Fence', color: '#ff0000', text: '', parts: [[1, 2, 3, 4, 5, 6]] });
  assert.deepEqual([pt.kind, pt.parts[0]], ['point', [7, 8, 9]]);
  assert.deepEqual([text.text, text.color], ['Gate ° Ñ', '#0000ff']);
  assert.equal(mt.text, 'Row one Plot 5; 1/2 red');
  assert.deepEqual(corners(lw), [[0, 0, 12], [10, 0, 12], [10, 5, 12], [0, 0, 12]]);
  assert.deepEqual(corners(pl), [[0, 0, 1], [3, 0, 2]]);
  assert.equal(r.unit, 'm');
  assert.deepEqual(r.left, [{ what: 'SPLINE', n: 2 }, { what: 'HATCH', n: 1 }]);
  assert.equal(r.layers.find((l) => l.name === 'Old').off, true);
});

test('bulges, arcs and circles become points on the true curve', async () => {
  const r = await readDxf({ ents: [
    ent('LWPOLYLINE', '0', [70, 0], ...xyz(0, 0), [42, 1], ...xyz(10, 0)),
    ent('LWPOLYLINE', '0', [70, 0], ...xyz(0, 0), [42, -Math.tan(Math.PI / 8)], ...xyz(10, 10)),
    ent('ARC', '0', ...xyz(100, 100, 5), [40, 20], [50, 350], [51, 10]),
    ent('CIRCLE', '0', ...xyz(0, 0, 0), [40, 3]),
  ] });
  const [half, quarter, arc, circle] = r.objects.map(corners);
  // counter-clockwise from (0, 0) to (10, 0): the lower half of the circle around (5, 0)
  for (const [x, y] of half) near(Math.hypot(x - 5, y), 5, 1e-9, 'half');
  near(Math.min(...half.map((p) => p[1])), -5, 0.03);
  assert.deepEqual([half[0].slice(0, 2), half.at(-1).slice(0, 2)], [[0, 0], [10, 0]]);
  // a clockwise quarter: the centre is to the right of the way
  for (const [x, y] of quarter) near(Math.hypot(x - 10, y), 10, 1e-9, 'quarter');
  for (const [x, y, z] of arc) { near(Math.hypot(x - 100, y - 100), 20, 1e-9); assert.ok(x > 119.6); assert.equal(z, 5); }
  near(circle[0][0], circle.at(-1)[0], 1e-9);
  assert.ok(circle.length >= 37);
});

test('a block is scaled, turned, nested, repeated and given the layer and colour of its insert', async () => {
  const blocks = [
    [0, 'BLOCK'], [8, '0'], [2, 'Mark'], ...xyz(1, 0, 0), ...ent('LINE', '0', ...xyz(1, 0, 0), ...xyz(2, 0, 0, 11), [62, 0]), ...ent('POINT', 'Own', ...xyz(1, 1, 0)), [0, 'ENDBLK'],
    [0, 'BLOCK'], [2, 'Pair'], ...xyz(0, 0, 0), ...ent('INSERT', '0', [2, 'MARK'], ...xyz(10, 0, 0), [62, 0]), [0, 'ENDBLK'],
    [0, 'BLOCK'], [2, 'Loop'], ...xyz(0, 0, 0), ...ent('INSERT', '0', [2, 'Loop'], ...xyz(1, 0, 0)), [0, 'ENDBLK'],
  ];
  const at = (p) => p.map((v) => +v.toFixed(9) + 0);
  const r = await readDxf({ layers: [['Poles', 3]], blocks, ents: [
    ent('INSERT', 'Poles', [2, 'Mark'], ...xyz(100, 200, 7), [41, 2], [42, 3], [50, 90]),
    ent('INSERT', 'Poles', [2, 'Pair'], ...xyz(0, 0, 0), [41, 2], [42, 2], [62, 1]),
    ent('INSERT', 'Poles', [2, 'Mark'], ...xyz(0, 0, 0), [70, 2], [71, 2], [44, 5], [45, 6]),
    ent('INSERT', 'Poles', [2, 'Loop'], ...xyz(0, 0, 0)), ent('INSERT', 'Poles', [2, 'Nowhere'], ...xyz(0, 0, 0)),
  ] });
  // x of the block goes north, y goes west
  assert.deepEqual(at(r.objects[0].parts[0]), [100, 200, 7, 100, 202, 7]);
  assert.deepEqual([r.objects[0].layer, r.objects[0].color], ['Poles', '#00ff00']);
  assert.deepEqual([at(r.objects[1].parts[0]), r.objects[1].layer], [[97, 200, 7], 'Own']);
  assert.deepEqual(at(r.objects[2].parts[0]), [20, 0, 0, 22, 0, 0]);
  assert.equal(r.objects[2].color, '#ff0000');
  assert.equal(r.objects.length, 4 + 8);
  assert.deepEqual(at(r.objects.at(-1).parts[0]), [5, 7, 0]);
  assert.deepEqual(r.left.map((l) => l.what).sort(), ['Blocks that are not in the file', 'Blocks that contain themselves']);
});

test('blocks that multiply without end are stopped', async () => {
  const blocks = [];
  for (let i = 0; i < 9; i++) blocks.push([0, 'BLOCK'], [2, `B${i}`], ...xyz(0, 0, 0), ...Array.from({ length: 10 }, () => ent('INSERT', '0', [2, `B${i + 1}`], ...xyz(1, 0, 0))).flat(), [0, 'ENDBLK']);
  blocks.push([0, 'BLOCK'], [2, 'B9'], ...xyz(0, 0, 0), ...ent('POINT', '0', ...xyz(0, 0, 0)), [0, 'ENDBLK']);
  await assert.rejects(readDxf({ blocks, ents: [ent('INSERT', '0', [2, 'B0'], ...xyz(0, 0, 0))] }), /blocks/);
});

test('flat objects seen from below are mirrored, and layout sheets are left out', async () => {
  const r = await readDxf({ ents: [
    ent('CIRCLE', '0', ...xyz(-50, 20, 0), [40, 1], ...xyz(0, 0, -1, 210)),
    ent('LINE', '0', [67, 1], ...xyz(0, 0, 0), ...xyz(1, 1, 0, 11)),
    ent('POLYLINE', '0', [67, 1], ...xyz(0, 0, 0)), ent('VERTEX', '0', ...xyz(0, 0, 0)), [[0, 'SEQEND']],
  ] });
  const xs = corners(r.objects[0]).map((p) => p[0]);
  near((Math.min(...xs) + Math.max(...xs)) / 2, 50, 1e-9);
  assert.equal(r.objects.length, 1);
  assert.deepEqual(r.left, [{ what: 'Objects on layout sheets (paper space)', n: 2 }]);
});

test('units: stated, stated as none, and missing', async () => {
  const unit = async (v) => (await readDxf({ header: v == null ? [] : [[9, '$INSUNITS'], [70, v]], ents: [ent('POINT', '0', ...xyz(1, 1, 1))] })).unit;
  assert.deepEqual([await unit(4), await unit(2), await unit(0), await unit(null), await unit(999)], ['mm', 'ft', null, null, null]);
  const p = m.placeOf(500000 / 0.3048, 1600000 / 0.3048, { ...EN, unit: 'ft' });
  const q = m.unprojectEN('prs92-3', 500000, 1600000);
  near(p[0], q.lng, 2e-8); near(p[1], q.lat, 2e-8);
});

test('letters in UTF-8 and in ANSI 1252', async () => {
  const text = dxf({ header: [[9, '$DWGCODEPAGE'], [3, 'ANSI_1252']], ents: [ent('TEXT', '0', ...xyz(1, 1, 0), [1, 'Peña'])] });
  assert.equal((await m.readDxf(bytes(text))).objects[0].text, 'Peña');
  assert.equal((await m.readDxf(Uint8Array.from(text, (c) => c.charCodeAt(0)))).objects[0].text, 'Peña');
});

test('damaged, cut off and other files', async () => {
  const good = dxf({ ents: [ent('LINE', '0', ...xyz(0, 0, 0), ...xyz(1, 1, 0, 11)), ent('LINE', '0', ...xyz(5, 5, 0), ...xyz(6, 6, 0, 11))] });
  const cut = await readDxf(good.slice(0, good.lastIndexOf('LINE') + 30));
  assert.equal(cut.objects.length, 1);
  assert.match(cut.notes[0], /breaks off/);
  const bad = await readDxf(good.replace(/( {2}0\r\nLINE\r\n[^]*?) {2}0\r\nLINE/, '$1oops\r\nLINE'));
  assert.match(bad.notes[0], /damaged at line/);
  assert.equal((await readDxf({ ents: [ent('LINE', '0', ...xyz('abc', 0, 0), ...xyz(1, 1, 0, 11))] })).left[0].what, 'Objects with missing or damaged numbers');
  await assert.rejects(readDxf('hello\r\nworld'), /not an ASCII DXF/);
  await assert.rejects(readDxf(''), /not an ASCII DXF/);
  await assert.rejects(m.readDxf(bytes('AutoCAD Binary DXF\r\n\x1a\0...')), /binary DXF.*ASCII/);
  await assert.rejects(m.readDxf(bytes('AC1032......')), /DWG.*ASCII DXF/);
  // every way of cutting it ends, and gives an answer or a readable message
  for (let i = 0; i < good.length; i += 7) await readDxf(good.slice(0, i)).catch((e) => assert.match(e.message, /DXF/));
  const names = await readDxf({ layers: [['__proto__', 1]], ents: [ent('POINT', '__proto__', ...xyz(1, 1, 1)), ent('POINT', 'constructor', ...xyz(1, 1, 1)), ent('INSERT', '0', [2, 'toString'], ...xyz(0, 0, 0))] });
  assert.deepEqual(names.layers.map((l) => l.name), ['__proto__', 'constructor']);
  assert.equal({}.color, undefined);
});

test('100,000 corners are read and placed within a few seconds', async () => {
  const ents = [];
  for (let i = 0; i < 1000; i++) { const p = ent('LWPOLYLINE', `L${i % 9}`, [70, 0]); for (let k = 0; k < 100; k++) p.push(...xyz(500000 + i + k * 0.5, 1600000 + k)); ents.push(p); }
  const data = bytes(dxf({ ents }));
  const t = performance.now();
  const r = await m.readDxf(data);
  const placed = await m.placeAll(r.objects, EN);
  assert.equal(placed.reduce((n, p) => n + p[0].length, 0), 100000);
  assert.ok(performance.now() - t < 6000, `${performance.now() - t} ms`);
});

// ---------------------------------------------------------------- shapefiles

const f64 = (...v) => new Uint8Array(new Float64Array(v).buffer);
const i32 = (...v) => new Uint8Array(new Int32Array(v).buffer);
const join = (...a) => Uint8Array.from(a.flatMap((x) => [...x]));
const be = (...v) => { const b = new Uint8Array(v.length * 4); v.forEach((x, i) => new DataView(b.buffer).setInt32(i * 4, x, false)); return b; };
function shp(type, ...recs) {
  const body = join(...recs.map((r, i) => join(be(i + 1, r.length / 2), r)));
  return join(be(9994, 0, 0, 0, 0, 0, 50 + body.length / 2), i32(1000, type), f64(0, 0, 0, 0, 0, 0, 0, 0), body);
}
const BOX = f64(0, 0, 0, 0);
const poly = (type, rings, z) => {
  const pts = rings.flat();
  const starts = rings.map((_, i) => rings.slice(0, i).flat().length);
  return join(i32(type), BOX, i32(rings.length, pts.length, ...starts), f64(...pts.flat()), ...(z ? [f64(0, 0), f64(...z)] : []));
};
const square = (x, y, s, hole) => { const r = [[x, y], [x, y + s], [x + s, y + s], [x + s, y], [x, y]]; return hole ? r.reverse() : r; };

test('points, multipoints and lines with parts, with and without levels', async () => {
  const p = await m.readShp(shp(1, join(i32(1), f64(5, 6)), i32(0), join(i32(1), f64(7, 8))), 'Wells');
  assert.deepEqual(p.objects.map((o) => [o.parts[0].slice(0, 2), o.rec, o.layer]), [[[5, 6], 0, 'Wells'], [[7, 8], 2, 'Wells']]);
  assert.ok(Number.isNaN(p.objects[0].parts[0][2]));
  assert.deepEqual(p.left, [{ what: 'Empty shapes', n: 1 }]);
  assert.deepEqual((await m.readShp(shp(11, join(i32(11), f64(5, 6, 7.5, 0))), 'a')).objects[0].parts, [[5, 6, 7.5]]);
  const mz = await m.readShp(shp(18, join(i32(18), BOX, i32(2), f64(1, 2, 3, 4), f64(0, 0), f64(10, 20))), 'a');
  assert.deepEqual(mz.objects.map((o) => o.parts[0]), [[1, 2, 10], [3, 4, 20]]);
  const l = await m.readShp(shp(13, poly(13, [[[0, 0], [1, 1]], [[5, 5], [6, 6], [7, 7]]], [1, 2, 3, 4, -1e39])), 'a');
  assert.deepEqual(l.objects[0].parts[0], [0, 0, 1, 1, 1, 2]);
  assert.equal(l.objects[1].parts[0].length, 9);
  assert.ok(Number.isNaN(l.objects[1].parts[0][8]));
  assert.equal((await m.readShp(shp(23, poly(23, [[[0, 0], [1, 1]]])), 'a')).objects.length, 1);
});

test('a polygon keeps its hole, and an outer ring inside a hole is its own area', async () => {
  const r = await m.readShp(shp(5, poly(5, [square(0, 0, 100), square(10, 10, 50, true), square(20, 20, 10), square(500, 0, 10)])), 'Lots');
  assert.deepEqual(r.objects.map((o) => [o.kind, o.parts.length]), [['area', 2], ['area', 1], ['area', 1]]);
  assert.deepEqual(r.objects[0].parts[1].slice(0, 2), [10, 10]);
});

test('damaged shapefiles end with a note or a message', async () => {
  const good = shp(5, poly(5, [square(0, 0, 100)]), poly(5, [square(0, 0, 10)]));
  const cut = await m.readShp(good.slice(0, good.length - 40), 'Lots');
  assert.equal(cut.objects.length, 1);
  assert.match(cut.notes[0], /breaks off/);
  await assert.rejects(m.readShp(new Uint8Array(200), 'x'), /not a shapefile/);
  const wild = good.slice();
  new DataView(wild.buffer).setInt32(100 + 8 + 40, 2 ** 30, true); // number of corners
  assert.equal((await m.readShp(wild, 'x')).left[0].what, 'Shapes with damaged numbers');
  for (let i = 0; i < good.length; i += 5) { const b = good.slice(); b[i] ^= 0xff; await m.readShp(b, 'x').catch((e) => assert.match(e.message, /x\.shp/)); }
});

function dbf(fields, rows, enc = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0))) {
  const size = 1 + fields.reduce((n, f) => n + f[2], 0);
  const head = new Uint8Array(32 + fields.length * 32 + 1);
  const dv = new DataView(head.buffer);
  head[0] = 3; dv.setUint32(4, rows.length, true); dv.setUint16(8, head.length, true); dv.setUint16(10, size, true);
  fields.forEach(([n, t, l], i) => { head.set(enc(n), 32 + i * 32); head[43 + i * 32] = t.charCodeAt(0); head[48 + i * 32] = l; });
  head[head.length - 1] = 13;
  return join(head, ...rows.map((r) => join([32], ...fields.map(([, t, l], i) => { const b = new Uint8Array(l).fill(32); const v = enc(String(r[i])).slice(0, l); b.set(v, t === 'N' ? l - v.length : 0); return b; }))));
}

test('the table: text, numbers, empty and overflowing values, Latin-1 and UTF-8', () => {
  const F = [['NAME', 'C', 12], ['LEVEL', 'N', 8]];
  const t = m.readDbf(dbf(F, [['Peña', 12.5], ['', ''], ['x', '********']]));
  assert.deepEqual(t.fields, [{ name: 'NAME', number: false }, { name: 'LEVEL', number: true }]);
  assert.deepEqual([t.text(0, 0), t.value(0, 1), t.value(1, 1), t.value(2, 1), t.text(9, 0), t.text(0, 9)], ['Peña', 12.5, '', '', '', '']);
  assert.equal(m.readDbf(dbf(F, [['Peña', 1]], bytes), 'UTF-8').text(0, 0), 'Peña');
  assert.equal(m.readDbf(dbf(F, [['Peña', 1]]), 'ANSI 1252').text(0, 0), 'Peña');
  assert.equal(m.readDbf(dbf(F, [['a', 1]]), 'strange').guessed, 'strange');
  assert.throws(() => m.readDbf(new Uint8Array(50)), /damaged/);
});

const wkt = (name, datum, lon, k, unit = '"Meter",1.0') => `PROJCS["${name}",GEOGCS["g",DATUM["${datum}",SPHEROID["s",6378137.0,298.25]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",${lon}],PARAMETER["Scale_Factor",${k}],PARAMETER["Latitude_Of_Origin",0.0],UNIT[${unit}]]`;
test('.prj: the systems of the app by their values, anything else is not recognised', () => {
  const id = (...a) => m.readPrj(wkt(...a)).id;
  assert.equal(id('PRS_1992_Philippines_Zone_III', 'D_Philippine_Reference_System_1992', 121, 0.99995), 'prs92-3');
  assert.equal(id('Luzon_1911_Philippines_Zone_V', 'D_Luzon_1911', 125, 0.99995), 'luzon-5');
  assert.equal(id('WGS_1984_UTM_Zone_51N', 'D_WGS_1984', 123, 0.9996), 'utm-51');
  assert.equal(id('WGS_1984_UTM_Zone_48N', 'D_WGS_1984', 105, 0.9996), null);
  assert.equal(id('Like zone III', 'D_WGS_1984', 121, 0.99995), null);
  assert.equal(id('In feet', 'D_WGS_1984', 123, 0.9996, '"Foot",0.3048'), null);
  assert.equal(m.readPrj('GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]').id, 'll');
  assert.equal(m.readPrj('GEOGCS["Other",DATUM["D_Luzon_1911",SPHEROID["s",1,2]]]').id, null);
  assert.equal(m.readPrj('nothing'), null);
});

function zip(files) {
  const parts = []; const dir = []; let at = 0;
  for (const [name, data, method] of files) {
    const n = bytes(name); const d = method ? new Uint8Array(deflateRawSync(data)) : data;
    const h = new Uint8Array(30); const v = new DataView(h.buffer); v.setUint32(0, 0x04034b50, true); v.setUint16(8, method, true); v.setUint32(18, d.length, true); v.setUint16(26, n.length, true);
    const c = new Uint8Array(46); const w = new DataView(c.buffer); w.setUint32(0, 0x02014b50, true); w.setUint16(10, method, true); w.setUint32(20, d.length, true); w.setUint16(28, n.length, true); w.setUint32(42, at, true);
    parts.push(h, n, d); dir.push(c, n); at += 30 + n.length + d.length;
  }
  const e = new Uint8Array(22); const v = new DataView(e.buffer); v.setUint32(0, 0x06054b50, true); v.setUint16(10, files.length, true); v.setUint32(16, at, true);
  return join(...parts, ...dir, e);
}
test('a zip with a shapefile and what belongs to it', async () => {
  const z = zip([['data/Wells.shp', shp(1, join(i32(1), f64(5, 6))), 8], ['data/Wells.dbf', dbf([['ID', 'C', 4]], [['W1']]), 0], ['data/wells.PRJ', bytes(wkt('x', 'D_WGS_1984', 123, 0.9996)), 8], ['readme.txt', bytes('no'), 0]]);
  const files = await m.unzip(z);
  assert.equal(files.length, 3);
  const r = await m.readShapes(files);
  assert.equal(r.shapes[0].prj.id, 'utm-51');
  assert.equal(r.shapes[0].table.text(r.objects[0].rec, 0), 'W1');
  await assert.rejects(m.unzip(z.slice(0, 60)), /\.zip/);
  await assert.rejects(m.readShapes([{ name: 'a.dbf', data: new Uint8Array(3) }]), /no \.shp/);
});

// ---------------------------------------------------------------- places, levels, crossings

const pt = (layer, x, y, z) => ({ kind: 'point', layer, color: '#ffffff', text: '', parts: [[x, y, z]] });
const ln = (layer, ...v) => ({ kind: 'line', layer, color: '#ffffff', text: '', parts: [v] });

test('places agree with crs.ts, with swapped axes and in degrees; outside is left out', async () => {
  for (const crs of ['prs92-3', 'luzon-3', 'utm-51']) {
    const q = m.unprojectEN(crs, 510000, 1610000);
    for (const [x, y, swap] of [[510000, 1610000, false], [1610000, 510000, true]]) { const p = m.placeOf(x, y, { crs, unit: 'm', swap }); near(p[0], q.lng, 1e-8); near(p[1], q.lat, 1e-8); }
  }
  assert.deepEqual(m.placeOf(121, 14, { crs: 'll', unit: 'mm', swap: false }), [121, 14]);
  const objects = [pt('a', 500000, 1600000, 0), pt('a', 0, 0, 0), ln('a', 500000, 1600000, 0, 0, 0, 0)];
  assert.deepEqual((await m.placeAll(objects, EN)).map((p) => !!p), [true, false, false]);
  const mm = [pt('a', 5e8, 1.6e9, 0)];
  assert.equal(m.betterFrame(mm, EN).unit, 'mm');
  assert.equal(m.betterFrame([pt('a', 1600000, 500000, 0)], EN).swap, true);
  assert.equal(m.betterFrame(objects.slice(0, 1), EN), null);
});

test('level 0 for a whole layer is no level; one 0 among others is said', () => {
  const objects = [pt('Flat', 500000, 1600000, 0), pt('Flat', 500001, 1600000, 0), pt('Real', 500002, 1600000, 12), pt('Real', 500003, 1600000, 0), pt('None', 500004, 1600000, NaN), pt('Real', 500005, 1600000, 9000), ln('Real', 500000, 1600000, 5, 500001, 1600000, 5)];
  const g = m.groundOf(objects, EN);
  assert.deepEqual([g.flat, g.zero, g.points.map((p) => p[2]), g.bad.length], [3, 1, [12, 0], 1]);
  assert.match(g.bad[0].why, /9000/);
  const mm = m.groundOf([pt('a', 5e8, 1.6e9, 12500)], { ...EN, unit: 'mm' });
  assert.equal(mm.points[0][2], 12.5);
  assert.deepEqual(m.groundOf(objects.slice(0, 2), EN, () => 33).points.map((p) => p[2]), [33, 33]);
});

const S = (id, e, n) => ({ id, defId: 'dc-deadend', voltage: 'v230', ...m.unprojectEN('prs92-3', e, n), elev: 10, rotation: 0, manualRot: false, builtAt: 0 });
const structures = { a: S('a', 500000, 1600000), b: S('b', 500400, 1600000), c: S('c', 500800, 1600000) };
const span = (id, a, b) => ({ id, a, b, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0 });
const spans = { ab: span('ab', 'a', 'b'), bc: span('bc', 'b', 'c') };

test('a drawn line crosses the project where it should, once, with its level only when it has one', async () => {
  const objects = [
    ln('Line', 500100, 1599900, 20, 500100, 1600100, 40), ln('Flat', 500500, 1599900, 0, 500500, 1600000, 0, 500500, 1600100, 0),
    ln('Line', 500100, 1600010, 20, 500700, 1600010, 20), pt('Line', 500100, 1600000, 5), ln('Line', 500400, 1599900, 0, 500400, 1600100, 0),
  ];
  const placed = await m.placeAll(objects, EN);
  const { list } = m.crossingsOf(objects, placed, () => true, EN, structures, spans);
  assert.deepEqual(list.map((c) => [c.at, c.span]), [[0, 'ab'], [1, 'bc'], [4, 'ab']]);
  const en = m.projectLL(list[0].lng, list[0].lat, 'prs92-3');
  near(en.easting, 500100, 0.01); near(en.northing, 1600000, 0.01); near(list[0].z, 30, 0.01);
  assert.deepEqual([list[1].z, list[2].z], [null, null]);
  const again = m.crossingsOf(objects, placed, (i) => i === 0, EN, structures, spans, { x: { id: 'x', kv: 69, z: 30, lng: list[0].lng, lat: list[0].lat } });
  assert.deepEqual([again.list.length, again.had], [0, 1]);
  near(m.distanceToLines(await m.placeAll([pt('a', 500200, 1601200, 0)], EN), structures, spans).m, 1200, 1);
  assert.equal(m.distanceToLines(placed, {}, {}), null);
});

test('shapes go into the store of the Google Earth drawings, in one undo step, and through a backup', async () => {
  const objects = [pt('Wells', 500000, 1600000, 0), { ...ln('Lots'), kind: 'area', parts: [[500000, 1600000, 0, 500000, 1600100, 0, 500100, 1600100, 0], [500010, 1600050, 0, 500010, 1600060, 0, 500020, 1600060, 0]] }];
  const placed = await m.placeAll(objects, EN);
  const items = objects.map((o, i) => m.toItem(o, placed[i], `n${i}`, o.layer));
  const before = m.useStore.getState().overlays.length;
  m.useStore.getState().addOverlay({ name: 'Drawing', visible: true, items, bounds: m.itemsBounds(items) });
  const o = m.useStore.getState().overlays.at(-1);
  assert.deepEqual(o.items.map((i) => [i.kind, i.folder, i.coords.length]), [['pin', 'Wells', 2], ['area', 'Lots', 2]]);
  assert.deepEqual(m.readOverlays(JSON.parse(JSON.stringify([o])))[0], JSON.parse(JSON.stringify(o)));
  m.undo();
  assert.equal(m.useStore.getState().overlays.length, before);
});

test('the window opens', () => {
  assert.match(m.renderToString(m.createElement(m.DrawingImport)), /Choose files/);
});

// ---------------------------------------------------------------- saved settings

const rowsOf = (...r) => r.map((cells, i) => ({ n: i + 1, cells }));
const table = rowsOf(['Survey of the hill'], ['Pt', 'East', 'North', 'Level', 'Level', ''], ['1', 500000, 1600000, 1, 2, 'x']);
const now = () => m.tableSettings(table, { at: 1, span: 1 }, { e: 1, n: 2, z: 4, desc: 5 }, { kind: 'ground', form: 'en', crs: 'utm-51' });

test('saved settings find their columns by heading in another file', () => {
  const s = now();
  assert.deepEqual([s.row, s.columns.z, s.bare], [2, { heading: 'Level', nth: 1 }, { desc: 5 }]);
  const moved = rowsOf(['NORTH', 'level', 'east', 'Level'], [1600000, 1, 500000, 2]);
  const r = m.matchTable(moved, s);
  assert.deepEqual([r.heading.at, r.columns, r.missing], [0, { e: 2, n: 0, z: 3 }, [{ field: 'desc', heading: '' }]]);
  const less = m.matchTable(rowsOf(['East', 'North', 'Elevation'], [1, 2, 3]), s);
  assert.deepEqual(less.columns, { e: 0, n: 1 });
  assert.deepEqual(less.missing.map((c) => c.field), ['z', 'desc']);
  const bare = m.tableSettings(table.slice(2), { at: -1, span: 1 }, { e: 1, n: 2, z: 3 }, { kind: 'ground', form: 'en', crs: '' });
  assert.deepEqual(m.matchTable(table.slice(2), bare).columns, { e: 1, n: 2, z: 3 });
});

test('settings are kept, replaced, renamed, deleted and limited', () => {
  kept.delete(m.SETTINGS_KEY);
  assert.equal(m.saveSettings(' Hill  survey ', now()), '');
  assert.equal(m.saveSettings('hill survey', { ...now(), crs: 'prs92-3' }), '');
  const drawing = { for: 'drawing', crs: 'll', unit: '', swap: true, as: 'ground' };
  assert.equal(m.saveSettings('hill survey', drawing), '');
  let { list } = m.loadSettings();
  assert.deepEqual(list.map((s) => [s.name, s.what.crs]), [['hill survey', 'prs92-3'], ['hill survey', 'll']]);
  assert.deepEqual(list[1].what, drawing);
  assert.equal(m.renameSettings(list[0].id, 'Other'), '');
  assert.match(m.saveSettings('  ', drawing), /name/);
  assert.equal(m.deleteSettings(list[0].id), '');
  assert.equal(m.loadSettings().list.length, 1);
  for (let i = 1; i < 30; i++) assert.equal(m.saveSettings(`n${i}`, drawing), '');
  assert.match(m.saveSettings('one more', drawing), /At most 30/);
  ({ list } = m.loadSettings());
  assert.match(m.renameSettings(list[0].id, 'N5'), /already/);
  full = true;
  assert.match(m.renameSettings(list[0].id, 'new'), /could not be saved/);
  full = false;
});

test('damaged settings are told and never trusted', () => {
  kept.set(m.SETTINGS_KEY, '{"a":');
  assert.match(m.loadSettings().problem, /damaged/);
  kept.set(m.SETTINGS_KEY, JSON.stringify([
    { id: '1', name: 'Good', what: { ...now(), crs: 'constructor', columns: { z: { heading: 'Level', nth: -4 }, toString: { heading: 'x', nth: 0 }, e: 7 } } },
    { id: '1', name: 'Same id', what: now() }, { id: '2', name: '', what: now() }, null, { id: '3', name: 'x', what: { for: 'drawing', as: '__proto__' } },
  ]));
  const { list, problem } = m.loadSettings();
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].what.crs, list[0].what.columns], ['', { z: { heading: 'Level', nth: 0 } }]);
  assert.match(problem, /^4 /);
});
