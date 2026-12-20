import { abs, tau } from './complex.mjs'
import { channels } from './measure.mjs'
import { solveSample, linearUncertainty, covarianceCorrelation } from './covariance.mjs'
import { CalibrationError, solveCalibrated } from './oneport.mjs'

// A reproducible simulation stream. The two Box–Muller outputs are both used.
export function unitStream(seed) {
  return () => {
    seed = (seed+0x6D2B79F5) >>> 0
    let z = Math.imul(seed ^ (seed >>> 15),seed | 1)
    z ^= z + Math.imul(z ^ (z >>> 7),z | 61)
    return (((z ^ (z >>> 14)) >>> 0)+0.5)/4294967296
  }
}

export function normalStream(seed) {
  let spare = null
  const uniform = unitStream(seed)
  return () => {
    if (spare !== null) { const v = spare; spare = null; return v }
    const radius = Math.sqrt(-2*Math.log(uniform()))
    const angle = tau*uniform()
    spare = radius*Math.sin(angle)
    return radius*Math.cos(angle)
  }
}

export function empirical95(samples) {
  if (!samples.length) return null
  samples.sort((a,b)=>a-b)
  const quantile = p => {
    const x = p*(samples.length-1), lo = Math.floor(x), hi = Math.ceil(x)
    return samples[lo]+(x-lo)*(samples[hi]-samples[lo])
  }
  return [quantile(.025),quantile(.5),quantile(.975)]
}

function coverageInterval(k,n) {
  const z = 1.959963984540054
  const p = k/n, d = 1+z*z/n
  const center = (p+z*z/(2*n))/d
  const radius = z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)/d
  return [Math.max(0,center-radius),Math.min(1,center+radius)]
}

function inEllipse(dx,dy,ellipse,amplitude) {
  const {angleDeg,rank,major,minor} = ellipse
  const angle = angleDeg*Math.PI/180
  const x = dx*Math.cos(angle)+dy*Math.sin(angle)
  const y = -dx*Math.sin(angle)+dy*Math.cos(angle)
  const tolerance = 64*Number.EPSILON*Math.max(amplitude,major,1)
  if (!rank) return Math.hypot(dx,dy) <= tolerance
  if (rank === 1) return Math.abs(x) <= major && Math.abs(y) <= tolerance
  return (x/major)**2+(y/minor)**2 <= 1
}

// The iterator permits a browser to yield and cancel between chunks. The CLI
// consumes exactly the same sequence of random inputs without a drawing loop.
export function *simulateUncertainty(model,linear,previewCount = 0) {
  const {seed,trials,factor,rank} = model
  const {values,terms} = linear
  const state = terms.map(() => ({squared:0,covered:0,re:0,im:0,levels:[],phase:[],cloud:[]}))
  const normal = normalStream(seed)
  const delta = new Float64Array(rank)
  let rejected = 0
  const reasons = new Map()
  for (let trial = 0; trial < trials; trial++) {
    if (trial && trial%(model.input.calibration ? 128 : 512) === 0) yield trial
    for (let i = 0; i < rank; i++) delta[i] = normal()
    const draw = values.map(([x,y],i) => {
      const a = factor[2*i], b = factor[2*i+1]
      for (let k = 0; k < rank; k++) { x += a[k]*delta[k]; y += b[k]*delta[k] }
      return [x,y]
    })
    let output
    try { output = model.input.calibration ? solveCalibrated(draw) : solveSample(draw,terms.length) }
    catch (err) {
      if (!(err instanceof CalibrationError) && (!(err instanceof Error) || !['Fixture transmission below −100 dB','Unstable fixture inversion',
        'Singular or ill-conditioned complex division','Output outside supported S range'].includes(err.message))) throw err
      rejected++
      reasons.set(err.message,(reasons.get(err.message) || 0)+1)
      continue
    }
    output.forEach((z,j) => {
      const t = terms[j], s = state[j]
      const dx = z[0]-t.nominal[0], dy = z[1]-t.nominal[1]
      s.squared += dx*dx+dy*dy
      s.re += dx
      s.im += dy
      if (inEllipse(dx,dy,t.ellipse95,abs(t.nominal))) s.covered++
      const r = abs(z)
      if (r > 0) s.levels.push(20*Math.log10(r))
      if (r > 0 && t.phaseDeg !== null) {
        const diff = Math.atan2(z[1],z[0])*180/Math.PI-t.phaseDeg
        s.phase.push(t.phaseDeg+(diff+540)%360-180)
      }
      if (s.cloud.length < previewCount) s.cloud.push(z)
    })
  }
  const n = trials-rejected
  const statistics = state.map((s,j) => {
    if (!n) return null
    const rms = Math.sqrt(s.squared/n)
    return {channel:terms[j].channel,meanShift:[s.re/n,s.im/n],rms,
      coverage:s.covered/n,coverageWilson95:coverageInterval(s.covered,n),
      relativeRmsDifference:terms[j].rms ? rms/terms[j].rms-1 : null,
      dbQuantiles:s.levels.length === n ? empirical95(s.levels) : null,
      phaseQuantiles:s.phase.length === n ? empirical95(s.phase) : null}
  })
  return {simulation:{seed,trials,accepted:n,rejected,reasons:Object.fromEntries(reasons),terms:statistics},
    clouds:state.map(s => s.cloud)}
}

export function uncertaintyReport(model,linear,simulation = null) {
  const {input,rank,covariance,discarded,spec} = model
  const {frequencyHz,values,jacobian,outputCovariance,terms} = linear
  return {method:'pointwise Gaussian RI',confidenceMass:.95,units:'linear-ri',frequencyHz,
    ...(input.calibration ? {calibration:{method:'One-port complex QR',sources:input.sources.map(s=>
      ({name:s.name,file:s.net.name}))}} : {}),
    ...(model.repeats ? {repeats:model.repeats,additionalConfig:model.additional} : {}),
    z0:input.sources[0].net.z0,basis:input.basis,outputBasis:terms.flatMap(t=>['re','im'].map(part=>'output.'+t.channel+'.'+part)),
    nominalInput:values.flat(),config:spec,covariance,rank,maxDiscardedCorrelation:discarded,
    jacobian,outputCovariance,outputCorrelation:outputCovariance.map((row,i) =>
      row.map((_,j)=>covarianceCorrelation(outputCovariance,i,j))),terms,simulation}
}

export function analyzeUncertainty(model,index) {
  const linear = linearUncertainty(model,index)
  let simulation = null
  if (model.trials) {
    const run = simulateUncertainty(model,linear)
    let result = run.next()
    while (!result.done) result = run.next()
    simulation = result.value.simulation
  }
  return uncertaintyReport(model,linear,simulation)
}

export function uncertaintyHeader(model) {
  return ['Hz',...channels.slice(0,model.input.outputCount).flatMap(c =>
    ['rms','uRe','uIm','covReIm','sigmaDb','sigmaDeg','ellipse95Major','ellipse95Minor','angleDeg'].map(k=>c+'_'+k))].join(',')
}

export function uncertaintyRow(model,index) {
  const {frequencyHz,terms} = linearUncertainty(model,index)
  return [frequencyHz,...terms.flatMap(t => [t.rms,Math.sqrt(t.covariance[0][0]),Math.sqrt(t.covariance[1][1]),
    t.covariance[0][1],t.sigmaDb,t.sigmaDeg,t.ellipse95.major,t.ellipse95.minor,t.ellipse95.angleDeg])].join(',')
}

export function uncertaintyCsv(model) {
  const rows = [uncertaintyHeader(model)]
  for (let i = 0; i < model.input.sources[0].net.points.length; i++) {
    try { rows.push(uncertaintyRow(model,i)) }
    catch (err) { throw new Error(model.input.sources[0].net.points[i].f+' Hz · '+err.message) }
  }
  return rows.join('\n')+'\n'
}
