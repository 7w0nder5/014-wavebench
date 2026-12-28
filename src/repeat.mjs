import { add, check, mul, polar, tau } from './complex.mjs'
import { transform } from './network.mjs'
import { filter } from './lab.mjs'
import { channels, screen, level } from './measure.mjs'
import { normalStream, unitStream } from './uncertainty.mjs'

export const repeatLimit = 400004

// Recompute from retained traces, even when one discarded trace dominates
// the sum. Subtracting that trace from n * mean would lose small signals.
function complexMean(sweeps,i,j,skip = -1) {
  let x = 0, y = 0, count = 0
  for (let k = 0; k < sweeps.length; k++) {
    if (k === skip) continue
    const z = sweeps[k].points[i].s[j]
    count++
    x += (z[0]-x)/count
    y += (z[1]-y)/count
  }
  return [x,y]
}

export function repeatSet(sweeps) {
  const n = sweeps.length
  check(n >= 3 && n <= 64,'Choose 3–64 repeated sweeps')
  const first = sweeps[0]
  check(first.points.length*n <= repeatLimit,'Repeated sweeps exceed 400004 total frequency samples')
  for (const net of sweeps.slice(1)) {
    check(net.ports === first.ports && net.z0 === first.z0,'Port counts and references must match')
    check(net.points.length === first.points.length &&
      first.points.every((p,i) => p.f === net.points[i].f),'Frequency grids must match exactly')
  }
  // Online mean in linear RI. Identical input sweeps stay bitwise identical.
  const mean = transform(first,(s,f,i) => s.map((_,j) => complexMean(sweeps,i,j)))
  return {sweeps,mean:{...mean,name:'Mean · '+n+' sweeps'},n}
}

// Type A standard uncertainty for the mean of independent replicate
// measurements. Keep cross-channel and I/Q covariances at this frequency.
export function repeatPoint(group,index) {
  const {mean,sweeps,n} = group
  const p = mean.points[index]
  check(Number.isInteger(index) && p,'Select a measured sample')
  const center = p.s.flat()
  const scatter = center.map(() => Array(center.length).fill(0))
  for (const net of sweeps) {
    const delta = net.points[index].s.flat().map((x,i)=>x-center[i])
    for (let i = 0; i < center.length; i++) for (let j = 0; j <= i; j++) {
      scatter[i][j] += delta[i]*delta[j]
    }
  }
  const sampleCovariance = scatter.map((row,i) => row.map((v,j) => (j <= i ? v : scatter[j][i])/(n-1)))
  const covariance = sampleCovariance.map(row => row.map(x=>x/n))
  const terms = p.s.map((nominal,j) => {
    const rms = Math.sqrt(sampleCovariance[2*j][2*j]+sampleCovariance[2*j+1][2*j+1])
    return {channel:channels[j],nominal,sampleRms:rms,meanRms:rms/Math.sqrt(n)}
  })
  return {n,frequencyHz:p.f,sampleCovariance,covariance,terms}
}

// Break exact ties by lowest frequency and then by S11 before S21.
function leaveOneOut(group,nominal,first,last) {
  const {sweeps,mean} = group
  return sweeps.map((_,k) => {
    let marginDb = Infinity, frequencyHz, channel
    for (let i = first; i < last; i++) {
      const rl = nominal.s11MaxDb-level(complexMean(sweeps,i,0,k))
      const il = mean.ports === 2 ? level(complexMean(sweeps,i,1,k))-nominal.s21MinDb : Infinity
      if (Math.min(rl,il) < marginDb) {
        marginDb = Math.min(rl,il)
        frequencyHz = mean.points[i].f
        channel = rl <= il ? 'S11' : 'S21'
      }
    }
    const pass = marginDb >= 0
    return {omitted:k+1,frequencyHz,channel,marginDb,changeDb:marginDb-nominal.worstMarginDb.value,
      pass,flipped:pass !== nominal.pass}
  })
}

// Enumerate count vectors, with one multinomial weight for all permutations.
// n <= 8 keeps both factorials and all n**n counts exact in binary64.
function exactDesign(n) {
  check(n <= 8,'Exact bootstrap supports 3–8 sweeps')
  const factorial = [1]
  for (let i = 1; i < 2*n; i++) factorial.push(i*factorial[i-1])
  const evaluations = factorial[2*n-1]/factorial[n]/factorial[n-1]
  function* enumerate(weights,at=0,left=n,denominator=1) {
    if (at === n-1) {
      weights[at] = left
      yield factorial[n]/(denominator*factorial[left])
      return
    }
    for (let w = 0; w <= left; w++) {
      weights[at] = w
      yield* enumerate(weights,at+1,left-w,denominator*factorial[w])
    }
  }
  return {evaluations,enumerate}
}

// Quantiles and counts equal those on the expanded list of ordered draws.
// Store at most 6,435 entries for the exact eight-sweep distribution.
function marginDistribution(margins,total) {
  margins.sort((a,b)=>a.value-b.value)
  const min = margins[0].value, max = margins.at(-1).value
  const buckets = Array(max === min ? 1 : 30).fill(0)
  let count = 0
  for (const {value,weight} of margins) {
    const j = max === min ? 0 : Math.floor((value-min)/(max-min)*buckets.length)
    buckets[Math.min(j,buckets.length-1)] += weight
    count += weight
  }
  check(count === total,'Bootstrap multiplicities do not sum to the expected count')
  const at = rank => {
    for (const {value,weight} of margins) {
      if (rank < weight) return value
      rank -= weight
    }
    throw new Error('Invalid margin rank')
  }
  const marginQuantilesDb = [.025,.5,.975].map(p => {
    const x = p*(total-1), lo = Math.floor(x)
    return at(lo)+(x-lo)*(at(Math.ceil(x))-at(lo))
  })
  return {marginQuantilesDb,histogram:{min,max,buckets}}
}

// Each replicate uses a single weight vector for all frequencies and terms.
// This preserves within-sweep variation, including correlated shifts of edges.
export function *resampleBand(group,limits,trials,seed,blockLength=1) {
  const {mean,sweeps,n} = group
  check(Number.isInteger(blockLength) && blockLength >= 1 && blockLength < n,
    'Block length must be an integer from 1 through '+(n-1))
  const design = trials === 'exact' ? exactDesign(n) : null
  if (design) {
    check(blockLength === 1,'Exact enumeration requires independent sweeps')
    check(seed === undefined,'Exact bootstrap takes no seed')
    trials = n**n
  } else {
    check(Number.isInteger(trials) && trials >= 128 && trials <= 65536,'Use 128–65536 bootstrap trials')
    check(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff,'Invalid 32-bit seed')
  }
  const evaluations = design?.evaluations ?? trials
  const nominal = screen(mean,limits)
  check(n*nominal.samples*evaluations <= 30000000,'Reduce the band, replicate count or bootstrap trials')
  const first = mean.points.findIndex(p=>p.f === nominal.firstHz)
  const last = first+nominal.samples
  const weights = new Uint16Array(n)
  const exact = design?.enumerate(weights)
  const uniform = design ? null : unitStream(seed)
  const margins = []
  const locations = new Map()
  const two = mean.ports === 2
  // Pack only the constrained channels once, frequency-major. All trials
  // use the same contiguous band. Keep addition order by original sweep.
  const stride = two ? 4 : 2
  const band = new Float64Array(n*nominal.samples*stride)
  let cursor = 0
  for (let i = first; i < last; i++) for (const sweep of sweeps) {
    const z = sweep.points[i].s
    band[cursor++] = z[0][0]
    band[cursor++] = z[0][1]
    if (two) {
      band[cursor++] = z[1][0]
      band[cursor++] = z[1][1]
    }
  }
  const active = new Uint16Array(n)
  const chunk = Math.max(1,Math.floor(300000/(n*nominal.samples)))
  let passes = 0
  for (let t = 0; t < evaluations; t++) {
    if (t && t%chunk === 0) yield t
    const weight = exact ? exact.next().value : 1
    if (!exact) {
      weights.fill(0)
      // Circular blocks keep adjacent acquisitions together. Truncate only
      // the last block, so each resample still contains exactly n sweeps.
      for (let draw = 0; draw < n; draw += blockLength) {
        const start = Math.floor(uniform()*n)
        for (let j = 0; j < blockLength && draw+j < n; j++) weights[(start+j)%n]++
      }
    }
    let used = 0
    for (let k = 0; k < n; k++) if (weights[k]) active[used++] = k
    let margin = Infinity, worst
    for (let i = first, base = 0; i < last; i++, base += stride*n) {
      const at = base+active[0]*stride
      let a = band[at], b = band[at+1], c = two ? band[at+2] : 0, d = two ? band[at+3] : 0
      let size = weights[active[0]]
      for (let j = 1; j < used; j++) {
        const k = active[j], w = weights[k], pos = base+k*stride
        size += w
        a += (band[pos]-a)*w/size
        b += (band[pos+1]-b)*w/size
        if (two) {
          c += (band[pos+2]-c)*w/size
          d += (band[pos+3]-d)*w/size
        }
      }
      const rl = limits.s11MaxDb-level([a,b])
      const il = two ? level([c,d])-limits.s21MinDb : Infinity
      if (Math.min(rl,il) < margin) {
        margin = Math.min(rl,il)
        worst = 2*i+(rl <= il ? 0 : 1)
      }
    }
    check(Number.isFinite(margin),'Invalid margin')
    margins.push({value:margin,weight})
    if (margin >= 0) passes += weight
    if (!locations.has(worst)) locations.set(worst,{frequencyHz:mean.points[worst>>1].f,
      channel:channels[worst%2],count:0,failures:0})
    const location = locations.get(worst)
    location.count += weight
    if (margin < 0) location.failures += weight
  }
  const worstLocations = [...locations.values()].sort((a,b) => b.count-a.count ||
    a.frequencyHz-b.frequencyHz || channels.indexOf(a.channel)-channels.indexOf(b.channel))
  const failureLocations = worstLocations.filter(r=>r.failures).sort((a,b)=>b.failures-a.failures)
  const method = blockLength === 1 ? 'whole-sweep bootstrap of complex mean' : 'circular block bootstrap of complex mean'
  return {method,blockLength,sweeps:n,trials,seed:seed ?? null,nominal,passes,
    mode:design ? 'exact' : 'sampled',evaluations,
    worstLocations,failureLocations,leaveOneOut:leaveOneOut(group,nominal,first,last),
    passFraction:passes/trials,...marginDistribution(margins,trials)}
}

export function repeatReport(group,limits,trials,seed,blockLength=1) {
  const run = resampleBand(group,limits,trials,seed,blockLength)
  let output = run.next()
  while (!output.done) output = run.next()
  return output.value
}

export function repeatCsv(group) {
  const names = channels.slice(0,group.mean.ports**2)
  const rows = [['Hz',...names.flatMap(c=>['meanRe','meanIm','sampleRms','meanRms'].map(k=>c+'_'+k))].join(',')]
  for (let i = 0; i < group.mean.points.length; i++) {
    const {frequencyHz,terms} = repeatPoint(group,i)
    rows.push([frequencyHz,...terms.flatMap(t=>[...t.nominal,t.sampleRms,t.meanRms])].join(','))
  }
  return rows.join('\n')+'\n'
}

export function repeatDemo() {
  const {net} = filter()
  const nominal = {...net,points:net.points.slice(220,281)}
  const normal = normalStream(14013)
  const sweeps = Array.from({length:12},(_,k) => {
    const delay = normal()*2e-12, gainDb = .09*normal()
    const offset = [normal()*.0015,normal()*.0015]
    const noisy = transform(nominal,(s,f) => s.map(z => {
      const drift = polar(10**(gainDb/20),-tau*f*delay)
      const noise = [normal()*.0007,normal()*.0007]
      return add(add(mul(z,drift),offset),noise)
    }))
    return {...noisy,name:'sweep-'+String(k+1).padStart(2,'0')+'.s2p'}
  })
  return repeatSet(sweeps)
}
