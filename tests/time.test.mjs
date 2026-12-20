import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { abs, add, polar, sub, tau, zero } from '../src/complex.mjs'
import { cableDemo, filter, sweep } from '../src/lab.mjs'
import { parseTouchstone } from '../src/touchstone.mjs'
import { analyzeEcho, echo, fft, gate } from '../src/time.mjs'

const near = (a,b,tol) => assert.ok(Math.abs(a-b) <= tol,a+' differs from '+b)
const net = cableDemo()
const example = 'examples/cable.s1p'
const run = (...args) => spawnSync(process.execPath,['cli.mjs',...args],{encoding:'utf8'})

test('split FFT preserves input, signs and scale across repeated size changes',() => {
  for (const n of [1,2,64,1024,16,8192,1]) {
    const x = Array.from({length:n},(_,i) => [Math.sin(i*.31),Math.cos(i*1.32)])
    const copy = structuredClone(x)
    const y = fft(fft(x),true)
    assert.deepEqual(x,copy)
    x.forEach((z,i) => near(abs(sub(z,y[i])),0,3e-15))
  }
})

test('cable separates two synthetic reflections, dBc threshold removes the weak return',() => {
  const {report:r} = analyzeEcho(net,0,0.66)
  assert.equal(r.peaks.length,2)
  assert.equal(r.peaks[0].seconds,r.peakSeconds)
  assert.equal(r.peaks[0].meters,r.meters)
  for (const [i,t] of [24e-9,7e-9].entries()) {
    near(r.peaks[i].seconds,t,r.dt/2)
    near(r.peaks[i].meters,t*299792458*0.66/2,0.005)
  }
  near(r.peaks[1].relativeDb,20*Math.log10(.25),.02)
  assert.equal(analyzeEcho(net,0,0.66,'hann',-10).report.peaks.length,1)
  assert.equal(analyzeEcho(net,0,0.66,'rect').report.thresholdDb,-12)
})

test('transmission delay uses a one-way path, S22 a round trip',() => {
  const n = sweep('delay',0,500e6,251,2,50,f => Array(4).fill(polar(.8,-tau*f*37e-9)))
  const m = [0,1,2,3].map(j => analyzeEcho(n,j,1).report.peaks[0].meters)
  assert.deepEqual(m,[m[0],2*m[0],2*m[0],m[0]])
})

test('detect a peak at time zero, handle a wrap and suppress periodic duplicates',() => {
  const n = sweep('wrap',0,256e6,257,1,50,f =>
    [add([1,0],polar(.5,-tau*f*960e-9))])
  const {report:r} = analyzeEcho(n,0,1)
  assert.equal(r.peaks.length,2)
  assert.equal(r.peaks[0].seconds,0)
  near(r.peaks[1].seconds,960e-9,r.dt/2)
  const {report:wrapped} = analyzeEcho(gate(n,0,110e-9),0,1)
  assert.equal(wrapped.peaks.length,2)
  assert.ok(wrapped.peaks[1].amplitude > .08)
})

test('flat magnitudes cannot locate a return and noisy traces are bounded',() => {
  for (const val of [[1,0],zero]) {
    const flat = sweep('flat',0,64e6,65,1,50,f => [f === 16e6 ? val : zero])
    const {report:r} = analyzeEcho(flat,0,1)
    assert.equal(r.peakSeconds,null)
    assert.equal(r.meters,null)
    assert.deepEqual(r.peaks,[])
  }
  const noisy = sweep('multi',0,512e6,513,1,50,f =>
    [Array.from({length:15},(_,i) => polar(1/(1+i),-tau*f*i*25e-9)).reduce(add)])
  assert.equal(analyzeEcho(noisy,0,1,'hann',-80).report.peaks.length,8)
})

test('keep and reject preserve phase in their sum, reference and original grid',() => {
  const before = structuredClone(net)
  for (const center of [0,7e-9,24.0234375e-9,399.9e-9]) {
    const keep = gate(net,center,6e-9)
    const reject = gate(net,center,6e-9,'reject')
    assert.equal(keep.z0,net.z0)
    net.points.forEach(({f,s},i) => {
      assert.equal(keep.points[i].f,f)
      near(abs(sub(s[0],add(keep.points[i].s[0],reject.points[i].s[0]))),0,2e-15)
    })
  }
  assert.deepEqual(net,before)
})

test('isolate either reflection without normalizing away its level',() => {
  for (const [t,a,other] of [[7e-9,.12,246],[24e-9,.48,72]]) {
    const {amplitude,report:r} = analyzeEcho(gate(net,t,6e-9),0,0.66)
    assert.equal(r.peaks.length,1)
    near(r.peakAmplitude,a,.001)
    near(r.peakSeconds,t,r.dt/2)
    assert.ok(amplitude[other] < 1e-6)
  }
})

test('reject invalid thresholds, channels, gate settings and nonuniform grids',() => {
  for (const threshold of [-101,1,NaN]) assert.throws(() => analyzeEcho(net,0,1,'hann',threshold))
  for (const ch of [-1,1,NaN]) assert.throws(() => analyzeEcho(net,ch,1))
  const {period,inverseSpan} = echo(net)
  for (const args of [[0,1e-11],[period,6e-9],[-1e-9,6e-9],[0,period*2],[0,6e-9,'other'],[0,NaN]]) {
    assert.throws(() => gate(net,...args))
  }
  for (const width of [2*inverseSpan,period]) gate(net,0,width)
  assert.throws(() => gate(filter().net,0,6e-9),/one-port/)
  const bad = structuredClone(net)
  bad.points[2].f += 4000
  assert.throws(() => gate(bad,0,6e-9),/uniform/)
})

test('CLI returns peaks, full CSV and gated Touchstone, without partial invalid output',() => {
  const summary = JSON.parse(run('echo',example,'S11',0.66).stdout)
  assert.equal(summary.peaks[1].bin,72)
  const lines = run('trace',example,'S11',0.66).stdout.trim().split(/\r?\n/)
  assert.equal(lines.length,4097)
  const {seconds,meters,amplitude} = summary.peaks[0]
  assert.deepEqual(lines[247].split(',').map(Number),[seconds,meters,amplitude])
  const cut = parseTouchstone(run('gate',example,'reject',24e-9,6e-9).stdout,'cut.s1p')
  near(echo(cut).peakSeconds,7e-9,1e-10)
  const bad = run('gate',example,'keep',24e-9,0)
  assert.equal(bad.status,2)
  assert.equal(bad.stdout,'')
})
