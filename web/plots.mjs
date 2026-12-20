import { abs, check, reflection, tau } from '../src/complex.mjs'
import { level, phaseDeg, delays } from '../src/measure.mjs'

export const ink = ['#62e4c2','#ffb672','#b296fc','#83baff']
const muted = '#95acb6'
const gridColor = '#293a43'
const mono = '12px Consolas, monospace'
export const compact = (v, d = 4) => Number(v.toPrecision(d)).toString()
export function freqUnit(f) {
  return f >= 1e9 ? [1e9,'GHz'] : f >= 1e6 ? [1e6,'MHz'] : f >= 1e3 ? [1e3,'kHz'] : [1,'Hz']
}
export function frequency(f, d = 6) {
  const [k,u] = freqUnit(f)
  return compact(f/k,d)+' '+u
}
export function context(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight
  const ratio = Math.min(window.devicePixelRatio || 1, 3)
  canvas.width = Math.round(w*ratio)
  canvas.height = Math.round(h*ratio)
  const ctx = canvas.getContext('2d')
  ctx.scale(ratio,ratio)
  ctx.font = mono
  ctx.lineJoin = ctx.lineCap = 'round'
  return {ctx, w, h}
}
function stroke(ctx, color, width = 1) {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}
export function segment(ctx, x1, y1, x2, y2, color = gridColor) {
  ctx.beginPath()
  ctx.moveTo(x1,y1)
  ctx.lineTo(x2,y2)
  stroke(ctx,color)
}
export function label(ctx, x, y, text, align = 'center', color = muted) {
  ctx.textAlign = align
  ctx.fillStyle = color
  ctx.fillText(text,x,y)
}
function dot(ctx, x, y, color) {
  ctx.beginPath()
  ctx.arc(x,y,4.6,0,tau)
  ctx.fillStyle = color
  ctx.fill()
  stroke(ctx,'#101c20',1.8)
}
// Keep the grid and the traces as pixels while the marker moves. The callback
// is replaced on resize and on every trace, band, model or reference change.
function markerLayer(ctx) {
  const base = document.createElement('canvas')
  base.width = ctx.canvas.width
  base.height = ctx.canvas.height
  base.getContext('2d').drawImage(ctx.canvas,0,0)
  return () => {
    ctx.save()
    ctx.resetTransform()
    ctx.globalCompositeOperation = 'copy'
    ctx.drawImage(base,0,0)
    ctx.restore()
  }
}
function nice(x) {
  const s = 10**Math.floor(Math.log10(x))
  return [1,2,2.5,5,10].find(t => t*s >= x)*s
}

export function frame(canvas, {x0,x1,low,high,unit,yUnit,regions = [],pins = [],limit = null}, seriesList, marker, band) {
  const {ctx,w,h} = context(canvas)
  const left = 52, right = w-14, bottom = h-31, top = 23
  const step = nice((high-low)/5.5)
  low = Math.floor(low/step)*step
  high = Math.ceil(high/step)*step
  const X = x => x0 === x1 ? (left+right)/2 : left+(right-left)*(x-x0)/(x1-x0)
  const Y = y => bottom-(bottom-top)*(y-low)/(high-low)
  const n = Math.max(2,Math.min(8, Math.floor((right-left)/84)))
  for (const [a,b] of regions) {
    if (a >= x1 || b <= x0) continue
    const l = X(Math.max(a,x0)), r = X(Math.min(b,x1))
    ctx.fillStyle = '#ffb67217'
    ctx.fillRect(l,top,r-l,bottom-top)
    if (a >= x0) segment(ctx,l,top,l,bottom,'#ffb6729c')
    if (b <= x1) segment(ctx,r,top,r,bottom,'#ffb6729c')
  }
  if (band) {
    ctx.fillStyle = '#6ce7c010'
    ctx.fillRect(X(band[0]),top,X(band[1])-X(band[0]),bottom-top)
  }
  for (let i = 0; i <= n; i++) {
    if (x0 === x1 && i) break
    const v = x0+(x1-x0)*i/n, x = X(v)
    segment(ctx,x,top,x,bottom)
    label(ctx,x,bottom+21,compact(v,5),i === n ? 'right' : 'center')
  }
  label(ctx,5,bottom+21,unit,'left')
  for (let i = 0; i < 14; i++) {
    const y = low+i*step
    if (y > high + step/2) break
    segment(ctx,left,Y(y),right,Y(y),Math.abs(y)<step/1000 ? '#405460' : gridColor)
    label(ctx,left-10,Y(y)+4,compact(Math.abs(y)<step/1000 ? 0 : y), 'right')
  }
  label(ctx,left-10,11,yUnit,'right')
  if (limit !== null && limit >= low && limit <= high) {
    ctx.setLineDash([5,5])
    segment(ctx,left,Y(limit),right,Y(limit),'#ff9488')
    ctx.setLineDash([])
  }
  ctx.save()
  ctx.beginPath()
  ctx.rect(left-1,top-2,right-left+2,bottom-top+4)
  ctx.clip()
  for (const {xs,ys,color,dashed,fill,phase} of seriesList) {
    ctx.beginPath()
    let pen = false
    for (let i = 0; i < xs.length; i++) {
      const v = ys[i]
      if (v === null) { pen = false; continue }
      const x = X(xs[i]), y = Y(v)
      if (pen && !(phase && Math.abs(v-ys[i-1]) > 180)) ctx.lineTo(x,y)
      else ctx.moveTo(x,y)
      pen = true
    }
    ctx.setLineDash(dashed ? [5,4] : [])
    ctx.globalAlpha = dashed ? 0.65 : 1
    stroke(ctx,color,dashed ? 1.5 : 2.15)
    if (fill) {
      ctx.lineTo(right,bottom)
      ctx.lineTo(left,bottom)
      ctx.closePath()
      const gradient = ctx.createLinearGradient(0,top,0,bottom)
      gradient.addColorStop(0,color+'23')
      gradient.addColorStop(1,color+'00')
      ctx.fillStyle = gradient
      ctx.fill()
    }
    ctx.globalAlpha = 1
    ctx.setLineDash([])
  }
  ctx.restore()
  for (const {x,y,text} of pins) {
    if (x < x0 || x > x1) continue
    dot(ctx,X(x),Y(y),ink[1])
    label(ctx,X(x),Y(y)-11,text,'center',ink[1])
  }
  const invert = px => x0+(x1-x0)*Math.max(0,Math.min(1,(px-left)/(right-left)))
  if (marker === null) return {invert}
  const restore = markerLayer(ctx)
  function mark(index) {
    restore()
    const x = X(seriesList.find(t => !t.dashed).xs[index])
    ctx.setLineDash([4,5])
    segment(ctx,x,top,x,bottom,'#c4e2df99')
    ctx.setLineDash([])
    label(ctx,x,top-8,'M', 'center','#e1fff9')
    for (const row of seriesList) {
      if (row.dashed) continue
      const v = row.ys[index]
      if (v !== null && v >= low && v <= high) dot(ctx,x,Y(v),row.color)
    }
  }
  mark(marker.index)
  return {invert,mark}
}

const cache = new WeakMap()
export function samples(net, mode, j) {
  if (!cache.has(net)) cache.set(net,new Map())
  const data = cache.get(net)
  const key = mode+j
  if (!data.has(key)) {
    const arr = mode === 'delay' ? delays(net,j).map(t => t === null ? null : t*1e9)
      : net.points.map(p => mode === 'mag' ? level(p.s[j]) : phaseDeg(p.s[j]))
    data.set(key,arr)
  }
  return data.get(key)
}
export function responsePlot(canvas, state) {
  const {net, overlay, mode, active, index, band} = state
  const first = net.points[0].f, last = net.points.at(-1).f
  const [k,unit] = freqUnit(last)
  const traces = []
  let low = Infinity, high = -Infinity
  for (const data of [overlay,net]) {
    if (!data) continue
    const xs = data.points.map(p => p.f/k)
    for (const j of active) {
      const ys = samples(data,mode,j)
      for (let i = 0; i < ys.length; i++) {
        if (ys[i] !== null && xs[i] >= first/k && xs[i] <= last/k) {
          low = Math.min(low,ys[i])
          high = Math.max(high,ys[i])
        }
      }
      traces.push({xs,ys,color:ink[j],dashed:data !== net,phase:mode === 'phase',fill:data === net && mode === 'mag' && (j === 1 || net.ports === 1)})
    }
  }
  if (!Number.isFinite(low)) { low = -1; high = 1 }
  if (mode === 'mag') {
    low = Math.min(-20,Math.max(-100,low))
    high = Math.max(0,high)
    if (!traces.some(t => t.ys.some(y => y > -100))) low = -300
  } else if (mode === 'phase') {
    low = -180; high = 180
  } else if (high-low < 1e-6) {
    low -= 0.5; high += 0.5
  }
  const {invert,mark} = frame(canvas, {x0:first/k,x1:last/k,low,high,unit,
    yUnit:{mag:'dB',phase:'deg',delay:'ns'}[mode]}, traces,
    {index}, band?.map(f => f/k))
  return {invert:px => k * invert(px),mark}
}

export function smithPlot(canvas, {net, overlay, port, index}) {
  const {ctx,w,h} = context(canvas)
  const x = w/2, y = h/2
  const radius = Math.max(1,Math.min(w,h)/2-17)
  let extent = 1
  for (const data of [net,overlay]) if (data)
    for (const p of data.points) extent = Math.max(extent,abs(p.s[port]))
  const r = radius/extent
  const xy = ([a,b]) => [x+r*a,y-r*b]
  const circle = (a,b,t,color) => {
    ctx.beginPath()
    ctx.arc(a,b,t,0,tau)
    stroke(ctx,color)
  }
  circle(x,y,r,'#49616c')
  ctx.save()
  ctx.clip()
  segment(ctx,x-r,y,x+r,y,'#435965')
  for (const k of [0.2,0.5,1,2,5]) {
    circle(x+r*k/(1+k),y,r/(1+k),gridColor)
    circle(x+r,y-r/k,r/k,gridColor)
    circle(x+r,y+r/k,r/k,gridColor)
  }
  ctx.restore()
  ctx.font = '10.5px Consolas,monospace'
  if (r > 50) {
    for (const k of [0,0.2,0.5,1,2,5]) {
      const [a,b] = xy(reflection([k,0],1))
      label(ctx,a,b-4,String(k))
    }
    for (const k of [-2,-1,-0.5,0.5,1,2]) {
      const [a,b] = reflection([0,k],1)
      label(ctx,x+a*(r+11),y-b*(r+10)+3,(k>0?'+':'')+k)
    }
  }
  for (const item of [overlay,net]) {
    if (!item) continue
    const color = ink[port]
    ctx.setLineDash(item === net ? [] : [4,4])
    ctx.globalAlpha = item === net ? 1 : 0.5
    ctx.beginPath()
    item.points.forEach((p,i) => {
      const [u,v] = xy(p.s[port])
      if (!i) ctx.moveTo(u,v)
      else ctx.lineTo(u,v)
    })
    stroke(ctx,color,item === net ? 2.15 : 1.4)
  }
  ctx.setLineDash([])
  ctx.globalAlpha = 1
  const restore = markerLayer(ctx)
  function mark(i) {
    restore()
    dot(ctx,...xy(net.points[i].s[port]),'#f4feff')
  }
  mark(index)
  function invert(px,py) {
    let result = 0, best = Infinity
    net.points.forEach((p,i) => {
      const [u,v] = xy(p.s[port])
      const d = (px-u)**2 + (py-v)**2
      if (d < best) { best = d; result = i }
    })
    return result
  }
  return {invert,mark}
}

// Retain the extrema of every horizontal bucket in their original order. This
// bounds canvas work without skipping a narrow return between display pixels.
export function envelopePlot(canvas, amplitude, r, focus, gateRange, compare) {
  const dt = r.dt*1e9
  const n = amplitude.length
  const margin = Math.ceil(8*r.inverseSpan/r.dt)
  const bins = r.peaks.map(p => p.bin)
  if (compare) bins.push(...compare.report.peaks.map(p => p.bin))
  const first = focus && bins.length ? Math.max(0,Math.min(...bins)-margin) : 0
  const last = focus && bins.length ? Math.min(n-1,Math.max(...bins)+margin) : n-1
  const step = Math.max(1,Math.ceil((last-first+1)/Math.max(1,canvas.clientWidth)))
  function bucket(amplitude, dashed) {
    const xs = [], ys = []
    function point(i) {
      xs.push(i*dt)
      ys.push(amplitude[i])
    }
    for (let i = first; i <= last; i += step) {
      let lo = i, hi = i
      for (let j = i+1; j <= last && j < i+step; j++) {
        if (amplitude[j] < amplitude[lo]) lo = j
        if (amplitude[j] > amplitude[hi]) hi = j
      }
      if (i === first && lo !== first && hi !== first) point(first)
      point(Math.min(lo,hi))
      if (lo !== hi) point(Math.max(lo,hi))
    }
    if (xs.at(-1) !== last*dt) point(last)
    return {xs,ys,color:dashed ? ink[3] : ink[0],fill:!dashed,dashed}
  }
  const series = [bucket(amplitude,false)]
  if (compare) series.unshift(bucket(compare.amplitude,true))
  const regions = []
  if (gateRange) {
    const [center,width] = gateRange
    for (const k of [-1,0,1]) {
      const mid = center+k*r.period*1e9
      regions.push([mid-width/2,mid+width/2])
    }
  }
  const pins = r.peaks.map((p,i) => ({x:p.bin*dt,y:p.amplitude,text:'P'+(i+1)}))
  return frame(canvas,{x0:first*dt,x1:last*dt,low:0,high:Math.max(r.peakAmplitude,compare?.report.peakAmplitude||0)*1.12||1,
    unit:'ns',yUnit:'|h|',regions,pins},series,null)
}

export function gainPlot(canvas, net, gains, index, limit) {
  const [scale,unit] = freqUnit(net.points.at(-1).f)
  const xs = net.points.map(p => p.f/scale)
  let low = 0, high = 0
  const traces = gains.map((ys,j) => {
    for (const y of ys) { low = Math.min(y,low); high = Math.max(y,high) }
    return {xs,ys,color:ink[j]}
  })
  const pad = Math.max(0.5,0.05*(high-low))
  const {invert,mark} = frame(canvas,{x0:xs[0],x1:xs.at(-1),low:low-pad,high:high+pad,unit,yUnit:'dB',limit},
    traces,{index})
  return {invert:px => invert(px)*scale,mark}
}
