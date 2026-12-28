import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { sweep } from '../src/lab.mjs'
import { parseTouchstone } from '../src/touchstone.mjs'
import { repeatSet, repeatPoint, repeatCsv, repeatDemo, repeatReport } from '../src/repeat.mjs'
import { uncertaintyInput, uncertaintyModel, linearUncertainty, withRepeatCovariance } from '../src/covariance.mjs'
import { deembed, line } from '../src/network.mjs'
import { screen } from '../src/measure.mjs'
import { unitStream } from '../src/uncertainty.mjs'

const close = (a,b,tol=1e-12) => assert.ok(Math.abs(a-b)<tol,a+' differs from '+b)
const network = ([re,im]) => sweep('input',1,2,2,1,50,()=>[[re,im]])
const demo = repeatDemo()
const limits = {startHz:2.35e9,stopHz:2.55e9,s11MaxDb:-10,s21MinDb:-1.15}
const dir = 'examples/repeat/'
const paths = readdirSync(dir).filter(s=>s.endsWith('.s2p')).sort().map(s=>dir+s)
const cli = (...args)=>spawnSync(process.execPath,['cli.mjs',...args],{encoding:'utf8'})

test('repeatability uses all complex channels, divides by n−1 and propagates the mean',() => {
  const g = repeatSet([[.1,-.2],[.2,-.4],[.3,-.6]].map(network))
  const point = repeatPoint(g,0)
  close(point.terms[0].nominal[0],.2)
  close(point.terms[0].nominal[1],-.4)
  close(point.sampleCovariance[0][0],.01)
  close(point.sampleCovariance[0][1],-.02)
  close(point.sampleCovariance[1][1],.04)
  close(point.covariance[1][0],-.02/3)
  close(point.terms[0].sampleRms,Math.sqrt(.05))
  close(point.terms[0].meanRms,Math.sqrt(.05/3))
  const input = uncertaintyInput(g.mean)
  const m = uncertaintyModel(input,{basis:input.basis,units:'linear-ri',covariance:point.covariance})
  const result = linearUncertainty(m,0)
  assert.equal(result.terms[0].ellipse95.rank,1)
  close(result.terms[0].rms,point.terms[0].meanRms)
})

test('averaging complex responses cancels opposite phases before evaluating limits',() => {
  const g = repeatSet([[.5,0],[-.5,0],[0,.5],[0,-.5]].map(network))
  close(g.mean.points[0].s[0][0],0)
  close(g.mean.points[0].s[0][1],0)
  const r = repeatReport(g,{startHz:1,stopHz:2,s11MaxDb:-20},1024,1)
  assert.ok(r.nominal.pass)
  assert.ok(r.passes>0 && r.passes<1024)
})

test('a bootstrap trial uses one set of sweep weights at both ends of a band',() => {
  // On every sweep the two endpoint reflections sum to one, so their mean
  // cannot give both terms below 0.49. Independent frequency draws could.
  const group = repeatSet([.1,.25,.75,.9].map(a => sweep('pair',1,2,2,1,50,f=>[[f===1?a:1-a,0]])))
  const result = repeatReport(group,{startHz:1,stopHz:2,s11MaxDb:20*Math.log10(.49)},2048,230)
  assert.equal(result.passes,0)
  assert.ok(result.histogram.max<0)
})

test('circular blocks retain acquisition order, wrap, and truncate the final block',() => {
  const readings = [.04,.08,.16,.23,.28,.52,.64]
  const group = repeatSet(readings.map(x=>network([x,0])))
  const band = {startHz:1,stopHz:2,s11MaxDb:-11}
  const rng = unitStream(33), n = readings.length
  const margins = []
  for (let i = 0; i < 1024; i++) {
    const samples = []
    for (let block = 0; block < 3; block++) {
      const first = Math.floor(n*rng())
      samples.push(...readings.concat(readings).slice(first,first+3))
    }
    const mean = samples.slice(0,n).reduce((sum,x)=>sum+x,0)/n
    margins.push(-11-20*Math.log10(mean))
  }
  const report = repeatReport(group,band,1024,33,3)
  assert.equal(report.blockLength,3)
  assert.equal(report.passes,margins.filter(x=>x>=0).length)
  close(report.histogram.min,Math.min(...margins))
  close(report.histogram.max,Math.max(...margins))
  assert.deepEqual(report.nominal,screen(group.mean,band))
  assert.deepEqual(repeatReport(group,band,128,33,1),repeatReport(group,band,128,33))
  for (const length of [0,1.5,n,n+1,NaN]) assert.throws(()=>repeatReport(group,band,128,33,length),/Block/)
  assert.throws(()=>repeatReport(group,band,'exact',undefined,3),/independent/)
})

test('block CLI preserves the original mean and reports its block length',()=>{
  const args = ['bootstrap-block',2.35e9,2.55e9,-10,-1.15,4096,14]
  const result = cli(...args,3,...paths)
  assert.equal(result.status,0,result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.passes,1820)
  assert.equal(report.blockLength,3)
  assert.equal(report.nominal.samples,55)
  assert.equal(cli(...args,12,...paths).status,2)
})

test('identical traces have zero spread and a single margin bin',() => {
  const group = repeatSet(Array.from({length:5},()=>network([.1,.01])))
  assert.equal(repeatPoint(group,0).terms[0].meanRms,0)
  const result = repeatReport(group,{startHz:1,stopHz:2,s11MaxDb:-10},256,0)
  assert.deepEqual(result.histogram.buckets,[256])
  assert.equal(result.passes,256)
  assert.equal(result.histogram.min,result.histogram.max)
})

test('mismatched grids, references, ports and unbounded work are refused',() => {
  const a = network([.1,.2])
  assert.throws(()=>repeatSet([a,a]))
  assert.throws(()=>repeatSet(Array(65).fill(a)))
  assert.throws(()=>repeatSet([a,a,{...a,z0:75}]))
  assert.throws(()=>repeatSet([a,a,{...a,ports:2}]))
  assert.throws(()=>repeatSet([a,a,{...a,points:a.points.toReversed()}]))
  assert.throws(()=>repeatReport(demo,limits,65536,14),/Reduce/)
  assert.throws(()=>repeatReport(demo,limits,128,-1))
  assert.throws(()=>repeatReport(demo,{...limits,s21MinDb:undefined},128,14))
})

test('all demo traces regenerate and every empirical mean covariance propagates',() => {
  assert.equal(paths.length,12)
  paths.forEach((path,k)=>{
    const n = parseTouchstone(readFileSync(path,'utf8'),path)
    n.points.forEach((p,i)=>{
      const original = demo.sweeps[k].points[i]
      assert.equal(p.f,original.f)
      p.s.flat().forEach((v,j)=>close(v,original.s.flat()[j],1e-10))
    })
  })
  const input = uncertaintyInput(demo.mean)
  for (let i = 0; i < demo.mean.points.length; i++) {
    const p = repeatPoint(demo,i)
    const model = uncertaintyModel(input,{units:'linear-ri',basis:input.basis,covariance:p.covariance})
    const linear = linearUncertainty(model,i)
    linear.terms.forEach((term,j)=>close(term.rms,p.terms[j].meanRms))
  }
  assert.equal(repeatCsv(demo).trim().split('\n').length,62)
})

test('the published repeat experiment is deterministic and preserves margin signs',() => {
  const a = repeatReport(demo,limits,4096,14)
  assert.deepEqual(a,repeatReport(demo,limits,4096,14))
  assert.equal(a.nominal.samples,55)
  assert.equal(a.nominal.pass,false)
  close(a.nominal.worstMarginDb.value,-.00231188152787)
  assert.equal(a.passes,1930)
  assert.equal(a.histogram.buckets.reduce((a,b)=>a+b),4096)
  assert.ok(a.marginQuantilesDb[0]<0 && a.marginQuantilesDb[2]>0)
  const relaxed = repeatReport(demo,{...limits,s21MinDb:-1.2},4096,14)
  assert.equal(relaxed.passes,3996)
  assert.ok(relaxed.leaveOneOut.every(row=>!row.flipped))
  close(relaxed.marginQuantilesDb[1],a.marginQuantilesDb[1]+.05)
  assert.deepEqual(a.worstLocations.map(r=>[r.frequencyHz,r.channel,r.count,r.failures]),[
    [2352800000,'S21',4004,2117],[2547200000,'S21',91,48],[2356400000,'S21',1,1]])
  assert.equal(a.worstLocations.reduce((total,r)=>total+r.count,0),a.trials)
  assert.equal(a.worstLocations.reduce((total,r)=>total+r.failures,0),a.trials-a.passes)
  assert.equal(a.failureLocations.reduce((total,r)=>total+r.failures,0),a.trials-a.passes)
  assert.deepEqual(a.leaveOneOut.filter(r=>r.flipped).map(r=>r.omitted),[1,6,7,9,10,12])
  for (const item of a.leaveOneOut) {
    const retained = demo.sweeps.filter((_,i)=>i+1 !== item.omitted)
    const check = screen(repeatSet(retained).mean,limits)
    assert.equal(item.frequencyHz,check.worstMarginDb.f)
    assert.equal(item.marginDb,check.worstMarginDb.value)
    assert.equal(item.changeDb,item.marginDb-a.nominal.worstMarginDb.value)
    assert.equal(item.pass,check.pass)
  }
})

test('the most frequent minimum can differ from the leading failure location',() => {
  const group = repeatSet([.54,.07,.07].map(z=>sweep('different',1,2,2,1,50,f=>[[f === 1 ? .29 : z,0]])))
  const r = repeatReport(group,{startHz:1,stopHz:2,s11MaxDb:-10},'exact')
  assert.deepEqual(r.worstLocations.map(row=>[row.frequencyHz,row.count]),[[1,20],[2,7]])
  assert.deepEqual(r.failureLocations,[{frequencyHz:2,channel:'S11',count:7,failures:7}])
  assert.equal(r.passes,20)
})

test('exact frequency and channel ties count once, including zero margin',() => {
  const through = sweep('equal',1,2,2,2,50,()=>[[1,0],[1,0],[1,0],[1,0]])
  const result = repeatReport(repeatSet([through,through,through]),
    {startHz:1,stopHz:2,s11MaxDb:0,s21MinDb:0},128,0)
  assert.deepEqual(result.worstLocations,[{frequencyHz:1,channel:'S11',count:128,failures:0}])
  assert.deepEqual(result.failureLocations,[])
  assert.ok(result.leaveOneOut.every(r=>r.marginDb===0 && r.frequencyHz===1 && r.channel==='S11' && r.pass && !r.flipped))
})

test('leaving out one of three traces recomputes the limiting channel and frequency',() => {
  const response = (re,t) => sweep('varied',1,2,2,2,50,f=>[[f===1 ? re : 0,0],[f===1 ? 1 : t,0],[0,0],[0,0]])
  const group = repeatSet([response(1,.9),response(.05,.1),response(.05,.9)])
  const r = repeatReport(group,{startHz:1,stopHz:2,s11MaxDb:-10,s21MinDb:-4},2048,14)
  assert.deepEqual(r.leaveOneOut.map(x=>[x.frequencyHz,x.channel]),[[2,'S21'],[1,'S11'],[1,'S11']])
  assert.ok(r.worstLocations.some(x=>x.channel==='S11' && x.frequencyHz===1))
  assert.ok(r.worstLocations.some(x=>x.channel==='S21' && x.frequencyHz===2))
  assert.equal(r.worstLocations.reduce((n,x)=>n+x.failures,0),2048-r.passes)
  assert.deepEqual(r.failureLocations,r.worstLocations.filter(x=>x.failures>0).sort((a,b)=>b.failures-a.failures))
  const large = repeatSet([network([1e9,0]),network([1e-9,0]),network([1e-9,0])])
  const row = repeatReport(large,{startHz:1,stopHz:2,s11MaxDb:-10},128,14).leaveOneOut[0]
  close(row.marginDb,170)
  assert.equal(row.flipped,true)
})

test('repeat covariance is tied to the measured mean and reaches the one-port DUT through a lossy fixture',() => {
  const group = repeatSet([.09,.1,.11].map(x=>network([x,0])))
  const left = sweep('attenuator',1,2,2,2,50,f=>line(f,0,3))
  const spec = {receiverRms:.002,leftRms:0,rightRms:0,iqCorrelation:0,networkCorrelation:0,seed:14,trials:0}
  const extra = uncertaintyModel(uncertaintyInput(group.mean,left),spec)
  const point = repeatPoint(group,0)
  const model = withRepeatCovariance(extra,point)
  const result = linearUncertainty(model,0)
  close(result.terms[0].rms,Math.hypot(.002,point.terms[0].meanRms)*10**(6/20))
  close(model.covariance[0][0],point.covariance[0][0]+.002**2/2)
  close(extra.covariance[0][0],.002**2/2)
  assert.throws(()=>linearUncertainty(model,1),/different frequency/)
  const wrong = uncertaintyModel(uncertaintyInput(network([.2,0]),left),spec)
  assert.throws(()=>linearUncertainty(withRepeatCovariance(wrong,point),0),/different frequency or mean/)
  assert.throws(()=>withRepeatCovariance(extra,repeatPoint(demo,0)),/dimension/)
})

test('each repeated fixture example recovers its original DUT, with mean uncertainty exported separately',() => {
  const load = name => parseTouchstone(readFileSync(name,'utf8'),name)
  const instrument = paths.map(name=>name.replace('repeat/','repeat-raw/'))
  const left = 'examples/repeat-left.s2p', right = 'examples/repeat-right.s2p'
  const a = load(left), b = load(right)
  instrument.forEach((name,k)=>{
    const output = deembed(load(name),a,b)
    output.points.forEach((p,i)=>p.s.flat().forEach((value,j)=>close(value,demo.sweeps[k].points[i].s.flat()[j])))
  })
  const args = ['repeat-uncertainty',2.45e9,'examples/uncertainty-fixtures.json']
  const result = cli(...args,left,right,...instrument)
  assert.equal(result.status,0,result.stderr)
  const r = JSON.parse(result.stdout)
  assert.equal(r.repeats.n,12)
  assert.equal(r.additionalConfig.receiverRms,0)
  assert.equal(r.simulation.accepted,8192)
  close(r.terms[1].rms,.007978141121751497)
  close(r.terms[1].levelDb,-1.074917748413204)
  assert.equal(r.config.covariance[0][0],r.repeats.covariance[0][0])
  assert.equal(cli(...args,'-',right,...instrument).status,2)
  assert.equal(cli(...args,'examples/fixture-left.s2p',right,...instrument).status,2)
  const plain = JSON.parse(cli('repeat-uncertainty',2.45e9,'examples/uncertainty-direct.json','-','-',...paths).stdout)
  close(plain.terms[1].rms,Math.hypot(plain.repeats.terms[1].meanRms,.001))
})

test('repeat CLI exports an aligned mean, point covariance, sweep CSV and resampling report',() => {
  const point = JSON.parse(cli('repeat',2.45e9,...paths).stdout)
  assert.equal(point.n,12)
  assert.equal(point.config.basis[3],'measured.S21.im')
  close(point.terms[1].meanRms,.00791584855565)
  const mean = parseTouchstone(cli('mean',...paths).stdout,'mean.s2p')
  close(mean.points[30].s[1][0],point.terms[1].nominal[0])
  const csv = cli('repeat-csv',...paths)
  assert.equal(csv.stdout.trim().split(/\r?\n/).length,62)
  assert.equal(JSON.parse(cli('bootstrap',2.35e9,2.55e9,-10,-1.15,4096,14,...paths).stdout).passes,1930)
  assert.equal(cli('repeat',2.45e9,...paths.slice(0,2),paths[0]).status,2)
})

test('exact bootstrap of the first three files counts permutations and takes no random seed',() => {
  const run = cli('bootstrap-exact',2.35e9,2.55e9,-10,-1.15,...paths.slice(0,3))
  assert.equal(run.status,0,run.stderr)
  const exact = JSON.parse(run.stdout)
  assert.equal(exact.mode,'exact')
  assert.equal(exact.evaluations,10)
  assert.equal(exact.seed,null)
  assert.equal(exact.trials,27)
  assert.equal(exact.passes,23)
  assert.deepEqual(exact.worstLocations.map(r=>r.count),[16,6,4,1])
  assert.equal(cli('bootstrap-exact',2.35e9,2.55e9,-10,-1.15,...paths.slice(0,9)).status,2)
  assert.throws(()=>repeatReport(demo,limits,'exact'),/3–8/)
  assert.throws(()=>repeatReport(repeatSet(demo.sweeps.slice(0,3)),limits,'exact',14),/no seed/)
})

test('weighted distribution matches exhaustive ordered one-port draws through five sweeps',() => {
  const band = {startHz:1,stopHz:2,s11MaxDb:-11}
  for (const n of [3,4,5]) {
    const values = Array.from({length:n},(_,i)=>[.07+i*.105,.02-i*.015])
    const exact = repeatReport(repeatSet(values.map(network)),band,'exact')
    const margins = []
    for (let i = 0; i < n**n; i++) {
      let index = i, x = 0, y = 0
      for (let draw = 0; draw < n; draw++) {
        const [a,b] = values[index%n]
        x += a
        y += b
        index = Math.floor(index/n)
      }
      margins.push(-11-20*Math.log10(Math.hypot(x,y)/n))
    }
    margins.sort((a,b)=>a-b)
    assert.equal(exact.passes,margins.filter(m=>m>=0).length)
    assert.equal(exact.histogram.buckets.reduce((sum,v)=>sum+v),n**n)
    assert.equal(exact.worstLocations[0].count,n**n)
    for (const [j,q] of [.025,.5,.975].entries()) {
      const p = q*(margins.length-1), i = Math.floor(p)
      close(exact.marginQuantilesDb[j],margins[i]+(p-i)*(margins[i+1]-margins[i]))
    }
  }
})

test('exact enumeration of eight sweeps uses 6,435 combinations and integer multiplicities',() => {
  const group = repeatSet(demo.sweeps.slice(0,8))
  const exact = repeatReport(group,limits,'exact')
  assert.equal(exact.evaluations,6435)
  assert.equal(exact.trials,16777216)
  assert.equal(exact.histogram.buckets.reduce((a,b)=>a+b),exact.trials)
  assert.equal(exact.worstLocations.reduce((a,x)=>a+x.failures,0),exact.trials-exact.passes)
  assert.ok(exact.worstLocations.every(r=>Number.isInteger(r.count) && Number.isInteger(r.failures)))
  const large = sweep('fixture',1,2,601,1,50,()=>[[.01,0]])
  assert.throws(()=>repeatReport(repeatSet(Array(8).fill(large)),
    {startHz:1,stopHz:2,s11MaxDb:-10},'exact'),/Reduce/)
})
