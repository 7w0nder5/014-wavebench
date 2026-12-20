import { abs, add, check, div, mul, one, sub, zero } from './complex.mjs'
import { compatible, flip, strip } from './network.mjs'
import { channels } from './measure.mjs'
import { calibrationJacobian } from './oneport.mjs'

const vector = n => Array(n).fill(0)
const matrix = (rows,cols) => Array.from({length:rows},()=>vector(cols))
const z95 = 1.959963984540054
const chi95 = -2*Math.log(0.05)
const degrees = 180/Math.PI
const corrTolerance = 1e-12

export function uncertaintyInput(measured,left,right) {
  check(measured.ports === 1 || measured.ports === 2,'Expected a one- or two-port network')
  if (left) compatible(measured,left)
  if (right) {
    check(left && measured.ports === 2,'Right fixture needs a left fixture and a two-port DUT')
    compatible(measured,right)
  }
  const sources = [{name:'measured',net:measured}]
  if (left) sources.push({name:'left',net:left})
  if (right) sources.push({name:'right',net:right})
  const terms = sources.flatMap(({name,net}) => channels.slice(0,net.ports**2).map(
    channel => ({name,channel})))
  const basis = terms.flatMap(({name,channel}) => ['re','im'].map(part => [name,channel,part].join('.')))
  return {sources,terms,basis,outputCount:measured.ports**2}
}

// Factor a covariance via complete diagonal pivoting on its correlation
// matrix. Zero-variance dimensions must have exactly zero covariance.
export function covarianceFactor(cov,n) {
  check(Array.isArray(cov) && cov.length === n && cov.every(row => Array.isArray(row) &&
    row.length === n && row.every(Number.isFinite)),'Expected a finite '+n+' × '+n+' covariance matrix')
  const std = cov.map((row,i) => {
    check(row[i] >= 0,'Variance must be nonnegative')
    return Math.sqrt(row[i])
  })
  const residual = matrix(n,n), factor = matrix(n,n)
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    const v = cov[i][j]
    check(v === cov[j][i],'Covariance must be symmetric')
    if (!std[i] || !std[j]) {
      check(v === 0,'Zero variance requires a zero row and column')
      continue
    }
    const value = i === j ? 1 : v/std[i]/std[j]
    check(Math.abs(value) <= 1+corrTolerance,'Invalid covariance correlation')
    residual[i][j] = residual[j][i] = value
  }
  let rank = 0, discarded = 0
  for (; rank < n; rank++) {
    let pivot = 0
    for (let i = 1; i < n; i++) if (residual[i][i] > residual[pivot][pivot]) pivot = i
    const d = residual[pivot][pivot]
    if (d <= corrTolerance) {
      for (const row of residual) for (const x of row) discarded = Math.max(discarded,Math.abs(x))
      check(discarded <= corrTolerance,'Covariance must be positive semidefinite')
      break
    }
    for (let i = 0; i < n; i++) factor[i][rank] = residual[i][pivot]/Math.sqrt(d)
    for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
      const v = i === pivot || j === pivot ? 0 : residual[i][j]-factor[i][rank]*factor[j][rank]
      residual[i][j] = residual[j][i] = v
    }
  }
  return {rank,discarded,factor:factor.map((row,i) => row.slice(0,rank).map(x => x*std[i]))}
}

export function uncertaintyModel(input, spec) {
  check(spec && typeof spec === 'object' && !Array.isArray(spec),'Expected a JSON object')
  const {basis,terms,sources} = input
  const custom = Object.hasOwn(spec,'covariance')
  const required = custom ? ['units','basis','covariance'] :
    input.calibration ? ['receiverRms','standardRms','definitionRms'] :
    ['receiverRms','leftRms','rightRms','iqCorrelation','networkCorrelation']
  for (const key of Object.keys(spec)) check(required.includes(key) || ['seed','trials'].includes(key),
    'Unexpected uncertainty field: '+key)
  for (const key of required) check(Object.hasOwn(spec,key),'Missing field: '+key)
  const {seed=14,trials=4096} = spec
  check(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff,'Seed must be a 32-bit unsigned integer')
  check(Number.isInteger(trials) && (trials === 0 || (trials >= 128 && trials <= 131072)),
    'Use 0 or 128–131072 trials')
  const n = basis.length
  let covariance
  if (custom) {
    check(spec.units === 'linear-ri','Covariance units must be linear-ri')
    check(Array.isArray(spec.basis) && spec.basis.length === n &&
      basis.every((b,i) => b === spec.basis[i]),'Covariance basis or order does not match the input')
    covariance = spec.covariance
  } else if (input.calibration) {
    const levels = {measured:spec.receiverRms,standard:spec.standardRms,definition:spec.definitionRms}
    check(Object.values(levels).every(x=>Number.isFinite(x) && x>=0 && x<=1),
      'Use linear complex RMS values in [0,1]')
    covariance = matrix(n,n)
    for (let i=0; i<n; i++) covariance[i][i] = levels[sources[i>>1].group]**2/2
  } else {
    const {receiverRms,leftRms,rightRms,iqCorrelation,networkCorrelation} = spec
    const levels = {measured:receiverRms,left:leftRms,right:rightRms}
    check(Object.values(levels).every(x => Number.isFinite(x) && x >= 0 && x <= 1),
      'Use linear complex RMS values in [0,1]')
    check((sources.length >= 2 || leftRms === 0) && (sources.length === 3 || rightRms === 0),
      'Set missing fixture RMS levels to zero')
    const minCorr = sources.length === 3 ? -0.5 : -1
    check(Number.isFinite(iqCorrelation) && Math.abs(iqCorrelation) <= 1 &&
      Number.isFinite(networkCorrelation) && networkCorrelation >= minCorr && networkCorrelation <= 1 &&
      (sources.length > 1 || networkCorrelation === 0),'Invalid I/Q or network correlation')
    covariance = matrix(n,n)
    for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
      const a = terms[i>>1], b = terms[j>>1]
      if (a.channel !== b.channel) continue
      covariance[i][j] = covariance[j][i] = levels[a.name]*levels[b.name]/2 *
        (a.name === b.name ? 1 : networkCorrelation) * ((i&1) === (j&1) ? 1 : iqCorrelation)
    }
  }
  const {factor,rank,discarded} = covarianceFactor(covariance,n)
  return {input,spec:{...spec,seed,trials},seed,trials,covariance,factor,rank,discarded}
}

export function solveSample(values,outputCount) {
  let dut = values.slice(0,outputCount)
  if (values.length > outputCount) dut = strip(values.slice(outputCount,outputCount+4),dut)
  if (values.length > outputCount+4) dut = flip(strip(flip(values.slice(outputCount+4)),flip(dut)))
  check(dut.every(z => abs(z) <= 1e9),'Output outside supported S range')
  return dut
}

// The first block is always the receiver. The repeat estimate describes
// the complex mean at one frequency, independent of the extra error model.
export function withRepeatCovariance(extra,point) {
  const {input,covariance,seed,trials} = extra
  const measured = point.covariance
  const width = 2*input.outputCount
  check(measured.length === width && measured.every(row => row.length === width),
    'Repeat covariance dimension mismatch')
  const combined = covariance.map((row,i) => row.map((v,j) =>
    i < width && j < width ? v+measured[i][j] : v))
  const result = uncertaintyModel(input,{units:'linear-ri',basis:input.basis,covariance:combined,seed,trials})
  return {...result,additional:extra.spec,repeats:point}
}

// Differentiate the rational inverse in one complex direction, including
// changes in the fixture. The two-port order is S11, S21, S12, S22.
function stripTangent([a,c,b,d],[u,w,v,x],out,[da,dc,db,dd],[du,dw,dv,dx]) {
  const delta = sub(u,a), change = sub(du,da)
  const denominator = add(mul(b,c),mul(d,delta))
  const derivative = add(add(mul(db,c),mul(b,dc)),add(mul(dd,delta),mul(d,change)))
  const quotient = (top,result) => div(sub(top,mul(result,derivative)),denominator)
  const r = quotient(change,out[0])
  if (!w) return [r]
  const t21 = quotient(add(mul(dw,b),mul(w,db)),out[1])
  const t12 = quotient(add(mul(dv,c),mul(v,dc)),out[2])
  const product = add(mul(add(mul(dw,v),mul(w,dv)),d),mul(mul(w,v),dd))
  return [r,t21,t12,sub(dx,quotient(product,sub(x,out[3])))]
}

export function responseJacobian(values,outputCount) {
  const raw = values.slice(0,outputCount)
  const left = values.length > outputCount ? values.slice(outputCount,outputCount+4) : null
  const right = values.length > outputCount+4 ? flip(values.slice(outputCount+4)) : null
  const mid = left ? strip(left,raw) : raw
  const end = right ? strip(right,flip(mid)) : null
  const nominal = right ? flip(end) : mid
  check(nominal.every(z => abs(z) <= 1e9),'Output outside supported S range')
  const jacobian = matrix(2*outputCount,2*values.length)
  for (let i = 0; i < values.length; i++) {
    const direction = Array(values.length).fill(zero)
    direction[i] = one
    const dm = direction.slice(0,outputCount)
    let dz = left ? stripTangent(left,raw,mid,direction.slice(outputCount,outputCount+4),dm) : dm
    if (right) dz = flip(stripTangent(right,flip(mid),end,flip(direction.slice(outputCount+4)),flip(dz)))
    dz.forEach(([a,b],j) => {
      jacobian[2*j][2*i] = jacobian[2*j+1][2*i+1] = a
      jacobian[2*j][2*i+1] = -b
      jacobian[2*j+1][2*i] = b
    })
  }
  return {nominal,jacobian}
}

function projected(row,factor,rank) {
  const result = vector(rank)
  for (let i = 0; i < row.length; i++) if (row[i] !== 0) {
    for (let j = 0; j < rank; j++) result[j] += row[i]*factor[i][j]
  }
  return result
}

function dotProduct(a,b) {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i]*b[i]
  return sum
}

export function covarianceCorrelation(matrix,i,j) {
  const a = matrix[i][i], b = matrix[j][j]
  if (!a || !b) return null
  if (i === j) return 1
  return Math.max(-1,Math.min(1,matrix[i][j]/Math.sqrt(a)/Math.sqrt(b)))
}

function termUncertainty(nominal,j,outputCovariance) {
  const xx = outputCovariance[2*j][2*j], yy = outputCovariance[2*j+1][2*j+1]
  const xy = outputCovariance[2*j][2*j+1]
  const total = xx+yy
  check(Number.isFinite(total),'Output variance exceeds numeric range')
  const rms = Math.sqrt(total)
  const major = total/2+Math.hypot((xx-yy)/2,xy)
  // Divide before multiplying to preserve very small covariance matrices.
  const minor = major ? Math.max(0,(xx/major)*yy-(xy/major)*xy) : 0
  const rank = !major ? 0 : minor <= major*corrTolerance ? 1 : 2
  const angle = Math.atan2(xy,(xx-yy)/2)/2
  const ellipse95 = {rank,angleDeg:angle*degrees,major:Math.sqrt(major)*(rank === 2 ? Math.sqrt(chi95) : z95),
    minor:rank === 2 ? Math.sqrt(minor)*Math.sqrt(chi95) : 0}
  const [x,y] = nominal, r = abs(nominal)
  const safe = r > Math.max(1e-12,4*rms)
  const along = (a,b) => Math.sqrt(Math.max(0,(a/r)**2*xx+2*(a/r)*(b/r)*xy+(b/r)**2*yy))/r
  const levelDb = r ? 20*Math.log10(r) : null
  const phaseDeg = safe ? Math.atan2(y,x)*degrees : null
  const sigmaDb = safe ? 20/Math.LN10*along(x,y) : null
  const sigmaDeg = safe ? degrees*along(-y,x) : null
  const interval = (mean,sigma) => safe ? [mean-z95*sigma,mean+z95*sigma] : null
  return {channel:channels[j],nominal,rms,covariance:[[xx,xy],[xy,yy]],
    correlation:covarianceCorrelation(outputCovariance,2*j,2*j+1),ellipse95,
    levelDb,phaseDeg,sigmaDb,sigmaDeg,db95:interval(levelDb,sigmaDb),phase95:interval(phaseDeg,sigmaDeg)}
}

export function linearUncertainty(model,index) {
  const {input,factor,rank,covariance} = model
  const {sources,outputCount} = input
  const point = sources[0].net.points[index]
  check(Number.isInteger(index) && point,'Select a measured sample')
  if (model.repeats) {
    const repeat = model.repeats
    check(point.f === repeat.frequencyHz && repeat.terms.length === point.s.length &&
      repeat.terms.every((t,j)=>t.nominal.every((x,k)=>x === point.s[j][k])),
      'Repeat covariance belongs to a different frequency or mean')
  }
  const values = sources.flatMap(s => s.net.points[index].s)
  const {nominal,jacobian} = input.calibration ? calibrationJacobian(values) : responseJacobian(values,outputCount)
  const rows = jacobian.map(row => projected(row,factor,rank))
  const outputCovariance = rows.map(a => rows.map(b => dotProduct(a,b)))
  check(outputCovariance.every(row => row.every(Number.isFinite)),'Nonfinite propagated covariance')
  const terms = nominal.map((z,j) => {
    const result = termUncertainty(z,j,outputCovariance)
    let offset = 0, cross = 0
    const variance = {}
    const sourceBudget = []
    for (const {name,group,net} of sources) {
      const end = offset+2*net.ports**2
      let sum = 0
      for (let i = offset; i < end; i++) for (let k = offset; k < end; k++) {
        sum += covariance[i][k]*(jacobian[2*j][i]*jacobian[2*j][k]+jacobian[2*j+1][i]*jacobian[2*j+1][k])
      }
      for (let i = offset; i < end; i++) for (let k = 0; k < offset; k++) {
        cross += 2*covariance[i][k]*(jacobian[2*j][i]*jacobian[2*j][k]+jacobian[2*j+1][i]*jacobian[2*j+1][k])
      }
      check(Number.isFinite(sum) && Number.isFinite(cross),'Variance contribution exceeds numeric range')
      variance[group ?? name] = (variance[group ?? name] ?? 0)+Math.max(0,sum)
      if (input.calibration) {
        // Unit complex RMS with equal, independent real and imaginary parts.
        const gain = Math.hypot(jacobian[0][offset],jacobian[0][offset+1],
          jacobian[1][offset],jacobian[1][offset+1])/Math.SQRT2
        sourceBudget.push({name,group,gain,variance:Math.max(0,sum)})
      }
      offset = end
    }
    variance.cross = cross
    return input.calibration ? {...result,variance,sourceBudget} : {...result,variance}
  })
  return {frequencyHz:point.f,values,nominal,jacobian,outputCovariance,terms}
}
