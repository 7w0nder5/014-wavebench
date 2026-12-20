import { abs, check, div, impedance, mul, one, scale, sub, tau } from './complex.mjs'
import { connect, line, series, shunt, transform } from './network.mjs'
import { level, nearest } from './measure.mjs'

// Elements are ALWAYS ordered from the source toward the load.
// Reactance X is in ohms. Susceptance B is in siemens.
function reactive(branch, amount, omega) {
  if (Math.abs(amount) < 1e-14) return null
  const seriesBranch = branch === 'series'
  const type = (amount > 0) === seriesBranch ? 'L' : 'C'
  const value = (amount > 0 ? amount : -1 / amount) / omega
  return {branch, type, value}
}

export function synthesize(gamma, z0, f) {
  check(f > 0 && Number.isFinite(f) && z0 > 0, 'Matching requires positive frequency and reference')
  check(abs(gamma) < 1 - 1e-10, 'Matching requires a passive load with positive resistance')
  const z = scale(impedance(gamma, z0), 1/z0)
  const [r, x] = z
  const [g, b] = div(one, z)
  const w = tau * f
  const result = []
  const append = (parallelFirst, xs, bp) => {
    const parts = [reactive('series', xs*z0, w), reactive('shunt', bp/z0, w)].filter(Boolean)
    if (parallelFirst) parts.reverse()
    if (!result.some(row => row.length === parts.length && row.every((p, i) =>
      p.branch === parts[i].branch && p.type === parts[i].type &&
      Math.abs(p.value / parts[i].value - 1) < 1e-10))) result.push(parts)
  }
  // Move to the g=1 circle, then cancel susceptance, or do the dual operation.
  for (const sign of [-1, 1]) {
    if (r <= 1 + 1e-12) {
      const t = sign * Math.sqrt(Math.max(0, r*(1-r)))
      append(true, t-x, t/r)
    }
    if (g <= 1 + 1e-12) {
      const t = sign * Math.sqrt(Math.max(0, g*(1-g)))
      append(false, t/g, t-b)
    }
  }
  return result
}

export function element(part, f, z0, q, factor = 1, esrHz = null) {
  check(['series','shunt'].includes(part.branch) && ['L','C'].includes(part.type) &&
    part.value > 0 && Number.isFinite(part.value) && q > 0 && factor > 0 && f >= 0,
    'Invalid reactive component')
  if (f === 0 && part.type === 'C')
    return part.branch === 'series' ? [one,[0,0],[0,0],one] : line(0,0)
  if (f === 0 && part.branch === 'shunt') return [[-1,0],[0,0],[0,0],[-1,0]]
  const x = tau * f * part.value * factor
  const reactance = part.type === 'L' ? x : -1/x
  const atRef = esrHz === null ? x : tau * esrHz * part.value * factor
  const z = [(part.type === 'L' ? atRef : 1/atRef)/q, reactance]
  return part.branch === 'series' ? series(z,z0) : shunt(div(one,z),z0)
}

export function matchingNetwork(parts, f, z0, q = Infinity, factors = []) {
  let s = line(f,0)
  for (let j = 0; j < parts.length; j++)
    s = connect(s, element(parts[j], f, z0, q, factors[j] ?? 1))
  return s
}

export function applyMatch(net, parts, q = Infinity) {
  check(net.ports === 1, 'Use a single-port load')
  return transform(net, (s, f) => connect(matchingNetwork(parts, f, net.z0, q), s))
}

const E12 = [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2]
function componentChoices(p) {
  const power = Math.floor(Math.log10(p.value))
  const values = [-1,0,1].flatMap(d => E12.map(k => k * 10**(power+d)))
  values.sort((a,b) => Math.abs(Math.log(a/p.value)) - Math.abs(Math.log(b/p.value)))
  return values.slice(0,3).map(value => ({...p, value}))
}

function discrete(parts) {
  return parts.reduce((rows, part) =>
    rows.flatMap(row => componentChoices(part).map(p => [...row,p])), [[]])
}

export function performanceAt(s, load) {
  const gamma = connect(s, [load])[0]
  // Dissipated power in the load / incident power at a matched source.
  const transfer = (1 - abs(load)**2) * abs(div(s[1], sub(one, mul(s[3], load))))**2
  return {gamma, transfer}
}

function evaluate(net, points, center, parts, q, tolerance) {
  const factors = tolerance === 0 ? [1] : [1-tolerance,1,1+tolerance]
  const grid = parts.reduce(rows => rows.flatMap(row => factors.map(a => [...row,a])), [[]])
  let worstDb = -Infinity, worstHz, worstFactors, minTransfer = Infinity
  let nominalDb = -Infinity
  for (const combo of grid) {
    const nominal = combo.every(k => k === 1)
    for (const {f, s} of points) {
      const test = matchingNetwork(parts, f, net.z0, q, combo)
      const {gamma, transfer} = performanceAt(test, s[0])
      const value = level(gamma)
      if (nominal) nominalDb = Math.max(nominalDb, value)
      if (value > worstDb) {
        worstDb = value
        worstHz = f
        worstFactors = combo
      }
      minTransfer = Math.min(minTransfer, transfer)
    }
  }
  const m = performanceAt(matchingNetwork(parts, center.f, net.z0, q), center.s[0])
  return {parts, centerDb:level(m.gamma), centerTransfer:m.transfer, nominalDb, worstDb,
    worstHz, worstFactors, minTransfer, evaluations:grid.length * points.length}
}

export function design(net, centerHz, {bandPct = 5, q = 60, tolerance = 0.05} = {}) {
  check(net.ports === 1, 'Matching needs an S1P load')
  check(Number.isFinite(q) && q >= 1 && q <= 1e6 && Number.isFinite(tolerance) &&
    tolerance >= 0 && tolerance <= 0.5 && Number.isFinite(bandPct) && bandPct >= 0 && bandPct <= 100,
    'Expected Q 1–1000000, tolerance 0–50% and half-band 0–100%')
  check(centerHz >= net.points[0].f && centerHz <= net.points.at(-1).f, 'Center outside sweep')
  const center = net.points[nearest(net, centerHz)]
  const ideal = synthesize(center.s[0], net.z0, center.f)
  const points = net.points.filter(p => Math.abs(p.f-center.f) <= center.f*bandPct/100)
  check(points.length <= 2001, 'Narrow the band to at most 2001 samples')
  check(points.every(p => p.f > 0 && abs(p.s[0]) <= 1), 'Positive frequencies and passive load required in band')
  const choices = new Map()
  for (const parts of ideal.flatMap(discrete)) choices.set(JSON.stringify(parts), parts)
  const rows = [...choices.values()].map(parts => evaluate(net, points, center, parts, q, tolerance))
  rows.sort((a,b) => a.worstDb - b.worstDb || b.minTransfer - a.minTransfer)
  return {centerHz:center.f, q, tolerance, bandPct, startHz:points[0].f, stopHz:points.at(-1).f,
    samples:points.length, baseline:evaluate(net, points, center, [], q, 0), ideal, rows}
}
