import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { echo, gate } from '../src/time.mjs'
import { sweep, cableDemo, fixtureDemo } from '../src/lab.mjs'
import { fixtureNoise } from '../src/noise.mjs'
import { add, polar, tau } from '../src/complex.mjs'

const read = file => readFileSync(file,'utf8')
const report = file => JSON.parse(read('validation/'+file+'.json'))
const close = (a,b,tol=1e-12) => assert.ok(Math.abs(a-b) < tol,a+' differs from '+b)

test('reported peak separation and complex gate example follow the shipped model',() => {
  const reference = report('reference')
  const cable = cableDemo()
  const trace = echo(cable)
  const isolated = echo(gate(cable,7e-9,6e-9))
  for (const {bin,before,after} of reference.cable_7ns_gate) {
    close(trace.amplitude[bin],before)
    close(isolated.amplitude[bin],after)
  }
  assert.equal(reference.gating.length,12)
  assert.ok(reference.max_error.gate_recombination < 1e-12)
})

test('Monte Carlo reference includes the current worst gain and all four predictions',() => {
  const {raw,left,right} = fixtureDemo()
  const {summary,gainDbByChannel} = fixtureNoise(raw,left,right)
  const mc = report('reference').noise_monte_carlo
  assert.ok(mc.points.some(p => p.frequency === summary.worst.f))
  for (const {frequency,predicted,simulated} of mc.points) {
    const i = raw.points.findIndex(p => p.f === frequency)
    for (let j = 0; j < 4; j++) {
      close(gainDbByChannel[j][i],20*Math.log10(predicted[j]))
      close(simulated[j]/predicted[j],1,.015)
    }
  }
})

test('benchmarks record identical full-size grids and peaks on both revisions',() => {
  const before = report('time-v1.0').rows, after = report('time-v1.1').rows
  assert.deepEqual(after.map(r => r.n),[801,16385,100001])
  for (let i = 0; i < after.length; i++) {
    const {n} = after[i]
    const net = sweep('bench',1e9,2e9,n,1,50,f =>
      [add(polar(.12,-tau*f*7e-9),polar(.48,-tau*f*24e-9))])
    const trace = echo(net,0,'hann',4)
    for (const row of [before[i],after[i]]) {
      assert.equal(row.size,trace.amplitude.length)
      assert.equal(row.dt,trace.dt)
      close(row.peak,trace.peakSeconds,1e-18)
      close(row.amplitude,trace.peakAmplitude)
      assert.equal(row.timesMs.length,7)
      assert.equal(row.medianMs,row.timesMs.toSorted((a,b)=>a-b)[3])
    }
  }
})

test('all relative image and file links in the lab manuals resolve',() => {
  const files = ['README.md','README.en.md',...readdirSync('docs').filter(f=>f.endsWith('.md')).map(f=>'docs/'+f)]
  for (const file of files) {
    for (const [,link] of read(file).matchAll(/\]\(([^)]+)\)/g)) {
      if (link.startsWith('https://') || link.startsWith('#')) continue
      assert.ok(existsSync(resolve(dirname(file),link.split('#')[0])),file+' points to '+link)
    }
  }
})
