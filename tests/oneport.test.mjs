import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { abs, add, div, mul, one, polar, sub, zero } from '../src/complex.mjs'
import { fitOnePort, correctOnePort, fitKit, packKit, unpackKit, fitKitSteps, applyKit,
  calibrationJacobian, solveCalibrated, kitInput, kitCsv } from '../src/oneport.mjs'
import { uncertaintyModel, linearUncertainty, withRepeatCovariance } from '../src/covariance.mjs'
import { analyzeUncertainty } from '../src/uncertainty.mjs'
import { kitDemo } from '../src/kit-demo.mjs'
import { calibrate } from '../src/measure.mjs'
import { parseTouchstone, touchstone } from '../src/touchstone.mjs'

const json = path=>JSON.parse(readFileSync(path,'utf8'))
const reference = json('validation/standards.json')
const config = json('examples/kit-uncertainty.json')
const demo = kitDemo()
const solution = fitKit(demo.kit)
const input = kitInput(demo.raw,solution)
const kitPath = 'examples/kit/standards.json'
const rawPath = 'examples/kit/dut-measured.s1p'
const near = (a,b,limit=1e-12)=>assert.ok(Math.abs(a-b)<limit,a+' vs '+b)
const close = (a,b)=>near(abs(sub(a,b)),0)
const small = () => {
  const k = structuredClone(demo.kit)
  k.frequenciesHz.length = 2
  for (const r of k.standards) r.measured.length = r.definition.length = 2
  return k
}

test('complex QR recovers a known error box for three to eight standards',()=>{
  const d = [.03,.01], b = [.1,-.06], t = [.68,.2]
  const measure = x=>add(d,div(mul(t,x),sub(one,mul(x,b))))
  for (let n=3;n<=8;n++) {
    const g = Array.from({length:n},(_,i)=>polar(.81,i*2*Math.PI/n))
    const fit = fitOnePort(g.map(measure),g)
    close(fit.d,d)
    close(fit.b,b)
    close(fit.tracking,t)
    close(correctOnePort(fit,measure([.43,-.51])),[.43,-.51])
    assert.ok(fit.conditionF>=3 && fit.conditionF<6)
  }
})

test('three ideal standards recover the closed-form OSL solution',()=>{
  const {raw,rows,kit} = kitDemo('ideal')
  const exact = calibrate(raw,...rows.slice(0,3).map(row=>row.measured))
  const result = fitKit(kit)
  applyKit(raw,result).points.forEach((p,i)=>close(p.s[0],exact.points[i].s[0]))
  assert.equal(result.report.standards[2].correctedError.maxAbsDb,null)
  assert.equal(result.report.standards[2].correctedError.maxAbsDeg,null)
  assert.ok(!Object.hasOwn(result.report.standards[0],'leaveOneOut'))
})

test('all demo modes use identical readings and reproduce independent check and DUT errors',()=>{
  for (const {model,checkRms,dutRms} of reference.demo) {
    const {raw,kit,dut} = kitDemo(model)
    assert.deepEqual(raw,demo.raw)
    for (const r of kit.standards)
      assert.deepEqual(r.measured,demo.kit.standards.find(s=>s.measuredName===r.measuredName).measured)
    const result = fitKit(kit)
    near(result.report.standards.at(-1).correctedError.rms,checkRms)
    const points = applyKit(raw,result).points
    near(Math.sqrt(points.reduce((s,p,i)=>s+abs(sub(p.s[0],dut.points[i].s[0]))**2,0)/points.length),dutRms)
  }
})

test('changing a check trace cannot influence fit, DUT, omission tests or uncertainty',()=>{
  const kit = structuredClone(demo.kit)
  kit.standards.at(-1).measured[0] = [.8,.02]
  const other = fitKit(kit)
  assert.notDeepEqual(other.report.worstCheck,solution.report.worstCheck)
  assert.deepEqual(other.report.standards.slice(0,-1),solution.report.standards.slice(0,-1))
  assert.deepEqual(applyKit(demo.raw,other),applyKit(demo.raw,solution))
  assert.deepEqual(kitInput(demo.raw,other),input)
  kit.standards.pop()
  assert.equal(fitKit(kit).report.worstCheck,null)
})

test('leave-one-out agrees with fitting an explicit omission, even for an interleaved check',()=>{
  const k = small(), reference = fitKit(k).report
  for (let i=0;i<4;i++) {
    k.standards[i].role = 'check'
    const held = fitKit(k)
    assert.deepEqual(held.report.standards[i].correctedError,reference.standards[i].leaveOneOut)
    assert.ok(!kitInput({...demo.raw,points:demo.raw.points.slice(0,2)},held)
      .basis.includes('definition'+(i+1)+'.S11.re'))
    k.standards[i].role = 'fit'
  }
})

test('a singular omission flags the entire row while preserving the full fit',()=>{
  const k = small()
  for (const key of ['measured','definition']) k.standards[1][key][1] = k.standards[0][key][1]
  const {report} = fitKit(k)
  assert.equal(report.standards[0].leaveOneOut.count,2)
  assert.equal(report.standards[2].leaveOneOut,null)
  assert.deepEqual(report.standards[2].leaveOneOutFailure,
    {frequencyHz:k.frequenciesHz[1],reason:'Rank-deficient standard set'})
  k.standards[3].role = 'check'
  assert.throws(()=>fitKit(k),new RegExp(k.frequenciesHz[1]+' Hz .*Rank-deficient'))
})

test('rejects ill-conditioned and degenerate solves and inverse poles',()=>{
  assert.throws(()=>fitOnePort(null,[]),/3–8/)
  assert.throws(()=>fitOnePort([zero,one,null],[zero,one,zero]),/finite/)
  assert.throws(()=>packKit([{role:'fit'},...demo.rows]),/reading and definition/)
  const col = scale=>[zero,[scale,0],[2*scale,0]]
  assert.ok(fitOnePort(col(3e-4),col(3e-4)).conditionF<1e8)
  assert.throws(()=>fitOnePort(col(1e-4),col(1e-4)),/Ill-conditioned/)
  assert.throws(()=>fitOnePort(col(0),col(0)),/Rank-deficient/)
  assert.throws(()=>fitOnePort([zero,zero,one],[zero,one,[-1,0]]),/Vanishing/)
  const terms = {a:one,b:one,d:zero}
  assert.throws(()=>correctOnePort(terms,[-1,0]),/Unstable/)
  assert.throws(()=>correctOnePort(terms,[-1+2e-10,0]),/outside/)
})

test('portable kits are strict, aligned and recomputed from inputs only',()=>{
  const stored = json(kitPath)
  assert.deepEqual(stored.frequenciesHz,demo.kit.frequenciesHz)
  for (const [i,r] of stored.standards.entries()) for (const key of ['measured','definition']) {
    r[key].forEach((z,k)=>close(z,demo.kit.standards[i][key][k]))
  }
  assert.deepEqual(packKit(unpackKit(small())),small())
  for (const [mutate,reason] of [
    [k=>{ k.format='wavebench.one-port.v2' },/format/],
    [k=>{ k.report={} },/fields/],
    [k=>{ k.standards[1].directivity=one },/fields/],
    [k=>{ k.standards[1].role='Fit' },/fit or check/],
    [k=>{ k.standards.length=2 },/3–8/],
    [k=>{ k.standards.push(...Array(5).fill(k.standards[0])) },/3–8/],
    [k=>{ k.standards.push(...Array(4).fill(k.standards[4])) },/0–4/],
    [k=>{ k.frequenciesHz.length=24001 },/grid or size/],
    [k=>{ k.frequenciesHz.reverse() },/increasing/],
    [k=>{ k.standards[1].measured.pop() },/RI pair/],
    [k=>{ k.standards[1].definition[0]=[1,null] },/S matrix/],
    [k=>{ k.standards[1].measuredName='' },/name/],
    [k=>{ k.standards[4].measured=k.standards[0].measured },/Duplicate measured/],
    [k=>{ k.standards[3].definition=k.standards[1].definition },/Duplicate fitted/]
  ]) {
    const k = small()
    mutate(k)
    assert.throws(()=>fitKit(k),reason)
  }
  for (const op of [applyKit,kitInput]) {
    assert.throws(()=>op({...demo.raw,z0:75},solution),/impedances/)
    assert.throws(()=>op({...demo.raw,ports:2},solution),/One-port/)
    assert.throws(()=>op({...demo.raw,points:demo.raw.points.slice(1)},solution),/grids/)
  }
  const rows = structuredClone(demo.rows)
  rows[0].definition.points[1].f++
  assert.throws(()=>packKit(rows),/grids/)
})

test('incremental solve can be abandoned without a partial report',()=>{
  const stream = fitKitSteps(demo.kit)
  assert.deepEqual(stream.next(),{done:false,value:128})
  stream.return()
  assert.equal(stream.next().value,undefined)
  assert.deepEqual([...fitKitSteps(demo.kit)],[128,256,384])
})

test('complex least-squares derivative includes nonzero residual for every real input',()=>{
  for (const n of [3,4,6,8]) {
    const g = Array.from({length:n},(_,i)=>polar(.74,2*Math.PI*i/n))
    const m = g.map((z,i)=>add(z,polar(.04,3*i)))
    const values = [[.22,-.03],...m,...g]
    const {nominal,jacobian} = calibrationJacobian(values)
    assert.deepEqual(nominal,solveCalibrated(values))
    if (n>3) assert.ok(fitOnePort(m,g).residual.some(r=>abs(r)>1e-3))
    for (let i=0;i<2*values.length;i++) {
      function step(h) {
        const x = structuredClone(values)
        x[i>>1][i%2] += h
        return solveCalibrated(x)[0]
      }
      const h = 1e-5, plus = step(h), minus = step(-h)
      for (const k of [0,1]) near(jacobian[k][i],(plus[k]-minus[k])/(2*h),1e-8)
    }
  }
})

test('all three uncertainty groups contribute and the predicted covariance agrees with NumPy',()=>{
  const model = uncertaintyModel(input,config)
  assert.equal(model.rank,18)
  for (const {frequencyHz,predictedRms} of reference.simulation) {
    const index = demo.raw.points.findIndex(p=>p.f===frequencyHz)
    const {terms:[t]} = linearUncertainty(model,index)
    near(t.rms,predictedRms)
    assert.ok(t.variance.measured>0 && t.variance.standard>0 && t.variance.definition>0)
    near(Object.values(t.variance).reduce((a,b)=>a+b),t.rms**2,1e-20)
  }
  assert.throws(()=>uncertaintyModel(input,{...config,leftRms:0}),/Unexpected/)
  assert.throws(()=>uncertaintyModel(input,{...config,definitionRms:-1}),/RMS/)
})

test('calibration accepts correlated sources with the exact declared input order and preserves signed cross terms',()=>{
  const {covariance} = uncertaintyModel(input,config)
  covariance[0][2] = covariance[2][0] = covariance[0][0]*.75
  const spec = {units:'linear-ri',basis:input.basis,covariance,trials:0}
  const t = analyzeUncertainty(uncertaintyModel(input,spec),5).terms[0]
  assert.ok(Math.abs(t.variance.cross)>1e-11)
  near(t.sourceBudget.reduce((a,b)=>a+b.variance,0)+t.variance.cross,t.rms**2,1e-20)
  near(Object.values(t.variance).reduce((a,b)=>a+b),t.rms**2,1e-20)
  assert.throws(()=>uncertaintyModel(input,{...spec,basis:input.basis.slice().reverse()}),/basis/)
})

test('per-trace isotropic gains agree with isolated source noise and exclude checks',()=>{
  const model = uncertaintyModel(input,{...config,trials:0})
  const {sourceBudget} = linearUncertainty(model,250).terms[0]
  assert.deepEqual(sourceBudget.map(row=>row.name),input.sources.map(s=>s.name))
  sourceBudget.forEach(({variance,gain},i)=>{
    const covariance = model.covariance.map((row,j)=>row.map((v,k)=>
      (j>>1)===i && (k>>1)===i ? v : 0))
    const single = uncertaintyModel(input,{basis:input.basis,units:'linear-ri',covariance,trials:0})
    const t = linearUncertainty(single,250).terms[0]
    near(t.rms**2,variance,1e-20)
    near(t.rms,gain*Math.sqrt(2*covariance[i*2][i*2]),1e-16)
  })
})

test('repeated DUT covariance enters the raw reading block once and stays bound to its mean',()=>{
  const p = demo.raw.points[4]
  const point = {frequencyHz:p.f,terms:[{nominal:p.s[0]}],covariance:[[1e-8,0],[0,1e-8]]}
  const extra = uncertaintyModel(input,{...config,receiverRms:0,trials:0})
  const model = withRepeatCovariance(extra,point)
  assert.equal(model.covariance[0][0],1e-8)
  assert.equal(model.covariance[2][2],extra.covariance[2][2])
  assert.ok(linearUncertainty(model,4).terms[0].variance.measured>0)
  assert.throws(()=>linearUncertainty(model,3),/different frequency/)
})

test('standard definition noise alone changes Monte Carlo results and refits reproducibly',()=>{
  const spec = {...config,standardRms:0,receiverRms:0}
  const model = uncertaintyModel(input,spec)
  const result = analyzeUncertainty(model,250)
  assert.equal(result.simulation.accepted,4096)
  assert.deepEqual(analyzeUncertainty(model,250),result)
  assert.ok(result.simulation.terms[0].rms>0)
  assert.ok(Math.abs(result.simulation.terms[0].relativeRmsDifference)<.05)
  assert.equal(result.calibration.sources.length,9)
  assert.equal(result.rank,8)
})

test('CLI kit round trip, exports and calibrated simulation reproduce the browser engine',()=>{
  function run(...args) {
    const p = spawnSync(process.execPath,['cli.mjs',...args],{encoding:'utf8',maxBuffer:4*1024*1024})
    assert.equal(p.status,0,p.stderr)
    return p.stdout
  }
  const rows = demo.rows.flatMap(r=>[r.role,'examples/kit/'+r.measured.name,'examples/kit/'+r.definition.name])
  const kit = json(kitPath), saved = fitKit(kit)
  const raw = parseTouchstone(readFileSync(rawPath,'utf8'),demo.raw.name)
  assert.deepEqual(JSON.parse(run('kit-pack',...rows)),kit)
  assert.deepEqual(JSON.parse(run('kit-report',kitPath)),saved.report)
  assert.equal(run('kit-csv',kitPath).trim(),kitCsv(saved.report).trim())
  assert.equal(run('kit-apply',rawPath,kitPath).trim(),touchstone(applyKit(raw,saved)).trim())
  const data = JSON.parse(run('kit-uncertainty',rawPath,'2450000000',kitPath,'examples/kit-uncertainty.json'))
  assert.deepEqual(data,analyzeUncertainty(uncertaintyModel(kitInput(raw,saved),config),250))
})

test('CLI errors never emit partial networks or a successful status',()=>{
  for (const args of [['kit-apply','examples/filter.s2p',kitPath],['kit-report','examples/kit-uncertainty.json'],
    ['kit-uncertainty',rawPath,'2450000001',kitPath,'examples/kit-uncertainty.json']]) {
    const p = spawnSync(process.execPath,['cli.mjs',...args],{encoding:'utf8'})
    assert.equal(p.status,2)
    assert.equal(p.stdout,'')
  }
})
