import test from 'node:test'
import assert from 'node:assert/strict'
import { abs, add, div, impedance, mul, one, polar, reflection, sub, tau, zero } from '../src/complex.mjs'
import { cascade, connect, deembed, extend, line, renormalize, series, shunt, sigma, strip } from '../src/network.mjs'
import { calibrate, delays } from '../src/measure.mjs'
import { cableDemo, filter, fixtureDemo, loadDemo, oslDemo, sensitivity, sweep } from '../src/lab.mjs'
import { applyMatch, design, matchingNetwork, performanceAt, synthesize } from '../src/match.mjs'
import { echo, distance, fft } from '../src/time.mjs'

function close(a,b,tol = 1e-10) {
  assert.ok(Math.abs(a-b) < tol, a+' != '+b)
}
function same(a,b) {
  assert.equal(a.length,b.length)
  a.forEach((v,i) => close(abs(sub(v,b[i])),0))
}
function equalN(a,b) {
  assert.equal(a.points.length,b.points.length)
  a.points.forEach(({f,s},i) => { close(f,b.points[i].f); same(s,b.points[i].s) })
}
test('complex algebra and open/short limits',() => {
  const z = [14,-32]
  same([impedance(reflection(z,75),75)],[z])
  assert.equal(impedance(one,50),null)
  same([impedance([-1,0],50)],[zero])
  assert.throws(() => div(z,zero))
})
test('series, shunt, matched termination',() => {
  same(series([100,0],50),Array(4).fill([0.5,0]))
  same(shunt([0.04,0],50),[[-0.5,0],[0.5,0],[0.5,0],[-0.5,0]])
  same(connect(series([50,0],50),[zero]),[[1/3,0]])
})
test('passivity is a property of the matrix',() => {
  close(sigma(Array(4).fill([0.6,0])),1.2)
  close(sigma(line(12e6,1.32e-8)),1)
  close(sigma([[0.3,0.4]]),0.5)
})
test('remove two asymmetric fixtures without altering original arrays',() => {
  const {raw,dut,left,right} = fixtureDemo()
  const copy = structuredClone(raw)
  equalN(deembed(raw,left,right),dut)
  assert.deepEqual(raw,copy)
  equalN(cascade(left,cascade(dut,right)), raw)
  assert.throws(() => deembed(raw,renormalize(left,75)))
  assert.throws(() => deembed(raw,{...left,points:left.points.slice(1)}))
})
test('nonreciprocal fixture, exact transmission zero, one-port case',() => {
  const f = [[0.05,0.1],[0.7,0.05],[0.4,0.1],[-0.1,0.12]]
  for (const p of [[[1,0],zero,zero,[-1,0]],[[0.64,0.31]],[[0.2,0],zero,[0.13,0.4],[0.1,0]]])
    same(strip(f,connect(f,p)),p)
  assert.throws(() => strip([zero,zero,one,zero],[zero]))
})
test('reference change agrees with physical load and ideal through',() => {
  const n = sweep('50',1,2,4,1,50,() => [zero])
  close(renormalize(n,75).points[0].s[0][0],-0.2)
  const thru = sweep('through',1,2,4,2,50,() => [zero,one,one,zero])
  equalN(renormalize(thru,75),thru)
  const {net} = filter()
  equalN(renormalize(renormalize(net,75),50),net)
})
test('plane delay one way for transmission, round trip for reflection',() => {
  const n = sweep('line',1e9,1.3e9,25,2,50,f => line(f,3e-9))
  const m = extend(n,1e-9,2e-9)
  for (const p of m.points) same(p.s,[zero,one,one,zero])
  const x = sweep('short',1e9,1.3e9,16,1,50,f => [polar(-1,-tau*f*4e-9)])
  for (const p of extend(x,2e-9).points) same(p.s,[[-1,0]])
  assert.throws(() => extend(x,0,1e-9))
})
test('OSL corrects an error box and rejects indistinguishable standards',() => {
  const {raw,open,short,load,dut} = oslDemo()
  equalN(calibrate(raw,open,short,load),dut)
  assert.throws(() => calibrate(raw,open,open,load))
  assert.throws(() => calibrate(raw,open,short,renormalize(load,45)))
})
test('group delay on nonuniform samples, wraps, nulls and ambiguity',() => {
  const make = s => ({ports:1,points:s.map((v,i) => ({f:[0,1,3,4][i],s:[v]}))})
  const n = make([0,1,3,4].map(x => polar(0.7,3 - tau*0.2*x)))
  for (const v of delays(n,0)) close(v,0.2)
  assert.deepEqual(delays(make([one,zero,one]),0),[null,null,null])
  assert.deepEqual(delays(make([one,[-1,0]]),0),[null,null])
})
test('radix-2 transform agrees with direct DFT',() => {
  const x = Array.from({length:32},(_,i) => polar(i/10,i*i))
  const y = x.map((_,k) => x.reduce((a,v,j) => add(a,mul(v,polar(1,-tau*k*j/x.length))),zero))
  same(fft(x),y)
  same(fft(fft(x),true),x)
  assert.throws(() => fft(x.slice(1)))
})
test('echo identifies synthetic distance and rejects a nonuniform grid',() => {
  const n = cableDemo()
  for (const win of ['rect','hann']) {
    const e = echo(n,0,win)
    close(e.peakSeconds,24e-9,e.dt)
    close(distance(e.peakSeconds,0.66),2.374,0.01)
    close(distance(e.peakSeconds,0.66,false),2*distance(e.peakSeconds,0.66))
  }
  n.points[2].f += 5000
  assert.throws(() => echo(n))
  assert.throws(() => distance(1,1.1))
})
test('all-zero echo does not claim a reflection at the input',() => {
  assert.equal(echo(sweep('matched',0,10,10,1,50,() => [zero])).peakSeconds,null)
})
for (const kind of ['lowpass','highpass','bandpass']) {
  test(kind+' follows analytic Butterworth power response for orders 1–9',() => {
    for (let order = 1; order <= 9; order++) {
      const {net,spec} = filter({kind,order,count:51,qC:Infinity,qL:Infinity})
      for (const {f,s} of net.points) {
        const ratio = f/spec.center
        const u = kind === 'lowpass' ? ratio : kind === 'highpass' ? 1/ratio : (ratio-1/ratio)*spec.center/spec.width
        close(abs(s[1])**2,1/(1+u**(2*order)),1e-8)
        close(sigma(s),1,1e-8)
      }
    }
  })
}
test('finite Q and tolerance simulation is deterministic',() => {
  const run = tol => sensitivity({},tol,32,14,2.35e9,2.55e9,1.25)
  const nominal = run(0)
  close(nominal.median,nominal.worst.loss)
  assert.deepEqual(run(0.05),run(0.05))
  assert.ok(run(0.05).p95 > nominal.p95)
  assert.throws(() => run(0.51))
})
test('every lossless solution matches passive complex loads',() => {
  for (let i = 0; i < 3000; i++) {
    const gamma = polar(i/3001,i)
    const rows = synthesize(gamma,50,2.45e9)
    assert.ok(rows.length)
    for (const parts of rows) {
      const r = performanceAt(matchingNetwork(parts,2.45e9,50),gamma)
      close(abs(r.gamma),0)
      close(r.transfer,1)
    }
  }
  assert.deepEqual(synthesize(zero,50,2e9),[[]])
  assert.throws(() => synthesize(one,50,1e6))
  assert.throws(() => synthesize(zero,50,0))
})
test('E12 shortlist accounts for dissipation, band and tolerances',() => {
  const n = loadDemo()
  const r = design(n,2.45e9)
  assert.equal(r.rows.length,18)
  assert.equal(r.samples,69)
  assert.ok(r.rows[0].worstDb < r.baseline.worstDb)
  assert.equal(applyMatch(n,r.rows[0].parts,r.q).points.length,501)
  r.rows.forEach((row,i) => {
    if (i) assert.ok(row.worstDb >= r.rows[i-1].worstDb)
    assert.ok(row.worstDb >= row.nominalDb && row.nominalDb >= row.centerDb)
    assert.ok(row.minTransfer <= row.centerTransfer && row.centerTransfer <= 1)
    assert.equal(row.evaluations,r.samples*9)
  })
})
