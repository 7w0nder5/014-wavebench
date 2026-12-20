import { check, tau } from './complex.mjs'

// Connect the parts in source-to-load order. Each shunt terminates at ground.
export function components({spec,parts}) {
  let cursor = 'in'
  const serial = {L:0, C:0}
  return parts.map((p,i) => {
    const node = cursor
    if (p.branch === 'series') cursor = 'n'+(i+1)
    const end = p.branch === 'series' ? cursor : '0'
    const q = p.type === 'L' ? spec.qL : spec.qC
    const u = tau * spec.center * p.value
    const resistance = (p.type === 'L' ? u : 1/u) / q
    return {...p,ref:p.type+(++serial[p.type]),node,end,q,resistance}
  })
}

export function bom(model) {
  const rows = components(model).map(p =>
    [p.ref,p.stage,p.branch,p.node,p.end,p.value,p.type === 'L'?'H':'F',p.q,p.resistance].join(','))
  return ['ref,stage,branch,from,to,value_SI,unit,Q,ESR_at_f0_ohm',...rows,''].join('\r\n')
}

// 2 V AC Thevenin source: incident voltage 1 V, V(out) = S21, V(in) - 1 = S11.
// wrdata includes frequency plus real and imaginary parts of both voltages.
export function spice(model) {
  const {net, spec} = model
  check(spec.loss === 'esr','SPICE requires fixed ESR at the design frequency')
  const parts = components(model)
  const out = parts.filter(p => p.branch === 'series').at(-1).end
  const text = ['WaveBench Butterworth '+spec.kind+' order '+spec.order,
    '* Fixed ESR at '+spec.center+' Hz. V(in)-1 = S11 and V('+out+') = S21.',
    'Vsource src 0 DC 0 AC 2','Rsource src in '+spec.z0]
  for (const p of parts) {
    const middle = 'x'+p.ref
    if (p.resistance) text.push('R'+p.ref+' '+p.node+' '+middle+' '+p.resistance)
    text.push(p.ref+' '+(p.resistance ? middle : p.node)+' '+p.end+' '+p.value)
  }
  text.push('Rload '+out+' 0 '+spec.z0,
    '.ac lin '+net.points.length+' '+net.points[0].f+' '+net.points.at(-1).f,
    '.control','set numdgt=15','set wr_singlescale','run',
    'wrdata wavebench-ac.dat v(in) v('+out+')','quit','.endc','.end','')
  return text.join('\n')
}

function symbol(type, x, y, vertical) {
  const drawing = type === 'L' ?
    'M-43 0H-24a6 7 0 0 1 12 0a6 7 0 0 1 12 0a6 7 0 0 1 12 0a6 7 0 0 1 12 0H43' :
    'M-43 0H-5M-5 -15V15M5 -15V15M5 0H43'
  return '<path transform="translate('+x+' '+y+') rotate('+(vertical ? 90 : 0)+')" d="'+drawing+'"/>'
}
export function schematic(model) {
  const parts = components(model)
  let x = 50
  const lines = [], labels = []
  const wire = (a,b) => lines.push('<path d="M'+a+' 83H'+b+'"/>')
  const caption = (a,b,s,fill='#d9f3f3') => labels.push('<text x="'+a+'" y="'+b+'" fill="'+fill+'">'+s+'</text>')
  caption(23,88,'IN')
  for (const p of parts) {
    const sh = p.branch === 'shunt'
    const u = x + 59
    const value = p.type === 'L' ? Number((p.value*1e9).toPrecision(4))+' nH' : Number((p.value*1e12).toPrecision(4))+' pF'
    wire(x,sh ? x+118 : u-43)
    if (!sh) wire(u+43,x+118)
    lines.push(symbol(p.type,u,sh ? 126 : 83,sh))
    if (sh) lines.push('<circle cx="'+u+'" cy="83" r="3" fill="#6deac7"/>'+
      '<path d="M'+(u-12)+' 169h24m-20 5h16m-12 5h8"/>')
    caption(u,sh ? 201 : 27,p.ref,'#ffb672')
    caption(u,sh ? 222 : 48,value)
    x += 118
  }
  caption(x+28,88,'OUT')
  const w = x+58
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+w+' 245" width="'+w+'" height="245" role="img" aria-label="LC ladder">'+
    '<rect width="100%" height="100%" rx="10" fill="#0c161c"/>'+
    '<g stroke="#6deac7" stroke-width="2" stroke-linecap="round" fill="none">'+lines.join('')+'</g>'+
    '<g text-anchor="middle" font-family="Consolas, monospace" font-size="14">'+labels.join('')+'</g></svg>'
}
