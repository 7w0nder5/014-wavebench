import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { polar, zero } from '../src/complex.mjs'
import { cascade, deembed, line, transform } from '../src/network.mjs'
import { fixtureNoise } from '../src/noise.mjs'
import { fixtureDemo, loadDemo, sweep } from '../src/lab.mjs'
import { covarianceFactor, uncertaintyInput, uncertaintyModel, linearUncertainty } from '../src/covariance.mjs'
import { analyzeUncertainty, simulateUncertainty, uncertaintyCsv } from '../src/uncertainty.mjs'

const config = name => JSON.parse(readFileSync('examples/uncertainty'+name+'.json','utf8'))
const fixed = {receiverRms:1e-4,leftRms:0,rightRms:0,iqCorrelation:0,networkCorrelation:0,trials:0}
const demo = fixtureDemo()
const data = uncertaintyInput(demo.raw,demo.left,demo.right)
const close = (a,b,tol=1e-11) => assert.ok(Math.abs(a-b) < tol,a+' differs from '+b)

test('the full 24-dimensional basis preserves identity and Touchstone ordering',() => {
  assert.equal(data.basis.length,24)
  assert.equal(data.basis[2],'measured.S21.re')
  assert.equal(data.basis[13],'left.S12.im')
  assert.equal(data.basis[23],'right.S22.im')
  const model = uncertaintyModel(data,config(''))
  const r = analyzeUncertainty(model,250)
  assert.equal(r.rank,24)
  assert.equal(r.frequencyHz,2.45e9)
  assert.equal(r.outputCovariance.length,8)
  assert.equal(r.jacobian[0].length,24)
  assert.deepEqual(r.outputBasis,['output.S11.re','output.S11.im','output.S21.re','output.S21.im',
    'output.S12.re','output.S12.im','output.S22.re','output.S22.im'])
  r.outputCorrelation.forEach((row,i)=>row.forEach((entry,j)=>{
    close(entry,r.outputCorrelation[j][i])
    assert.ok(Math.abs(entry)<=1)
    if (i === j) assert.equal(entry,1)
  }))
  close(r.terms[0].rms,.0013954083762407)
  close(r.terms[1].rms,.00130647570176349)
  assert.ok(r.terms[0].variance.cross < 0)
  for (const term of r.terms) close(Object.values(term.variance).reduce((a,b)=>a+b),term.rms**2)
  assert.equal(r.terms[0].phase95,null)
  assert.equal(r.terms[0].db95,null)
  assert.ok(r.terms[1].db95[0] < r.terms[1].db95[1])
})

test('analytic derivatives match central differences in every raw and fixture RI coordinate',() => {
  const make = (name,mags) => sweep(name,1,4,4,2,50,() => mags.map((v,i)=>polar(v,.37*(i+1))))
  const left = make('left',[.13,.51,.33,.24])
  const right = make('right',[.11,.48,.54,.14])
  const device = make('device',[.12,.57,.16,.35])
  const load = transform(device,s => [s[0]],50,1)
  for (const [dut,r] of [[device,right],[device,undefined],[load,undefined]]) {
    const raw = cascade(left,r ? cascade(dut,r) : dut)
    const input = uncertaintyInput(raw,left,r)
    const {jacobian} = linearUncertainty(uncertaintyModel(input,fixed),0)
    const networks = input.sources.map(s=>s.net)
    for (let col = 0; col < input.basis.length; col++) {
      const calculate = shift => {
        let i = 0
        const perturbed = networks.map(n=>transform(n,(s,f,k)=>k ? s :
          s.map(z=>z.map(v=>v+(i++ === col ? shift : 0)))))
        return deembed(...perturbed).points[0].s.flat()
      }
      const a = calculate(1e-6), b = calculate(-1e-6)
      jacobian.forEach((row,j)=>close(row[col],(a[j]-b[j])/2e-6,1e-8))
    }
  }
})

test('fixed independent receiver noise reduces to the 1.1 noise gain model',() => {
  const {samples} = fixtureNoise(demo.raw,demo.left,demo.right,true)
  const model = uncertaintyModel(data,fixed)
  for (const i of [0,1,127,250,386,500]) {
    const linear = linearUncertainty(model,i)
    linear.terms.forEach((t,j) => {
      close(t.rms,fixed.receiverRms*samples[i].gains[j])
      close(t.correlation,0)
      close(t.ellipse95.major,t.ellipse95.minor)
      assert.equal(t.variance.left,0)
      assert.equal(t.variance.right,0)
    })
  }
})

test('covariance factorization accepts rank-deficient and unequal-scale PSD matrices',() => {
  const cases = [
    [[[0,0],[0,0]],0],
    [[[1,1],[1,1]],1],
    [[[1e-20,-1e-10],[-1e-10,1]],1],
    [[[3,.1,.3],[.1,4,-.8],[.3,-.8,2]],3],
    [[[1,0,.6],[0,0,0],[.6,0,1]],2]
  ]
  for (const [c,rank] of cases) {
    const d = covarianceFactor(c,c.length)
    assert.equal(d.rank,rank)
    c.forEach((row,i)=>row.forEach((v,j)=>close(d.factor[i].reduce((a,x,k)=>a+x*d.factor[j][k],0),v)))
  }
})

test('invalid covariance shape, units, finite values, PSD and incompatible networks fail closed',() => {
  const input = uncertaintyInput(loadDemo())
  const sample = config('-ri')
  for (const covariance of [[[1,0]], [[1,0],[0,-1]], [[1,2],[2,1]], [[1,0],[1,1]], [[0,.2],[.2,1]],
    [[NaN,0],[0,1]],[[1,0],[0,Infinity]]]) {
    assert.throws(()=>uncertaintyModel(input,{...sample,covariance}))
  }
  assert.throws(()=>covarianceFactor([[1,.8,.8],[.8,1,-.8],[.8,-.8,1]],3),/semidefinite/)
  for (const settings of [{units:'dB'}, {basis:sample.basis.toReversed()}, {extra:0}, {seed:-1}, {trials:12}])
    assert.throws(()=>uncertaintyModel(input,{...sample,...settings}))
  assert.throws(()=>uncertaintyModel(input,config('')),/missing fixture/i)
  assert.throws(()=>uncertaintyModel(data,{...fixed,networkCorrelation:-.51}))
  assert.throws(()=>uncertaintyInput(loadDemo(),demo.left,demo.right))
  assert.throws(()=>uncertaintyInput(demo.raw,undefined,demo.right))
})

test('zero uncertainty is a point and rank-one uncertainty is a line interval',() => {
  const input = uncertaintyInput(loadDemo())
  const zeroSpec = {...fixed,receiverRms:0,trials:128}
  const r = analyzeUncertainty(uncertaintyModel(input,zeroSpec),18)
  assert.equal(r.rank,0)
  assert.equal(r.terms[0].rms,0)
  assert.deepEqual(r.outputCorrelation,[[null,null],[null,null]])
  assert.equal(r.simulation.terms[0].rms,0)
  assert.equal(r.simulation.terms[0].coverage,1)
  const rankOne = analyzeUncertainty(uncertaintyModel(input,{...fixed,iqCorrelation:-1}),18)
  assert.equal(rankOne.rank,1)
  assert.equal(rankOne.terms[0].ellipse95.rank,1)
  close(rankOne.terms[0].ellipse95.major,1.95996398454*fixed.receiverRms)
  close(rankOne.terms[0].ellipse95.minor,0)
  close(rankOne.terms[0].correlation,-1)
})

test('per-port RI covariance supports unequal variance and censored phase near a null',() => {
  const n = sweep('null',1,4,4,1,50,()=>[zero])
  const model = uncertaintyModel(uncertaintyInput(n),config('-ri'))
  const r = analyzeUncertainty(model,1)
  close(r.terms[0].covariance[0][1],-3.5e-7)
  close(r.terms[0].rms,Math.sqrt(1.5e-6))
  assert.equal(r.terms[0].levelDb,null)
  assert.equal(r.terms[0].sigmaDeg,null)
  assert.equal(r.simulation.terms[0].phaseQuantiles,null)
  assert.ok(r.simulation.terms[0].dbQuantiles.every(Number.isFinite))
  const csv = uncertaintyCsv(model).trim().split('\n')
  assert.equal(csv.length,5)
  assert.equal(csv[1].split(',')[5],'')
  assert.ok(!csv[1].includes('NaN'))
})

test('correlated sample simulation is reproducible, chunkable and statistically consistent',() => {
  const model = uncertaintyModel(data,{...config(''),trials:16384})
  const linear = linearUncertainty(model,386)
  const run = simulateUncertainty(model,linear,120)
  const steps = []
  let block = run.next()
  while (!block.done) { steps.push(block.value); block = run.next() }
  assert.equal(steps.length,31)
  assert.equal(block.value.clouds[0].length,120)
  const sim = analyzeUncertainty(model,386).simulation
  assert.deepEqual(sim,block.value.simulation)
  assert.equal(sim.rejected,0)
  for (const t of sim.terms) {
    assert.ok(Math.abs(t.relativeRmsDifference) < .03)
    assert.ok(Math.abs(t.coverage-.95) < .012)
    assert.ok(t.coverageWilson95[0] <= t.coverage && t.coverage <= t.coverageWilson95[1])
  }
})

test('near the inversion guard, rejected trials remain in the accounting',() => {
  const left = sweep('lossy',1,4,4,2,50,()=>line(0,0,99))
  const load = sweep('load',1,4,4,1,50,()=>[[.15,.25]])
  const input = uncertaintyInput(cascade(left,load),left)
  const model = uncertaintyModel(input,{...fixed,receiverRms:0,leftRms:5e-6,trials:1024})
  const sim = analyzeUncertainty(model,0).simulation
  assert.ok(sim.rejected > 0 && sim.accepted > 0)
  assert.equal(sim.rejected+sim.accepted,sim.trials)
  assert.equal(Object.values(sim.reasons).reduce((a,b)=>a+b),sim.rejected)
})
