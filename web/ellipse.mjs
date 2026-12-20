import { tau } from '../src/complex.mjs'
import { context, label, segment, compact, ink } from './plots.mjs'

// Both axes use the same RI scale. Limit the viewport to protect the nominal
// ellipse from extreme tails, and return the count of clipped preview points.
export function ellipsePlot(canvas,term,cloud) {
  const {ctx,w,h} = context(canvas)
  const {major,minor,angleDeg,rank} = term.ellipse95
  const side = Math.min(w-83,h-58)
  if (side < 20) return 0
  const cx = w/2+12, cy = h/2-3
  const limit = major ? 1.5*major : 1
  const exponent = Math.floor(Math.log10(limit))
  const unit = 10**exponent
  const half = side/2, pixels = half/limit
  const left = cx-half, right = cx+half, top = cy-half, bottom = cy+half
  for (let i = -2; i <= 2; i++) {
    const x = cx+i*half/2, y = cy-i*half/2
    const color = i === 0 ? '#607884' : '#283943'
    segment(ctx,x,top,x,bottom,color)
    segment(ctx,left,y,right,y,color)
    const tick = compact(i*limit/(2*unit),3)
    if (side > 210 || i%2 === 0) {
      label(ctx,left-6,y+4,tick,'right')
      label(ctx,x,bottom+17,tick)
    }
  }
  label(ctx,cx,top-10,'ΔIm  × 10^'+exponent)
  label(ctx,cx,bottom+33,'ΔRe  × 10^'+exponent)
  let clipped = 0
  const [x0,y0] = term.nominal
  ctx.save()
  ctx.beginPath()
  ctx.rect(left,top,side,side)
  ctx.clip()
  ctx.fillStyle = '#86b9ff83'
  for (const [x,y] of cloud) {
    if (Math.abs(x-x0) > limit || Math.abs(y-y0) > limit) { clipped++; continue }
    ctx.beginPath()
    ctx.arc(cx+(x-x0)*pixels,cy-(y-y0)*pixels,1.75,0,tau)
    ctx.fill()
  }
  ctx.translate(cx,cy)
  ctx.rotate(-angleDeg*Math.PI/180)
  ctx.strokeStyle = ink[0]
  ctx.lineWidth = 2
  ctx.beginPath()
  if (rank === 2) ctx.ellipse(0,0,pixels*major,pixels*minor,0,0,tau)
  if (rank === 1) {
    ctx.moveTo(-major*pixels,0)
    ctx.lineTo(major*pixels,0)
  }
  ctx.stroke()
  ctx.restore()
  segment(ctx,cx-6,cy,cx+6,cy,ink[1])
  segment(ctx,cx,cy-6,cx,cy+6,ink[1])
  return clipped
}
