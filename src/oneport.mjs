import { abs, add, arg, check, conj, div, mul, one, scale, sub, zero } from './complex.mjs'
import { transform, validate } from './network.mjs'

// m = d + t*g/(1-b*g), t=a+d*b. Solve [1,g,m*g] [d,a,b]^T = m.
// Reorthogonalized thin complex QR, including the second projection in R.
export class CalibrationError extends Error {}
function requireFit(valid,message) {
  if (!valid) throw new CalibrationError(message)
}
const inner = (u,v) => u.reduce((s,x,i)=>add(s,mul(conj(x),v[i])),zero)
const energy = a => a.reduce((s,[x,y])=>s+x*x+y*y,0)
function backSolve(r,v) {
  const x = v.slice()
  for (let i=2; i>=0; i--) {
    for (let j=i+1; j<3; j++) x[i] = sub(x[i],mul(r[i][j],x[j]))
    x[i] = scale(x[i],1/r[i][i][0])
  }
  return x
}
function adjointSolve(r,v) {
  const x = v.slice()
  for (let i=0; i<3; i++) {
    for (let j=0; j<i; j++) x[i] = sub(x[i],mul(conj(r[j][i]),x[j]))
    x[i] = scale(x[i],1/r[i][i][0])
  }
  return x
}

export function fitOnePort(m,g) {
  check(Array.isArray(m) && Array.isArray(g) && m.length===g.length && m.length>=3 && m.length<=8,
    'Use 3–8 fitted standards')
  for (const values of [m,g]) for (const z of values) {
    check(Array.isArray(z) && z.length===2 && Number.isFinite(z[0]) && Number.isFinite(z[1]),
      'Expected finite complex standard values')
  }
  const cols = [g.map(()=>one),g,g.map((v,i)=>mul(m[i],v))]
  const norm = Math.sqrt(cols.reduce((s,v)=>s+energy(v),0))
  const q = [], r = Array.from({length:3},()=>[zero,zero,zero])
  for (let j=0; j<3; j++) {
    let v = cols[j]
    for (let pass=0; pass<2; pass++) for (let i=0; i<j; i++) {
      const h = inner(q[i],v)
      r[i][j] = add(r[i][j],h)
      v = v.map((x,k)=>sub(x,mul(q[i][k],h)))
    }
    const length = Math.sqrt(energy(v))
    requireFit(length > 1e-12*norm,'Rank-deficient standard set')
    r[j][j] = [length,0]
    q.push(v.map(x=>scale(x,1/length)))
  }
  const conditionF = norm*Math.sqrt([0,1,2].reduce((s,j)=>
    s+energy(backSolve(r,[0,1,2].map(i=>i===j ? one : zero))),0))
  requireFit(conditionF <= 1e8,'Ill-conditioned standard set')
  const [d,a,b] = backSolve(r,q.map(col=>inner(col,m)))
  const tracking = add(a,mul(d,b))
  requireFit(abs(tracking) > 1e-10*Math.max(1,abs(a),abs(d)*abs(b)),'Vanishing reflection tracking')
  const residual = m.map((y,i)=>sub(sub(y,d),mul(g[i],add(a,mul(b,y)))))
  return {d,a,b,tracking,conditionF,q,r,residual}
}

export function correctOnePort({d,a,b},m) {
  const den = add(a,mul(b,m))
  requireFit(abs(den)>1e-12*Math.max(1,abs(a),abs(b)*abs(m)),'Unstable one-port correction')
  const value = div(sub(m,d),den)
  requireFit(abs(value)<=1e9,'Corrected response outside supported S range')
  return value
}

function refit(v) {
  const n = (v.length-1)/2
  return fitOnePort(v.slice(1,n+1),v.slice(n+1))
}
export function solveCalibrated(v) {
  return [correctOnePort(refit(v),v[0])]
}

// Differentiate the least-squares stationarity condition. The residual term
// contains a conjugate, so real and imaginary directions are independent.
// dc = R^-1 [ Q^H (dm-dA c) + R^-H dA^H (m-A c) ].
export function calibrationJacobian(values) {
  const fit = refit(values)
  const {a,b,q,r,residual} = fit
  const u = values[0], out = correctOnePort(fit,u)
  const n = residual.length
  const denominator = add(a,mul(b,u))
  const jacobian = [[],[]]
  for (let j=0; j<values.length; j++) for (const h of [one,[0,1]]) {
    let du = h, dd = zero, da = zero, db = zero
    if (j) {
      du = zero
      const i = (j-1)%n
      const dm = j<=n ? h : zero, dg = j>n ? h : zero
      const product = add(mul(dm,values[1+n+i]),mul(values[1+i],dg))
      const dy = sub(dm,add(mul(a,dg),mul(b,product)))
      const extra = adjointSolve(r,[zero,mul(conj(dg),residual[i]),mul(conj(product),residual[i])])
      ;[dd,da,db] = backSolve(r,q.map((col,k)=>add(mul(conj(col[i]),dy),extra[k])))
    }
    const change = add(da,add(mul(db,u),mul(b,du)))
    const dz = div(sub(sub(du,dd),mul(out,change)),denominator)
    jacobian[0].push(dz[0])
    jacobian[1].push(dz[1])
  }
  return {nominal:[out],jacobian}
}

export const kitLimit = 120000
const formatId = 'wavebench.one-port.v1'
function aligned(reference,net) {
  check(net.ports===1 && reference.ports===1,'One-port sweeps required')
  check(net.z0===reference.z0,'Reference impedances must agree')
  check(net.points.length===reference.points.length && net.points.every((p,i)=>p.f===reference.points[i].f),
    'Frequency grids must match exactly')
}
function validRoles(standards) {
  check(Array.isArray(standards) && standards.every(s=>s && ['fit','check'].includes(s.role)),
    'Choose fit or check for each standard')
  const n = standards.filter(s=>s.role==='fit').length
  check(n>=3 && n<=8 && standards.length-n<=4,'Use 3–8 fitted and 0–4 check standards')
}
export function packKit(standards) {
  validRoles(standards)
  for (const row of standards) for (const net of [row.measured,row.definition])
    check(Array.isArray(net?.points),'Provide a reading and definition for every standard')
  const ref = standards[0].measured
  check(ref.points.length*standards.length<=kitLimit,'Calibration exceeds 120000 standard points')
  const list = standards.map(({measured,definition,role})=>{
    for (const net of [measured,definition]) aligned(ref,validate(net))
    return {role,measuredName:measured.name,definitionName:definition.name,
      measured:measured.points.map(p=>p.s[0]),definition:definition.points.map(p=>p.s[0])}
  })
  return {format:formatId,z0:ref.z0,frequenciesHz:ref.points.map(p=>p.f),standards:list}
}

function exactKeys(data,names) {
  check(data && typeof data==='object' && !Array.isArray(data) && Object.keys(data).length===names.length &&
    names.every(key=>Object.hasOwn(data,key)),'Invalid calibration kit fields')
}
export function unpackKit(data) {
  exactKeys(data,['format','z0','frequenciesHz','standards'])
  check(data.format===formatId,'Unsupported calibration kit format')
  validRoles(data.standards)
  const f = data.frequenciesHz
  check(Array.isArray(f) && f.length*data.standards.length<=kitLimit,'Invalid calibration grid or size')
  const net = (name,values) => {
    check(typeof name==='string' && name.length>0 && name.length<=1024,'Invalid standard name')
    check(Array.isArray(values) && values.length===f.length && values.every(z=>Array.isArray(z) && z.length===2),
      'Each standard requires one RI pair per frequency')
    return validate({name,ports:1,z0:data.z0,points:values.map((z,i)=>({f:f[i],s:[z]}))})
  }
  const list = data.standards.map(row=>{
    exactKeys(row,['role','measuredName','definitionName','measured','definition'])
    return {role:row.role,measured:net(row.measuredName,row.measured),definition:net(row.definitionName,row.definition)}
  })
  for (let i=0; i<list.length; i++) for (let j=0; j<i; j++) {
    const equal = (a,b)=>a.points.every((p,k)=>p.s[0][0]===b.points[k].s[0][0] && p.s[0][1]===b.points[k].s[0][1])
    check(!equal(list[i].measured,list[j].measured),'Duplicate measured trace across standard rows')
    if (list[i].role==='fit' && list[j].role==='fit')
      check(!equal(list[i].definition,list[j].definition),'Duplicate fitted definition trace')
  }
  return list
}

function complexStats() {
  let peak = -1, sum = 0, worstHz = null, count = 0, maxDb = null, maxDeg = null
  return {
    push(value,known,f) {
      const error = abs(sub(value,known))
      if (error>peak) { peak=error; worstHz=f }
      sum += error**2
      count++
      if (Math.min(abs(value),abs(known))>1e-12) {
        maxDb = Math.max(maxDb ?? 0,Math.abs(20*Math.log10(abs(value)/abs(known))))
        maxDeg = Math.max(maxDeg ?? 0,Math.abs(arg(mul(value,conj(known)))*180/Math.PI))
      }
      return error
    },
    result() {
      return count ? {count,rms:Math.sqrt(sum/count),peak,worstHz,maxAbsDb:maxDb,maxAbsDeg:maxDeg} : null
    }
  }
}

export function *fitKitSteps(data) {
  const standards = unpackKit(data)
  const fit = standards.filter(s=>s.role==='fit')
  const sizes = data.frequenciesHz.length
  const audit = standards.map(()=>complexStats())
  const omissions = fit.map(()=>complexStats())
  const issues = fit.map(()=>null)
  const samples = []
  let worstCondition = null, worstCheck = null
  for (let i=0; i<sizes; i++) {
    if (i && i%128===0) yield i
    const f = data.frequenciesHz[i]
    try {
      const m = fit.map(row=>row.measured.points[i].s[0])
      const g = fit.map(row=>row.definition.points[i].s[0])
      const solution = fitOnePort(m,g)
      const {d,a,b,tracking,conditionF,residual} = solution
      if (!worstCondition || conditionF>worstCondition.value) worstCondition = {value:conditionF,frequencyHz:f}
      const errors = standards.map(({role,measured,definition},j)=>{
        const value = correctOnePort(solution,measured.points[i].s[0])
        const error = audit[j].push(value,definition.points[i].s[0],f)
        if (role==='check' && (!worstCheck || error>worstCheck.value)) worstCheck = {value:error,frequencyHz:f,row:j+1}
        return error
      })
      if (fit.length>=4) for (let k=0; k<fit.length; k++) {
        const retain = (_,j)=>j!==k
        try {
          const other = fitOnePort(m.filter(retain),g.filter(retain))
          omissions[k].push(correctOnePort(other,m[k]),g[k],f)
        } catch (err) {
          if (!(err instanceof CalibrationError)) throw err
          if (!issues[k]) issues[k] = {frequencyHz:f,reason:err.message}
        }
      }
      samples.push({frequencyHz:f,directivity:d,sourceMatch:b,reflectionTracking:tracking,a,conditionF,
        fitResidualRms:Math.sqrt(energy(residual)/fit.length),errors})
    } catch (err) { throw new Error(f+' Hz · '+err.message) }
  }
  let k = 0
  const rows = data.standards.map(({role,measuredName,definitionName},i)=>{
    const item = {row:i+1,role,measuredName,definitionName,correctedError:audit[i].result()}
    if (role==='fit' && fit.length>=4) {
      item.leaveOneOut = issues[k] ? null : omissions[k].result()
      item.leaveOneOutFailure = issues[k++]
    }
    return item
  })
  const report = {method:'One-port complex QR',z0:data.z0,points:sizes,rank:3,fitCount:fit.length,
    checkCount:rows.length-fit.length,firstHz:samples[0].frequencyHz,lastHz:samples.at(-1).frequencyHz,
    worstCondition,worstCheck,standards:rows,samples}
  return {report,standards}
}

export function fitKit(data) {
  const stream = fitKitSteps(data)
  let result = stream.next()
  while (!result.done) result = stream.next()
  return result.value
}

export function applyKit(raw,solution) {
  aligned(solution.standards[0].measured,raw)
  return transform(raw,([m],f,i)=>{
    const row = solution.report.samples[i]
    return [correctOnePort({d:row.directivity,a:row.a,b:row.sourceMatch},m)]
  })
}

export function kitInput(raw,solution) {
  aligned(solution.standards[0].measured,raw)
  const sources = [{name:'measured',net:raw,group:'measured'}]
  for (const group of ['standard','definition']) solution.standards.forEach((row,i)=>{
    if (row.role==='fit') sources.push({name:group+(i+1),group,net:group==='standard'?row.measured:row.definition})
  })
  const terms = sources.map(s=>({name:s.name,channel:'S11'}))
  const basis = sources.flatMap(s=>['re','im'].map(k=>s.name+'.S11.'+k))
  return {sources,terms,basis,outputCount:1,calibration:true}
}

export function kitCsv(report) {
  const header = ['Hz','directivity_re','directivity_im','sourceMatch_re','sourceMatch_im',
    'tracking_re','tracking_im','conditionF','fitResidualRms',
    ...report.standards.map(r=>r.role+r.row+'_absGammaError')]
  return [header.join(','),...report.samples.map(s=>[s.frequencyHz,...s.directivity,...s.sourceMatch,
    ...s.reflectionTracking,s.conditionF,s.fitResidualRms,...s.errors].join(','))].join('\n')+'\n'
}
