import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';

const m = {};
new Function('module', buildSync({
  stdin: { contents: `
    export * from './src/conductors/catenary';
    export * from './src/conductors/spanWires';
    export * from './src/network/loadSpans';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false,
}).outputFiles[0].text)(m);
const { makeCatenary, catSag, maxSag, layoutSpan, attachmentTotal, loadSpans, withoutWeights, checkLimits, overWeight } = m.exports;
const tower = (id, lng, elev) => ({ id, lng, lat:14, elev, defId:'dc-suspension', voltage:'v230', rotation:90 });
const structures = { a:tower('a',121,30), b:tower('b',121.002,0), c:tower('c',121.005,0) };
const link = (a,b) => ({ id:a+b, a, b, voltage:'v230', slotsA:[], slotsB:[], hotC:1500, hotGwC:1800 });
const spans = { ab:link('a','b'), cb:link('c','b') };
const route = ['a','b','c'];
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-7, [a,b].join(' vs '));

test('midpoint and maximum use the attachment chord', () => {
  const lay = layoutSpan(spans.ab, structures.a, structures.b);
  const w = lay.lowest;
  const c = makeCatenary(w.len,w.a.z,w.b.z,w.C);
  close(lay.midSag, w.C*Math.cosh((w.len/2-c.x0)/w.C)*(Math.cosh(w.len/2/w.C)-1));
  assert.ok(lay.sag > lay.midSag);
  close(lay.sag,maxSag(c));
  close(catSag(c,0),0);
  close(catSag(c,w.len),0);
});
test('attachment identities and signed distances survive reverse traversal', () => {
  const [a,b] = loadSpans(route,structures,spans);
  const rev = loadSpans([...route].reverse(),structures,spans)[1];
  assert.ok(b.attachments.length >= 7);
  assert.ok(b.attachments.some(r=>r.name.startsWith('OPGW')));
  for (const r of b.attachments) {
    const q = rev.attachments.find(x=>x.name===r.name);
    close(r.back.hot,q.ahead.hot);
    close(attachmentTotal(r,'wind'),attachmentTotal(q,'wind'));
    close(attachmentTotal(r,'hot'),attachmentTotal(q,'hot'));
    assert.equal(attachmentTotal(r,'cold'),null);
    assert.ok(r.back.hot<0);
  }
  assert.ok(a.attachments.every(r=>!r.back && r.ahead));
});
test('unknown elevation masks all weights but preserves wind geometry', () => {
  const b = loadSpans(route,structures,spans)[1];
  const masked = withoutWeights(b);
  assert.deepEqual(checkLimits(masked,null,'both'),[]);
  assert.equal(attachmentTotal(masked.attachments[0],'hot'),null);
  assert.equal(masked.wind,b.wind);
  assert.ok(attachmentTotal(masked.attachments[0],'wind')>0);
});
test('a hidden OPGW side is independent only at strain supports', () => {
  const end = hot => ({ wind:50, hot, cold:null, windy:null });
  const row = { name:'OPGW 2', back:end(-0.25), ahead:end(50) };
  const l = { attachments:[row], strain:true, wind:100 };
  assert.match(checkLimits(l,null,'both')[0].text,/OPGW 2.*back/);
  assert.deepEqual(checkLimits(l,{upliftGw:1},'both'),[]);
  l.strain=false;
  l.suspension=true;
  assert.deepEqual(checkLimits(l,null,'both'),[]);
  row.ahead.hot=0;
  assert.ok(checkLimits(l,null,'both').some(i=>i.keys.includes('suspension')));
});
test('one unknown adjacent case never creates a partial total', () => {
  const links = { ab: {...spans.ab,coldC:1800}, cb:spans.cb };
  const r = loadSpans(route,structures,links)[1].attachments.find(x=>x.name.startsWith('C'));
  assert.ok(Number.isFinite(r.back.cold));
  assert.equal(attachmentTotal(r,'cold'),null);
});

test('level attachment wind and weight agree at terminals and interior supports', () => {
  const flat = {...structures,a:{...structures.a,elev:0}};
  for (const l of loadSpans(route,flat,spans)) {
    for (const r of l.attachments)
      close(attachmentTotal(r,'hot'),attachmentTotal(r,'wind'));
    const phase = l.attachments.find(r=>r.name.startsWith('C'));
    close(l.hot.cond,attachmentTotal(phase,'hot'));
  }
});
test('check limits on other attachments even when the summary passes', () => {
  const end = { wind:120, hot:150, cold:null, windy:null };
  const l = { wind:100, hot:{cond:80}, attachments:[{name:'C2 P2',ahead:end}] };
  const warnings = checkLimits(l,{wind:110,weight:100},'hot');
  assert.equal(warnings.length,2);
  assert.ok(warnings.every(q=>q.text.includes('C2 P2')));
});
test('a weight span over its limit is marked only where the limit applies', () => {
  const type = { weight:100, weightGw:50 };
  assert.equal(overWeight(101,'hot','cond',type,'both'),true);
  assert.equal(overWeight(100,'hot','cond',type,'both'),false);
  assert.equal(overWeight(60,'cold','gw',type,'both'),true);
  assert.equal(overWeight(60,'cold','cond',type,'both'),false);
  assert.equal(overWeight(101,'windy','cond',type,'both'),false);
  assert.equal(overWeight(101,'cold','cond',type,'hot'),false);
  assert.equal(overWeight(null,'hot','cond',type,'both'),false);
  assert.equal(overWeight(101,'hot','cond',null,'both'),false);
});
