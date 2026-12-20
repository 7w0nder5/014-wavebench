import { abs, add, check, div, mul, one, polar, scale, sub, tau, zero } from './complex.mjs'

export function validate(net) {
  check([1, 2].includes(net.ports), 'Expected one or two ports')
  check(Number.isFinite(net.z0) && net.z0 > 0 && net.z0 <= 1e9, 'Invalid reference impedance')
  check(net.points.length > 0 && net.points.length <= 100001, 'Expected 1–100001 points')
  let prev = -1
  for (const {f, s} of net.points) {
    check(Number.isFinite(f) && f >= 0 && f > prev && f <= 1e16, 'Expected increasing frequencies in 0–10 PHz')
    check(s.length === net.ports ** 2 && s.every(x => x.length === 2 &&
      x.every(Number.isFinite) && abs(x) <= 1e9), 'Invalid S matrix at ' + f + ' Hz')
    prev = f
  }
  return net
}

export function transform(net, fn, z0 = net.z0, ports = net.ports) {
  const points = net.points.map(({f, s}, i) => {
    try { return {f, s: fn(s, f, i)} }
    catch (err) { throw new Error(f + ' Hz · ' + err.message) }
  })
  return validate({...net, ports, z0, points})
}

export function compatible(dut, fixture) {
  check(fixture.ports === 2, 'Fixture must have two ports')
  check(fixture.z0 === dut.z0, 'Reference impedances must agree')
  check(fixture.points.length === dut.points.length &&
    fixture.points.every(({f}, i) => f === dut.points[i].f), 'Frequency grids must match exactly')
}

// Left-to-right Redheffer product. A one-port terminates the right side.
export function connect([a, c, b, d], [p, r, q, t]) {
  const h = div(one, sub(one, mul(d, p)))
  const s11 = add(a, mul(mul(b, c), mul(p, h)))
  if (!r) return [s11]
  return [s11, mul(mul(c, r), h), mul(mul(b, q), h), add(t, mul(mul(q, r), mul(d, h)))]
}

// Solve measured = fixture ** DUT without dividing by DUT transmission.
// This remains defined for a transmission zero inside the DUT.
export function strip([a, c, b, d], [u, w, v, x], observe) {
  check(Math.min(abs(c), abs(b)) >= 1e-5, 'Fixture transmission below −100 dB')
  const du = sub(u, a)
  const denom = add(mul(b, c), mul(d, du))
  check(abs(denom) > 1e-12, 'Unstable fixture inversion')
  const h = div(one, denom)
  if (observe) {
    const coupling = mul(d,h)
    observe({
      row:[mul(c,h), w ? mul(w,coupling) : zero],
      col:[mul(b,h), v ? mul(v,coupling) : zero],
      denominator:abs(denom), transmission:Math.min(abs(b),abs(c))
    })
  }
  const s11 = mul(du, h)
  if (!w) return [s11]
  return [s11, mul(mul(w, b), h), mul(mul(v, c), h), sub(x, mul(mul(w, v), mul(d, h)))]
}

export const flip = ([a, c, b, d]) => [d, b, c, a]

export function cascade(left, right) {
  compatible(right, left)
  return transform(right, (s, f, i) => connect(left.points[i].s, s))
}

export function deembed(measured, left, right, observe) {
  compatible(measured, left)
  if (right) {
    check(measured.ports === 2, 'Right fixture requires a two-port DUT')
    compatible(measured, right)
  }
  return transform(measured, (s, f, i) => {
    let first, second
    const d = strip(left.points[i].s,s,observe && (stage => { first = stage }))
    const result = right ? flip(strip(flip(right.points[i].s),flip(d),
      observe && (stage => { second = stage }))) : d
    if (observe) observe(f,first,second)
    return result
  })
}

// Real scalar reference change by the bilinear wave transformation.
export function renormalize(net, z0) {
  check(Number.isFinite(z0) && z0 > 0, 'Expected positive real reference')
  const k = (net.z0 - z0) / (net.z0 + z0)
  return transform(net, ([a, c, b, d]) => {
    const A = add(one, scale(a, k))
    if (!c) return [div(add(a, [k, 0]), A)]
    const D = add(one, scale(d, k))
    const bc = mul(b, c)
    const det = sub(mul(A, D), scale(bc, k * k))
    const diag = (x, y) => div(sub(mul(add(x, [k, 0]), y), scale(bc, k)), det)
    return [diag(a, D), div(scale(c, 1 - k*k), det), div(scale(b, 1 - k*k), det), diag(d, A)]
  }, z0)
}

// Move a reference plane towards the DUT. Delays in seconds are one-way.
export function extend(net, left, right = 0) {
  check([left, right].every(Number.isFinite), 'Invalid delay')
  check(net.ports === 2 || right === 0, 'Right delay requires two ports')
  return transform(net, (s, f) => s.map((z, j) =>
    mul(z, polar(1, tau * f * [2*left, left+right, left+right, 2*right][j]))))
}

export function series(z, z0) {
  const r = div(z, add(z, [2*z0, 0]))
  const t = sub(one, r)
  return [r, t, t, r]
}

export function shunt(y, z0) {
  const p = scale(y, z0)
  const r = div(scale(p, -1), add(p, [2, 0]))
  const t = add(one, r)
  return [r, t, t, r]
}

export function line(f, delay, lossDb = 0) {
  const t = polar(10 ** (-lossDb / 20), -tau * f * delay)
  return [zero, t, t, zero]
}

// Return the largest singular value, not the largest individual S-parameter.
export function sigma([a, c, b, d]) {
  if (!c) return abs(a)
  const p = abs(a)**2 + abs(c)**2
  const q = abs(b)**2 + abs(d)**2
  const inner = add(mul([a[0], -a[1]], b), mul([c[0], -c[1]], d))
  return Math.sqrt((p + q + Math.hypot(p-q, 2*abs(inner))) / 2)
}
