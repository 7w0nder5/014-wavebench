import { abs, add, arg, check, conj, db, div, impedance, mul, one, scale, sub, tau } from './complex.mjs'
import { sigma, transform } from './network.mjs'

export const channels = ['S11', 'S21', 'S12', 'S22']
export const floorDb = -300
export const level = z => Math.max(floorDb, db(z))
export const phaseDeg = z => abs(z) < 1e-12 ? null : arg(z) * 360 / tau
export function vswr(gamma) {
  const r = abs(gamma)
  return r < 1 ? (1 + r)/(1 - r) : null
}

export function nearest(net, f) {
  check(Number.isFinite(f), 'Invalid marker')
  let lo = 0, hi = net.points.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (net.points[mid].f < f) lo = mid + 1
    else hi = mid
  }
  return lo && f - net.points[lo-1].f <= net.points[lo].f - f ? lo - 1 : lo
}

export function delays(net, channel) {
  check(channel >= 0 && channel < net.ports ** 2 && Number.isInteger(channel), 'Unavailable channel')
  const steps = net.points.slice(1).map(({f, s}, i) => {
    const last = net.points[i]
    const z = s[channel], old = last.s[channel]
    if (Math.min(abs(z), abs(old)) < 1e-10) return null
    const change = arg(mul(z, conj(old)))
    if (Math.abs(change) >= Math.PI - 1e-12) return null
    return -change / (tau * (f - last.f))
  })
  // Nonuniform three-point derivative. A null on either side invalidates it.
  return net.points.map(({f}, i, p) => {
    if (!i) return steps[0] ?? null
    if (i === p.length-1) return steps[i-1]
    if (steps[i-1] === null || steps[i] === null) return null
    return (steps[i-1]*(p[i+1].f-f) + steps[i]*(f-p[i-1].f)) / (p[i+1].f-p[i-1].f)
  })
}

export function extreme(points, score, largest = true) {
  let found = null
  for (const p of points) {
    const value = score(p)
    if (value !== null && (!found || (largest ? value > found.value : value < found.value)))
      found = {f:p.f, value}
  }
  return found
}

// A run consists only of acquired points. Do not interpolate through an edge.
export function intervals(points, passes) {
  const result = []
  let active
  for (const p of points) {
    if (!passes(p)) { active = null; continue }
    if (!active) {
      active = {start:p.f, stop:p.f, samples:0}
      result.push(active)
    }
    active.stop = p.f
    active.samples++
  }
  return result
}

export function inspect(net) {
  const {points, ports, z0} = net
  const find = (j, largest) => extreme(points, p => level(p.s[j]), largest)
  const result = {
    ports, z0, samples:points.length, startHz:points[0].f, stopHz:points.at(-1).f,
    bestS11dB:find(0, false), worstS11dB:find(0, true),
    belowMinus10dB:intervals(points, p => level(p.s[0]) <= -10),
    peakSigma:extreme(points, p => sigma(p.s)),
    nonPassive:points.filter(p => sigma(p.s) > 1 + 1e-6).length
  }
  if (ports === 2) {
    result.peakS21dB = find(1, true)
    result.halfPower = halfPower(net)
    result.relative3dB = intervals(points, p => abs(p.s[1]) > 0 && level(p.s[1]) >= result.peakS21dB.value - 3)
    result.maxReciprocityError = extreme(points, p => abs(sub(p.s[1], p.s[2])))
  }
  return result
}

export function screen(net, {startHz, stopHz, s11MaxDb, s21MinDb}) {
  check([startHz, stopHz, s11MaxDb].every(Number.isFinite) && startHz <= stopHz &&
    startHz >= net.points[0].f && stopHz <= net.points.at(-1).f, 'Band must lie within the sweep')
  check(s11MaxDb >= floorDb && (net.ports === 1 ? s21MinDb === undefined :
    Number.isFinite(s21MinDb) && s21MinDb > floorDb), 'Invalid channel limits')
  const points = net.points.filter(p => p.f >= startHz && p.f <= stopHz)
  check(points.length, 'No samples in this band')
  const margin = ({s}) => Math.min(s11MaxDb - level(s[0]),
    net.ports === 2 ? level(s[1]) - s21MinDb : Infinity)
  const worst = extreme(points, margin, false)
  const failing = intervals(points, p => margin(p) < 0)
  return {pass:!failing.length, samples:points.length, startHz, stopHz, s11MaxDb, s21MinDb,
    firstHz:points[0].f, lastHz:points.at(-1).f, worstMarginDb:worst, failing}
}

export function csv(net) {
  const names = channels.slice(0, net.ports ** 2)
  const delay = names.map((_, j) => delays(net, j))
  const head = ['Hz', ...names.flatMap(n => ['re','im','dB','deg','delay_s'].map(k => n+'_'+k)),
    'Zin_real_ohm', 'Zin_imag_ohm', 'VSWR', 'sigma_max']
  const rows = net.points.map(({f,s}, i) => [
    f, ...s.flatMap((z, j) => [...z, level(z), phaseDeg(z), delay[j][i]]),
    ...impedance(s[0], net.z0) ?? [null, null], vswr(s[0]), sigma(s)
  ].join(','))
  return [head.join(','), ...rows, ''].join('\r\n')
}

// Ideal open, short and matched load standards. Measured m = (d + aΓ)/(1 − bΓ).
export function calibrate(raw, open, short, load) {
  for (const n of [raw, open, short, load]) {
    check(n.ports === 1 && n.z0 === raw.z0 && n.points.length === raw.points.length &&
      n.points.every(({f}, i) => f === raw.points[i].f), 'OSL requires four aligned single-port sweeps')
  }
  return transform(raw, ([m], f, i) => {
    const o = open.points[i].s[0], s = short.points[i].s[0], d = load.points[i].s[0]
    check(Math.min(abs(sub(o,s)), abs(sub(o,d)), abs(sub(s,d))) > 1e-6, 'Degenerate OSL standards')
    const b = div(sub(add(o,s), scale(d, 2)), sub(o,s))
    const a = sub(mul(o, sub(one,b)), d)
    return [div(sub(m,d), add(a,mul(b,m)))]
  })
}

// Interpolate the first half-power crossings around the sampled S21 maximum.
// This is a descriptive estimate only. The screen() decision stays discrete.
export function halfPower(net) {
  check(net.ports === 2,'Half-power bandwidth needs transmission data')
  const p = net.points
  const power = i => abs(p[i].s[1])**2
  let peak = 0
  for (let i = 1; i < p.length; i++) if (power(i) > power(peak)) peak = i
  const half = power(peak)/2
  if (half === 0) return null
  function cross(direction) {
    for (let i = peak+direction; i >= 0 && i < p.length; i += direction) {
      if (power(i) > half) continue
      const j = i-direction
      return p[i].f+(p[j].f-p[i].f)*(half-power(i))/(power(j)-power(i))
    }
    return null
  }
  const lowerHz = cross(-1), upperHz = cross(1)
  const both = lowerHz !== null && upperHz !== null && upperHz > lowerHz
  const centerHz = both ? Math.sqrt(lowerHz*upperHz) : null
  const bandwidthHz = both ? upperHz-lowerHz : null
  return {peakHz:p[peak].f, lowerHz, upperHz, centerHz, bandwidthHz,
    loadedQ:both && centerHz > 0 ? centerHz/bandwidthHz : null}
}
