import { check, tau } from './complex.mjs'
import { transform } from './network.mjs'

// Keep only the last transform's twiddle factors. The scratch space belongs to
// the caller, so producing the envelope never allocates a pair per butterfly.
let twiddles
function radix2(re, im, inverse) {
  const n = re.length
  check(n && !(n & (n-1)), 'FFT length must be a power of two')
  if (twiddles?.n !== n) {
    const cos = new Float64Array(n/2), sin = new Float64Array(n/2)
    for (let i = 0; i < n/2; i++) {
      cos[i] = Math.cos(tau*i/n)
      sin[i] = Math.sin(tau*i/n)
    }
    twiddles = {n, cos, sin}
  }
  const {cos, sin} = twiddles
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const r = re[i], v = im[i]
      re[i] = re[j]
      im[i] = im[j]
      re[j] = r
      im[j] = v
    }
  }
  const sign = inverse ? 1 : -1
  for (let half = 1; half < n; half *= 2) {
    const step = n/(2*half)
    for (let start = 0; start < n; start += 2*half) {
      for (let i = start, j = 0; i < start+half; i++, j += step) {
        const k = i+half
        const a = cos[j], b = sign*sin[j]
        const r = a*re[k] - b*im[k], v = a*im[k] + b*re[k]
        re[k] = re[i]-r
        im[k] = im[i]-v
        re[i] += r
        im[i] += v
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) {
    re[i] /= n
    im[i] /= n
  }
}

export function fft(input, inverse = false) {
  const re = Float64Array.from(input,z => z[0])
  const im = Float64Array.from(input,z => z[1])
  radix2(re,im,inverse)
  return Array.from(re,(r,i) => [r,im[i]])
}

function timeGrid(net, padding) {
  const p = net.points, n = p.length
  check(n >= 4, 'Time view needs four or more points')
  check([1,2,4].includes(padding), 'Invalid padding')
  const span = p.at(-1).f - p[0].f
  const df = span / (n - 1)
  check(df > 0 && Number.isFinite(1/df) &&
    p.every(({f}, i) => Math.abs(f - p[0].f - i * df) <= df * 1e-5),
    'Time view needs a uniformly spaced frequency grid')
  const size = 2 ** Math.ceil(Math.log2(n * padding))
  return {size, dt:1/(size*df), period:1/df, inverseSpan:1/span}
}

function impulse(net, channel, window, size) {
  check(['hann','rect'].includes(window), 'Invalid window')
  check(Number.isInteger(channel) && channel >= 0 && channel < net.ports**2, 'Unavailable channel')
  const re = new Float64Array(size), im = new Float64Array(size)
  const p = net.points
  let sum = 0
  for (let i = 0; i < p.length; i++) {
    const w = window === 'rect' ? 1 : (1 - Math.cos(tau*i/(p.length-1)))/2
    sum += w
    re[i] = p[i].s[channel][0]*w
    im[i] = p[i].s[channel][1]*w
  }
  radix2(re,im,true)
  return {re,im,sum}
}

// One period of the analytic bandpass envelope. No DC extrapolation.
export function echo(net, channel = 0, window = 'hann', padding = 4) {
  const {size, ...grid} = timeGrid(net,padding)
  const {re,im,sum} = impulse(net,channel,window,size)
  const amplitude = new Float64Array(size)
  let peak = 0, floor = Infinity
  for (let i = 0; i < size; i++) {
    amplitude[i] = Math.hypot(re[i],im[i]) * size / sum
    if (amplitude[i] > amplitude[peak]) peak = i
    floor = Math.min(floor,amplitude[i])
  }
  return {...grid, amplitude, peakAmplitude:amplitude[peak],
    peakSeconds:amplitude[peak]-floor > amplitude[peak]*1e-12 ? peak*grid.dt : null}
}

export function distance(seconds, velocityFactor, reflection = true) {
  check(Number.isFinite(seconds) && seconds >= 0 && Number.isFinite(velocityFactor) &&
    velocityFactor > 0 && velocityFactor <= 1, 'Expected nonnegative time and 0 < VF ≤ 1')
  return seconds * 299792458 * velocityFactor / (reflection ? 2 : 1)
}

export function analyzeEcho(net, channel, vf, window = 'hann', thresholdDb = window === 'hann' ? -24 : -12) {
  check(Number.isFinite(thresholdDb) && thresholdDb >= -100 && thresholdDb <= 0, 'Expected −100 to 0 dBc')
  const reflection = channel === 0 || channel === 3
  const factor = distance(1,vf,reflection)
  const {amplitude, ...r} = echo(net,channel,window)
  const n = amplitude.length
  const minimumSpacing = (window === 'hann' ? 2 : 1)*r.inverseSpan
  const cutoff = r.peakAmplitude * 10**(thresholdDb/20)
  const peaks = []
  if (r.peakSeconds !== null) {
    // Eight passes bound memory even for noise. Local maxima and separation
    // use a circular grid, including the sample at the reference plane.
    const maxima = []
    for (let i = 0; i < n; i++) {
      const v = amplitude[i]
      if (v >= cutoff && v > amplitude[(i+n-1)%n] && v >= amplitude[(i+1)%n]) maxima.push(i)
    }
    for (let rank = 0; rank < 8; rank++) {
      let best = -1
      for (let k = 0; k < maxima.length; k++) {
        const i = maxima[k]
        if (i < 0) continue
        if (rank) {
          const delta = Math.abs(i-peaks[rank-1].bin)
          if (Math.min(delta,n-delta)*r.dt < minimumSpacing) { maxima[k] = -1; continue }
        }
        if (best === -1 || amplitude[i] > amplitude[best]) best = i
      }
      if (best === -1) break
      const seconds = best*r.dt
      peaks.push({bin:best, seconds, meters:seconds*factor, amplitude:amplitude[best],
        relativeDb:20*Math.log10(amplitude[best]/r.peakAmplitude)})
    }
  }
  return {amplitude, report:{...r, vf, window, thresholdDb, minimumSpacing, peaks,
    meters:r.peakSeconds === null ? null : r.peakSeconds*factor}}
}

export function echoCsv({amplitude,report:r},reflection) {
  const factor = distance(1,r.vf,reflection)
  const lines = ['time_s,distance_m,envelope']
  for (let i = 0; i < amplitude.length; i++) {
    const t = i*r.dt
    lines.push(t+','+t*factor+','+amplitude[i])
  }
  return lines.join('\n')+'\n'
}

// Gate complex samples before computing the magnitude. The carrier offset
// cancels on returning to the original frequency grid. Pass + reject = input.
export function gate(net, center, width, mode = 'keep') {
  check(net.ports === 1, 'Gating requires a one-port sweep')
  const {size,dt,period,inverseSpan} = timeGrid(net,4)
  check(Number.isFinite(center) && center >= 0 && center < period, 'Gate center must lie in [0, period)')
  check(Number.isFinite(width) && width >= 2*inverseSpan && width <= period,
    'Gate width must lie between 2/BW and one period')
  check(['keep','reject'].includes(mode), 'Expected keep or reject')
  const {re,im} = impulse(net,0,'rect',size)
  for (let i = 0; i < size; i++) {
    const d = Math.abs(i*dt-center)
    const x = 4*Math.min(d,period-d)/width
    const mask = x <= 1 ? 1 : x >= 2 ? 0 : (1 + Math.cos(Math.PI*(x-1)))/2
    const weight = mode === 'keep' ? mask : 1-mask
    re[i] *= weight
    im[i] *= weight
  }
  radix2(re,im,false)
  return transform(net,(_,f,i) => [[re[i],im[i]]])
}
