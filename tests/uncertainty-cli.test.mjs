import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const run = (...args) => spawnSync(process.execPath,['cli.mjs',...args],{encoding:'utf8'})
const raw = 'examples/fixture-raw.s2p'
const setup = ['examples/uncertainty.json','examples/fixture-left.s2p','examples/fixture-right.s2p']
test('uncertainty CLI returns the full basis, matrix and simulation settings',() => {
  const result = run('uncertainty',raw,'2.45e9',...setup)
  assert.equal(result.status,0,result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.rank,24)
  assert.equal(report.simulation.trials,8192)
  assert.equal(report.outputCovariance.length,8)
  assert.equal(report.terms[0].phase95,null)
  assert.equal(report.config.seed,14)
  const direct = run('uncertainty','examples/cable.s1p','1e7','examples/uncertainty-ri.json')
  assert.equal(direct.status,0,direct.stderr)
  assert.equal(JSON.parse(direct.stdout).rank,2)
})

test('sweep export is pointwise and does not interpolate or simulate',() => {
  const result = run('uncertainty-csv',raw,...setup)
  assert.equal(result.status,0,result.stderr)
  const lines = result.stdout.trim().split(/\r?\n/)
  assert.equal(lines.length,502)
  assert.ok(lines[0].includes('S21_ellipse95Major'))
  assert.equal(lines[251].split(',')[0],'2450000000')
  assert.ok(!result.stdout.includes('NaN'))
  for (const args of [[raw,'2.4501e9',...setup],[raw,'2.45e9','examples/uncertainty-ri.json'],
    [raw,'2.45e9',setup[0]],[raw,'2.45e9','examples/filter.s2p']]) {
    const fail = run('uncertainty',...args)
    assert.equal(fail.status,2)
    assert.equal(fail.stdout,'')
  }
})
