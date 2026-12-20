import { abs, add, check, div, mul, one, polar, reflection, sub, tau } from './complex.mjs'
import { cascade, connect, line, series, shunt, transform, validate } from './network.mjs'
import { element } from './match.mjs'

export function sweep(name, start, stop, count, ports, z0, model, anchor = null) {
  check(Number.isInteger(count) && count >= 2 && count <= 100001, 'Invalid point count')
  const points = Array.from({length:count}, (_, i) => {
    const f = anchor ? anchor.f+(i-anchor.index)*(stop-start)/(count-1) : start + (stop-start) * i / (count-1)
    return {f, s:model(f)}
  })
  return validate({name, ports, z0, points})
}

export function ladder({kind, order, center, width, z0}) {
  check(['lowpass','highpass','bandpass'].includes(kind) && Number.isInteger(order) &&
    order >= 1 && order <= 9, 'Use a Butterworth order from 1 to 9')
  check(Number.isFinite(center) && center > 0 && Number.isFinite(z0) && z0 > 0, 'Invalid center or reference')
  const w = tau * center
  const bw = tau * width
  if (kind === 'bandpass') check(Number.isFinite(bw) && bw > 0 && bw <= 2*w, 'Expected 0 < BW ≤ 2f₀')
  const parts = []
  for (let i = 1; i <= order; i++) {
    const g = 2 * Math.sin(Math.PI * (2*i - 1)/(2*order))
    const inSeries = i % 2 === 1
    const branch = inSeries ? 'series' : 'shunt'
    const addPart = (type, value) => parts.push({branch, type, value, stage:i})
    if (kind === 'lowpass') {
      if (inSeries) addPart('L', g*z0/w)
      else addPart('C', g/(z0*w))
    } else if (kind === 'highpass') {
      if (inSeries) addPart('C', 1/(g*z0*w))
      else addPart('L', z0/(g*w))
    } else if (inSeries) {
      addPart('L', g*z0/bw)
      addPart('C', bw/(g*z0*w*w))
    } else {
      addPart('L', z0*bw/(g*w*w))
      addPart('C', g/(z0*bw))
    }
  }
  return parts
}

export function filter(options = {}) {
  const spec = {kind:'bandpass', order:3, center:2.45e9, width:6e8,
    z0:50, qL:90, qC:250, count:501, loss:'q', ...options}
  const {kind, center, width, z0, qL, qC, count} = spec
  const parts = ladder(spec)
  check(['q','esr'].includes(spec.loss), 'Unknown loss model')
  const esrHz = spec.loss === 'esr' ? center : null
  check(qL >= 1 && qC >= 1, 'Expected positive component Q ≥ 1')
  const span = kind === 'bandpass' ? Math.min(center*0.95, 1.5*width) : 0.95*center
  let stop = center+span, anchor = null
  if (kind === 'bandpass') {
    // f_high - f_low = BW, f_high * f_low = center². Extend only when
    // the symmetric range leaves less than 15% of BW above the upper edge.
    const target = Math.hypot(center,width/2) + 0.65*width
    if (target > stop) {
      const index = Math.floor((count-1)*span/(target-center+span))
      check(index > 0,'Wide bandpass sweep needs at least four points to include the center')
      anchor = {f:center,index}
      stop = center+(count-1-index)*span/index
    }
  }
  const net = sweep('Butterworth · ' + kind, center-span, stop, count, 2, z0, f =>
    parts.reduce((s, p) => connect(s, element(p, f, z0, p.type === 'L' ? qL : qC, 1, esrHz)), line(f,0)),anchor)
  return {net, parts, spec}
}

export function loadDemo() {
  return sweep('RLC · 22 Ω', 1.55e9, 3.35e9, 501, 1, 50, f => {
    const w = tau*f
    const l = 11e-9, c = 1 / (l * (tau*2.32e9)**2)
    return [reflection([22, w*l - 1/(w*c)], 50)]
  })
}

export function cableDemo() {
  // Two synthetic round-trip delays. At VF 0.66 the larger return is ~2.37 m away.
  return sweep('Cable · two echoes', 10e6, 2010e6, 801, 1, 50, f =>
    [add(polar(0.12,-tau*f*7e-9), polar(0.48,-tau*f*24e-9))])
}

export function fixtureDemo() {
  const {net:dut} = filter()
  const left = transform(dut, (_, f) => connect(line(f,0.86e-9,0.8),
    series([0.25, tau*f*1.8e-9], dut.z0)))
  const right = transform(dut, (_, f) => connect(shunt([0,tau*f*0.62e-12], dut.z0),
    line(f,0.4e-9,0.55)))
  const raw = cascade(left, cascade(dut, right))
  return {raw:{...raw, name:'Filter + fixtures'}, left, right, dut}
}

export function oslDemo() {
  const dut = loadDemo()
  function measure(standard) {
    return transform(dut, ([g], f) => {
      const gamma = standard === null ? g : [standard,0]
      const d = polar(0.09, -tau*f*0.22e-9)
      const b = polar(0.13, tau*f*0.04e-9)
      const tracking = polar(0.78, -tau*f*0.38e-9)
      return [add(d, div(mul(tracking,gamma), sub(one,mul(b,gamma))))]
    })
  }
  return {raw:{...measure(null), name:'OSL · raw'}, open:measure(1), short:measure(-1), load:measure(0), dut}
}

// Two-sided tolerances apply independently to each component. Q is held fixed.
export function sensitivity(spec, tolerance, trials, seed, startHz, stopHz, maxLoss) {
  check(Number.isInteger(trials) && trials > 0 && trials <= 5000 &&
    Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, 'Invalid simulation size or seed')
  check(Number.isFinite(tolerance) && tolerance >= 0 && tolerance <= 0.5 &&
    Number.isFinite(maxLoss) && maxLoss >= 0 && maxLoss <= 300, 'Invalid tolerance or loss')
  const {net, parts, spec:cfg} = filter(spec)
  check(startHz >= net.points[0].f && stopHz <= net.points.at(-1).f && stopHz >= startHz, 'Invalid band')
  const pts = net.points.filter(p => p.f >= startHz && p.f <= stopHz)
  check(pts.length && trials * pts.length * parts.length <= 1e7, 'Use a smaller simulation or select a populated band')
  let state = seed
  const draw = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return 1 + (state / 2147483648 - 1) * tolerance
  }
  const losses = []
  let worst
  for (let i = 0; i < trials; i++) {
    const factors = parts.map(draw)
    let peak = -Infinity, freq
    for (const {f} of pts) {
      const s = parts.reduce((x,p,j) => connect(x, element(p,f,cfg.z0,
        p.type === 'L' ? cfg.qL : cfg.qC, factors[j], cfg.loss === 'esr' ? cfg.center : null)), line(f,0))
      const loss = -20*Math.log10(Math.max(1e-15,abs(s[1])))
      if (loss > peak) { peak = loss; freq = f }
    }
    losses.push(peak)
    if (!worst || peak > worst.loss) worst = {trial:i+1, loss:peak, freq, factors}
  }
  losses.sort((a,b) => a-b)
  const percentile = p => losses[Math.ceil(p*trials)-1]
  return {trials, tolerance, seed, samples:pts.length, startHz, stopHz, maxLoss,
    passes:losses.filter(x => x <= maxLoss).length, median:percentile(0.5), p95:percentile(0.95), worst}
}
