#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs'
import { check } from './src/complex.mjs'
import { cascade, deembed, extend, renormalize } from './src/network.mjs'
import { parseTouchstone, touchstone, fileLimit, numberToken } from './src/touchstone.mjs'
import { calibrate, channels, csv, inspect, screen } from './src/measure.mjs'
import { fixtureNoise } from './src/noise.mjs'
import { analyzeEcho, echoCsv, gate } from './src/time.mjs'
import { applyMatch, design } from './src/match.mjs'
import { filter, sensitivity } from './src/lab.mjs'
import { bom, spice, schematic } from './src/circuit.mjs'
import { extractCoil } from './src/extract.mjs'

const help = [
  'WaveBench 014 · frequency in Hz, delay in seconds, tolerance as a fraction',
  'node cli.mjs inspect FILE',
  'node cli.mjs extract|predict INDUCTOR_S2P LAST_FIT_HZ',
  'node cli.mjs csv FILE',
  'node cli.mjs check FILE START STOP MAX_S11_DB [MIN_S21_DB]',
  'node cli.mjs echo|trace FILE S11|S21|S12|S22 VF [hann|rect] [THRESHOLD_DBC]',
  'node cli.mjs gate FILE keep|reject CENTER_SECONDS WIDTH_SECONDS',
  'node cli.mjs reference FILE OHMS',
  'node cli.mjs extend FILE LEFT_SECONDS [RIGHT_SECONDS]',
  'node cli.mjs cascade LEFT RIGHT',
  'node cli.mjs deembed|noise RAW LEFT [RIGHT]',
  'node cli.mjs osl RAW OPEN SHORT LOAD',
  'node cli.mjs match LOAD CENTER HALF_BAND_PERCENT Q TOLERANCE [RANK]',
  'node cli.mjs filter|filter-esr|spice|bom|schematic lowpass|highpass|bandpass ORDER CENTER WIDTH Z0 Q_L Q_C',
  'node cli.mjs simulate lowpass|highpass|bandpass ORDER CENTER WIDTH Z0 Q_L Q_C TOL TRIALS SEED START STOP MAX_LOSS_DB',
  'inspect/check/echo/simulate/noise and match without RANK emit JSON. csv and trace emit CSV.',
  'Network operations emit Touchstone RI to stdout. RANK starts at 1.',
  'Exit 0 success, 1 failed limits, 2 invalid input.'
].join('\n')

function load(path) {
  const file = statSync(path)
  check(file.isFile() && file.size <= fileLimit, 'Expected a regular file up to 24 MiB')
  return parseTouchstone(readFileSync(path,'utf8'), path)
}

function run([op,...args]) {
  if (!op || op === '--help') return help
  const count = (min, max = min) => check(args.length >= min && args.length <= max,
    'Wrong argument count for ' + op + '. See --help')
  const input = (i = 0) => load(args[i])
  const num = i => numberToken(args[i])
  switch (op) {
    case 'inspect': count(1); return inspect(input())
    case 'extract':
    case 'predict': {
      count(2)
      const fit = extractCoil(input(),num(1))
      return op === 'predict' ? touchstone(fit.model) : fit.report
    }
    case 'csv': count(1); return csv(input())
    case 'check': {
      count(4,5)
      const result = screen(input(),{startHz:num(1),stopHz:num(2),s11MaxDb:num(3),
        s21MinDb:args.length === 5 ? num(4) : undefined})
      if (!result.pass) process.exitCode = 1
      return result
    }
    case 'echo':
    case 'trace': {
      count(3,5)
      const j = channels.indexOf(args[1])
      const result = analyzeEcho(input(),j,num(2),args[3],args.length === 5 ? num(4) : undefined)
      if (op === 'trace') return echoCsv(result,j === 0 || j === 3)
      return {...result.report,channel:args[1]}
    }
    case 'gate': count(4); return touchstone(gate(input(),num(2),num(3),args[1]))
    case 'reference': count(2); return touchstone(renormalize(input(),num(1)))
    case 'extend': count(2,3); return touchstone(extend(input(),num(1),args.length === 3 ? num(2) : 0))
    case 'cascade': count(2); return touchstone(cascade(input(),input(1)))
    case 'noise': {
      count(2,3)
      const {summary,samples} = fixtureNoise(input(),input(1),args.length === 3 ? input(2) : undefined,true)
      return {...summary,samples}
    }
    case 'deembed': count(2,3); return touchstone(deembed(input(),input(1),args.length === 3 ? input(2) : undefined))
    case 'osl': count(4); return touchstone(calibrate(input(),input(1),input(2),input(3)))
    case 'match': {
      count(5,6)
      const net = input()
      const result = design(net,num(1),{bandPct:num(2), q:num(3), tolerance:num(4)})
      if (args.length === 5) return result
      const rank = num(5)
      check(Number.isInteger(rank) && rank >= 1 && rank <= result.rows.length, 'Invalid rank')
      return touchstone(applyMatch(net,result.rows[rank-1].parts,result.q))
    }
    case 'filter':
    case 'filter-esr':
    case 'spice':
    case 'bom':
    case 'schematic':
    case 'simulate': {
      count(op === 'simulate' ? 13 : 7)
      const spec = {kind:args[0], order:num(1), center:num(2), width:num(3), z0:num(4), qL:num(5), qC:num(6)}
      if (op === 'filter') return touchstone(filter(spec).net)
      if (op === 'filter-esr') return touchstone(filter({...spec,loss:'esr'}).net)
      if (op === 'spice') return spice(filter({...spec,loss:'esr'}))
      if (op === 'bom') return bom(filter(spec))
      if (op === 'schematic') return schematic(filter(spec))
      return sensitivity(spec,num(7),num(8),num(9),num(10),num(11),num(12))
    }
    default: throw new Error('Unknown command. See --help')
  }
}

try {
  const output = run(process.argv.slice(2))
  if (typeof output === 'string') process.stdout.write(output + (output.endsWith('\n') ? '' : '\n'))
  else console.log(JSON.stringify(output, null, 2))
} catch (err) {
  console.error('WaveBench · ' + err.message)
  process.exitCode = 2
}
