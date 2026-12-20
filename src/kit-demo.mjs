import { add, check, div, mul, one, polar, reflection, sub, tau, zero } from './complex.mjs'
import { loadDemo } from './lab.mjs'
import { transform } from './network.mjs'
import { normalStream } from './uncertainty.mjs'
import { packKit } from './oneport.mjs'

// Synthetic definitions at the DUT plane. Offset length is a one-way delay.
export function kitDemo(mode='multi') {
  check(['ideal','defined','multi'].includes(mode),'Unknown standard model')
  const dut = loadDemo()
  const normal = normalStream(14023)
  function response(name,model) {
    return {...transform(dut,(_,f)=>[model(tau*f)]),name:name+'.s1p'}
  }
  function measured(net,name) {
    return {...transform(net,([g],f)=>{
      const d = polar(.035,-tau*f*.13e-9)
      const b = polar(.095,tau*f*.032e-9)
      const t = polar(.82,-tau*f*.31e-9)
      const rms = .00035/Math.SQRT2
      return [add(add(d,div(mul(t,g),sub(one,mul(b,g)))),[rms*normal(),rms*normal()])]
    }),name:name+'-measured.s1p'}
  }
  const offset = (g,w,ps,loss)=>mul(g,polar(10**(-loss/20),-2*w*ps*1e-12))
  const rows = [
    ['open',w=>offset(reflection([0,-1/(w*55e-15)],50),w,11,.045)],
    ['short',w=>offset(reflection([.035,w*28e-12],50),w,9,.032)],
    ['load',w=>reflection([50.3,w*65e-12],50)],
    ['delay',w=>offset([-1,0],w,57,.12)],
    ['verify',w=>reflection([30,w*2.8e-9],50)]
  ].map(([name,model])=>{
    const definition = response(name+'-defined',model)
    return {role:name==='verify'?'check':'fit',definition,measured:measured(definition,name)}
  })
  if (mode!=='multi') rows.splice(3,1)
  if (mode==='ideal') [one,[-1,0],zero].forEach((value,i)=>{
    rows[i].definition = response(['open','short','load'][i]+'-ideal',()=>value)
  })
  return {raw:measured(dut,'dut'),dut,rows,kit:packKit(rows)}
}
