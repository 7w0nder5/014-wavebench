import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { abs, add, polar, scale, sub, zero } from '../src/complex.mjs'
import { filter, fixtureDemo, sweep } from '../src/lab.mjs'
import { halfPower } from '../src/measure.mjs'
import { cascade, deembed, line, transform } from '../src/network.mjs'
import { fixtureNoise, noiseCsv } from '../src/noise.mjs'
import { echo } from '../src/time.mjs'

const near = (actual,expected,tol) =>
  assert.ok(Math.abs(actual-expected) < tol, actual+' differs from '+expected)
const center = 1e9

test('a wide bandpass sweep rejects grids unable to bracket an exact center',() => {
  const spec = {center,width:2e9,order:1,qL:Infinity,qC:Infinity}
  for (const count of [2,3]) assert.throws(() => filter({...spec,count}),/at least four/)
  for (const count of [4,20,99,500,501]) {
    const {net} = filter({...spec,count})
    assert.equal(net.points.length,count)
    assert.ok(net.points.some(p => p.f === center))
    assert.ok(net.points.at(-1).f > center*(1+Math.SQRT2))
  }
})

test('wide Butterworth sweeps bracket both half-power crossings with an exact center',() => {
  for (const width of [1e9,1.5e9,2e9]) for (let order = 1; order <= 9; order++) {
    const {net} = filter({center,width,order,qL:Infinity,qC:Infinity})
    const expected = Math.hypot(center,width/2)
    const {lowerHz,upperHz,bandwidthHz,loadedQ} = halfPower(net)
    assert.ok(net.points.some(p => p.f === center))
    assert.ok(net.points[0].f < expected-width/2)
    assert.ok(net.points.at(-1).f > expected+width/2)
    for (const {f,s} of net.points) {
      const x = (f-center**2/f)/width
      near(abs(s[1])**2,1/(1+x**(2*order)),1e-8)
    }
    near(lowerHz,expected-width/2,2e4)
    near(upperHz,expected+width/2,2e4)
    near(bandwidthHz,width,4e4)
    near(loadedQ,center/width,5e-5)
    echo(net,1)
  }
})
test('half-power interpolation never invents missing edges or bridges disconnected bands',() => {
  const synth = v => sweep('power',0,v.length-1,v.length,2,50,f =>
    [zero,[Math.sqrt(v[f]),0],zero,zero])
  assert.equal(halfPower(synth([0,0,0])),null)
  const high = halfPower(synth([0,1,1]))
  near(high.lowerHz,.5,1e-15)
  assert.equal(high.upperHz,null)
  assert.equal(high.bandwidthHz,null)
  assert.equal(high.loadedQ,null)
  const multi = halfPower(synth([.7,0,1,0,.85]))
  near(multi.lowerHz,1.5,1e-15)
  near(multi.upperHz,2.5,1e-15)
  assert.equal(halfPower(filter({kind:'lowpass'}).net).lowerHz,null)
  assert.equal(halfPower(filter({kind:'highpass'}).net).upperHz,null)
})
test('a matched attenuator amplifies one-port error twice in dB and groups adjacent warnings',() => {
  const losses = [1,12,11,2,14,2]
  const fixture = sweep('attenuator',1,6,6,2,50,f => line(f,0,losses[f-1]))
  const dut = sweep('load',1,6,6,1,50,() => [[.23,.17]])
  const raw = cascade(fixture,dut)
  const {net,summary,samples} = fixtureNoise(raw,fixture,undefined,true)
  assert.deepEqual(net,deembed(raw,fixture))
  assert.equal(summary.above,3)
  assert.deepEqual(summary.intervals,[{start:2,stop:3,samples:2},{start:5,stop:5,samples:1}])
  assert.equal(summary.worst.f,5)
  near(summary.worst.gainDb,28,1e-12)
  samples.forEach((p,i) => {
    near(p.gains[0],10**(losses[i]/10),1e-12)
    near(p.leftDenominator,10**(-losses[i]/10),1e-14)
    assert.equal(p.rightTransmission,undefined)
  })
})
test('two asymmetric nonreciprocal fixtures agree with imaginary-axis central differences',() => {
  const make = (name,v) => sweep(name,1,4,4,2,50,() =>
    v.map((x,i) => polar(x,(i+1)*.52)))
  const left = make('L',[.13,.38,.49,.21])
  const right = make('R',[.15,.7,.58,.09])
  const dut = make('device',[.23,.6,.31,.25])
  for (const r of [undefined,right]) {
    const raw = cascade(left,r ? cascade(dut,r) : dut)
    const {samples} = fixtureNoise(raw,left,r,true)
    const shifted = (col,delta) => deembed(transform(raw,s => s.map((x,j) =>
      j === col ? add(x,[0,delta]) : x)),left,r).points[0].s
    const gains = [0,0,0,0], eps = 1e-6
    for (let col = 0; col < 4; col++) {
      const plus = shifted(col,eps), minus = shifted(col,-eps)
      plus.forEach((z,i) => { gains[i] += abs(scale(sub(z,minus[i]),1/(2*eps)))**2 })
    }
    gains.forEach((g,i) => near(samples[0].gains[i],Math.sqrt(g),1e-9))
  }
})
test('noise diagnostics retain fixture inversion guards and the CLI reports all channels',() => {
  const {raw,left,right} = fixtureDemo()
  const singular = transform(left,() => line(1,0,105))
  assert.throws(() => fixtureNoise(raw,singular,right),/transmission/)
  const cli = JSON.parse(execFileSync(process.execPath,['cli.mjs','noise','examples/fixture-raw.s2p',
    'examples/fixture-left.s2p','examples/fixture-right.s2p'],{encoding:'utf8'}))
  assert.equal(cli.samples.length,501)
  assert.equal(cli.samples[0].gains.length,4)
  assert.equal(cli.worst.channel,'S11')
  near(cli.worst.gain,2.13048466626,1e-10)
  assert.equal(cli.above,0)
})
test('the frequency-resolved gain CSV uses dB for both ports and keeps one-port files compact',() => {
  const {raw,left,right} = fixtureDemo()
  const {net,gainDbByChannel,samples} = fixtureNoise(raw,left,right,true)
  const rows = noiseCsv(net,gainDbByChannel).trim().split('\n')
  assert.equal(rows[0],'Hz,S11_gain_dB,S21_gain_dB,S12_gain_dB,S22_gain_dB')
  samples.forEach(({f,gains},i) => {
    const [hz,...db] = rows[i+1].split(',').map(Number)
    assert.equal(hz,f)
    gains.forEach((v,j) => near(db[j],20*Math.log10(v),1e-12))
  })
  const measured = transform(raw,s => [s[0]],50,1)
  const one = fixtureNoise(measured,left)
  assert.equal(noiseCsv(one.net,one.gainDbByChannel).split('\n')[0],'Hz,S11_gain_dB')
})
