import test from 'node:test'
import assert from 'node:assert/strict'
import { kitDemo } from '../src/kit-demo.mjs'
import { fitKit } from '../src/oneport.mjs'

test('a held-out standard distinguishes two equally close OSL fits', () => {
  const rows = []
  const baseline = kitDemo('ideal').kit
  for (const mode of ['ideal', 'defined', 'multi']) {
    const { kit } = kitDemo(mode)
    const check = kit.standards.at(-1)
    assert.equal(check.role, 'check')
    assert.deepEqual(check.measured, baseline.standards.at(-1).measured)
    const standards = fitKit(kit).report.standards
    rows.push({
      mode, fitCount: standards.length - 1,
      worstFitRms: Math.max(...standards.slice(0, -1).map(s => s.correctedError.rms)),
      independentRms: standards.at(-1).correctedError.rms
    })
  }
  console.table(rows)
  assert.deepEqual(rows.map(r => r.fitCount), [3, 3, 4])
  assert.ok(rows.slice(0, 2).every(r => r.worstFitRms < 1e-12))
  assert.ok(rows[0].independentRms > 200 * rows[1].independentRms)
  assert.ok(rows[2].independentRms < rows[1].independentRms)
})
