import test from 'node:test'
import { coverageSvg } from '../validation/coverage.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseTouchstone } from '../src/touchstone.mjs'
import { uncertaintyInput, uncertaintyModel } from '../src/covariance.mjs'
import { analyzeUncertainty } from '../src/uncertainty.mjs'
import { repeatDemo, repeatReport } from '../src/repeat.mjs'

const read = path => readFileSync(path,'utf8')
const load = path => parseTouchstone(read(path),path)
const close = (a,b,tol=1e-12) => assert.ok(Number.isFinite(a) && Number.isFinite(b) &&
  Math.abs(a-b)<tol,a+' differs from '+b)
const verification = JSON.parse(read('validation/metrology.json'))
const input = uncertaintyInput(...['raw','left','right'].map(k=>load('examples/fixture-'+k+'.s2p')))
const parameters = [
  ['receiver',2450000000,[.0001,0,0],0,0],
  ['fixtures',2450000000,[.001,.0007,.0007],0,0],
  ['correlated',2450000000,[.001,.0007,.0007],.6,.45],
  ['high_gain',2939600000,[.001,.0007,.0007],.6,.45],
  ['large_errors',2939600000,[.06,.042,.042],.6,.45]
]

test('the published nonlinear runs match the current solver for all five error models',() => {
  assert.equal(verification.propagation.length,parameters.length)
  parameters.forEach(([name,frequencyHz,[receiverRms,leftRms,rightRms],iqCorrelation,networkCorrelation],i)=>{
    const row = verification.propagation[i]
    assert.equal(row.name,name)
    assert.equal(row.frequencyHz,frequencyHz)
    const model = uncertaintyModel(input,{receiverRms,leftRms,rightRms,iqCorrelation,networkCorrelation,
      trials:32768,seed:14012})
    const point = input.sources[0].net.points.findIndex(p=>p.f===frequencyHz)
    const {terms,simulation} = analyzeUncertainty(model,point)
    assert.equal(row.accepted,32768)
    assert.equal(simulation.accepted,row.accepted)
    for (let j = 0; j < 4; j++) {
      close(terms[j].rms,row.predictedRms[j])
      close(simulation.terms[j].rms,row.sampleRms[j],1e-10)
      close(simulation.terms[j].coverage,row.ellipseCoverage[j],1/32768)
    }
  })
})

test('published repeat counts, locations and leave-one-out changes reproduce from the model',() => {
  const r = verification.repeatability
  const group = repeatDemo()
  const result = repeatReport(group,{startHz:2.35e9,stopHz:2.55e9,s11MaxDb:-10,s21MinDb:-1.15},r.trials,r.seed)
  assert.equal(group.n,r.sweeps)
  assert.equal(group.mean.points.length,r.frequencyPoints)
  assert.equal(result.nominal.samples,r.checkedPoints)
  assert.equal(result.passes,r.passes)
  assert.deepEqual(result.worstLocations,r.worstLocations)
  assert.deepEqual(result.leaveOneOut.filter(row=>row.flipped).map(row=>row.omitted),r.changedDecisions)
  result.leaveOneOut.forEach((v,i)=>close(v.changeDb,r.leaveOneOutChangesDb[i]))
  result.marginQuantilesDb.forEach((q,i)=>close(q,r.marginQuantilesDb[i]))
  close(result.passFraction,r.independentPassFraction,.04)
  const exact = verification.externalExact
  assert.equal(exact.evaluations,10)
  assert.equal(exact.orderedDraws,27)
  assert.equal(exact.worstLocations.reduce((n,r)=>n+r.count,0),exact.orderedDraws)
  assert.equal(exact.worstLocations.reduce((n,r)=>n+r.failures,0),exact.orderedDraws-exact.passes)
  assert.ok(verification.maxError.jacobian_ri<2e-8)
  assert.ok(verification.maxError.output_covariance<2e-11)
  assert.ok(verification.maxError.repeat_combined_output<1e-12)
  assert.equal(verification.maxError.dense_rank,0)
})

test('Edge stress records include a complete finite output sweep from both measurement paths',() => {
  const report = JSON.parse(read('validation/large-v1.2.json'))
  assert.equal(report.points,100001)
  assert.deepEqual(report.sweeps.map(s=>s.file),['large.s1p','large.s2p'])
  for (const sweep of report.sweeps) {
    assert.equal(sweep.uncertainty_rows,report.points)
    assert.ok(sweep.uncertainty_csv_bytes>report.points)
    assert.ok(sweep.uncertainty_point_s>0 && sweep.uncertainty_csv_s>0)
  }
})

test('the independent study ran for an hour with the recorded workload and channels',() => {
  const study = JSON.parse(read('validation/uncertainty-study.json'))
  assert.ok(study.seconds>=3600)
  assert.equal(study.seed,14012)
  assert.equal(study.batchSize,4096)
  assert.equal(study.cases.length,parameters.length)
  assert.equal(study.drawsPerCase,study.batchSize*study.batches)
  assert.equal(study.totalDraws,study.drawsPerCase*study.cases.length)
  assert.deepEqual(study.channels,['S11','S21','S12','S22'])
  assert.equal(study.progress.length,12)
  study.progress.forEach((checkpoint,i)=>{
    assert.ok(checkpoint.seconds >= (i+1)*300 && checkpoint.seconds <= study.seconds+.001)
    assert.ok(checkpoint.batches>(study.progress[i-1]?.batches ?? 0))
    assert.equal(checkpoint.drawsPerCase,checkpoint.batches*study.batchSize)
  })
  assert.equal(study.progress.at(-1).batches,study.batches)
  assert.equal(read('docs/coverage.svg').replaceAll('\r\n','\n'),coverageSvg(study))
})

test('independent transfer predictions, RMS deviations and coverage errors agree with the saved inputs',() => {
  const study = JSON.parse(read('validation/uncertainty-study.json'))
  for (const [i,row] of study.cases.entries()) {
    assert.deepEqual([row.name,row.frequencyHz,row.rms,row.iqCorrelation,row.networkCorrelation],parameters[i])
    const [receiverRms,leftRms,rightRms] = row.rms
    const model = uncertaintyModel(input,{receiverRms,leftRms,rightRms,iqCorrelation:row.iqCorrelation,
      networkCorrelation:row.networkCorrelation,trials:0})
    const marker = input.sources[0].net.points.findIndex(p=>p.f===row.frequencyHz)
    const output = analyzeUncertainty(model,marker)
    output.terms.flatMap(t=>t.nominal).forEach((v,k)=>close(v,row.nominalRI[k]))
    assert.equal(row.meanShiftRI.length,8)
    assert.ok(row.meanShiftRI.every(Number.isFinite))
    for (let j = 0; j < 4; j++) {
      close(row.predictedRms[j],output.terms[j].rms,2e-10)
      close(row.relativeRmsDifference[j],row.observedRms[j]/row.predictedRms[j]-1)
      assert.ok(row.batchFractionalRmsSE[j]>0 && row.batchFractionalRmsSE[j]<.01)
      const p = row.ellipseCoverage[j]
      close(row.coverageSE[j],Math.sqrt(p*(1-p)/study.drawsPerCase))
      close(p*study.drawsPerCase,Math.round(p*study.drawsPerCase),1e-7)
      if (row.name!=='large_errors') {
        close(p,.95,.001)
        close(row.relativeRmsDifference[j],0,.002)
      }
    }
  }
})
