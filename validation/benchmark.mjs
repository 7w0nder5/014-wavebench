// Exercise exactly the same transform, sizing and input on both versions.
// No I/O in the timed interval. Run each revision in a fresh Node process.
import { performance } from 'node:perf_hooks'
import { echo } from '../src/time.mjs'
import { sweep } from '../src/lab.mjs'
import { add, polar, tau } from '../src/complex.mjs'
import { readFileSync } from 'node:fs'
const {version} = JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'))

const rows = []
for (const n of [801,16385,100001]) {
  const net = sweep('bench',1e9,2e9,n,1,50,f =>
    [add(polar(0.12,-tau*f*7e-9),polar(0.48,-tau*f*24e-9))])
  const times = []
  let reference
  for (let k = 0; k < 8; k++) {
    const t0 = performance.now()
    const trace = echo(net,0,'hann',4)
    const elapsed = performance.now()-t0
    if (Math.abs(trace.peakSeconds - 24e-9) > trace.dt || trace.peakAmplitude < 0.46)
      throw new Error('Strong echo missing')
    if (!k) reference = {size:trace.amplitude.length,dt:trace.dt,peak:trace.peakSeconds,amplitude:trace.peakAmplitude}
    else times.push(+elapsed.toFixed(3))
  }
  rows.push({n,...reference,medianMs:times.slice().sort((a,b)=>a-b)[3],timesMs:times})
}
console.log(JSON.stringify({version,node:process.version,platform:process.platform,rows},null,2))
