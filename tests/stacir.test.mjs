import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'

const mod = {}
const bundle = buildSync({
  stdin: { contents: "export * from './src/core/sagTension'; export * from './src/ui/sagDraft'", resolveDir: process.cwd() },
  bundle: true, format: 'cjs', platform: 'node', write: false,
})
new Function('module', bundle.outputFiles[0].text)(mod)
const { sagTable, readSagDesign, sagDraft, readSag, GRAVITY } = mod.exports
const wire = { area: 450, dia: 27, weight: 1.5, modulus: 7500, expansion: 17e-6,
  strength: 12000, refBy: 'N', ref: 3000 * GRAVITY }
const core = { area: 60, modulus: 15000, expansion: 4e-6, coreN: 12000 }
const cond = { ...wire, core }
const d = { cond, span: 300, refT: 20, everydayT: 20, coldT: 15, hotT: 210, wind: 80, windT: 20, creep: 0 }

test('same reference tension in N, kgf, percent and H/w', () => {
  for (const [refBy, ref] of [['N',wire.ref],['kg',3000],['pct',25],['C',2000]]) {
    const rows = sagTable(d, { ...cond, refBy, ref })
    assert.ok(Math.abs(rows[1].H - 3000) < 1e-7)
    assert.ok(rows[3].H > rows[1].H)
    assert.ok(rows[2].H > rows[1].H)
  }
})
test('sag increases continuously through a single transition', () => {
  let prev = sagTable(d, cond)[1]
  assert.equal(prev.coreOnly, false)
  for (let hotT = 21; hotT <= 230; hotT++) {
    const row = sagTable({ ...d, hotT }, cond)[0]
    assert.ok(row.sag > prev.sag && row.sag - prev.sag < 0.1)
    if (prev.coreOnly) assert.ok(row.coreOnly)
    prev = row
  }
  assert.ok(prev.coreOnly)
  assert.ok(sagTable(d,cond)[0].sag < sagTable(d,wire)[0].sag)
})
test('reject invalid core and unsupported cases without fallback', () => {
  for (const patch of [{ coreN: wire.ref }, { coreN: 0 }, { area: 400 }, { expansion: 18e-6 }]) {
    const w = { ...cond, core: { ...core, ...patch } }
    assert.equal(sagTable(d,w),null)
    assert.equal(readSagDesign({ ...d, cond: w }), null)
  }
  for (const patch of [{ creep: 1 }, { coldT: 10 }, { hotT: 231 }, { windT: 0 }]) {
    const bad = { ...d, ...patch }
    assert.equal(readSagDesign(bad),null)
    assert.equal(readSag(sagDraft(bad)).design,null)
    assert.equal(sagTable(bad,cond),null)
  }
})
test('draft and saved data preserve core and independent ordinary wire', () => {
  for (const design of [d, { ...d, gw: wire }, { ...d, cond: wire, creep: 10 }]) {
    assert.deepEqual(readSag(sagDraft(readSagDesign(design))).design,design)
  }
  assert.equal(sagTable(d,wire)[0].coreOnly,undefined)
})
