import { abs, add, check, div, mul, one, scale, sub, tau } from './complex.mjs'
import { connect, series, shunt, transform } from './network.mjs'
import { sweep } from './lab.mjs'

// Convert using the original real reference, then project off-diagonal
// admittances onto a reciprocal pi network. Retain the full S matrix for scoring.
export function branches([a,c,b,d], z0) {
  const bc = mul(b,c)
  const det = sub(mul(add(one,a),add(one,d)),bc)
  check(abs(det) > 1e-10,'I + S is ill-conditioned')
  const h = scale(div(one,det),1/z0)
  const bridge = mul(add(b,c),h)
  const terminal = (x,y) => sub(mul(add(mul(sub(one,x),add(one,y)),bc),h),bridge)
  return {bridge, input:terminal(a,d), output:terminal(d,a)}
}

export function piModel(f, z0, {R,L,Cp,C1,C2}) {
  const w = tau*f
  const through = add(div(one,[R,w*L]),[0,w*Cp])
  return connect(shunt([0,w*C1],z0),
    connect(series(div(one,through),z0),shunt([0,w*C2],z0)))
}

export function coilDemo() {
  // Deliberately include weak frequency-dependent series loss so the holdout
  // is not a perfect match to a constant R fit.
  return sweep('Inductor · π', 0.4e9, 6.4e9, 301, 2, 50, f =>
    piModel(f,50,{R:1.6 + 0.025*Math.sqrt(f/1e9), L:3.3e-9,Cp:0.12e-12,C1:0.045e-12,C2:0.07e-12}))
}

const mean = xs => xs.reduce((a,b) => a+b,0)/xs.length
// Variable projection: u=w/w0, q=w0 L/R. At fixed q the unknowns G=1/R
// and B=w0 Cp are linear in Ybridge = G/(1+jqu) + juB.
function fitBridge(train, allowCap) {
  const w0 = train.at(-1).w
  check(1 - train[0].w/w0 > 1e-6, 'Frequency span too narrow')
  const sample = train.map(p => ({u:p.w/w0,re:p.bridge[0],im:p.bridge[1]}))
  function evaluate(logQ) {
    const q = 10**logQ
    let aa=0, ab=0, bb=0, ay=0, by=0
    for (const {u,re,im} of sample) {
      const a = 1/(1+(q*u)**2), b = -q*u*a
      aa += a*a+b*b
      ab += b*u
      bb += u*u
      ay += a*re+b*im
      by += u*im
    }
    const det = aa*bb-ab*ab
    if (!(det > 1e-14*aa*bb)) return {error:Infinity}
    const B = allowCap ? Math.max(0,(aa*by-ab*ay)/det) : 0
    const G = (ay-ab*B)/aa
    if (!(G > 0)) return {error:Infinity}
    let error = 0
    for (const {u,re,im} of sample) {
      const real = G/(1+(q*u)**2)
      error += (real-re)**2+(u*(B-q*real)-im)**2
    }
    return {error,R:1/G,L:q/(G*w0),Cp:B/w0}
  }
  let best = -1, min = Infinity
  for (let i=0; i<=90; i++) {
    const {error} = evaluate(-4+i/10)
    if (error < min) { best=i; min=error }
  }
  check(best > 0 && best < 90, 'No interior RL fit. Check the selected frequency range')
  let left = -4+(best-1)/10, right = -4+(best+1)/10
  for (let i=0; i<72; i++) {
    const step = (right-left)/3
    if (evaluate(left+step).error < evaluate(right-step).error) right -= step
    else left += step
  }
  const {R,L,Cp} = evaluate((left+right)/2)
  return {R,L,Cp}
}

function errors(data, prediction, begin, end) {
  let sum = 0, worst = -1, worstHz, term
  for (let i=begin; i<end; i++) {
    for (let j=0; j<4; j++) {
      const err = abs(sub(data.points[i].s[j],prediction.points[i].s[j]))
      sum += err*err
      if (err > worst) {
        worst = err
        worstHz = data.points[i].f
        term = ['S11','S21','S12','S22'][j]
      }
    }
  }
  return {points:end-begin, firstHz:data.points[begin].f, lastHz:data.points[end-1].f,
    rms:Math.sqrt(sum/(4*(end-begin))), worst, worstHz, term}
}

export function extractCoil(net, lastFitHz) {
  check(net.ports === 2 && net.points[0].f > 0,'Expected a positive-frequency S2P sweep')
  const cut = net.points.findIndex(p => p.f > lastFitHz)
  check(Number.isFinite(lastFitHz) && cut >= 3 && cut <= net.points.length-2,
    'Select at least 3 fitting points and leave at least 2 holdout points')
  const train = net.points.slice(0,cut).map(({f,s}) => {
    const p = branches(s,net.z0)
    check(p.bridge[0] > 1e-12,'Series branch conductance must be positive')
    return {...p,w:tau*f}
  })
  check(mean(train.map(p => p.bridge[1])) < 0, 'Restrict the fit to the inductive region')
  const {R,L,Cp} = fitBridge(train,true)
  // Fit the imaginary admittance line through the origin at each terminal.
  const fitSlope = fn => mean(train.map(p => p.w*fn(p))) / mean(train.map(p => p.w**2))
  const C1 = fitSlope(p => p.input[1])
  const C2 = fitSlope(p => p.output[1])
  const parameters = {R,L,Cp,C1,C2}
  check(Object.values(parameters).every(Number.isFinite),'Nonfinite pi parameters')
  check(Math.min(Cp,C1,C2) >= -1e-21,'Negative capacitance. Verify the topology and reference plane')
  for (const k of ['Cp','C1','C2']) parameters[k] = Math.max(0,parameters[k])
  const baseline = {...fitBridge(train,false),C1:0,C2:0}
  const predict = params => transform(net, (_,f) => piModel(f,net.z0,params))
  const model = predict(parameters)
  const simple = predict(baseline)
  const metrics = n => ({fit:errors(net,n,0,cut),holdout:errors(net,n,cut,net.points.length)})
  return {model,report:{lastFitHz,parameters,baseline,pi:metrics(model),rl:metrics(simple)}}
}
