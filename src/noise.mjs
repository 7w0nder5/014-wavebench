import { abs, add, check, mul } from './complex.mjs'
import { deembed } from './network.mjs'
import { channels } from './measure.mjs'

// At a fixed frequency, differentiate the inverse with the fixtures held fixed.
// dD = A dM Bᵀ. A and B have form [[k, 0], [-t, 1]] for the left removal.
// A right removal reverses both axes and premultiplies by [[1,-v],[0,q]].
// The RMS gain of one output is the product of the corresponding row norms.
function rowNorms([k,t], right) {
  if (!right) return [abs(k), Math.hypot(1,abs(t))]
  const [q,v] = right
  return [Math.hypot(abs(add(k,mul(v,t))),abs(v)),abs(q)*Math.hypot(1,abs(t))]
}

export function fixtureNoise(measured, left, right, detail = false) {
  const thresholdDb = 20
  let worst = null, run = null, above = 0
  const intervals = [], samples = []
  const gainDbByChannel = Array.from({length:measured.ports**2},() => new Float64Array(measured.points.length))
  let index = 0
  const net = deembed(measured,left,right,(f,a,b) => {
    const [x,y] = rowNorms(a.row,b?.row)
    const [u,v] = rowNorms(a.col,b?.col)
    const gains = measured.ports === 1 ? [x*u] : [x*u,y*u,x*v,y*v]
    for (let j = 0; j < gains.length; j++) {
      check(gains[j] > 0 && Number.isFinite(gains[j]),'Invalid noise gain')
      gainDbByChannel[j][index] = 20*Math.log10(gains[j])
    }
    const gain = Math.max(...gains)
    const gainDb = gainDbByChannel[gains.indexOf(gain)][index++]
    if (!worst || gain > worst.gain) worst = {f,channel:channels[gains.indexOf(gain)],gain,gainDb}
    if (gainDb >= thresholdDb) {
      if (!run) {
        run = {start:f,stop:f,samples:0}
        intervals.push(run)
      }
      run.stop = f
      run.samples++
      above++
    } else run = null
    if (detail) samples.push({f,gains,leftDenominator:a.denominator,leftTransmission:a.transmission,
      rightDenominator:b?.denominator,rightTransmission:b?.transmission})
  })
  const summary = {worst,thresholdDb,above,intervals}
  return {net,summary,gainDbByChannel,...(detail ? {samples} : {})}
}

export function noiseCsv(net, gainDbByChannel) {
  const names = channels.slice(0,net.ports**2)
  const header = ['Hz',...names.map(name => name+'_gain_dB')].join(',')
  const rows = net.points.map(({f},i) => [f,...gainDbByChannel.map(column => column[i])].join(','))
  return [header,...rows].join('\n')+'\n'
}
