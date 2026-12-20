import { abs, check, polar, tau } from './complex.mjs'
import { validate } from './network.mjs'

export const fileLimit = 24 * 1024 * 1024
const units = new Map([['HZ', 1], ['KHZ', 1e3], ['MHZ', 1e6], ['GHZ', 1e9]])
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/

export function numberToken(token) {
  check(typeof token === 'string' && numeric.test(token) && Number.isFinite(Number(token)),
    'Expected a finite decimal number')
  return Number(token)
}

// Touchstone is case-insensitive by specification (IBIS 2.0, p. 4).
function options(line) {
  const tokens = line.slice(1).trim().toUpperCase().split(/\s+/).filter(Boolean)
  const seen = new Set()
  let multiplier = 1e9, format = 'MA', z0 = 50
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    let key
    if (units.has(t)) {
      key = 'unit'
      multiplier = units.get(t)
    } else if (['DB', 'MA', 'RI'].includes(t)) {
      key = 'format'
      format = t
    } else if (t === 'R') {
      key = 'R'
      z0 = numberToken(tokens[++i])
      check(z0 > 0, 'Reference resistance must be positive')
    } else {
      check(t === 'S', 'Only S-parameters and a common real reference are supported')
      key = 'S'
    }
    check(!seen.has(key), 'Duplicate option ' + key)
    seen.add(key)
  }
  return {multiplier, format, z0}
}

function pair(x, y, format) {
  if (format === 'RI') return [x, y]
  check(format !== 'MA' || x >= 0, 'Negative magnitude')
  const z = polar(format === 'DB' ? 10 ** (x / 20) : x, y * tau / 360)
  check(Number.isFinite(abs(z)), 'Out-of-range polar value')
  return z
}

export function parseTouchstone(text, name) {
  check(typeof text === 'string' && text.length <= fileLimit, 'Input exceeds 24 MiB text limit')
  const ext = name.split('.').at(-1).toUpperCase()
  check(name.includes('.') && ['S1P', 'S2P', 'TS'].includes(ext), 'Choose .s1p, .s2p or .ts')
  const expected = ext === 'TS' ? null : ext === 'S1P' ? 1 : 2
  const points = []
  const headers = new Set()
  let opt, version2 = false, ports = expected, order, count, inData = false, done = false
  let zRef, row = [], lineNo = 0
  const error = message => new Error('Line ' + lineNo + ' · ' + message)
  for (let line of text.split(/\r\n?|\n/)) {
    lineNo++
    try {
      const comment = line.indexOf('!')
      if (comment !== -1) {
        const note = line.slice(comment + 1).trim()
        if (/^Port Impedance\b/i.test(note)) {
          const values = note.slice('Port Impedance'.length).trim().split(/\s+/).map(numberToken)
          check(opt && values.length === 2 * ports && values.every((x, i) =>
            x === (i % 2 ? 0 : zRef ?? opt.z0)), 'Variable or complex port reference is unsupported')
        }
        line = line.slice(0, comment)
      }
      line = line.trim()
      if (!line) continue
      check(!done, 'Unexpected data after [End]')
      if (line.startsWith('#')) {
        check(!opt && !inData, 'Unexpected second option line')
        opt = options(line)
        if (!version2) {
          check(ports, '.ts requires [Version] 2.0')
          inData = true
        }
        continue
      }
      if (line.startsWith('[')) {
        const match = /^\[([^\]]+)\](?:\s+(.+))?$/.exec(line.toUpperCase())
        check(match, 'Malformed keyword')
        const [, key, value = ''] = match
        check(!headers.has(key), 'Duplicate [' + key + ']')
        headers.add(key)
        if (key === 'VERSION') {
          check(!opt && value === '2.0', 'Expected [Version] 2.0 before the option line')
          version2 = true
        } else if (key === 'END') {
          check(version2 && inData && !value && !row.length, 'Unexpected [End]')
          done = true
        } else {
          check(version2 && opt && !inData, 'Unexpected keyword [' + key + ']')
          if (key === 'NUMBER OF PORTS') {
            check(headers.size === 2 && ['1', '2'].includes(value), 'Expected one or two ports after options')
            ports = Number(value)
            check(!expected || ports === expected, 'Port count conflicts with extension')
          } else if (key === 'NUMBER OF FREQUENCIES') {
            count = numberToken(value)
            check(Number.isInteger(count) && count >= 1 && count <= 100001, 'Invalid frequency count')
          } else if (key === 'TWO-PORT DATA ORDER') {
            check(ports === 2 && ['21_12', '12_21'].includes(value), 'Unsupported two-port order')
            order = value
          } else if (key === 'REFERENCE') {
            const refs = value.split(/\s+/).map(numberToken)
            check(refs.length === ports && refs.every(x => x > 0 && x === refs[0]), 'Expected one equal real reference per port')
            zRef = refs[0]
          } else if (key === 'MATRIX FORMAT') {
            check(value === 'FULL', 'Only full matrices are supported')
          } else if (key === 'NETWORK DATA') {
            check(headers.has('NUMBER OF PORTS') && count && (ports === 1 || order) && !value,
              'Missing ports, frequency count or two-port order')
            inData = true
          } else throw new Error('Unsupported keyword [' + key + ']')
        }
        continue
      }
      check(inData, 'Missing option line or [Network Data]')
      const values = line.split(/\s+/)
      const width = 1 + 2 * ports ** 2
      check(row.length + values.length <= width, 'Too many columns')
      check((values.length % 2 === 1) === (row.length === 0), 'Incomplete complex pair')
      row = row.concat(values.map(numberToken))
      if (row.length < width) continue
      const f = row[0] * opt.multiplier
      check(f >= 0 && f <= 1e16 && (!points.length || f > points.at(-1).f),
        'Frequencies must increase. Noise blocks are unsupported')
      const s = []
      for (let j = 1; j < width; j += 2) s.push(pair(row[j], row[j+1], opt.format))
      if (order === '12_21') [s[1], s[2]] = [s[2], s[1]]
      points.push({f, s})
      check(points.length <= 100001, 'More than 100001 points')
      row = []
    } catch (err) { throw error(err.message) }
  }
  check(!row.length, 'Truncated frequency record')
  check(opt && points.length, 'No network data')
  check(!version2 || (done && count === points.length), 'Missing [End] or inconsistent frequency count')
  return validate({name, ports, z0: zRef ?? opt.z0, points})
}

export function touchstone(net) {
  validate(net)
  const rows = net.points.map(({f, s}) => [f, ...s.flat()].join(' '))
  return ['! WaveBench / RI / ' + (net.ports === 1 ? 'S11' : 'S11 S21 S12 S22'),
    '# Hz S RI R ' + net.z0, ...rows, ''].join('\n')
}
