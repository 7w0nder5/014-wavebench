import { abs, check, polar, mul, add, sub, scale, tau, zero } from './complex.mjs'

// Radix-2 DIT, positive exponent for frequency-to-time conversion.
export function fft(input, inverse = false) {
  const n = input.length
  check(n && !(n & (n-1)), 'FFT length must be a power of two')
  const a = input.slice()
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) [a[i], a[j]] = [a[j], a[i]]
  }
  for (let size = 2; size <= n; size *= 2) {
    for (let j = 0; j < size/2; j++) {
      const w = polar(1, (inverse ? 1 : -1)*tau*j/size)
      for (let k = j; k < n; k += size) {
        const t = mul(w, a[k+size/2])
        a[k+size/2] = sub(a[k], t)
        a[k] = add(a[k], t)
      }
    }
  }
  return inverse ? a.map(z => scale(z, 1/n)) : a
}

// One period of the analytic bandpass envelope. No DC extrapolation.
export function echo(net, channel = 0, window = 'hann', padding = 4) {
  const p = net.points
  const n = p.length
  check(n >= 4, 'Time view needs four or more points')
  check(['hann','rect'].includes(window) && [1,2,4].includes(padding), 'Invalid window or padding')
  check(Number.isInteger(channel) && channel >= 0 && channel < net.ports**2, 'Unavailable channel')
  const span = p.at(-1).f - p[0].f
  const df = span / (n - 1)
  check(p.every(({f}, i) => Math.abs(f - p[0].f - i * df) <= df * 1e-5),
    'Time view needs a uniformly spaced frequency grid')
  const size = 2 ** Math.ceil(Math.log2(n * padding))
  const data = Array(size).fill(zero)
  let sum = 0
  for (let i = 0; i < n; i++) {
    const w = window === 'rect' ? 1 : (1 - Math.cos(tau*i/(n-1)))/2
    sum += w
    data[i] = scale(p[i].s[channel], w)
  }
  const amplitude = fft(data, true).map(z => abs(z) * size / sum)
  let peak = 0
  amplitude.forEach((v, i) => { if (v > amplitude[peak]) peak = i })
  const dt = 1 / (size * df)
  return {dt, period:1/df, inverseSpan:1/span, amplitude,
    peakSeconds:amplitude[peak] > 0 ? peak * dt : null, peakAmplitude:amplitude[peak]}
}

export function distance(seconds, velocityFactor, reflection = true) {
  check(Number.isFinite(seconds) && seconds >= 0 && Number.isFinite(velocityFactor) &&
    velocityFactor > 0 && velocityFactor <= 1, 'Expected nonnegative time and 0 < VF ≤ 1')
  return seconds * 299792458 * velocityFactor / (reflection ? 2 : 1)
}
