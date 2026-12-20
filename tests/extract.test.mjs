import assert from 'node:assert/strict'
import test from 'node:test'
import { sweep, loadDemo } from '../src/lab.mjs'
import { branches, coilDemo, extractCoil, piModel } from '../src/extract.mjs'
import { one, zero } from '../src/complex.mjs'

const params = {R:3.6,L:1.5e-9,Cp:20e-15,C1:28e-15,C2:16e-15}
const known = z0 => sweep('known',1e8,8e9,81,2,z0,f => piModel(f,z0,params))
for (const z0 of [20,50,75,120]) test('extract five components at '+z0+' ohms',() => {
  const {report} = extractCoil(known(z0),5e9)
  for (const [key,p] of Object.entries(params))
    assert.ok(Math.abs(report.parameters[key]/p - 1) < 1e-8)
  assert.ok(report.pi.holdout.worst < 1e-10)
})
test('withheld frequencies cannot affect fitting',() => {
  const input = coilDemo()
  const a = extractCoil(input,4e9).report
  for (const point of input.points) if (point.f > 4e9) point.s = [zero,one,one,zero]
  const b = extractCoil(input,4e9).report
  assert.deepEqual(a.parameters,b.parameters)
  assert.deepEqual(a.baseline,b.baseline)
  assert.deepEqual(a.pi.fit,b.pi.fit)
  assert.deepEqual(a.rl.fit,b.rl.fit)
  assert.ok(b.pi.holdout.rms > a.pi.holdout.rms)
  assert.equal(a.pi.holdout.points,120)
  assert.equal(a.pi.fit.points,181)
})
test('useful residual is retained for a frequency-dependent loss',() => {
  const r = extractCoil(coilDemo(),4e9).report
  assert.ok(r.pi.holdout.rms > 1e-5 && r.pi.holdout.rms < 1e-3)
  assert.ok(r.pi.holdout.rms < r.rl.holdout.rms)
})
test('short training spans, singular networks, missing holdout rejected',() => {
  assert.throws(() => extractCoil(loadDemo(),2.45e9))
  assert.throws(() => extractCoil(coilDemo(),0.41e9))
  assert.throws(() => extractCoil(coilDemo(),6.4e9))
  assert.throws(() => branches([zero,one,one,zero],50))
  assert.throws(() => extractCoil(sweep('invalid',1,2,9,2,50,() => [zero,zero,zero,zero]),1.5))
})
