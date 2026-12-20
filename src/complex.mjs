// Complex numbers are [real, imaginary]. Scattering arrays follow Touchstone 1.x.
export const one = [1, 0]
export const zero = [0, 0]
export const tau = 2 * Math.PI
export const add = ([a, b], [c, d]) => [a + c, b + d]
export const sub = ([a, b], [c, d]) => [a - c, b - d]
export const mul = ([a, b], [c, d]) => [a * c - b * d, b * c + a * d]
export const scale = ([a, b], k) => [a * k, b * k]
export const abs = ([a, b]) => Math.hypot(a, b)
export const arg = ([a, b]) => Math.atan2(b, a)
export const polar = (r, angle) => [r * Math.cos(angle), r * Math.sin(angle)]
export const conj = ([a, b]) => [a, -b]
export const db = z => 20 * Math.log10(abs(z))

export function check(condition, message) {
  if (!condition) throw new Error(message)
}

export function div([a, b], [c, d]) {
  const norm = c * c + d * d
  check(norm > 1e-28 && Number.isFinite(norm), 'Singular or ill-conditioned complex division')
  return [(a * c + b * d) / norm, (b * c - a * d) / norm]
}

export function impedance(gamma, z0) {
  const den = sub(one, gamma)
  return abs(den) < 1e-12 ? null : scale(div(add(one, gamma), den), z0)
}

export function reflection(z, z0) {
  return div(sub(z, [z0, 0]), add(z, [z0, 0]))
}
