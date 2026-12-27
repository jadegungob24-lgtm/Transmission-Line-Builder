import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

// Sheets of a line: unchanged without a set, cut and numbered by one, larger paper, saved layouts, and
// whether what was issued still holds. All names, places and values are invented.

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
    export * from './src/ui/sheets/plan';
    export * from './src/ui/sheets/SheetSvg';
    export * from './src/ui/sheets/setFacts';
    export * from './src/ui/sheets/setDraft';
    export { fileName, readSheet } from './src/ui/sheets/sheetsDwg';
    export * from './src/core/svgToDwg';
    export * from './src/core/sheetSets';
    export * from './src/core/sheetLayouts';
    export * from './src/core/sheetInfo';
    export { makeTemplate, applyTemplate } from './src/core/templates';
    export { hotValues } from './src/ui/profile/at';
    export { computeProfile } from './src/network/profile';
    export { withNotes } from './src/network/lineNotes';
    export { zonesOnSpans } from './src/network/zones';
    export { findCrossings, alongSpan } from './src/network/crossings';
    export * from './src/core/crs';
    export * from './src/core/lineDesign';
    export { EMPTY_EXPLORER } from './src/core/explorer';
    export { DOUBLE_CIRCUIT_230 } from './src/core/takeoff';
    export { traceLines } from './src/network/lines';
    export { lineRoute } from './src/network/profile';
    export { useStore } from './src/core/store';
    export { sheetNumbers } from './src/ui/actions';
    export { setActiveGround } from './src/core/surveyGround';
    export { createElement } from 'react';
    export { renderToStaticMarkup } from 'react-dom/server';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.png': 'dataurl' }, define: { 'import.meta.env': '{"BASE_URL":"/","DEV":false}', 'import.meta.url': '"file:///x"' },
}).outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const m = mod.exports;
const plain = (v) => JSON.parse(JSON.stringify(v));

const CRS = 'prs92-3';
const LENGTHS = [241.3, 322.4, 331.7, 347.123, 298.6, 351.2, 305.05, 287.4];
const TURNS = [13.3, 0.6, -21.2, 1.9, -7.3, 18.2, -0.4];
const HILLS = (lng, lat) => 15 + 10 * Math.sin(lng * 2000) + 10 * Math.cos(lat * 1500);

/** A made-up project with one line of nine towers. */
function made(lengths = LENGTHS, turns = TURNS) {
  const { towers } = m.DOUBLE_CIRCUIT_230();
  const design = { ...m.EMPTY_DESIGN(), wires: { v230: { C: 1500, gwC: 1700, hotC: 1250, hotGwC: 1450 } }, towers, objectGap: 4, crossMin: { 69: 3 } };
  m.setActiveCrs(CRS);
  m.setActiveDesign(design);
  let at = [431000.25, 1652000.5];
  let h = 20;
  const pts = [at];
  lengths.forEach((l, i) => { if (i) h += turns[(i - 1) % turns.length]; at = [at[0] + l * Math.sin(h * Math.PI / 180), at[1] + l * Math.cos(h * Math.PI / 180)]; pts.push(at); });
  const ll = pts.map(([e, n]) => m.unprojectEN(CRS, e, n));
  const structures = Object.fromEntries(ll.map((p, i) => [`s${i + 1}`, { id: `s${i + 1}`, no: i + 1, defId: 'dc-deadend', voltage: 'v230', lng: p.lng, lat: p.lat, elev: 20 + ((i * 29) % 50), rotation: 0, manualRot: false, builtAt: 0 }]));
  const spans = Object.fromEntries(lengths.map((_, i) => [`c${i + 1}`, { id: `c${i + 1}`, a: `s${i + 1}`, b: `s${i + 2}`, voltage: 'v230', slotsA: [], slotsB: [], builtAt: 0 }]));
  const mid = (i, t) => ({ lng: ll[i].lng + (ll[i + 1].lng - ll[i].lng) * t, lat: ll[i].lat + (ll[i + 1].lat - ll[i].lat) * t });
  return {
    structures, spans, design, crs: CRS, mid, ground: [], explorer: m.EMPTY_EXPLORER(),
    zones: { z1: { id: 'z1', use: 'road', a: mid(1, 0.3), b: mid(1, 0.6) }, z2: { id: 'z2', use: 'farm', a: mid(4, 0.2), b: mid(5, 0.5) } },
    notes: { n1: { id: 'n1', kind: 'tree', a: mid(2, 0.4), height: 12 }, n2: { id: 'n2', kind: 'underground', st: `s${lengths.length + 1}`, length: 120, text: 'Cable' } },
    crossings: { x1: { id: 'x1', ...mid(3, 0.5), z: 30, kv: 69 } },
    sheet: { ...m.EMPTY_SHEET(), projectTitle: 'Example line', client: 'Example client', clientAddress: 'Example street 1', drawingNo: 'EX-001', prepared: 'AB', revisions: [{ rev: '0', text: 'For review', date: '2026-01-05' }] },
  };
}
/** The line as the profile panel hands it to the sheets. */
function drawn(p, route = Object.keys(p.structures), ground = HILLS) {
  const bare = m.computeProfile(route, p.structures, p.spans, ground, new Map(), { at: 'hot', zones: m.zonesOnSpans(p.structures, p.spans, p.zones) });
  const on = new Map(bare.spans.map((s) => [s.id, s]));
  return {
    profile: m.withNotes(bare, p.structures, p.notes),
    crossings: m.findCrossings(p.structures, p.spans, p.crossings, 'hot').flatMap((c) => { const s = on.get(c.span); return s ? [{ ...c, x: s.x0 + m.alongSpan(c, p.spans[c.span], p.structures, s.from) }] : []; }),
  };
}
const planOf = (p, sheet = p.sheet, set = undefined, d = drawn(p)) => m.planSheets(d.profile, d.crossings, sheet, set);
/** Each sheet as SVG text, without the picture of the logo and React's own ids. */
const render = (...a) => drawnSheets(...a).map((s) => s.replace(/data:image[^"]*/g, 'PIC').replace(/:R[^:"]*:/g, 'ID'));
function drawnSheets(p, sheet = p.sheet, set = undefined, more = {}) {
  const d = drawn(p);
  const plan = planOf(p, sheet, set, d);
  return plan.sheets.map((_, i) => m.renderToStaticMarkup(m.createElement(m.SheetSvg, {
    i, plan, info: sheet, crs: CRS, design: p.design, hot: m.hotValues(d.profile, p.spans), profile: d.profile, structures: p.structures, spans: p.spans, crossings: d.crossings, ...more,
  })));
}
const cuts = (plan) => plan.sheets.map((s) => [s.x0, s.x1]);
const texts = (svg) => [...svg.matchAll(/<text[^>]*>([^<]*)</g)].map((q) => q[1]);

// ------------------------------------------------------------------ nothing chosen

/** Length and code of each sheet. */
const GOLD = {
  fit: ['67498 6a961ee931722c47', '75716 f21999991c579d1c', '66907 442155e8662489e8'],
  scaled: ['79933 34f5313f0640fdc3', '77853 25e692bd89a6e7b5'],
};

test('without a set, a paper or anything hidden the sheets are what they always were', () => {
  const p = made();
  const code = (l) => l.map((s) => `${s.length} ${createHash('sha256').update(s).digest('hex').slice(0, 16)}`);
  // taken from the app before papers and sheet sets existed; a change here changes every printed sheet
  assert.deepEqual(code(render(p)), GOLD.fit);
  assert.deepEqual(code(render(p, { ...p.sheet, scaleH: 5000, scaleV: 500 })), GOLD.scaled);
  // a set that says nothing of its own draws the same
  assert.deepEqual(render(p, p.sheet, { line: 'c1' }), render(p));
  assert.deepEqual(cuts(planOf(p)), [[-100, 840], [800, 1740], [1700, 2640]]);
  assert.ok(!('sets' in m.readSheetInfo(plain(p.sheet))));
  assert.deepEqual(plain(m.readSheetInfo(plain(p.sheet))), plain(p.sheet));
  assert.equal(m.fileName({ project: 'A/B', from: 'T-001', to: 'T-009' }, { id: 'A3' }), 'A B - T-001 to T-009 - Plan and Profile');
});

// ------------------------------------------------------------------ cutting and numbering

test('own start, end, length and overlap', () => {
  const p = made();
  assert.deepEqual(cuts(planOf(p, p.sheet, { line: 'c1', start: 200, end: 1800, length: 700, overlap: 50 })), [[200, 900], [850, 1550], [1500, 1800]]);
  assert.deepEqual(cuts(planOf(p, p.sheet, { line: 'c1', start: 0, end: 1400, length: 700, overlap: 0 })), [[0, 700], [700, 1400]]);
  // a sliver at the end becomes a fifth of a sheet
  assert.deepEqual(cuts(planOf(p, p.sheet, { line: 'c1', start: 0, end: 1410, length: 700, overlap: 0 })), [[0, 700], [700, 1400], [1270, 1410]]);
  const plan = planOf(p, p.sheet, { line: 'c1', start: 200, end: 1800, length: 700, overlap: 50 });
  const { left, right } = plan.page.draw;
  assert.equal(plan.sheets[0].right, right);
  // the last one is narrower, at the same scale
  assert.ok(Math.abs((plan.sheets[2].right - left) / 300 - (right - left) / 700) < 1e-9);
  // an overlap larger than half a sheet still gets to the end
  assert.ok(planOf(p, p.sheet, { line: 'c1', length: 200, overlap: 5000 }).sheets.length < 40);
});
test('stations stay at the same place on a line numbered the other way or made longer', () => {
  const p = made();
  const set = { line: 'c1', from: 's1', to: 's9', start: 241.3, end: 1242.523 };
  const total = LENGTHS.reduce((a, b) => a + b);
  const back = drawn(p, Object.keys(p.structures).reverse()).profile;
  const s = m.stretchOf(set, back.stations, back.length);
  assert.ok(Math.abs(s.start - (total - 1242.523)) < 1e-3 && Math.abs(s.end - (total - 241.3)) < 1e-3);
  assert.deepEqual(m.stretchOf({ ...set, end: undefined }, back.stations, back.length).start, undefined);
  // two spans added before its beginning
  const longer = [{ id: 'new', x: 0 }, ...drawn(p).profile.stations.map((q) => ({ id: q.id, x: q.x + 100 }))];
  assert.deepEqual(m.stretchOf(set, longer, total + 100), { start: 341.3, end: 1342.523 });
  assert.match(m.stretchOf({ ...set, from: 'gone' }, back.stations, back.length).problem, /no longer on this line/);
  assert.match(m.stretchOf({ ...set, start: 9000, end: undefined }, drawn(p).profile.stations, total).problem, /whole line is drawn/);
});
test('sheet numbers, totals and drawing numbers', () => {
  const p = made();
  const set = { line: 'c1', first: 3, total: 12, number: 'EX-PP-{nnn}' };
  const plan = planOf(p, p.sheet, set);
  assert.deepEqual(plan.sheets.map((s) => s.no), [3, 4, 5]);
  assert.equal(m.numbersText(set, 3), '3 to 5 of 12');
  assert.equal(m.numbersText({ line: 'a', first: 3 }, 5), '3 to 7 of 7');
  assert.equal(m.numbersText(undefined, 1), '1 of 1');
  const t = texts(render(p, p.sheet, set)[1]);
  assert.ok(t.includes('4/12') && t.includes('EX-PP-004') && !t.includes('EX-001'));
  assert.deepEqual([m.drawingNo(undefined, 4, 'X'), m.drawingNo('PP-', 4, 'X'), m.drawingNo('{n} OF SET', 14, 'X'), m.drawingNo('A{nn}', 4, 'X')], ['X', 'PP-4', '14 OF SET', 'A04']);
});
test('match lines name the neighbour and one station, with and without overlap', () => {
  const p = made();
  for (const [overlap, x] of [[0, 900], [50, 875]]) {
    const set = { line: 'c1', start: 200, end: 1800, length: 700, overlap, match: true, first: 3 };
    const plan = planOf(p, p.sheet, set);
    assert.deepEqual([plan.sheets[0].before, plan.sheets[0].after], [undefined, { no: 4, x }]);
    assert.deepEqual(plan.sheets[1].before, { no: 3, x });
    assert.equal(plan.sheets[plan.sheets.length - 1].after, undefined);
    const [a, b] = render(p, p.sheet, set).map(texts);
    assert.ok(a.includes(`Match line, sheet 4, station 0+${x}`));
    assert.ok(b.includes(`Match line, sheet 3, station 0+${x}`));
  }
  assert.ok(!render(p).join().includes('Match line'));
});
test('the key plan stands in a space of its own in the side panel', () => {
  const p = made();
  for (const hide of [undefined, ['conductor', 'spotting', 'clearances', 'sag', 'legend']]) {
    const sheet = { ...p.sheet, hide };
    const svg = render(p, sheet, { line: 'c1', keyPlan: true })[1];
    const { panel, draw } = planOf(p, sheet, { line: 'c1', keyPlan: true }).page;
    const key = svg.slice(svg.indexOf('data-key-plan'), svg.indexOf('</g>', svg.indexOf('data-key-plan')));
    const xy = [...key.matchAll(/points="([^"]*)"/g)].flatMap((q) => q[1].split(' ').map((s) => s.split(',').map(Number)));
    assert.ok(xy.length > 10 && xy.every(([x, y]) => x > draw.right && x >= panel.x && x <= panel.x + panel.w && y > panel.top && y < panel.bottom));
    assert.match(key, /THIS SHEET, STATION 0\+800 TO 1\+740/);
  }
});
test('the form of a set reads stations and says what is wrong', () => {
  const p = made();
  const { stations, length } = drawn(p).profile;
  const line = { at: 'c1', stations, length };
  const blank = m.draftOf(undefined, line);
  assert.deepEqual(m.readDraft(blank, undefined, line), { set: { line: 'c1', from: 's1', to: 's9' }, errors: {} });
  const good = m.readDraft({ ...blank, start: '0+200', end: '1800', overlap: '0', first: '3', match: true }, undefined, line);
  assert.deepEqual(good, { set: { line: 'c1', from: 's1', to: 's9', start: 200, end: 1800, overlap: 0, first: 3, match: true }, errors: {} });
  assert.deepEqual(m.readDraft(m.draftOf(good.set, line), good.set, line).set, good.set);
  assert.deepEqual(Object.keys(m.readDraft({ ...blank, start: 'x', end: '99999', length: '10', overlap: '-1', first: '0', total: '1.5' }, undefined, line).errors), ['start', 'end', 'length', 'overlap', 'first', 'total']);
  assert.ok(m.readDraft({ ...blank, start: '500', end: '400' }, undefined, line).errors.end);
});

// ------------------------------------------------------------------ saved sets

test('a damaged set loses only what is wrong, and never invents an issue', () => {
  const issued = { date: '2026-02-01', rev: '1', sheets: ['abc', 'def'], cuts: 'x1' };
  const good = { line: 'c1', from: 's1', to: 's9', start: 10, end: 500, length: 700, overlap: 0, first: 3, total: 12, number: 'A-{n}', match: true, keyPlan: true, printMark: true, issued };
  assert.deepEqual(m.readSets(plain([good])), [good]);
  assert.deepEqual(m.readSheetInfo(plain({ ...m.EMPTY_SHEET(), sets: [good], paper: 'A1', hide: ['map', 'bogus'] })).sets, [good]);
  for (const bad of [null, 5, 'x', {}, [null, 7, {}, { line: 3 }]]) assert.equal(m.readSets(bad), undefined);
  assert.deepEqual(m.readSets([{ line: 'c1', start: 'a', end: -5, length: 1, overlap: 1e9, first: 0, total: 2.5, number: 7, match: 1, keyPlan: 'yes', from: {} }]), [{ line: 'c1' }]);
  assert.deepEqual(m.readSets([{ line: 'c1', start: 500, end: 400 }]), [{ line: 'c1' }]);
  assert.equal(m.readSets([{ line: 'c1', first: 2 }, { line: 'c1', first: 3 }]).length, 1);
  for (const wrong of [{ date: '1 May' }, { sheets: [] }, { sheets: ['abc', 5] }, { cuts: null }, { date: '2026-99-99' }]) assert.equal(m.readSets([{ line: 'c1', issued: { ...issued, ...wrong } }])[0].issued, undefined);
  const info = m.readSheetInfo({ paper: 'A9', hide: 'map' });
  assert.ok(!('paper' in info) && !('hide' in info));
});
test('a set stays with its line', () => {
  const line = { spans: ['c1', 'c2', 'c3'], route: ['s1', 's2', 's3', 's4'] };
  const has = (id) => ['c1', 'c2', 'c3', 'c9'].includes(id);
  const a = { line: 'c2' };
  assert.equal(m.setOf(line, [{ line: 'c9' }, a], has), a);
  // the span it was kept under is gone, both ends are still there
  const b = { line: 'old', from: 's1', to: 's4' };
  assert.equal(m.setOf(line, [b], has), b);
  assert.equal(m.setOf(line, [{ ...b, to: 's7' }], has), undefined);
  // another line between the same ends keeps its own
  assert.equal(m.setOf(line, [{ ...b, line: 'c9' }], has), undefined);
  assert.deepEqual(m.putSet([a, { line: 'c3' }, { line: 'c9' }], line, { line: 'c1' }, a), [{ line: 'c9' }, { line: 'c1' }]);
  assert.equal(m.putSet([a], line, null, a), undefined);
});

// ------------------------------------------------------------------ issued

/** The project with its line marked as issued today. */
function issue(p, set = {}) {
  const base = { line: 'c1', from: 's1', to: 's9', ...set };
  const sheet = { ...p.sheet, sets: [base] };
  const { line } = m.lineOf('c1', p.sheet, p);
  const issued = m.issueNow({ line, set: base }, sheet, p, new Date(2026, 1, 3, 12));
  return { ...p, sheet: { ...p.sheet, sets: [{ ...base, issued }] } };
}
const state = (p) => m.sheetSetFacts(p.sheet, p).rows[0].changed;
const setIn = (p, k, id, v) => ({ ...p, [k]: { ...p[k], [id]: { ...p[k][id], ...v } } });

test('issued sheets keep the day and the revision, and nothing changes by itself', () => {
  const p = issue(made());
  const { issued } = p.sheet.sets[0];
  assert.deepEqual([issued.date, issued.rev, issued.sheets.length], ['2026-02-03', '0', 3]);
  assert.equal(m.issueText(issued), '2026-02-03, Rev 0');
  assert.equal(state(p), false);
  const saved = { ...p, sheet: m.readSheetInfo(plain(p.sheet)) };
  assert.equal(state(saved), false);
  const f = m.sheetSetFacts(p.sheet, p);
  assert.deepEqual([f.lines, f.sets, f.issued, f.outOfDate, f.lost.length], [1, 1, 1, 0, 0]);
  assert.equal(m.sheetSetFacts(p.sheet, p), f);
  assert.equal(m.changesOf(m.lineOf('c4', p.sheet, p), p.sheet, p), false);
});
test('what does not show leaves the issue as it is', () => {
  const p = issue(made());
  const same = {
    hidden: { ...p, explorer: { ...p.explorer, hidden: { 's:s2': true } } },
    named: { ...p, explorer: { ...p.explorer, lines: { c1: { name: 'North line' } } } },
    remarks: setIn(p, 'structures', 's2', { list: { remarks: 'x', soil: 'clay' } }),
    survey: { ...p, design: { ...p.design, rowGap: 30, record: { notes: 'x' } } },
    owner: setIn(p, 'crossings', 'x1', { owner: 'Someone' }),
    mark: { ...p, sheet: { ...p.sheet, sets: [{ ...p.sheet.sets[0], printMark: true }] } },
    otherSet: { ...p, sheet: { ...p.sheet, sets: [...p.sheet.sets, { line: 'c77', first: 4 }] } },
    farLine: { ...p, structures: { ...p.structures, f1: { ...p.structures.s1, id: 'f1', no: 80, lat: p.structures.s1.lat + 0.5 }, f2: { ...p.structures.s2, id: 'f2', no: 81, lat: p.structures.s2.lat + 0.5 } }, spans: { ...p.spans, f: { ...p.spans.c1, id: 'f', a: 'f1', b: 'f2' } } },
  };
  for (const [k, q] of Object.entries(same)) assert.equal(m.sheetSetFacts(q.sheet, q).rows.find((r) => r.line.spans.includes('c1')).changed, false, k);
});
/** The sheets as they can be seen: of the plan strip only what lies on it. The terrain model is not loaded. */
function visible(p) {
  m.setActiveDesign(p.design);
  m.useStore.setState({ design: p.design, structures: p.structures, spans: p.spans });
  const { line, set } = m.lineOf('c5', p.sheet, p);
  const d = drawn(p, line.route, none);
  const plan = m.planSheets(d.profile, d.crossings, p.sheet, set);
  const on = ([ax, ay], [bx, by], [l, t, r, b]) => {
    let [lo, hi] = [0, 1];
    for (const [v, q, min, max] of [[ax, bx - ax, l, r], [ay, by - ay, t, b]]) {
      if (!q) { if (v < min || v > max) return false; continue; }
      lo = Math.max(lo, Math.min((min - v) / q, (max - v) / q));
      hi = Math.min(hi, Math.max((min - v) / q, (max - v) / q));
    }
    return lo < hi;
  };
  return plan.sheets.map((part, i) => {
    const svg = m.renderToStaticMarkup(m.createElement(m.SheetSvg, { i, plan, info: p.sheet, crs: CRS, design: p.design, hot: m.hotValues(d.profile, p.spans), profile: d.profile, structures: p.structures, spans: p.spans, crossings: d.crossings })).replace(/:R[^:"]*:/g, 'ID');
    if (!plan.page.shows('map')) return svg;
    const { left, mapTop, mapBottom } = plan.page.draw;
    const a = svg.indexOf(`<rect data-cad="skip" x="${left}" y="${mapTop}"`);
    const b = svg.indexOf('Imagery', a);
    assert.ok(a > 0 && b > a);
    const strip = svg.slice(a, b).replace(/<polyline([^>]*)points="([^"]*)"([^>]*)><\/polyline>/g, (_, q, pts, w) => {
      const l = pts.split(' ').map((v) => v.split(',').map(Number));
      return l.slice(1).flatMap((v, k) => (on(l[k], v, [left, mapTop, part.right, mapBottom]) ? [`${q}${w}${l[k]} ${v}`] : [])).join('|');
    }).replace(/<g[^>]*Right of Way Plan[^>]*><\/g>/g, '');
    return svg.slice(0, a) + strip + svg.slice(b);
  });
}
/** The sheets that look different, and the ones reported as changed. */
function compare(p, q) {
  const [a, b] = [visible(p), visible(q)];
  const all = b.map((_, i) => i);
  const f = m.sheetSetFacts(q.sheet, q).rows.find((r) => r.line.spans.includes('c5'));
  m.setActiveDesign(p.design);
  return { drawn: a.length === b.length ? all.filter((i) => a[i] !== b[i]) : all, said: f.changed === false ? [] : f.changed === 'all' ? all : f.changed };
}
/** Another line of one span, by places given as metres along and to the left of one of our spans. */
function withLine(p, [from, to], ends, more = {}) {
  const [a, b] = [p.structures[from], p.structures[to]];
  const [ex, ny] = [(b.lng - a.lng) * 107000, (b.lat - a.lat) * 110600];
  const l = Math.hypot(ex, ny);
  const at = (id, no, [x, y]) => ({ ...a, id, no, lng: a.lng + ((ex * x - ny * y) / l) / 107000, lat: a.lat + ((ny * x + ex * y) / l) / 110600 });
  return { ...p, structures: { ...p.structures, f1: at('f1', 80, ends[0]), f2: at('f2', 81, ends[1]) }, spans: { ...p.spans, f: { ...p.spans.c1, id: 'f', a: 'f1', b: 'f2' } }, ...more };
}

test('a sheet is reported as changed exactly when it looks different', () => {
  const p = issue(made());
  const key = issue(made(), { keyPlan: true });
  const part = issue(made(), { start: 0, end: 700, match: true });
  const fixed = (() => { const q = made(); return issue({ ...q, sheet: { ...q.sheet, scaleV: 1000 } }); })();
  const bare = (() => { const q = made(); return issue({ ...q, sheet: { ...q.sheet, hide: ['map', 'legend', 'blocks'] } }); })();
  const near = (() => { const q = made(); return issue(withLine(q, ['s1', 's2'], [[0, 100], [240, 100]])); })();
  const s9 = ['s9', 's8'];
  const zone = (q, use, i, a, b) => ({ ...q, zones: { ...q.zones, z3: { id: 'z3', use, a: q.mid(i, a), b: q.mid(i, b) } } });
  const low = (() => { const q = made(); q.notes.n1.height = 2; return issue(q); })();
  const edits = [
    ['nothing', p, { ...p }],
    ['across, 60 m past the end', p, withLine(p, s9, [[-60, -80], [-60, 80]])],
    ['across, 150 m past the end', p, withLine(p, s9, [[-150, -80], [-150, 80]])],
    ['across, 900 m past the end', p, withLine(p, s9, [[-900, -80], [-900, 80]])],
    ...[100, 130, 150, 170, 400].map((d) => [`beside at ${d} m`, p, withLine(p, ['s1', 's2'], [[0, d], [240, d]])]),
    ...[130, 160].map((d) => [`beside at ${-d} m`, p, withLine(p, ['s4', 's5'], [[0, -d], [340, -d]])]),
    ['the other line has a corridor of its own', near, (() => { const at = (id) => ({ lng: near.structures[id].lng, lat: near.structures[id].lat }); return { ...near, design: { ...near.design, corridor: [{ id: 'k', a: at('f1'), b: at('f2'), left: 40, right: 8 }] } }; })()],
    ['our own corridor', p, { ...p, design: { ...p.design, corridor: [{ id: 'k', a: p.mid(0, 0), b: p.mid(0, 0.5), left: 12, right: 9 }] } }],
    ['last tower raised, fitted scale', p, setIn(p, 'structures', 's9', { elev: 160 })],
    ['last tower raised, fixed scale', fixed, setIn(fixed, 'structures', 's9', { elev: 80 })],
    ['a tree too close, the first', low, setIn(low, 'notes', 'n1', { height: 60 })],
    ['a tree too close without a legend', bare, setIn(bare, 'notes', 'n1', { height: 60 })],
    ['last tower renamed', p, setIn(p, 'structures', 's9', { name: 'Gantry' })],
    ['last tower renamed, key plan', key, setIn(key, 'structures', 's9', { name: 'Gantry' })],
    ['first tower renamed, key plan', key, setIn(key, 'structures', 's1', { name: 'Gantry' })],
    ['middle tower renamed, key plan', key, setIn(key, 'structures', 's2', { name: 'Middle' })],
    ['tower past the end of the set moved', part, setIn(part, 'structures', 's4', { lat: part.structures.s4.lat + 0.0002 })],
    ['far tower renamed', part, setIn(part, 'structures', 's9', { name: 'X' })],
    ['a few centimetres to the side', p, setIn(p, 'structures', 's5', { lng: p.structures.s5.lng + 0.000001 })],
    ['crossing renamed', p, setIn(p, 'crossings', 'x1', { note: 'Example' })],
    ['hidden on the map', p, { ...p, explorer: { ...p.explorer, hidden: { 's:s2': true } } }],
  ];
  const wrong = edits.flatMap(([name, a, b]) => { const c = compare(a, b); return JSON.stringify(c.drawn) === JSON.stringify(c.said) ? [] : [`${name}: looks different ${c.drawn}, reported ${c.said}`]; });
  assert.deepEqual(wrong, []);
  // the height of the land use band moves labels on any sheet, so all of them count as changed
  const band = compare(fixed, zone(fixed, 'farm', 1, 0.4, 0.8));
  assert.ok(band.drawn.length > 0 && band.said.length === 3);
  // the comparison itself sees something, and not always
  assert.deepEqual(compare(p, edits[2][2]).drawn, [2]);
  assert.deepEqual(compare(p, edits[3][2]).drawn, []);
});
test('terrain that loads later changes nothing', () => {
  const p = issue(made());
  assert.equal(state(p), false);
  // the same codes whatever the profile on screen was worked out with
  assert.notDeepEqual(drawn(p).profile.spans[0].pts, drawn(p, undefined, none).profile.spans[0].pts);
  assert.deepEqual(m.changesOf(m.lineOf('c1', p.sheet, p), p.sheet, p), false);
});
test('every input that shows changes the issue, on the sheets that show it', () => {
  const p = issue(made());
  const put = (k, v) => ({ ...p, sheet: { ...p.sheet, [k]: v } });
  const set = (v) => ({ ...p, sheet: { ...p.sheet, sets: [{ ...p.sheet.sets[0], ...v }] } });
  const design = (v) => { const d = { ...p.design, ...v }; m.setActiveDesign(d); const out = state({ ...p, design: d }); m.setActiveDesign(p.design); return out; };
  const { mid } = p;
  assert.deepEqual(state(setIn(p, 'structures', 's2', { elev: 21 })), [0]);
  assert.deepEqual(state(setIn(p, 'structures', 's9', { name: 'Gantry' })), [2]);
  assert.deepEqual(state(setIn(p, 'structures', 's1', { typeCode: 'QQ' })), [0]);
  assert.ok(state(setIn(p, 'structures', 's5', { heightM: 61 })));
  assert.deepEqual(state(setIn(p, 'spans', 'c1', { hotC: 1000 })), [0]);
  assert.deepEqual(state(setIn(p, 'crossings', 'x1', { z: 31 })), [1]);
  assert.deepEqual(state(setIn(p, 'crossings', 'x1', { note: 'Example 69' })), [1]);
  assert.deepEqual(state(setIn(p, 'notes', 'n1', { height: 13 })), [0]);
  assert.deepEqual(state(setIn(p, 'notes', 'n2', { length: 130 })), [2]);
  assert.deepEqual(state({ ...p, notes: { n1: p.notes.n1 } }), 'all'); // the legend loses a line
  assert.ok(state(setIn(p, 'zones', 'z1', { b: mid(1, 0.7) })));
  assert.equal(design({ wires: { v230: { ...p.design.wires.v230, clearance: 11 } } }), 'all');
  assert.equal(design({ wires: { v230: { ...p.design.wires.v230, hotC: 1200 } } }), 'all');
  assert.equal(design({ towers: p.design.towers.slice(1) }), 'all');
  assert.equal(design({ objectGap: 5 }), 'all');
  assert.ok(design({ corridor: [{ id: 'k', a: mid(0, 0), b: mid(0, 0.5), left: 12, right: 9 }] }));
  for (const [k, v] of [['client', 'Other client'], ['checked', 'CD'], ['drawingNo', 'EX-2'], ['clearances', 'Over roads | 9 m'], ['paper', 'A2'], ['scaleH', 5000], ['scaleV', 500], ['hide', ['map']], ['revisions', [...p.sheet.revisions, { rev: '1', text: '', date: '' }]]]) assert.equal(state(put(k, v)), 'all', k);
  for (const v of [{ first: 2 }, { total: 9 }, { number: 'B-{n}' }, { start: 100 }, { overlap: 60 }, { length: 700 }, { match: true }, { keyPlan: true }]) assert.ok(state(set(v)), JSON.stringify(v));
  // surveyed ground under one span
  const q = mid(0, 0.5);
  m.setActiveGround([[q.lng, q.lat, 33]]);
  assert.deepEqual(state({ ...p, ground: [[q.lng, q.lat, 33]] }), [0]);
  m.setActiveGround([]);
  assert.equal(state({ ...p, ground: [] }), false);
});
test('another line beside this one shows on the plan strip', () => {
  const p = issue(made());
  const at = (id, no, t, d) => ({ ...p.structures.s1, id, no, lng: p.mid(0, t).lng + d, lat: p.mid(0, t).lat });
  const q = { ...p, structures: { ...p.structures, f1: at('f1', 80, 0.2, 0.0004), f2: at('f2', 81, 0.6, 0.0004) }, spans: { ...p.spans, f: { ...p.spans.c1, id: 'f', a: 'f1', b: 'f2' } } };
  const f = m.sheetSetFacts(q.sheet, q);
  assert.equal(f.lines, 2);
  assert.deepEqual(f.rows.find((r) => r.line.spans.includes('c1')).changed, [0]);
});
test('the mark is only printed when it is asked for', () => {
  const p = made();
  assert.ok(!render(p).join().includes('data-mark'));
  const out = render(p, p.sheet, undefined, { mark: (i) => (i === 1 ? 'CHANGED SINCE' : null) });
  assert.deepEqual(out.map((s) => s.includes('CHANGED SINCE')), [false, true, false]);
});

// ------------------------------------------------------------------ paper

test('larger paper holds more metres at the same scale, and everything stays on it', () => {
  const p = made([...LENGTHS, ...LENGTHS, ...LENGTHS]);
  const many = Array.from({ length: 40 }, (_, i) => `Item ${i} | value ${i} | another value ${i}`).join('\n');
  const sheet = { ...p.sheet, conductor: many, spotting: many, sag: many, clearances: many, scaleH: 4000 };
  const wide = {};
  for (const paper of ['A3', 'A2', 'A1']) {
    const { w, h } = m.PAPERS[paper];
    const plan = planOf(p, { ...sheet, paper });
    assert.equal(plan.scaleH, 4000);
    wide[paper] = plan.sheets[0].x1 - plan.sheets[0].x0;
    assert.ok(Math.abs(((plan.page.draw.right - plan.page.draw.left) / 1000) * 4000 - wide[paper]) < 1e-6);
    const set = { line: 'c1', keyPlan: true, match: true };
    const svg = drawnSheets(p, { ...sheet, paper }, set)[0];
    assert.match(svg, new RegExp(`viewBox="0 0 ${w} ${h}"`));
    assert.ok(texts(svg).some((t) => t.endsWith(`(${paper})`)) && ['CONDUCTOR DETAILS', 'TOWER SPOTTING DATA', 'CLEARANCES', 'SAG TEMPLATE DATA', 'LEGENDS'].every((t) => texts(svg).includes(t)));
    // as CAD parts every place is in millimetres on the paper
    const tree = parse(svg);
    const prims = m.sheetPrims(tree, { layer: 'x', measure: (s, size) => s.length * size * 0.5 });
    const pts = prims.flatMap((q) => (q.k === 'line' ? q.pts : q.k === 'circle' ? [q.c] : q.k === 'text' ? [q.at] : q.k === 'fill' ? q.rings.flat() : []));
    assert.ok(pts.length > 500 && pts.every(([x, y]) => x >= 5.9 && x <= w - 5.9 && y >= 5.9 && y <= h - 5.9), paper);
    // texts of the title block keep their size
    assert.match(svg, />PROJECT TITLE</);
    const size = (s) => new RegExp('font-size="([\\d.]+)"[^>]*>PROJECT TITLE<').exec(s)[1];
    assert.equal(size(svg), size(render(p)[0]));
  }
  assert.ok(wide.A3 < wide.A2 && wide.A2 < wide.A1);
  const fit = (paper) => { const q = planOf(p, { ...p.sheet, paper }); return [q.scaleH, q.sheets.length]; };
  assert.equal(fit('A1')[0], fit('A3')[0]);
  assert.ok(fit('A1')[1] < fit('A2')[1] && fit('A2')[1] < fit('A3')[1]);
  assert.equal(m.fileName({ project: 'P', from: 'a', to: 'b' }, { id: 'A1' }), 'P - a to b - Plan and Profile A1');
});
test('what is hidden is gone and gives its room to the drawing', () => {
  const p = made();
  const all = planOf(p).page.draw;
  const bare = planOf(p, { ...p.sheet, hide: ['conductor', 'spotting', 'clearances', 'sag', 'legend', 'map', 'blocks'] }).page;
  assert.equal(bare.panel, null);
  assert.ok(bare.draw.right > all.right && bare.draw.top < all.top && bare.draw.bottom === all.mapBottom);
  const t = texts(render(p, { ...p.sheet, hide: ['legend', 'spotting', 'blocks'] })[0]);
  assert.ok(!t.includes('LEGENDS') && !t.includes('TOWER SPOTTING DATA') && t.includes('CLEARANCES') && !t.some((q) => q.startsWith('sta=')));
  assert.ok(!render(p, { ...p.sheet, hide: ['map'] })[0].includes('Imagery'));
});
test('a DWG of larger paper is written', () => {
  const p = made();
  const prims = drawnSheets(p, { ...p.sheet, paper: 'A2' }).map((s) => m.sheetPrims(parse(s), { layer: 'x', measure: (q, size) => q.length * size * 0.5 }));
  const { w, h } = m.PAPERS.A2;
  assert.ok(m.buildSheetsDwg(prims, { w, h, gap: 20 }).length > 10_000);
});

/** SVG text as the tree the DWG is read from. */
function parse(svg) {
  const root = { tag: 'root', attrs: {}, kids: [] };
  const open = [root];
  const plainText = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
  for (const [, end, tag, attrs, alone, text] of svg.matchAll(/<(\/?)([\w-]+)([^>]*?)(\/?)>|([^<]+)/g)) {
    const top = open[open.length - 1];
    if (text != null) top.kids.push(plainText(text));
    else if (end) open.pop();
    else {
      const el = { tag, attrs: Object.fromEntries([...attrs.matchAll(/([\w:-]+)="([^"]*)"/g)].map((a) => [a[1], plainText(a[2])])), kids: [] };
      top.kids.push(el);
      if (!alone) open.push(el);
    }
  }
  return root.kids[0];
}

// ------------------------------------------------------------------ layouts and templates

test('a layout round trip holds nothing of the project', () => {
  const p = made();
  const sheet = {
    ...p.sheet, company: 'Example Works', clientLogo: 'data:image/png;base64,AAAA', drawingTitle: 'PLAN', scaleH: 2000, paper: 'A2', hide: ['sag', 'map'], projectTitle: 'SECRET-TITLE', projectId: 'SECRET-ID', location: 'SECRET-PLACE',
    drawingNo: 'SECRET-NO', prepared: 'SECRET-P', checked: 'SECRET-C', approved: 'SECRET-A', revisions: [{ rev: '1', text: 'SECRET-REV', date: '' }], conductor: 'SECRET-TABLE | 1', sets: [{ line: 'SECRET-LINE' }],
  };
  const l = m.makeLayout('Client A', sheet);
  assert.ok(!JSON.stringify(l).includes('SECRET'));
  const back = m.readLayoutFile(m.layoutFile(l), 'a.json');
  assert.deepEqual({ ...back, id: '' }, { ...l, id: '' });
  // put into another project
  const other = { ...m.EMPTY_SHEET(), client: 'Old client', drawingNo: 'KEEP', prepared: 'KEEP', hide: ['legend'], sets: [{ line: 'c1' }], sag: 'KEEP | 1' };
  assert.deepEqual(m.replacedTexts(l, other), ['client']);
  const now = m.applyLayout(l, other);
  assert.deepEqual([now.client, now.company, now.paper, now.hide, now.scaleH], ['Example client', 'Example Works', 'A2', ['sag', 'map'], 2000]);
  assert.deepEqual([now.drawingNo, now.prepared, now.sag, now.sets], ['KEEP', 'KEEP', 'KEEP | 1', [{ line: 'c1' }]]);
  // one for A3 with everything shown takes the paper and what was hidden back
  const usual = m.applyLayout(m.makeLayout('Usual', m.EMPTY_SHEET()), now);
  assert.ok(!('paper' in usual) && !('hide' in usual));
  assert.deepEqual(m.replacedTexts(m.makeLayout('Usual', m.EMPTY_SHEET()), now), ['company', 'client', 'clientAddress', 'clientLogo', 'drawingTitle']);
});
test('damaged layouts are refused, and storage says when it is full', () => {
  assert.match(m.readLayoutFile('{', 'a.json'), /not a sheet layout/);
  const file = JSON.parse(m.layoutFile(m.makeLayout('A', { ...m.EMPTY_SHEET(), paper: 'A1' })));
  assert.match(m.readLayoutFile(JSON.stringify({ ...file, layout: { ...file.layout, sheet: { ...file.layout.sheet, paper: 'A9' } } }), 'a.json'), /damaged/);
  assert.match(m.readLayoutFile(JSON.stringify({ ...file, version: 9 }), 'a.json'), /newer version/);
  kept.clear();
  const add = (l) => m.changeLayouts((k) => ({ ...k, list: [l, ...k.list] }));
  for (let i = 0; i < m.MAX_LAYOUTS; i++) assert.equal(add(m.makeLayout(`L${i}`, m.EMPTY_SHEET())), null);
  assert.match(add(m.makeLayout('more', m.EMPTY_SHEET())), /room for 30/);
  assert.equal(m.loadLayouts().list.length, 30);
  full = true;
  assert.match(m.changeLayouts((k) => ({ ...k, list: [] })), /storage is full/);
  full = false;
  kept.clear();
  const logo = `data:image/png;base64,${'A'.repeat(390_000)}`;
  for (let i = 0; i < 3; i++) assert.equal(add(m.makeLayout(`L${i}`, { ...m.EMPTY_SHEET(), clientLogo: logo })), null);
  assert.match(add(m.makeLayout('L4', { ...m.EMPTY_SHEET(), clientLogo: logo })), /too much/);
  kept.set('phgrid.sheetLayouts.v1', JSON.stringify([{ name: 'ok', sheet: {} }, 5]));
  assert.deepEqual([m.loadLayouts().list.length, m.loadLayouts().unread], [1, [5]]);
  kept.clear();
});
test('a template holds the paper and what is shown, never a sheet set', () => {
  const src = { design: m.EMPTY_DESIGN(), crs: 'auto', columns: { order: [], shown: [], width: {} }, sheet: { ...m.EMPTY_SHEET(), paper: 'A1', hide: ['map'], sets: [{ line: 'c1' }] } };
  const t = m.makeTemplate('T', ['sheet'], src);
  assert.deepEqual([t.sheet.paper, t.sheet.hide, 'sets' in t.sheet], ['A1', ['map'], false]);
  const own = [{ line: 'c5' }];
  assert.deepEqual([m.applyTemplate(t, { ...src, sheet: { ...m.EMPTY_SHEET(), sets: own } }).sheet].map((s) => [s.paper, s.sets])[0], ['A1', own]);
  const plainT = m.makeTemplate('T', ['sheet'], { ...src, sheet: m.EMPTY_SHEET() });
  assert.ok(!('paper' in m.applyTemplate(plainT, src).sheet));
});

test('deleting an end tower keeps the set and its issue with the line', () => {
  const p = issue(made(), { ends: ['c1', 'c8'] });
  const without = (st, sp) => { const { [st]: _a, ...structures } = p.structures; const { [sp]: _b, ...spans } = p.spans; return { ...p, structures, spans }; };
  for (const q of [without('s1', 'c1'), without('s9', 'c8')]) {
    const f = m.sheetSetFacts(q.sheet, q);
    assert.deepEqual([f.sets, f.issued, f.outOfDate, f.lost.length], [1, 1, 1, 0]);
  }
  const set = { line: 'gone', from: 'a', to: 'b' };
  const [l1, l2, l3] = [{ spans: ['x'], route: ['b', 'c'] }, { spans: ['y'], route: ['b', 'd'] }, { spans: ['z'], route: ['e', 'f'] }];
  const has = (q) => 'xyz'.includes(q);
  assert.equal(m.setOf(l1, [set], has, [l1, l3]), set);
  // two lines could be meant, or one that has a set already
  assert.equal(m.setOf(l1, [set], has, [l1, l2]), undefined);
  assert.equal(m.setOf(l1, [set, { line: 'y' }], has, [l1, l2]), set);
  // another line at the same station is not the line that was deleted
  assert.equal(m.setOf(l1, [{ ...set, ends: ['p', 'q'] }], has, [l1]), undefined);
  assert.equal(m.setOf(l1, [{ ...set, ends: ['p', 'x'] }], has, [l1, l2]).line, 'gone');
  assert.deepEqual(m.readSets([{ ...set, ends: ['p', 'q'] }, { line: 'k', ends: ['p', 3] }]), [{ ...set, ends: ['p', 'q'] }, { line: 'k' }]);
});
test('of two spans between the same structures, the second is not offered to open', () => {
  const p = made();
  const { c5 } = p.spans;
  const q = { ...p, spans: { ...p.spans, z: { ...c5, id: 'z', voltage: 'v69', a: c5.b, b: c5.a } }, sheet: { ...p.sheet, sets: [{ line: 'c5', first: 10 }, { line: 'z', first: 50 }] } };
  const { rows } = m.sheetSetFacts(q.sheet, q);
  assert.deepEqual(rows.map((r) => [r.at, !!r.behind]), [['c1', false], ['c5', false], ['z', true], ['c6', false]]);
  // the rows say what is true for each
  assert.deepEqual(rows.slice(1, 3).map((r) => r.plan.sheets[0].no), [10, 50]);
  m.useStore.setState({ structures: q.structures, spans: q.spans, sheet: q.sheet });
  assert.deepEqual(m.sheetNumbers(['s5', 's6']), [[10], [10]]);
});
test('a set that makes too many sheets is refused with their number', () => {
  const p = made(Array.from({ length: 400 }, () => 400), [2, -2]);
  const { profile, crossings } = drawn(p);
  const set = { line: 'c1', length: 50 };
  const n = m.countSheets(profile, p.sheet, set);
  assert.ok(n > m.MAX_SHEETS);
  const plan = m.planSheets(profile, crossings, p.sheet, set);
  assert.equal(plan.sheets.length, m.MAX_SHEETS);
  assert.match(plan.problem, new RegExp(`This makes ${n.toLocaleString('en-US')} sheets`));
  const line = { route: Object.keys(p.structures), spans: Object.keys(p.spans) };
  assert.match(m.issueNow({ line, set }, p.sheet, p, new Date()), /can have 2,000 at most/);
  // the longest record that is made comes back
  const issued = { date: '2026-02-03', rev: '', cuts: 'a', sheets: Array.from({ length: m.MAX_SHEETS }, () => 'abc') };
  assert.deepEqual(m.readSets([{ line: 'c1', issued }])[0].issued, issued);
  // without a set nothing is cut off
  assert.ok(m.cutLine(200_000, 57).length > m.MAX_SHEETS);
});
test('saving the form keeps values nobody touched', () => {
  const p = made();
  const { stations, length } = drawn(p).profile;
  const line = { at: 'c1', ends: ['c1', 'c8'], stations, length };
  for (const v of [{ overlap: 33.335 }, { length: 333.333 }, { start: 100.1254 }, { start: 100.1254, end: 1800.7777 }]) {
    const q = issue(p, { ends: ['c1', 'c8'], ...v });
    const was = q.sheet.sets[0];
    const again = m.readDraft({ ...m.draftOf(was, line), printMark: true }, was, line);
    assert.deepEqual(again, { set: { ...was, printMark: true }, errors: {} });
    assert.equal(state({ ...q, sheet: { ...q.sheet, sets: [again.set] } }), false);
  }
  const was = { line: 'c1', from: 's1', to: 's9', start: 100.1254, end: 1800.7777 };
  assert.deepEqual([m.readDraft({ ...m.draftOf(was, line), end: '1700' }, was, line).set].map((q) => [q.start, q.end]), [[100.1254, 1700]]);
  // an emptied field is a change
  assert.equal(m.readDraft({ ...m.draftOf(was, line), start: '' }, was, line).set.start, undefined);
  // the line runs the other way now: untouched stations stay counted from where they were
  const back = drawn(p, Object.keys(p.structures).reverse()).profile;
  const turned = { at: 'c1', stations: back.stations, length: back.length };
  const kept2 = m.readDraft(m.draftOf(was, turned), was, turned).set;
  assert.deepEqual([kept2.from, kept2.start, kept2.end], ['s1', 100.1254, 1800.7777]);
});
test('a closed line has one route for its set, whichever span opened it', () => {
  const p = made();
  const ids = ['s1', 's2', 's3', 's4'];
  const structures = Object.fromEntries(ids.map((q) => [q, p.structures[q]]));
  const spans = Object.fromEntries(ids.map((a, i) => [`c${i + 1}`, { ...p.spans.c1, id: `c${i + 1}`, a, b: ids[(i + 1) % 4] }]));
  const q = { ...p, structures, spans, notes: {}, zones: {}, crossings: {} };
  const routes = ids.map((_, i) => m.lineRoute({ kind: 'span', id: `c${i + 1}` }, structures, spans).join());
  assert.ok(new Set(routes).size > 1);
  const row = m.sheetSetFacts(q.sheet, q).rows[0];
  for (const id of Object.keys(spans)) {
    const { line } = m.lineOf(id, q.sheet, q);
    const shown = m.drawnLine(line, q, HILLS).profile;
    assert.deepEqual(shown.stations.map((s) => s.id), row.line.route);
    assert.deepEqual(shown.spans.map((s) => s.id).sort(), Object.keys(spans));
    assert.deepEqual(m.planSheets(shown, [], q.sheet).sheets.map((s) => [s.x0, s.x1]), row.plan.sheets.map((s) => [s.x0, s.x1]));
  }
});
test('a revision typed as "Rev 2" is not written twice', () => {
  for (const [rev, text] of [['2', 'Rev 2'], ['Rev 2', 'Rev 2'], ['REV B', 'REV B'], ['', 'no revision']]) assert.equal(m.issueText({ date: '2026-02-03', rev }), `2026-02-03, ${text}`);
});
test('with a set, station labels and structure names stay inside the drawing and off the credit', () => {
  const p = made();
  let turned = 0;
  let names = 0;
  for (const [paper, set] of [['A3', { length: 900 }], ['A3', { start: 0, end: 900 }], ['A3', { length: 700, overlap: 0 }], ['A2', {}], ['A1', { length: 1200 }]]) {
    const sheet = { ...p.sheet, paper };
    const one = { line: 'c1', ...set };
    const plan = planOf(p, sheet, one);
    assert.equal(plan.page.id, paper);
    drawnSheets(p, sheet, one).forEach((svg, i) => {
      const { left, top, mapTop, mapBottom } = plan.page.draw;
      const { right } = plan.sheets[i];
      const u = m.U;
      for (const [, x, y, w] of svg.matchAll(/<text[^>]*transform="translate\(([-\d.]+) ([-\d.]+)\) rotate\(-90\)"[^>]*>([^<]+)</g)) {
        // station labels, and names of structures that stand close together
        if (!(Math.abs(y - (top + u * 0.4)) < 1e-6 && /^-?\d+$/.test(w)) && !/^T-\d+$/.test(w)) continue;
        turned++;
        assert.ok(+x <= right + 1e-6 && +x - u * 0.7 >= left - u * 0.5, `${paper} sheet ${i + 1}: ${w} at ${x}`);
      }
      for (const [, x, y, w] of svg.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"[^>]*>(T-\d+)</g)) {
        const tw = w.length * u * 0.55;
        const map = +y > mapTop && +y < mapBottom;
        if (!map && (+y < top || +y > mapTop)) continue;
        names++;
        const [a, b] = map ? [+x, +x + tw] : [x - tw / 2, +x + tw / 2];
        assert.ok(a >= left - 1e-6 && b <= right + 1e-6, `${paper} sheet ${i + 1}: ${w} from ${a} to ${b}`);
        const credit = 'Imagery © Esri, Maxar, Earthstar Geographics'.length * u * 0.7 * 0.55;
        if (map) assert.ok(b < right - credit || +y < mapBottom - u * 1.2, `${paper} sheet ${i + 1}: ${w} on the credit`);
      }
    });
  }
  assert.ok(turned > 20 && names > 20, `${turned} ${names}`);
});
test('an overlap over half a sheet and a stretch of nothing are told', () => {
  const p = made();
  const { profile, crossings } = drawn(p);
  const set = { line: 'c1', length: 600, overlap: 500 };
  assert.equal(m.mostOverlap(profile, p.sheet, set), 300);
  const c = cuts(m.planSheets(profile, crossings, p.sheet, set));
  assert.equal(c[0][1] - c[1][0], 300);
  const line = { at: 'c1', stations: profile.stations, length: profile.length };
  const at = (more) => m.readDraft({ ...m.draftOf(undefined, line), ...more }, undefined, line).errors;
  assert.match(at({ start: String(Math.floor(profile.length * 100) / 100) }).start, /At least 20 m|before the end/);
  assert.match(at({ start: '100', end: '110' }).start, /At least 20 m/);
  assert.match(at({ end: '5' }).end, /At least 20 m/);
  assert.deepEqual(at({ start: '100', end: '120' }), {});
  // one saved before is drawn whole, with the reason
  assert.match(m.planSheets(profile, crossings, p.sheet, { line: 'c1', start: profile.length - 0.002 }).problem, /Less than 20 m/);
});
test('with its first structure deleted, a set with stations is marked and asks for them again', () => {
  const p = issue(made(), { ends: ['c1', 'c8'], start: 300, end: 2000 });
  const { s1: _a, ...structures } = p.structures;
  const { c1: _b, ...spans } = p.spans;
  const q = { ...p, structures, spans };
  const row = m.sheetSetFacts(q.sheet, q).rows[0];
  assert.ok(row.changed);
  assert.match(row.plan.problem, /Enter the start and end again/);
  const { stations, length } = drawn(q).profile;
  const line = { at: 'c2', stations, length };
  const d = m.draftOf(row.set, line);
  assert.deepEqual([d.start, d.end], ['', '']);
  const { set } = m.readDraft({ ...d, start: '50', end: '1700' }, row.set, line);
  assert.deepEqual([set.from, set.start, set.end], ['s2', 50, 1700]);
  assert.ok(set.issued);
});
test('2,000 structures: looked at in parts, with the same answer', async () => {
  const p = made(Array.from({ length: 1999 }, (_, i) => 280 + (i % 7) * 10), [2, -2, 1, -1]);
  p.zones = {};
  const q = issue(p);
  const r = setIn(q, 'structures', 's900', { name: 'Renamed' });
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const t = performance.now();
  const said = await m.changesInParts(m.lineOf('c1', r.sheet, r), r.sheet, r, () => false);
  const ms = performance.now() - t;
  clearInterval(timer);
  assert.ok(ticks >= 3);
  assert.ok(Array.isArray(said) && said.length < 4);
  assert.deepEqual(said, m.changesOf(m.lineOf('c1', r.sheet, r), r.sheet, r));
  assert.equal(await m.changesInParts(m.lineOf('c1', r.sheet, r), r.sheet, r, () => true), null);
  assert.ok(ms < 15_000);
  console.log(`2,000 structures: ${Math.round(ms)} ms in at least ${ticks} parts`);
});
