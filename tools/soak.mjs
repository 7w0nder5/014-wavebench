// Bounded single-thread burn-in. Runs reproducibly by count, or for a fixed
// interval in small batches so an interactive laptop can stay responsive.
import { performance } from 'node:perf_hooks'
import { setTimeout as pause } from 'node:timers/promises'
import { abs, check, polar, sub } from '../src/complex.mjs'
import { cascade, connect, deembed, extend, line, renormalize, series, shunt, sigma } from '../src/network.mjs'

const [mode = '--batches', param = '4'] = process.argv.slice(2)
const limit = Number(param)
check(['--seconds', '--batches'].includes(mode) && Number.isSafeInteger(limit) && limit > 0,
  'Use --seconds N or --batches N')
const timed = mode === '--seconds'
const start = performance.now()
let seed = 14071
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
const run = {seed, batches: 0, sweeps: 0, points: 0, coefficients: 0,
  maxError: {fixtures: 0, planes: 0, reference: 0}, peakRssMiB: 0}

function compare(before, after, test) {
  for (let i = 0; i < before.points.length; ++i) {
    const s = before.points[i].s
    for (let j = 0; j < s.length; ++j) {
      const err = abs(sub(s[j], after.points[i].s[j]))
      run.maxError[test] = Math.max(run.maxError[test], err)
      check(err < 1e-8, JSON.stringify({test, err, i, j, run}))
      run.coefficients++
    }
  }
}

function sweep() {
  const z0 = 25 + rand() * 75
  const n = [17, 33, 101, 257, 401][Math.floor(rand() * 5)]
  const freq = Array.from({length:n}, (_, i) => (1 + i / n * 9) * 1e9)
  const network = (ports, fn) => ({ports, z0, points:freq.map(f => ({f, s: fn(f)}))})
  const fixture = () => {
    const delay = rand() * 5e-9
    const loss = rand() * 6
    const L = rand() * 1.5e-9
    const C = rand() * 0.4e-12
    return network(2, f => {
      const s = connect(series([0.2, 2*Math.PI*f*L], z0),
        connect(line(f, delay, loss), shunt([0, 2*Math.PI*f*C], z0)))
      // Reverse-path loss makes a swapped S12/S21 detectable.
      if (run.sweeps % 3 === 0) s[2] = polar(0.4 * abs(s[2]), -2*Math.PI*f*delay)
      return s
    })
  }
  const p = rand() * 0.4
  const two = run.sweeps % 4 !== 0
  const dut = two ? network(2, f => [
    polar(p, f*1e-8), polar(run.sweeps % 5 ? 0.45 : 0, -f*1e-8),
    polar(0.3, -f*2e-8), polar(p, -f*3e-9)
  ]) : network(1, f => [polar(rand(), f*3e-9)])
  for (const point of dut.points) check(sigma(point.s) <= 1 + 1e-12, 'Passivity')
  const left = fixture()
  const right = two ? fixture() : undefined
  const measured = cascade(left, two ? cascade(dut, right) : dut)
  compare(dut, deembed(measured, left, right), 'fixtures')
  compare(dut, renormalize(renormalize(dut, 10 + rand()*140), z0), 'reference')
  const dl = rand()*1e-8, dr = two ? rand()*1e-8 : 0
  compare(dut, extend(extend(dut, dl, dr), -dl, -dr), 'planes')
  run.points += n
  run.sweeps++
}

const elapsed = () => (performance.now() - start) / 1000
do {
  const tick = performance.now()
  for (let i = 0; i < 12; ++i) sweep()
  run.batches++
  run.peakRssMiB = Math.max(run.peakRssMiB, process.memoryUsage.rss()/1048576)
  if (timed) {
    if (run.batches % 1200 === 0) console.error(JSON.stringify({...run, seconds:elapsed()}))
    await pause(Math.max(0, 250 - (performance.now()-tick)))
  }
} while (timed ? elapsed() < limit : run.batches < limit)
console.log(JSON.stringify({...run, node:process.version, seconds:elapsed()}, null, 2))
