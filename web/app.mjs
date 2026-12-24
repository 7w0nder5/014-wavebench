import { bindFinder, findButton, labEnglish, rememberLanguage } from './finder.mjs'
import { abs, check, impedance } from '../src/complex.mjs'
import { repeatDemo, repeatPoint } from '../src/repeat.mjs'
import { repeatLab } from './repeat.mjs'
import { kitDemo } from '../src/kit-demo.mjs'
import { kitInput } from '../src/oneport.mjs'
import { kitLab } from './kit.mjs'
import { uncertaintyInput } from '../src/covariance.mjs'
import { uncertaintyLab } from './uncertainty.mjs'
import { fixtureNoise, noiseCsv } from '../src/noise.mjs'
import { extend, renormalize } from '../src/network.mjs'
import { channels, nearest, vswr, screen, inspect, halfPower, calibrate, csv } from '../src/measure.mjs'
import { parseTouchstone, touchstone, fileLimit, numberToken } from '../src/touchstone.mjs'
import { analyzeEcho, distance, echoCsv, gate } from '../src/time.mjs'
import { applyMatch, design } from '../src/match.mjs'
import { filter, loadDemo, fixtureDemo, cableDemo, oslDemo, sensitivity } from '../src/lab.mjs'
import { bom, spice, schematic } from '../src/circuit.mjs'
import { coilDemo, extractCoil } from '../src/extract.mjs'
import { compact, frequency, ink, samples, envelopePlot, gainPlot, responsePlot, smithPlot } from './plots.mjs'

const $ = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
let english = labEnglish()
const tr = (zh,en) => english ? en : zh
const fmt = (x, d = 2) => x === null ? '—' : Math.abs(x) >= 1e6 ? x.toExponential(2) : x.toFixed(d)
const pct = x => fmt(x*100,1)+'%'
const hz = x => frequency(x,6)
const mhz = x => Number((x/1e6).toPrecision(15))
const dbText = x => (x <= -300 ? '≤−300' : fmt(x))+' dB'
const textZ = z => z ? fmt(z[0]) + (z[1] < 0 ? ' − j' : ' + j') + fmt(Math.abs(z[1])) : '∞'
const write = (id,text) => { $(id).textContent = text }
const html = (id,markup) => { $(id).innerHTML = markup }
const listen = (id,event,fn) => $(id).addEventListener(event,fn)
const press = (selector,fn) => all(selector).forEach(e => e.setAttribute('aria-pressed', String(fn(e))))
const field = (label,id,value,step='any') =>
  '<label>'+label+'<input id="'+id+'" type="number" step="'+step+'" value="'+value+'"></label>'
const choose = (label,id,rows) => '<label>'+label+'<select id="'+id+'">'+
  rows.map(([key,title]) => '<option value="'+key+'">'+title+'</option>').join('')+'</select></label>'
const button = (id,label,primary=false) => '<button id="'+id+'" class="'+(primary?'primary':'')+'">'+label+'</button>'
const hint = text => '<p class="hint">'+text+'</p>'
const pairSummary = rows => '<div class="summary">'+rows.map(([key,value]) =>
  '<div><span class="label">'+key+'</span><strong>'+value+'</strong></div>').join('')+'</div>'
const asTable = (names,rows) => '<div class="table"><table><thead><tr>'+names.map(s => '<th>'+s+'</th>').join('')+
  '</tr></thead><tbody>'+rows.map(row => '<tr>'+row.map(v => '<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'
const val = id => numberToken($(id).value)
function message(text = '', error = false) {
  const target = $(error ? 'errors' : 'notice')
  target.hidden = !text
  target.textContent = text
}
function protect(fn, upper = false) {
  return async event => {
    try {
      message('', !upper)
      await fn(event)
    } catch (err) {
      message((upper ? tr('操作失败 · ','Error · ') : '') + err.message, !upper)
    }
  }
}
const click = (id,fn,upper) => listen(id,'click',protect(fn,upper))

const demos = {
  filter:['2.45 GHz 带通滤波器','2.45 GHz bandpass filter',() => filter().net,'band'],
  load:['天线等效负载','Antenna equivalent',loadDemo,'match'],
  cable:['电缆双回波','Two cable echoes',cableDemo,'echo'],
  coil:['电感与寄生电容','Inductor parasitics',coilDemo,'extract'],
  fixture:['带夹具的滤波器','Filter with fixtures',() => fixtureDemo().raw,'cal'],
  repeat:['重复扫频 · 12 次','Twelve repeated sweeps',repeatDemo,'repeat'],
  kit:['非理想标准件','Nonideal standards',()=>kitDemo().raw,'kit'],
  osl:['单端口校准','One-port calibration',() => oslDemo().raw,'cal']
}
const state = {mode:'mag', active:[0,1], port:0, index:0, net:null, tab:'band', overlay:null,
  band:null, origin:'demo', demo:'filter', history:[], spec:null, lastReport:null, steps:[]}
let plotView, smithView, gainView, drawEcho, uncertaintyView, repeatView, ticket = 0
const uncertaintyContexts = new WeakMap()
const uncertaintyPrefs = new WeakMap()
const repeatGroups = new WeakMap()
const repeatPreferences = new WeakMap()
const kitPreferences = new WeakMap()
let kitView
const title = () => state.demo ? demos[state.demo][english ? 1 : 0] : state.net.name
function refreshLabels() {
  document.documentElement.lang = english ? 'en' : 'zh-CN'
  for (const e of all('[data-en]')) {
    if (!e.dataset.zh) e.dataset.zh = e.textContent
    e.textContent = english ? e.dataset.en : e.dataset.zh
  }
  write('language',english ? '中' : 'EN')
  $('lab-find')?.remove()
  $('language').insertAdjacentHTML('beforebegin',findButton(english))
  $('example').replaceChildren(new Option(tr('载入示例','Examples'),''),...Object.entries(demos).map(([k,d]) =>
    new Option(d[english ? 1 : 0], k)))
}
function heading() {
  const {net,origin} = state
  const source = {
    demo:tr('仿真示例','SIMULATION'), file:tr('本地文件','LOCAL FILE'),
    processed:tr('处理结果','PROCESSED'), design:tr('电路仿真','CIRCUIT MODEL')
  }[origin]
  write('source',source+'   /   S'+net.ports+'P')
  write('name',title())
  const lesson = state.demo === 'fixture' || state.demo === 'osl'
  $('lesson').hidden = !lesson
  if (lesson) {
    const fx = state.demo === 'fixture'
    const question = fx ? tr('夹具引入了多少损耗？','How much loss comes from the fixtures?') :
      tr('校准如何改变阻抗？','How does calibration change impedance?')
    const action = fx ? tr('移除夹具','De-embed') : tr('应用 OSL 校准','Apply OSL')
    html('lesson','<div><strong>'+question+'</strong><span>'+
      tr('处理后，虚线保留原始曲线。','The dashed line preserves the original sweep.')+'</span></div>'+
      button('quick',action,true))
    click('quick',() => {
      state.tab = 'cal'
      renderTab()
      $(fx ? 'strip' : 'osl').click()
    },true)
  }
  const noise = state.steps.at(-1)?.noise
  $('gainPanel').hidden = !noise || !state.gainOpen
  if (noise) {
    const {worst,above,thresholdDb} = noise
    $('lesson').hidden = false
    html('lesson','<div><strong>'+tr('最大噪声增益','Peak noise gain')+' · '+worst.channel+' '+
      fmt(worst.gain)+'× @ '+hz(worst.f)+'</strong><span>'+
      tr('各通道独立等强小扰动，夹具固定。','Independent equal RMS errors with fixed fixtures. ')+
      '<b class="'+(above?'warn':'')+'">≥ '+thresholdDb+' dB · '+above+tr(' 点',' samples')+'</b></span></div>'+
      '<div class="bar">'+button('gainToggle',tr('噪声曲线','Noise plot'))+
      button('worstNoise',tr('定位该频点','Go to peak'))+button('openUncertainty',tr('不确定度','Uncertainty'))+'</div>')
    click('openUncertainty',() => {
      state.tab = 'uncertainty'
      renderTab()
      $('work').scrollIntoView({block:'start'})
    },true)
    $('gainToggle').setAttribute('aria-expanded',String(!!state.gainOpen))
    $('gainToggle').setAttribute('aria-controls','gainPanel')
    click('gainToggle',() => {
      state.gainOpen = !state.gainOpen
      $('gainToggle').setAttribute('aria-expanded',String(state.gainOpen))
      $('gainPanel').hidden = !state.gainOpen
      drawGain()
    },true)
    click('worstNoise',() => {
      state.port = ['S22','S12'].includes(worst.channel) ? 3 : 0
      const j = channels.indexOf(worst.channel)
      if (!state.active.includes(j)) state.active.push(j)
      heading()
      draw()
      setMarker(nearest(net,worst.f))
    },true)
  }
  write('meta',[hz(net.points[0].f)+' – '+hz(net.points.at(-1).f),net.points.length+tr(' 个频点',' points'),
    compact(net.z0,6)+' Ω'].join('   ·   '))
  $('undo').disabled = !state.history.length
  $('ports').hidden = net.ports === 1
  press('[data-mode]',e => e.dataset.mode === state.mode)
  press('[data-port]',e => +e.dataset.port === state.port)
  $('slider').max = net.points.length-1
  write('lo',hz(net.points[0].f))
  write('hi',hz(net.points.at(-1).f))
  html('traces',channels.slice(0,net.ports**2).map((name,j) =>
    '<button data-trace="'+j+'" aria-pressed="'+state.active.includes(j)+'"><b style="--trace:'+ink[j]+'"></b>'+name+'</button>').join(''))
  if (state.overlay) {
    const e = document.createElement('button')
    e.className = 'overlay'
    e.textContent = '┄ '+state.overlay.name+' ×'
    e.title = tr('移除对比','Remove overlay')
    e.onclick = () => { state.overlay = null; heading(); draw() }
    $('traces').append(e)
  }
}
function drawGain(markerOnly = false) {
  const canvas = $('gainPlot')
  if ($('gainPanel').hidden || !canvas.clientWidth || !canvas.clientHeight) { gainView = null; return }
  const {net,index,gains} = state
  const threshold = state.steps.at(-1).noise.thresholdDb
  if (markerOnly && gainView) gainView.mark(index)
  else gainView = gainPlot(canvas,net,gains,index,threshold)
  html('gainValues','<span class="teal">'+hz(net.points[index].f)+'</span>'+gains.map((column,j) =>
    '<span><b style="--trace:'+ink[j]+'"></b>'+channels[j]+' <span class="'+(column[index] >= threshold ? 'warn' : '')+
    '">'+fmt(column[index])+' dB</span></span>').join(''))
}
click('gainPlot',e => {
  if (gainView) setMarker(nearest(state.net,gainView.invert(e.clientX-$('gainPlot').getBoundingClientRect().left)))
},true)
click('gainCsv',() => download('wavebench-noise.csv',noiseCsv(state.net,state.gains),'text/csv'),true)

function draw(markerOnly = false) {
  drawGain(markerOnly)
  const {net,index,port} = state
  const {f,s} = net.points[index]
  const gamma = s[port]
  const z = impedance(gamma,net.z0)
  const visible = ['response','smith'].every(id => $(id).clientWidth && $(id).clientHeight)
  if (!visible) {
    plotView = smithView = null
  } else if (markerOnly && plotView && smithView) {
    plotView.mark(index)
    smithView.mark(index)
  } else {
    plotView = responsePlot($('response'),state)
    smithView = smithPlot($('smith'),state)
  }
  $('slider').value = index
  $('freq').value = mhz(f)
  write('smithInfo',channels[port]+'   ·   |Γ| '+fmt(abs(gamma),4)+'   ·   Z₀ '+compact(net.z0)+' Ω')
  const mode = state.mode
  const unit = {mag:'dB',phase:'°',delay:'ns'}[mode]
  const formatSample = v => v === null ? '—' : mode === 'mag' ? dbText(v) : fmt(v,mode === 'delay' ? 4 : 2)+' '+unit
  const readout = j => [channels[j],formatSample(samples(net,mode,j)[index])]
  const cols = [readout(port)]
  if (net.ports === 2) cols.push(readout(port ? 2 : 1))
  cols.push(['VSWR',abs(gamma) === 1 ? '∞' : fmt(vswr(gamma))],
    ['Z'+(port ? '₂' : '₁'), textZ(z)+' Ω'])
  html('values',cols.map(([k,v]) => '<div><span class="label">'+k+'</span><div class="value">'+
    v.replace(/ (dB|Ω|ns|°)$/, ' <small>$1</small>')+'</div></div>').join(''))
  $('difference').hidden = !state.overlay
  if (state.overlay) {
    const idx = nearest(state.overlay,f)
    const p = state.overlay.points[idx]
    const compare = j => {
      const before = samples(state.overlay,mode,j)[idx], after = samples(net,mode,j)[index]
      let delta = '—'
      if (before !== null && after !== null && (mode !== 'mag' || Math.min(before,after) > -300)) {
        const d = mode === 'phase' ? (after-before+540)%360-180 : after-before
        delta = (d > 0 ? '+' : '')+fmt(d,mode === 'delay' ? 4 : 2)+' '+unit
      }
      return '<span>'+channels[j]+' &nbsp;'+formatSample(before)+' → '+formatSample(after)+' &nbsp;<b>Δ '+delta+'</b></span>'
    }
    html('difference',p.f !== f ? tr('对比数据在此频率没有采样点，不计算差值。','No overlay sample here. No interpolation.') :
      '<span>'+tr('虚线 → 实线','Overlay → Current')+'</span>'+compare(port)+(net.ports===2 ? compare(port?2:1) : ''))
  }
}
function setMarker(index) {
  state.index = index
  if ($('target')) {
    $('target').value = mhz(state.net.points[index].f)
    clearReport()
  }
  draw(true)
  uncertaintyView?.mark(index)
  repeatView?.mark(index)
  kitView?.mark?.(index)
}

function show(net, {demo = '', origin = 'file', overlay = null, tab = 'band', spec = null, retain = false, operation = null, gains = null} = {}) {
  ticket++
  if (retain) {
    const {net:old,origin:prior,demo:oldDemo,index,spec:oldSpec,tab:oldTab} = state
    state.history.push({net:old,origin:prior,demo:oldDemo,index,spec:oldSpec,tab:oldTab,steps:state.steps,echoPrefs:state.echoPrefs,gatePrefs:state.gatePrefs,
      gains:state.gains,gainOpen:state.gainOpen})
    if (state.history.length > 4) state.history.shift()
  } else state.history = []
  const index = retain && operation ? nearest(net,state.net.points[state.index].f) : Math.floor(net.points.length/2)
  state.gatePrefs = null
  if (operation?.op !== 'gate') state.echoPrefs = null
  state.steps = operation ? [...state.steps,operation] : [{origin, input:demo || net.name, spec}]
  Object.assign(state,{net,demo,origin,overlay,index,tab,port:0,spec,band:null,mode:'mag',gains,gainOpen:false,
    active:net.ports === 1 ? [0] : [0,1]})
  message()
  heading()
  renderTab()
}
function showRepeats(group,demo = '') {
  repeatGroups.set(group.mean,group)
  repeatPreferences.set(group.mean,{})
  show(group.mean,{demo,origin:demo ? 'demo' : 'file',tab:'repeat'})
  if (!demo) state.steps[0].files = group.sweeps.map(net => net.name)
}
function example(key) {
  const [, , create, tab] = demos[key]
  if (key === 'repeat') return showRepeats(create(),key)
  show(create(),{demo:key,origin:'demo',tab,spec:key === 'filter' ? filter().spec : null})
}
function processed(net, label, operation, tab = 'band', gains = null) {
  const old = state.net
  show({...net,name:label},{origin:'processed',retain:true,overlay:net.z0 === old.z0 ? old : null,tab,operation,gains})
  message(tr('已应用。可撤销回到上一步。','Applied. Undo restores the previous sweep.'))
}

async function readLocal(file) {
  check(file && file.size <= fileLimit, tr('请选择不超过 24 MiB 的文件','Select a file up to 24 MiB'))
  return parseTouchstone(await file.text(),file.name)
}
async function loadLocal(file, overlay = false) {
  const id = ++ticket
  const net = await readLocal(file)
  if (id !== ticket) return
  if (!overlay) return show(net)
  const ref = state.net
  check(ref.ports === net.ports && ref.z0 === net.z0, tr('叠加需要相同端口数和参考阻抗','Match port count and reference impedance first'))
  check(net.points.at(-1).f >= ref.points[0].f && net.points[0].f <= ref.points.at(-1).f,
    tr('两组数据没有重叠频带','No overlapping frequencies'))
  state.overlay = net
  heading()
  draw()
}

function clearReport() {
  if ($('result')) html('result','')
  state.lastReport = null
  drawEcho = null
  message('',true)
  if (state.band) { state.band = null; draw() }
}
function report(obj, markup) {
  state.lastReport = obj
  html('result',markup)
}
function controls(text, form) {
  html('work',hint(text)+'<div class="row">'+form+'</div><div id="result" aria-live="polite"></div>')
  for (const e of all('#work input,#work select')) e.addEventListener('input',clearReport)
}
function asHz(id,net = state.net) {
  const x = val(id)*1e6
  const f = net.points[nearest(net,x)].f
  return Math.abs(x-f) <= 1e-14*Math.max(1,f) ? f : x
}
function bandTab() {
  const n = state.net
  const center = n.points[state.index].f
  const lesson = state.steps[0].origin === 'demo' && ['filter','fixture'].includes(state.steps[0].input)
  const span = lesson ? 1e8 : (n.points.at(-1).f - n.points[0].f)*0.1
  const two = n.ports === 2
  controls(tr('仅检查频带内已采集的频点。图中浅色区域为检查范围。','Limits apply to acquired points inside the shaded band.'),
    field(tr('起点','Start')+' · MHz','start',mhz(Math.max(n.points[0].f,center-span)))+
    field(tr('终点','Stop')+' · MHz','stop',mhz(Math.min(n.points.at(-1).f,center+span)))+
    field('S11 ≤ dB','rl',-10)+(two ? field('S21 ≥ dB','il',-2) : '')+button('run',tr('检查频带','Check band'),true))
  const overview = inspect(n)
  const execute = () => {
    const r = screen(n, {startHz:asHz('start'),stopHz:asHz('stop'),s11MaxDb:val('rl'),s21MinDb:two ? val('il') : undefined})
    state.band = [r.startHz,r.stopHz]
    const margin = r.worstMarginDb
    const rows = [[tr('采样判定','Samples'),r.pass ? '<span class="good">'+tr('通过','PASS')+'</span>' :
      '<span class="bad">'+tr('超限','FAIL')+'</span>'],[tr('检查点数','Checked'),r.samples],
      [tr('最小裕量','Min margin'),fmt(margin.value)+' dB @ '+hz(margin.f)],
      [tr('全扫频最大奇异值','Sweep σ max'),fmt(overview.peakSigma.value,5)],
      [tr('全扫频无源性超限点','σ > 1.000001'),overview.nonPassive]]
    const bad = r.failing.length ? hint(tr('超限区间','Violations')+' · '+
      r.failing.slice(0,10).map(v => hz(v.start)+' – '+hz(v.stop)).join(' / ')+(r.failing.length>10?' …':''))
      +button('jump',tr('定位最低裕量','Go to worst margin')) : ''
    report(r,pairSummary(rows)+bad)
    if (bad) click('jump',() => setMarker(nearest(n,margin.f)))
    draw()
  }
  click('run',execute)
  execute()
}

function echoTab() {
  const net = state.net
  const single = net.ports === 1
  controls(tr('等间距扫频的复带通包络。反射按往返路程计算，传输按单程计算。','Uniform grid, complex bandpass envelope. Reflection uses the round trip, transmission the one-way path.'),
    choose(tr('通道','Trace'),'channel',channels.slice(0,net.ports**2).map(k => [k,k]))+
    choose(tr('窗函数','Window'),'window',[['hann','Hann'],['rect',tr('矩形','Rectangular')]])+
    field(tr('速度因子','Velocity factor'),'vf',0.66)+
    field(tr('峰值阈值','Threshold')+' · dBc','threshold',-24)+button('run',tr('计算回波','Compute'),true))
  if (state.echoPrefs) {
    for (const [id,v] of Object.entries(state.echoPrefs)) $(id).value = v
  }
  listen('window','change',() => { $('threshold').value = $('window').value === 'hann' ? -24 : -12 })
  const execute = () => {
    const j = channels.indexOf($('channel').value)
    const data = analyzeEcho(net,j,val('vf'),$('window').value,val('threshold'))
    const r = {...data.report,channel:channels[j]}
    state.echoPrefs = {channel:channels[j],vf:r.vf,window:r.window,threshold:r.thresholdDb}
    const ns = x => x === null ? '—' : compact(x*1e9,6)+' ns'
    const gates = single && r.peaks.length > 0
    const centerNs = state.gatePrefs?.centerNs ?? Number((r.peakSeconds*1e9).toPrecision(14))
    const widthNs = state.gatePrefs?.widthNs ?? Number((Math.min(r.period,12*r.inverseSpan)*1e9).toPrecision(14))
    const peakRows = r.peaks.map((p,i) => {
      const stats = '<span class="peakId">P'+(i+1)+'</span><span><b>'+compact(p.meters,5)+' m</b>'+
        '<small>'+ns(p.seconds)+' · <span>'+fmt(p.relativeDb,1)+' dBc</span></small></span>'
      return gates ? '<button class="peak" id="peak'+i+'">'+stats+'</button>' : '<div class="peak">'+stats+'</div>'
    }).join('')
    const previous = state.steps.at(-1)
    const compare = previous.op === 'gate' && state.history.length ?
      analyzeEcho(state.history.at(-1).net,j,r.vf,r.window,r.thresholdDb) : null
    const gateForm = gates ? '<div class="row gate">'+
      field(tr('门中心','Center')+' · ns','gateCenter',centerNs)+
      field(tr('门全宽','Full width')+' · ns','gateWidth',widthNs)+
      button('keep',tr('仅保留门内','Keep gate'),true)+button('reject',tr('去除门内','Reject gate'))+
      '<output id="gatePosition"></output></div>'+
      hint(tr('点选峰值或图中位置可移动时间门。对原始复数 S11 施加余弦渐变门，边带可能失真。可撤销并对照原始曲线。'+
        '门宽范围为 ','Pick a peak or click the plot to move the tapered gate on complex S11. Band edges may distort. Undo restores the sweep. Width range ')+
        ns(2*r.inverseSpan)+' – '+ns(r.period)) : ''
    report(r,'<div class="echoHeader"><strong>'+tr('回波定位','Echo locations')+'</strong><div class="grow"></div>'+
      button('zoom',tr('完整周期','Full period'))+button('traceCsv',tr('时域 CSV','Trace CSV'))+'</div>'+
      '<div class="echoLayout"><div class="canvas" id="echobox"><canvas id="echoPlot" aria-label="'+tr('回波幅度','Echo amplitude')+'"></canvas></div>'+
      '<div class="peaks">'+(peakRows || hint(tr('未检测到独立峰值','No isolated peaks')) )+'</div></div>'+
      (compare ? hint(tr('虚线为本次门控前的回波，实线为处理结果。','Dashed envelope before gating, solid envelope after.')) : '')+
      gateForm+pairSummary([[tr('显示步长','Bin spacing'),ns(r.dt)],['1 / BW',ns(r.inverseSpan)],
      [tr('最小峰间隔','Min spacing'),ns(r.minimumSpacing)],[tr('周期','Period'),ns(r.period)]])+
      hint(tr('按幅值列出最多 8 个峰。超过周期的回波会折返，旁瓣也可能入选。补零仅细化显示。时间门仅适用于单端口。',
        'Up to eight peaks by amplitude. Delays wrap at the period and sidelobes can appear. Padding refines the display only. Gating requires one port.')))
    let focus = true, view
    const range = () => {
      if (!gates) return null
      const center = $('gateCenter').valueAsNumber, width = $('gateWidth').valueAsNumber
      return center >= 0 && center < r.period*1e9 && width >= 2*r.inverseSpan*1e9*(1-1e-13) &&
        width <= r.period*1e9*(1+1e-13) ? [center,width] : null
    }
    drawEcho = () => {
      const band = range()
      view = envelopePlot($('echoPlot'),data.amplitude,r,focus,band,compare)
      if (gates) {
        r.peaks.forEach((p,i) => $('peak'+i).setAttribute('aria-pressed',
          String(!!band && Math.abs(p.seconds*1e9-band[0]) < r.dt*5e8)))
        $('keep').disabled = $('reject').disabled = !band
        $('gatePosition').className = band ? 'good' : 'bad'
        write('gatePosition',band ? tr('门中心','Center')+' · '+compact(distance(band[0]/1e9,r.vf),5)+' m' :
          tr('请检查门中心和门宽范围','Check center and width limits'))
        state.gatePrefs = band ? {centerNs:band[0],widthNs:band[1]} : null
        r.gatePreview = band ? {center:band[0]/1e9,width:Math.min(r.period,Math.max(2*r.inverseSpan,band[1]/1e9))} : null
      }
    }
    click('zoom',() => {
      focus = !focus
      write('zoom',focus ? tr('完整周期','Full period') : tr('聚焦峰值','Fit peaks'))
      drawEcho()
    })
    click('traceCsv',() => download('wavebench-echo.csv',echoCsv(data,j === 0 || j === 3),'text/csv'))
    if (gates) {
      $('echoPlot').classList.add('selectTime')
      const select = time => {
        $('gateCenter').value = Number(time.toPrecision(14))
        drawEcho()
      }
      r.peaks.forEach((p,i) => click('peak'+i,() => select(p.seconds*1e9)))
      click('echoPlot',e => select(view.invert(e.clientX-$('echoPlot').getBoundingClientRect().left)))
      for (const id of ['gateCenter','gateWidth']) listen(id,'input',drawEcho)
      for (const mode of ['keep','reject']) click(mode,() => {
        const {center,width} = r.gatePreview
        const label = mode === 'keep' ? tr('保留门内','Kept gate') : tr('去除门内','Rejected gate')
        processed(gate(net,center,width,mode),label+' · '+ns(center),{op:'gate',mode,center,width,channel:'S11'},'echo')
      })
    }
    drawEcho()
  }
  click('run',execute)
  execute()
}

function partLabel(p) {
  const [scaleBy,unit] = p.type === 'C' ? [1e12,'pF'] : [1e9,'nH']
  return tr(p.branch === 'series' ? '串联' : '并联',p.branch)+' '+p.type+' '+compact(p.value*scaleBy,5)+' '+unit
}
const listing = parts => parts.length ? parts.map(partLabel).join(' → ') : tr('直连','Direct')
function matchTab() {
  if (state.net.ports !== 1) {
    controls(tr('匹配设计需要单端口负载。可打开 .s1p 文件或载入天线等效负载。','Matching requires an S1P load. Open a file or try the antenna model.'),
      button('sample',tr('载入天线示例','Load antenna'),true))
    click('sample',() => example('load'))
    return
  }
  controls(tr('从信号源到负载列出元件。按频带内标称值和容差组合的最差 S11 排序，Q 采用固定值。','Components run source to load. Ranked by worst in-band S11 over nominal and tolerance combinations at constant Q.'),
    field(tr('设计频率','Target')+' · MHz','target',mhz(state.net.points[state.index].f))+
    field(tr('半带宽','Half-band')+' · %','half',5)+field('Q','q',60)+
    field(tr('容差','Tolerance')+' · ±%','tol',5)+button('run',tr('综合匹配网络','Synthesize'),true))
  const execute = () => {
    const r = design(state.net,asHz('target'),{bandPct:val('half'),q:val('q'),tolerance:val('tol')/100})
    const best = r.rows[0]
    state.band = [r.startHz,r.stopHz]
    report(r,pairSummary([[tr('目标频率','Target'),hz(r.centerHz)],[tr('频点','Samples'),r.samples],
      [tr('原始最差 S11','Original worst S11'),dbText(r.baseline.worstDb)],
      [tr('最佳方案最差 S11','Best design, worst S11'),dbText(best.worstDb)]])+
      asTable([tr('元件 · E12','Components · E12'),tr('中心 S11','Center S11'),tr('最差 S11','Worst S11'),
        tr('最低负载功率占比','Min delivered power'),''],r.rows.slice(0,5).map((row,i) =>
        [listing(row.parts),dbText(row.centerDb),dbText(row.worstDb),pct(row.minTransfer),
          button('apply'+i,tr('应用','Apply'))]))+
      hint(tr('展示前 5 组。理想解和完整排序见 JSON 导出。实际电路还需要检查自谐振、布线和寄生参数。',
        'Top five shown. Export JSON for all designs and ideal values. Check self-resonance, layout and parasitics before fabrication.')))
    r.rows.slice(0,5).forEach((row,i) => click('apply'+i,() => processed(applyMatch(state.net,row.parts,r.q),
      listing(row.parts),{op:'match',parts:row.parts,q:r.q,centerHz:r.centerHz,tolerance:r.tolerance,bandPct:r.bandPct})))
    draw()
  }
  click('run',execute)
  if (state.demo === 'load') execute()
}

function calTab() {
  const n = state.net, two = n.ports === 2
  const upload = (label,id) => '<label>'+label+'<input type="file" accept=".s1p,.s2p,.ts" id="'+id+'"></label>'
  const isOSL = state.demo === 'osl', isFixture = state.demo === 'fixture'
  const exampleText = tr('示例已备好配套文件，点击即可还原。','The example includes the matching files. Apply to recover the DUT.')
  controls(tr('参考面向被测件移动时填正值。延迟取单程时间，单位为 ps。','Positive delay moves the plane toward the DUT. Use one-way delays in ps.'),
    field('Z₀ · Ω','ref',n.z0)+field(tr('端口 1','Port 1')+' · ps','leftDelay',0)+
    (two ? field(tr('端口 2','Port 2')+' · ps','rightDelay',0) : '')+button('plane',tr('更新参考面','Apply reference'),true))
  $('work').insertAdjacentHTML('beforeend','<h3>'+tr('夹具去嵌','Fixture removal')+'</h3>'+
    hint(isFixture ? exampleText : tr('夹具文件按信号从左到右的方向提供。所有频点和参考阻抗必须一致。','Orient both fixtures left to right. Frequency grids and reference impedances must match.'))+
    '<div class="row">'+(isFixture ? '' : upload(tr('左夹具','Left fixture'),'leftFile')+
    (two ? upload(tr('右夹具 · 可选','Right · optional'),'rightFile') : ''))+
    button('strip',tr('移除夹具','De-embed'),isFixture)+'</div>'+
    (two ? '' : '<h3>'+tr('单端口 OSL 校准','One-port OSL calibration')+'</h3>'+
    hint(isOSL ? exampleText : tr('请选择同一参考面上理想开路、短路和匹配负载的测量结果。','Provide measured responses of ideal standards at the same reference plane.'))+
    '<div class="row">'+(isOSL ? '' : upload('Open','openFile')+upload('Short','shortFile')+upload('Load','loadFile'))+
    button('osl',tr('校准','Calibrate'),isOSL)+'</div>'))
  click('plane',() => {
    const left = val('leftDelay')*1e-12, right = two ? val('rightDelay')*1e-12 : 0, z0 = val('ref')
    processed(renormalize(extend(n,left,right),z0),tr('参考面变换','Reference change'),
      {op:'extend_then_reference', leftSeconds:left, rightSeconds:right, z0})
  })
  const read = id => readLocal($(id).files[0])
  click('strip',async () => {
    const id = ++ticket
    const fixtures = isFixture ? fixtureDemo() : {left:await read('leftFile'),
      right:two && $('rightFile').files.length ? await read('rightFile') : undefined}
    if (id !== ticket) return
    const {net,summary,gainDbByChannel} = fixtureNoise(n,fixtures.left,fixtures.right)
    processed(net,tr('去嵌结果','De-embedded'),
      {op:'deembed',noise:summary,left:isFixture ? 'fixture-left.s2p' : fixtures.left.name,
        right:isFixture ? 'fixture-right.s2p' : fixtures.right?.name},'band',gainDbByChannel)
    uncertaintyContexts.set(state.net,uncertaintyInput(n,fixtures.left,fixtures.right))
  })
  if (!two) click('osl',async () => {
    const id = ++ticket
    const standards = isOSL ? oslDemo() : {open:await read('openFile'),short:await read('shortFile'),load:await read('loadFile')}
    if (id === ticket) processed(calibrate(n,standards.open,standards.short,standards.load),tr('OSL 校准结果','OSL corrected'),
      {op:'osl',standards:['open','short','load'].map(k => isOSL ? 'osl-'+k+'.s1p' : standards[k].name)})
  })
}

function filterTab() {
  const spec = state.spec ?? filter().spec
  controls(tr('Butterworth 梯形电路。带通使用几何中心频率，低通和高通使用截止频率。','Butterworth ladder. Use the geometric center for bandpass or the cutoff for lowpass and highpass.'),
    choose(tr('类型','Type'),'kind',[['bandpass',tr('带通','Bandpass')],['lowpass',tr('低通','Lowpass')],['highpass',tr('高通','Highpass')]])+
    field(tr('阶数','Order'),'order',spec.order,1)+field('f₀ · MHz','center',mhz(spec.center))+
    field('BW · MHz','width',mhz(spec.width))+field('Z₀ · Ω','system',spec.z0)+
    field('Q · L','ql',spec.qL)+field('Q · C','qc',spec.qC)+
    choose(tr('损耗模型','Loss model'),'loss',[['q',tr('固定 Q','Fixed Q')],['esr',tr('固定 ESR','Fixed ESR')]])+
    button('generate',tr('生成响应','Generate'),true))
  $('kind').value = spec.kind
  $('loss').value = spec.loss
  const adjust = () => { $('width').disabled = $('kind').value !== 'bandpass' }
  adjust()
  listen('kind','change',adjust)
  click('generate',() => {
    const data = filter({kind:$('kind').value,order:val('order'),center:val('center')*1e6,
      width:val('width')*1e6,z0:val('system'),qL:val('ql'),qC:val('qc'),loss:$('loss').value})
    show(data.net,{origin:'design',tab:'filter',spec:data.spec,retain:true})
    setMarker(nearest(data.net,data.spec.center))
  })
  if (!state.spec) return
  const model = filter(spec)
  const half = Math.min(0.1*spec.center,spec.width/6)
  const lower = spec.kind === 'bandpass' ? spec.center-half : spec.center*(spec.kind === 'lowpass' ? 0.3 : 1.4)
  const upper = spec.kind === 'bandpass' ? spec.center+half : spec.center*(spec.kind === 'lowpass' ? 0.7 : 1.8)
  const hp = halfPower(model.net)
  const showHz = x => x === null ? '—' : hz(x)
  const edges = hp ? pairSummary([[tr('下半功率点','Lower edge'),showHz(hp.lowerHz)],
    [tr('上半功率点','Upper edge'),showHz(hp.upperHz)],
    [tr('几何中心','Geometric center'),showHz(hp.centerHz)],[tr('带宽','Bandwidth'),showHz(hp.bandwidthHz)],
    [tr('加载 Q','Loaded Q'),fmt(hp.loadedQ,3)]])+
    hint(tr('以采样峰值为基准，在相邻功率样本间线性插值。扫频未覆盖的边界留空。',
      'Interpolated in linear power relative to the sampled peak. Missing crossings are left blank.')) : ''
  html('result',edges+'<div class="scheme">'+schematic(model)+'</div>'+
    '<div class="row">'+button('downloadSvg',tr('电路图 SVG','Schematic SVG'))+button('downloadBom',tr('元件表 CSV','BOM CSV'))+
    (spec.loss === 'esr' ? button('downloadSpice','ngspice · .cir',true) : '')+'</div>'+
    hint(tr('电路图省略损耗电阻。选固定 ESR 并重新生成，可导出 ngspice 网表。电阻由 f₀ 处的 Q 换算。',
      'Diagram omits loss resistors. Generate with fixed ESR for an ngspice deck. ESR is derived from Q at f₀.'))+
    '<h3>'+tr('元件容差实验','Component tolerances')+'</h3>'+
    hint(tr('独立均匀抽样，检查每次仿真的带内最大插损。','Independent uniform draws. Each trial checks the maximum in-band loss.'))+
    '<div class="row">'+field('f₁ · MHz','f1',mhz(lower))+field('f₂ · MHz','f2',mhz(upper))+
    field(tr('容差','Tolerance')+' · ±%','percent',5)+field(tr('次数','Trials'),'trials',200,1)+
    field(tr('种子','Seed'),'seed',14,1)+field(tr('插损上限','Max loss')+' · dB','limit',2)+
    button('testFilter',tr('运行实验','Simulate'))+'</div><div id="experiment"></div>')
  for (const e of all('#result input')) listen(e.id,'input',() => { state.lastReport = null; html('experiment','') })
  click('downloadSvg',() => download('wavebench.svg',schematic(model),'image/svg+xml'))
  click('downloadBom',() => download('wavebench-bom.csv',bom(model),'text/csv'))
  if (spec.loss === 'esr') click('downloadSpice',() => download('wavebench.cir',spice(model),'text/plain'))
  click('testFilter',() => {
    const params = [val('percent')/100,val('trials'),val('seed'),asHz('f1'),asHz('f2'),val('limit')]
    const result = sensitivity(spec,...params)
    state.lastReport = {spec, parts:model.parts, halfPower:hp, result}
    html('experiment',pairSummary([[tr('通过次数','Passes'),result.passes+' / '+result.trials],
      [tr('中位插损','Median'),dbText(result.median)],['P95',dbText(result.p95)],
      [tr('最差插损','Worst'),dbText(result.worst.loss)+' @ '+hz(result.worst.freq)]]))
  })
}

function extractTab() {
  const net = state.net
  if (net.ports !== 2 || net.points.length < 5) {
    controls(tr('请提供已去嵌的双端口电感扫频，至少五个频点。','Use at least five de-embedded two-port inductor samples.'),
      button('coil',tr('载入电感示例','Try an inductor'),true))
    click('coil',() => example('coil'))
    return
  }
  const cut = Math.max(2,Math.floor(net.points.length*0.6)-1)
  const split = state.demo === 'coil' ? 4e9 : net.points[cut].f
  controls(tr('仅适用于已去嵌的双端口电感。用低频段拟合，把更高频点留作检验。实线保留输入数据，虚线显示 π 模型。',
    'For a de-embedded two-port inductor. Fit the lower band, then score unseen higher frequencies. The dashed trace is the π model.'),
    field(tr('拟合上限','Fit through')+' · MHz','split',mhz(split))+button('fit',tr('提取等效参数','Fit circuit'),true))
  let current = null
  const discard = () => {
    if (current && state.overlay === current) {
      state.overlay = null
      heading()
      draw()
    }
  }
  listen('split','input',discard)
  const execute = () => {
    const {model,report:r} = extractCoil(net,asHz('split'))
    const {R,L,Cp,C1,C2} = r.parameters
    current = {...model,name:tr('π 模型','π model')}
    state.overlay = current
    state.band = [r.pi.fit.firstHz,r.pi.fit.lastHz]
    const fit = tr('拟合段','Fit')+' · '+r.pi.fit.points
    const hold = tr('检验段','Holdout')+' · '+r.pi.holdout.points
    const row = (name,m) => [name,compact(m.fit.rms,5),compact(m.holdout.rms,5),
      m.holdout.term+' · '+compact(m.holdout.worst,5)+' @ '+hz(m.holdout.worstHz)]
    report(r,pairSummary([['R',compact(R,5)+' Ω'],['L',compact(L*1e9,5)+' nH'],['Cₚ',compact(Cp*1e15,5)+' fF'],
      ['C₁',compact(C1*1e15,5)+' fF'],['C₂',compact(C2*1e15,5)+' fF']])+
      asTable([tr('等效电路','Circuit'),fit+' RMS',hold+' RMS',tr('检验段最大 |ΔS|','Worst holdout |ΔS|')],
        [row('R + L',r.rl),row('π · (R + L) ∥ Cₚ',r.pi)])+
      hint(tr('RMS 对四个复数 S 参数同时计分。C₁、C₂ 分别从输入、输出端接地。若检验误差偏大，应重新检查参考面与电路假设。',
        'RMS includes all four complex terms. C₁ and C₂ shunt the two terminals. Large holdout errors warrant a reference-plane and topology check.'))+
      button('saveFit',tr('导出预测 .s2p','Export predicted .s2p')))
    click('saveFit',() => download('pi-model.s2p',touchstone(current),'text/plain'))
    heading()
    draw()
  }
  click('fit',execute)
  if (state.demo === 'coil') execute()
}

function repeatTab() {
  const net = state.net
  repeatView = repeatLab(repeatGroups.get(net),state.index,{
    tr,$,html,write,hint,field,button,choose,asHz,val,mhz,download,readLocal,setMarker,
    preferences:repeatPreferences.get(net),demo:state.demo === 'repeat',load:group => showRepeats(group),
    example:() => example('repeat'),save:report => { state.lastReport = report },
    band:value => { state.band = value; draw() },
    inspectMean:() => { state.tab = 'uncertainty'; renderTab() }
  })
}
function uncertaintyTab() {
  const net = state.net
  if (!uncertaintyContexts.has(net)) {
    const fixtures = state.demo === 'fixture' ? fixtureDemo() : {}
    uncertaintyContexts.set(net,uncertaintyInput(net,fixtures.left,fixtures.right))
  }
  if (!uncertaintyPrefs.has(net)) uncertaintyPrefs.set(net,{})
  const input = uncertaintyContexts.get(net)
  const group = repeatGroups.get(input.sources[0].net)
  uncertaintyView = uncertaintyLab(input,state.index,{
    tr,$,field,choose,button,hint,html,write,download,setMarker,asTable,
    empirical:group ? i => repeatPoint(group,i) : null,
    preferences:uncertaintyPrefs.get(net),save:report => { state.lastReport = report }
  })
}

function kitTab() {
  const raw = state.net
  const demo = state.demo==='kit'
  if (!kitPreferences.has(raw)) kitPreferences.set(raw,{demo,mode:demo?'multi':null,solved:demo})
  kitView = kitLab(raw,state.index,kitPreferences.get(raw),{
    tr,$,write,html,hint,button,choose,asTable,download,readLocal,setMarker,
    save:report=>{ state.lastReport=report },example:()=>example('kit'),
    open:()=>{
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = '.s1p,.ts'
      input.onchange = protect(async()=>{
        const id = ++ticket
        const net = await readLocal(input.files[0])
        if (ticket!==id) return
        check(net.ports===1,'Choose a single-port DUT')
        show(net,{tab:'kit'})
      },true)
      input.click()
    },
    apply:(net,solution,propagate)=>{
      const {standards,fitCount,worstCondition,worstCheck} = solution.report
      const input = kitInput(raw,solution)
      processed(net,tr('标准件校准结果','Calibrated DUT'),{op:'kit',standards,fitCount,worstCondition,worstCheck})
      uncertaintyContexts.set(state.net,input)
      if (propagate) { state.tab='uncertainty'; renderTab() }
    }
  })
}

function syncLabRoute() {
  if (state.demo&&state.origin==='demo') {
    const suffix=demos[state.demo][3]===state.tab?'':'/'+state.tab
    const route=state.demo==='fixture'&&state.tab==='uncertainty'?'uncertainty':state.demo+suffix
    if (location.hash!=='#'+route) history.replaceState(null,'','#'+route)
  } else if (location.hash) history.replaceState(null,'','#')
}
function renderTab() {
  ticket++
  kitView?.dispose()
  kitView = null
  repeatView?.dispose()
  repeatView = null
  uncertaintyView?.dispose()
  uncertaintyView = null
  clearReport()
  const active=all('[data-tab]').find(el=>el.dataset.tab===state.tab)
  document.title=active.textContent+' · WaveBench'
  syncLabRoute()
  press('[data-tab]',e => e.dataset.tab === state.tab)
  draw()
  try {
    ;({band:bandTab,match:matchTab,echo:echoTab,cal:calTab,kit:kitTab,filter:filterTab,extract:extractTab,uncertainty:uncertaintyTab,repeat:repeatTab})[state.tab]()
  } catch (err) { message(err.message,true) }
}
function modal(content) {
  html('dialogContent',content)
  $('modal').showModal()
}
function guide() {
  modal('<h2>WaveBench · 014</h2>'+tr(
    '<h3>从示例开始</h3><p>切换到天线示例，应用一组匹配元件，虚线保留原始响应。选择带夹具的滤波器，点击移除夹具后比较通带。</p>'+
    '<h3>查看自己的数据</h3><p>拖入单个 .s1p、.s2p 或 .ts 文件。仅支持实数公共参考阻抗、完整矩阵的 S 参数。可用滑块、频率输入或点击曲线选取实测点。虚线仅供视觉比较。</p>'+
    '<h3>标准件校准</h3><p>在「非理想标准件」对比三种定义组合，检查橙线。载入自己的数据时，每行分别选择仪器读数和已知定义，保留独立核查件。选择「校准并分析不确定度」查看每个输入的误差增益。</p>'+
    '<h3>测量重复性</h3><p>在「重复扫频」同时载入 3–64 份同网格数据。先检查均值和逐条留一结果，再查看均值误差椭圆。对均值移除夹具后，重复性协方差会随频率传递到器件端。附加误差默认是零。</p>'+
    '<h3>读图边界</h3><p>幅值图通常截到 −100 dB，数字读数最低为 −300 dB。相邻相位变化超过 180° 会导致群时延混叠。分母奇异或数据不足时显示横线。载入新文件会清除撤销历史。</p>',
    '<h3>Start with a model</h3><p>Choose the antenna, apply a matching network and compare the dashed original. Try the fixture example, then de-embed it.</p>'+
    '<h3>Use a measurement</h3><p>Drop a single .s1p, .s2p or .ts file with full S data and a common real reference. Click a plot, edit the marker or move the slider to inspect a sample. Overlays are visual only.</p>'+
    '<h3>One-port standards</h3><p>In Nonideal standards, compare three setups using the orange check trace. Pair your own readings with known definitions and hold out a separate check. Apply and propagate shows the gain for each input.</p>'+
    '<h3>Repeatability</h3><p>Load 3–64 aligned files in Repeated sweeps. Inspect the leave-one-out results and the mean ellipse. De-embedding the mean carries its pointwise covariance to the DUT. Additional errors default to zero.</p>'+
    '<h3>Limits</h3><p>The plot normally clips below −100 dB. Numeric levels floor at −300 dB. Phase steps above 180° alias group delay. Undefined values use a dash. Opening a file clears undo history.</p>'))
}
function download(filename,content,type) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content],{type}))
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href),5000)
  $('modal').close()
}
function saveMenu() {
  const net = state.net
  modal('<h2>'+tr('导出当前结果','Export current sweep')+'</h2>'+
    hint(tr('仅导出当前网络，省略虚线对比数据。JSON 包含原始文件名与处理步骤。','Only the current network is exported. JSON includes input names and processing history.'))+
    '<button class="save" id="snp">Touchstone · RI (.s'+net.ports+'p)</button>'+
    '<button class="save" id="csv">CSV · '+tr('逐点读数','Per-point results')+'</button>'+
    '<button class="save" id="json">JSON · '+tr('分析摘要与当前实验','Analysis and current experiment')+'</button>')
  click('snp',() => download('wavebench.s'+net.ports+'p',touchstone(net),'text/plain'))
  click('csv',() => download('wavebench.csv',csv(net),'text/csv'))
    click('json',() => download('wavebench.json',JSON.stringify({version:'1.3',name:title(),origin:state.origin,
    steps:state.steps,analysis:inspect(net),tab:state.tab,spec:state.spec,experiment:state.lastReport},null,2),'application/json'))
}

listen('example','change',e => { if (e.target.value) example(e.target.value); e.target.value='' })
click('language',() => { english = !english; rememberLanguage(english); refreshLabels(); heading(); renderTab() })
click('help',guide)
click('mobileHelp',guide)
click('export',saveMenu)
click('import',() => $('upload').click())
click('compare',() => $('overlayFile').click())
for (const id of ['upload','overlayFile']) listen(id,'change',protect(async e => {
  const file = e.target.files[0]
  e.target.value = ''
  if (file) await loadLocal(file,id === 'overlayFile')
},true))
click('undo',() => {
  ticket++
  Object.assign(state,state.history.pop(),{overlay:null,port:0,mode:'mag'})
  state.active = state.net.ports === 1 ? [0] : [0,1]
  message()
  heading()
  renderTab()
})
document.querySelector('.close').onclick = () => $('modal').close()
listen('slider','input',e => setMarker(+e.target.value))
listen('freq','change',protect(() => setMarker(nearest(state.net,asHz('freq'))),true))
listen('traces','click',e => {
  const t = e.target.closest('[data-trace]')
  if (!t) return
  const j = +t.dataset.trace
  if (!state.active.includes(j)) state.active.push(j)
  else if (state.active.length > 1) state.active = state.active.filter(x => x !== j)
  press('[data-trace]',b => state.active.includes(+b.dataset.trace))
  draw()
})
for (const b of all('[data-mode]')) b.onclick = () => { state.mode=b.dataset.mode; heading(); draw() }
for (const b of all('[data-port]')) b.onclick = () => { state.port=+b.dataset.port; heading(); draw() }
for (const b of all('[data-tab]')) b.onclick = () => { state.tab=b.dataset.tab; renderTab() }
for (const id of ['response','smith']) {
  const move = e => {
    if (!plotView || !smithView) return
    const box = $(id).getBoundingClientRect()
    const x = e.clientX-box.left, y = e.clientY-box.top
    setMarker(id === 'smith' ? smithView.invert(x,y) : nearest(state.net,plotView.invert(x)))
  }
  listen(id,'pointerdown',e => { $(id).setPointerCapture(e.pointerId); move(e) })
  listen(id,'pointermove',e => { if ($(id).hasPointerCapture(e.pointerId)) move(e) })
}
window.addEventListener('dragover',e => { e.preventDefault(); document.body.classList.add('drop') })
window.addEventListener('dragleave',e => { if (!e.relatedTarget) document.body.classList.remove('drop') })
window.addEventListener('drop',protect(async e => {
  e.preventDefault()
  document.body.classList.remove('drop')
  check(e.dataTransfer.files.length === 1,tr('请一次拖入一个文件','Drop one file at a time'))
  await loadLocal(e.dataTransfer.files[0])
},true))
const resizer = new ResizeObserver(() => { draw(); drawEcho?.(); uncertaintyView?.resize(); kitView?.resize?.() })
for (const id of ['response','smith']) resizer.observe($(id).parentElement)
refreshLabels()
const firstDemo = location.hash.slice(1)
function openExampleRoute(fragment,initial=false) {
  let [id,tab,extra]=fragment.split('/')
  if (id==='uncertainty'&&tab===undefined) {id='fixture';tab='uncertainty'}
  if (!Object.hasOwn(demos,id)||extra!==undefined||(tab!==undefined&&!all('[data-tab]').some(el=>el.dataset.tab===tab))) {
    if(!initial) return syncLabRoute()
    id='filter';tab=''
  }
  if (initial||state.demo!==id||state.origin!=='demo'||!tab) example(id)
  if(tab && state.tab!==tab){ state.tab=tab;renderTab() }
  if(tab || ['cable','repeat','kit'].includes(id)) $('work').scrollIntoView({block:'center'})
}
bindFinder(()=>({
  english,views:all('[data-tab]').map(b=>[b.dataset.tab,b.dataset.zh,b.dataset.en]),
  examples:Object.entries(demos).map(([key,[zh,en]])=>[key,zh,en]),
  go(key){
    state.tab=key
    renderTab()
    $('work').scrollIntoView({block:'start'})
  }
}))
window.addEventListener('hashchange',()=>openExampleRoute(location.hash.slice(1)))
openExampleRoute(firstDemo,true)
