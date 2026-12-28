#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import { fitKit, applyKit, packKit, kitCsv, kitInput, kitLimit } from './src/oneport.mjs'
import { check } from './src/complex.mjs'
import { cascade, deembed, extend, renormalize } from './src/network.mjs'
import { parseTouchstone, touchstone, fileLimit, numberToken } from './src/touchstone.mjs'
import { calibrate, channels, csv, inspect, screen } from './src/measure.mjs'
import { uncertaintyInput, uncertaintyModel, withRepeatCovariance } from './src/covariance.mjs'
import { analyzeUncertainty, uncertaintyCsv } from './src/uncertainty.mjs'
import { repeatSet, repeatPoint, repeatCsv, repeatLimit, repeatReport } from './src/repeat.mjs'
import { fixtureNoise } from './src/noise.mjs'
import { analyzeEcho, echoCsv, gate } from './src/time.mjs'
import { applyMatch, design } from './src/match.mjs'
import { filter, sensitivity } from './src/lab.mjs'
import { bom, spice, schematic } from './src/circuit.mjs'
import { extractCoil } from './src/extract.mjs'

const help = [
  'WaveBench 014 · frequency in Hz, delay in seconds, tolerance as a fraction',
  'node cli.mjs inspect FILE',
  'node cli.mjs mean|repeat-csv FILE1 FILE2 FILE3 ...',
  'node cli.mjs repeat EXACT_HZ FILE1 FILE2 FILE3 ...',
  'node cli.mjs repeat-uncertainty EXACT_HZ ADDITIONAL_JSON LEFT_OR_DASH RIGHT_OR_DASH FILE1 FILE2 FILE3 ...',
  'node cli.mjs bootstrap START STOP MAX_S11_DB MIN_S21_DB_OR_DASH TRIALS SEED FILE1 FILE2 FILE3 ...',
  'node cli.mjs bootstrap-block START STOP MAX_S11_DB MIN_S21_DB_OR_DASH TRIALS SEED BLOCK_LENGTH FILE1 FILE2 FILE3 ... (acquisition order, JSON)',
  'node cli.mjs bootstrap-exact START STOP MAX_S11_DB MIN_S21_DB_OR_DASH FILE1 FILE2 FILE3 ...',
  'node cli.mjs uncertainty RAW EXACT_HZ CONFIG_JSON [LEFT [RIGHT]]',
  'node cli.mjs uncertainty-csv RAW CONFIG_JSON [LEFT [RIGHT]]',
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
  'node cli.mjs kit-pack ROLE MEASURED DEFINITION ...   (3–8 fit rows, 0–4 check rows)',
  'node cli.mjs kit-report|kit-csv KIT_JSON',
  'node cli.mjs kit-apply RAW KIT_JSON',
  'node cli.mjs kit-uncertainty RAW EXACT_HZ KIT_JSON CONFIG_JSON',
  'node cli.mjs match LOAD CENTER HALF_BAND_PERCENT Q TOLERANCE [RANK]',
  'node cli.mjs filter|filter-esr|spice|bom|schematic lowpass|highpass|bandpass ORDER CENTER WIDTH Z0 Q_L Q_C',
  'node cli.mjs simulate lowpass|highpass|bandpass ORDER CENTER WIDTH Z0 Q_L Q_C TOL TRIALS SEED START STOP MAX_LOSS_DB',
  'inspect/check/echo/simulate/noise/uncertainty/repeat/repeat-uncertainty/bootstrap/bootstrap-exact and match without RANK emit JSON.\nCSV commands, csv and trace emit CSV.',
  'kit-pack, kit-report and kit-uncertainty emit JSON. kit-csv emits CSV.',
  'Network operations emit Touchstone RI to stdout. RANK starts at 1.',
  'Exit 0 success, 1 failed limits, 2 invalid input.'
].join('\n')

function load(path) {
  const file = statSync(path)
  check(file.isFile() && file.size <= fileLimit, 'Expected a regular file up to 24 MiB')
  return parseTouchstone(readFileSync(path,'utf8'), path)
}

function readUncertainty(path) {
  const info = statSync(path)
  check(info.isFile() && info.size <= 65536,'Use a JSON config file up to 64 KiB')
  return JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''))
}

function readKit(path) {
  const info = statSync(path)
  check(info.isFile() && info.size <= fileLimit,'Use a calibration JSON file up to 24 MiB')
  return fitKit(JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')))
}

function run([op,...args]) {
  if (!op || op === '--help') return help
  const count = (min, max = min) => check(args.length >= min && args.length <= max,
    'Wrong argument count for ' + op + '. See --help')
  const input = (i = 0) => load(args[i])
  const num = i => numberToken(args[i])
  switch (op) {
    case 'kit-pack': {
      count(9,36)
      check(args.length%3===0,'Provide a role, measured and definition file for each row')
      const rows = []
      for (let i=0; i<args.length; i+=3) {
        const measured = input(i+1)
        check(measured.points.length*(args.length/3)<=kitLimit,'Calibration exceeds 120000 standard points')
        const definition = input(i+2)
        rows.push({role:args[i],measured:{...measured,name:basename(measured.name)},
          definition:{...definition,name:basename(definition.name)}})
      }
      const kit = packKit(rows)
      fitKit(kit)
      return JSON.stringify(kit)
    }
    case 'kit-report':
    case 'kit-csv': {
      count(1)
      const {report} = readKit(args[0])
      return op==='kit-csv' ? kitCsv(report) : report
    }
    case 'kit-apply': count(2); return touchstone(applyKit(input(),readKit(args[1])))
    case 'kit-uncertainty': {
      count(4)
      const raw = input(), hz = num(1)
      const index = raw.points.findIndex(p=>p.f===hz)
      check(index>=0,'Choose an exact measured frequency in Hz')
      const data = kitInput({...raw,name:basename(raw.name)},readKit(args[2]))
      return analyzeUncertainty(uncertaintyModel(data,readUncertainty(args[3])),index)
    }
    case 'repeat':
    case 'repeat-uncertainty':
    case 'repeat-csv':
    case 'mean':
    case 'bootstrap':
    case 'bootstrap-block':
    case 'bootstrap-exact': {
      const exact = op === 'bootstrap-exact'
      const block = op === 'bootstrap-block'
      const skip = exact || op === 'repeat-uncertainty' ? 4 : block ? 7 : op === 'bootstrap' ? 6 : op === 'repeat' ? 1 : 0
      count(skip+3,skip+(exact ? 8 : 64))
      const files = args.slice(skip)
      check(new Set(files).size === files.length,'Provide distinct repeated files')
      const sweeps = []
      let total = 0
      for (const file of files) {
        const net = load(file)
        total += net.points.length
        check(total <= repeatLimit,'Repeated sweep set exceeds the sample limit')
        sweeps.push(net)
      }
      const group = repeatSet(sweeps)
      if (op === 'mean') return touchstone(group.mean)
      if (op === 'repeat-csv') return repeatCsv(group)
      if (op === 'bootstrap' || block || exact) return repeatReport(group,{startHz:num(0),stopHz:num(1),
        s11MaxDb:num(2),s21MinDb:args[3] === '-' ? undefined : num(3)},
        exact ? 'exact' : num(4),exact ? undefined : num(5),block ? num(6) : 1)
      const hz = num(0)
      const index = group.mean.points.findIndex(p=>p.f === hz)
      const stats = repeatPoint(group,index)
      if (op === 'repeat-uncertainty') {
        const left = args[2] === '-' ? null : input(2)
        const right = args[3] === '-' ? null : input(3)
        const extra = uncertaintyModel(uncertaintyInput(group.mean,left,right),readUncertainty(args[1]))
        return analyzeUncertainty(withRepeatCovariance(extra,stats),index)
      }
      const basis = uncertaintyInput(group.mean).basis
      return {...stats,config:{units:'linear-ri',basis,covariance:stats.covariance}}
    }
    case 'uncertainty':
    case 'uncertainty-csv': {
      const point = op === 'uncertainty'
      const config = point ? 2 : 1
      count(config+1,config+3)
      const settings = readUncertainty(args[config])
      const raw = input()
      const inputs = uncertaintyInput(raw,args.length > config+1 ? input(config+1) : null,
        args.length > config+2 ? input(config+2) : null)
      const model = uncertaintyModel(inputs,settings)
      if (!point) return uncertaintyCsv(model)
      const hz = num(1)
      const index = raw.points.findIndex(p=>p.f === hz)
      check(index >= 0,'Choose an exact measured frequency in Hz')
      return analyzeUncertainty(model,index)
    }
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
