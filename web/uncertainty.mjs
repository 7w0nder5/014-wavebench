import { check } from '../src/complex.mjs'
import { channels, nearest } from '../src/measure.mjs'
import { numberToken } from '../src/touchstone.mjs'
import { uncertaintyModel, withRepeatCovariance, linearUncertainty } from '../src/covariance.mjs'
import { simulateUncertainty, uncertaintyReport, uncertaintyHeader, uncertaintyRow } from '../src/uncertainty.mjs'
import { compact, frequency } from './plots.mjs'
import { ellipsePlot } from './ellipse.mjs'

export function uncertaintyLab(input,initial,ui) {
  const {tr,$,field,choose,button,hint,html,write,download,setMarker,save,preferences} = ui
  const {sources,outputCount} = input
  const {empirical} = ui
  const raw = sources[0].net
  const calibrated = !!input.calibration
  const paired = !calibrated && sources.length > 1
  const both = sources.length === 3
  const number = (v,d=5) => v === null || v === undefined ? '—' : compact(v,d)
  const percent = v => v === null || v === undefined ? '—' : (100*v).toFixed(2)+'%'
  const rmsLabel = tr('复误差 RMS','Complex RMS')
  const param = (text,id,value) => field(text,id,value)
  const buttons = channels.slice(0,outputCount).map((ch,j) => [j,ch])
  const defaults = calibrated ? {
    receiverRms:empirical ? 0 : .00035,standardRms:empirical ? 0 : .00035,
    definitionRms:empirical ? 0 : .0005,trials:4096,seed:14
  } : empirical ? {
    receiverRms:0,leftRms:0,rightRms:0,iqCorrelation:0,networkCorrelation:0,trials:8192,seed:14
  } : {
    receiverRms:.001,leftRms:paired ? .0007 : 0,rightRms:both ? .0007 : 0,
    iqCorrelation:.6,networkCorrelation:paired ? .45 : 0,trials:8192,seed:14
  }
  const settings = preferences.config ?? defaults
  let custom = settings.covariance ? settings : null
  const atPoint = i => empirical ? withRepeatCovariance(extra,empirical(i)) : extra
  let index = initial, generation = 0, disposed = false
  let model, extra, linear, simulation, clouds
  const baseParams = calibrated ? [
    [tr('被测件读数 RMS','DUT reading RMS'),'receiverRms',defaults.receiverRms],
    [tr('标准件读数 RMS','Standard reading RMS'),'standardRms',defaults.standardRms],
    [tr('标准件定义 RMS','Definition RMS'),'definitionRms',defaults.definitionRms]
  ] : [
    [empirical ? tr('附加测量 RMS','Extra measured RMS') : tr('测量 RMS','Measured RMS'),'receiverRms',.001],
    ...(paired ? [[tr('左夹具 RMS','Left RMS'),'leftRms',.0007]] : []),
    ...(both ? [[tr('右夹具 RMS','Right RMS'),'rightRms',.0007]] : []),
    [tr('实虚相关','I/Q correlation')+' ρ','iqCorrelation',.6],
    ...(paired ? [[tr('网络间相关','Network corr.')+' ρ','networkCorrelation',.45]] : [])
  ]
  html('work','<div class="ucTop"><div><h3>'+tr('测量不确定度','Measurement uncertainty')+
    '</h3>'+hint((calibrated ? tr('每次抽样重拟合，核查件不参与。默认各输入及实虚部独立。','Refit each draw without check standards. All inputs and I/Q are independent by default. ') : '')+(empirical ?
      (paired ? tr('分析去嵌后的 DUT。','Analyzing the de-embedded DUT. ') : '')+
      tr('按频点估计均值协方差。椭圆为高斯近似，重复测量无法揭示共同偏差。',
        'Mean covariance from repeats at each point. Gaussian approximation. Shared bias is invisible to repeats.') :
      (paired ? tr('分析去嵌后的 DUT。','Analyzing the de-embedded DUT. ') :
      calibrated ? '' : tr('直接分析当前网络。','Analyzing this network directly. '))+
      tr('输入值为假设的高斯误差，每次只分析一个频点，不代表仪器精度。',
        'Gaussian errors are assumptions for one frequency. These are not instrument specifications.')))+
    '</div><div class="row">'+button('ucImport',tr('载入配置','Load config'))+
    '<input id="ucFile" hidden type="file" accept=".json">'+button('ucMatrix',tr('导出协方差','Save covariance'))+
    button('ucPreset',tr('重置参数','Reset'))+'</div></div>'+
    (empirical ? '<details class="ucMatrixPanel" id="ucAdditional"><summary>'+
      tr('附加误差 · 默认全为零','Additional errors · zero by default')+'</summary>'+hint(
        tr('只填重复扫频未包含的误差。附加误差整体与重复性独立，相关系数只作用于附加部分。',
          'Only include effects missing from the repeats. The additional model is independent of repeatability. Correlations apply only within this model.')) : '')+
    '<div class="row" id="ucInputs">'+baseParams.map(([name,key,fallback]) =>
      param(name,key,settings[key] ?? fallback)).join('')+'</div>'+
    (empirical ? '</details>' : '')+
    '<div id="ucCustom" class="hint" hidden></div>'+
    '<div class="row ucControls">'+field(tr('频标','Marker')+' · MHz','ucFrequency',raw.points[index].f/1e6)+
      choose(tr('观察通道','Output'),'ucChannel',buttons)+field(tr('抽样次数','Trials'),'ucTrials',settings.trials,1)+
      field(tr('种子','Seed'),'ucSeed',settings.seed,1)+button('ucRun',tr('运行仿真','Simulate'),true)+
      button('ucCancel',tr('取消','Cancel'))+'</div>'+
    '<div id="ucStatus" role="status" class="hint"></div><div id="ucError" role="alert" class="bad"></div>'+
    '<div id="ucResults" hidden><div class="ucSplit"><section class="ucFigure">'+
      '<div class="bar"><strong id="ucPlotTitle"></strong><span class="label" id="ucRank"></span></div>'+
      '<div class="canvas"><canvas id="ucPlot" aria-label="复数误差椭圆 / Error ellipse"></canvas></div>'+
      '<div class="ucLegend"><span class="teal">○ '+tr('95% 线性预测','95% linear')+'</span><span>'+
        tr('● 非线性抽样','● Nonlinear draws')+'</span><span class="warn">+ '+tr('标称值','Nominal')+'</span></div>'+
      '<div class="hint" id="ucPreview"></div></section><div class="ucMetrics">'+
      '<div class="bar"><h3>'+tr('预测与抽样','Prediction and simulation')+'</h3><span id="ucAt" class="teal"></span></div>'+
      '<div id="ucNominal" class="hint"></div><div id="ucNumbers"></div><div class="hint" id="ucWarnings"></div>'+
      '<h3>'+tr('复误差方差分解','Complex error variance')+'</h3><div id="ucBudget"></div>'+
      '</div></div>'+
      (calibrated ? '<details class="ucMatrixPanel" id="ucSources"><summary>'+
        tr('逐项误差增益与方差','Gain and variance by source')+'</summary><div id="ucSourceList"></div>'+
        hint(tr('增益按单位复数 RMS、实虚部等方差且独立计算。方差使用当前协方差矩阵中各输入的 2 × 2 块。跨输入相关性单列在上方交叉项。',
          'Gain assumes unit complex RMS and independent equal-variance I/Q. Variance uses each 2 × 2 input block. The cross term above accounts for correlations between inputs.'))+'</details>' : '')+
      '<details class="ucMatrixPanel" id="ucCorrelation"><summary>'+
      tr('查看输出相关矩阵','Output correlation matrix')+'</summary>'+
      '<div id="ucMap" class="table"></div><output id="ucReadout"></output></details>'+
      '<div class="row">'+button('ucJson',tr('单点报告 JSON','Point JSON'))+
      button('ucCsv',tr('全扫频线性结果 CSV','Sweep CSV'))+'</div></div>'+
      '<details class="ucNotes"><summary>'+tr('输入约定与适用范围','Assumptions and limits')+'</summary>'+
      hint(calibrated ? tr('每组 RMS 施加到组内每一个复数读数，实虚部标准差均为 RMS / √2。默认输入互相独立，完整矩阵可指定相关性。输入顺序为被测件、各拟合标准读数、各拟合标准定义。编号与校准表一致。',
        'Group RMS applies to each complex reading. Real and imaginary standard deviations are RMS / √2. Inputs are independent unless you load a full matrix. Order is DUT, fitted readings, then definitions, numbered by table row.') :
        tr('RMS 是复数误差的均方根，实部与虚部标准差均为 RMS / √2。ρ 表示相关系数。相同 S 参数按网络间相关系数耦合，其余通道独立。载入完整协方差可自行定义相关性。用 0 次抽样仅做线性计算。',
        'RMS is the complex error RMS. Real and imaginary standard deviations equal RMS / √2. Matching terms share the network correlation. Other terms are independent unless you load a full covariance. Set trials to 0 for linear analysis.'))+
      hint(tr('图中显示相对标称值的复数偏差。抽样区间为 2.5% 和 97.5% 分位数。覆盖率统计有效样本落入线性椭圆的比例，括号内为 Wilson 区间。幅值太小时停用相位与线性 dB 区间。重复扫频按频点估计协方差，其他模式在各点使用同一协方差。',
        'The plot uses complex offsets from nominal. Sample intervals span quantiles 2.5% to 97.5%. Coverage counts valid draws inside the linear ellipse, with a Wilson interval. Low signal hides phase and linear dB intervals. Repeats provide per-frequency covariance. Other modes apply one matrix across the sweep.'))+
      '</details>')
  $('ucChannel').value = String(preferences.channel ?? (outputCount === 4 ? 1 : 0))
  const val = id => numberToken($(id).value)
  const channelsAt = () => +$('ucChannel').value
  function setBusy(busy) {
    $('ucCancel').hidden = !busy
    $('ucRun').disabled = busy
    $('ucCsv').disabled = $('ucJson').disabled = busy || !linear
  }
  function clear() {
    generation++
    setBusy(false)
    save(null)
    write('ucError','')
    write('ucStatus','')
    $('ucResults').hidden = true
    $('ucMatrix').disabled = $('ucJson').disabled = $('ucCsv').disabled = true
    model = extra = linear = simulation = clouds = null
  }
  function fail(error) {
    clear()
    write('ucError',error.message)
  }
  function config() {
    const spec = custom ? {...custom} : calibrated ? {} : {leftRms:0,rightRms:0,networkCorrelation:0}
    if (!custom) for (const [,key] of baseParams) spec[key] = val(key)
    return {...spec,trials:val('ucTrials'),seed:val('ucSeed')}
  }
  function syncForm() {
    if (empirical) {
      $('ucImport').hidden = true
      $('ucCustom').hidden = false
      write('ucCustom',empirical(index).n+tr(' 份扫频 · 每个频点独立估计协方差',' sweeps · covariance estimated separately at every frequency'))
      return
    }
    $('ucInputs').hidden = !!custom
    $('ucCustom').hidden = !custom
    if (custom) write('ucCustom',tr('已载入自定义线性协方差','Custom linear covariance')+' · '+
      input.basis.length+' × '+input.basis.length+' · '+input.basis[0]+' … '+input.basis.at(-1))
  }
  function resize() {
    if (!linear || disposed || $('ucResults').hidden || !$('ucPlot').clientWidth) return
    const j = channelsAt()
    const cloud = clouds?.[j] ?? []
    const clipped = ellipsePlot($('ucPlot'),linear.terms[j],cloud)
    write('ucPreview',cloud.length ? tr('预览 ','Preview ')+cloud.length+
      (clipped ? tr(' · 超出绘图区 ',' · clipped ')+clipped : '') : tr('仅线性预测','Linear prediction only'))
  }
  function interval(v,digit=4) {
    return v ? number(v[0],digit)+' … '+number(v.at(-1),digit) : '—'
  }
  function budget(term) {
    const names = {measured:tr('测量','Receiver'),left:tr('左夹具','Left'),right:tr('右夹具','Right'),
      standard:tr('标准读数','Standards'),definition:tr('标准定义','Definitions'),cross:tr('交叉项','Cross term')}
    const rows = Object.entries(term.variance).filter(([key])=>paired || calibrated || key !== 'cross')
    const top = Math.max(...rows.map(([,v]) => Math.abs(v))) || 1
    return rows.map(([key,v]) => '<div class="ucSource"><span>'+names[key]+'</span><div>'+
      '<b class="'+(v<0?'subtract':'')+'" style="width:'+100*Math.abs(v)/top+'%"></b></div>'+
      '<span>'+number(v,4)+'</span></div>').join('')
  }
  function reportAtMarker() {
    return uncertaintyReport(model,linear,simulation)
  }
  function correlationGrid(report) {
    const values = report.outputCorrelation
    const labels = report.terms.flatMap(t => [t.channel+' Re',t.channel+' Im'])
    const cell = (rho,i,j) => {
      const color = rho >= 0 ? '62,206,169' : '252,141,100'
      const value = rho === null ? '—' : rho.toFixed(2)
      const title = labels[i]+' × '+labels[j]+' · '+value
      return '<td><button data-i="'+i+'" data-j="'+j+'" aria-label="'+title+
        '" style="background:rgba('+color+','+(.38*Math.abs(rho || 0))+')">'+value+'</button></td>'
    }
    html('ucMap','<table><thead><tr><th>ρ</th>'+labels.map(l=>'<th>'+l+'</th>').join('')+'</tr></thead><tbody>'+
      values.map((row,i)=>'<tr><th>'+labels[i]+'</th>'+row.map((rho,j)=>cell(rho,i,j)).join('')+'</tr>').join('')+
      '</tbody></table>')
    const inspectCell = (i,j) => write('ucReadout',labels[i]+' × '+labels[j]+'   ·   ρ '+number(values[i][j],7)+
      '   ·   Cov '+number(report.outputCovariance[i][j],7))
    const chooseCell = event => {
      const item = event.target.closest('button')
      if (item) inspectCell(+item.dataset.i,+item.dataset.j)
    }
    $('ucMap').onclick = $('ucMap').onfocusin = chooseCell
    inspectCell(channelsAt()*2,channelsAt()*2+1)
  }
  function render() {
    if (!linear || disposed) return
    const j = channelsAt(), term = linear.terms[j], sampled = simulation?.terms[j]
    preferences.channel = j
    $('ucResults').hidden = false
    $('ucMatrix').disabled = false
    $('ucCsv').disabled = $('ucJson').disabled = $('ucRun').disabled
    write('ucPlotTitle',term.channel+' · '+tr('复数偏差','Complex deviation'))
    write('ucRank',tr('输入秩 ','Input rank ')+model.rank+' / '+input.basis.length)
    write('ucAt',frequency(linear.frequencyHz,7))
    if (empirical) {
      const {receiverRms,leftRms,rightRms,standardRms,definitionRms} = extra.spec
      $('ucAdditional').querySelector('summary').textContent = receiverRms || leftRms || rightRms || standardRms || definitionRms ?
        tr('已叠加附加误差 · 查看参数','Additional errors active · inspect inputs') :
        tr('附加误差 · 全为零','Additional errors · all zero')
    }
    write('ucNominal',(paired ? tr('去嵌后标称值','Nominal DUT') : calibrated ? tr('校准后标称值','Calibrated DUT') : tr('标称值','Nominal'))+' · '+
      term.channel+' '+number(term.levelDb)+' dB · '+number(term.phaseDeg)+'°')
    const row = (name,a,b) => '<div><span>'+name+'</span><strong>'+a+'</strong><strong>'+b+'</strong></div>'
    html('ucNumbers','<div class="ucCompare">'+
      row('',tr('线性','Linear'),tr('抽样','Sampled'))+
      row(rmsLabel,number(term.rms,4),number(sampled?.rms,4))+
      row('95% · dB',interval(term.db95,5),interval(sampled?.dbQuantiles,5))+
      row('95% · °',interval(term.phase95,5),interval(sampled?.phaseQuantiles,5))+
      '</div><div class="ucCapsule">'+tr('椭圆内占比','Inside ellipse')+' &nbsp; <b>'+
      percent(sampled?.coverage)+'</b> '+(sampled ? '('+sampled.coverageWilson95.map(percent).join(' – ')+')' : '')+
      '</div>')
    const notes = []
    if (term.phase95 === null) notes.push(tr('信号接近零，省略线性 dB 和相位区间。','Signal near zero. Linear dB and phase intervals omitted.'))
    if (term.ellipse95.rank < 2) notes.push(tr('退化分布，椭圆缩为线段或单点。','Degenerate distribution, shown as a segment or point.'))
    if (simulation?.rejected) notes.push(tr('有反演失败样本，统计仅针对有效样本。','Some inversions failed. Statistics use valid draws only.'))
    if (sampled && Math.abs(sampled.relativeRmsDifference) > .05)
      notes.push(tr('两种 RMS 相差超过 5%，请增加样本并检查非线性。','RMS differs by over 5%. Increase trials and check nonlinearity.'))
    write('ucWarnings',notes.join(' '))
    html('ucBudget',budget(term))
    if (calibrated) {
      const labels = [tr('输入','Input'),tr('文件','File'),tr('误差增益','Gain'),tr('方差','Variance')]
      html('ucSourceList',ui.asTable(labels,term.sourceBudget.map(row=>
        [row.name,'',number(row.gain,5),number(row.variance,5)])))
      const body = $('ucSourceList').querySelector('tbody')
      input.sources.forEach((s,i)=>{ body.rows[i].cells[1].textContent = s.net.name })
    }
    const report = reportAtMarker()
    if ($('ucCorrelation').open) correlationGrid(report)
    save(report)
    resize()
  }
  const pause = () => new Promise(resolve => setTimeout(resolve,0))
  async function compute(sample) {
    clear()
    const token = generation
    try {
      extra = uncertaintyModel(input,config())
      model = atPoint(index)
      preferences.config = extra.spec
      linear = linearUncertainty(model,index)
      render()
      if (!sample || model.trials === 0) {
        write('ucStatus',tr('线性结果已更新。运行仿真可比较抽样区间。','Linear estimate updated. Simulate to compare sample intervals.'))
        return
      }
      setBusy(true)
      const stream = simulateUncertainty(model,linear,800)
      let block
      do {
        block = stream.next()
        if (block.done) break
        write('ucStatus',tr('已抽样 ','Simulated ')+block.value+' / '+model.trials)
        await pause()
        if (disposed || generation !== token) return
      } while (true)
      ;({simulation,clouds} = block.value)
      write('ucStatus',tr('有效 ','Valid ')+simulation.accepted+' / '+simulation.trials+' · '+
        tr('反演失败 ','Rejected ')+simulation.rejected+' · '+tr('种子 ','Seed ')+model.seed)
      setBusy(false)
      render()
    } catch (err) { if (token === generation && !disposed) fail(err) }
  }
  function mark(i) {
    if (disposed) return
    index = i
    $('ucFrequency').value = Number((raw.points[i].f/1e6).toPrecision(15))
    compute(false)
  }
  async function exportSweep() {
    const token = generation, rows = [uncertaintyHeader(model)]
    setBusy(true)
    try {
      for (let i = 0; i < raw.points.length; i++) {
        if (i%256 === 0) {
          write('ucStatus','CSV · '+i+' / '+raw.points.length)
          await pause()
          if (disposed || generation !== token) return
        }
        try { rows.push(uncertaintyRow(atPoint(i),i)) }
        catch (err) { throw new Error(frequency(raw.points[i].f)+' · '+err.message) }
      }
      download('wavebench-uncertainty.csv',rows.join('\n')+'\n','text/csv')
      write('ucStatus','CSV · '+raw.points.length+tr(' 个频点',' points'))
      setBusy(false)
    } catch (err) { if (generation === token && !disposed) fail(err) }
  }
  function loadConfig(spec) {
    const clean = uncertaintyModel(input,spec).spec
    custom = clean.covariance ? clean : null
    if (!custom) for (const [,key] of baseParams) $(key).value = clean[key]
    $('ucTrials').value = clean.trials
    $('ucSeed').value = clean.seed
    syncForm()
    compute(true)
  }
  const numeric = [...baseParams.map(([,key]) => key),'ucTrials','ucSeed']
  for (const id of numeric) $(id).oninput = clear
  $('ucFrequency').oninput = clear
  $('ucFrequency').onchange = () => {
    try {
      const f = val('ucFrequency')*1e6
      check(f >= raw.points[0].f && f <= raw.points.at(-1).f,tr('频率超出扫频范围','Frequency outside sweep'))
      setMarker(nearest(raw,f))
    } catch (err) { fail(err) }
  }
  $('ucRun').onclick = () => {
    try {
      const f = val('ucFrequency')*1e6
      check(Math.abs(f-raw.points[index].f) <= 1e-13*Math.max(1,f),
        tr('请选取有效频标','Set a valid marker'))
      compute(true)
    } catch (err) { fail(err) }
  }
  $('ucChannel').onchange = render
  $('ucCorrelation').ontoggle = () => {
    if (!disposed && linear && $('ucCorrelation').open) correlationGrid(reportAtMarker())
  }
  $('ucCancel').onclick = () => {
    generation++
    setBusy(false)
    write('ucStatus',tr('已取消','Cancelled'))
  }
  $('ucImport').onclick = () => $('ucFile').click()
  $('ucFile').onchange = async () => {
    const file = $('ucFile').files[0]
    $('ucFile').value = ''
    if (!file) return
    clear()
    const token = generation
    try {
      check(file.size <= 65536,tr('配置文件上限 64 KiB','Config size limit is 64 KiB'))
      const configText = await file.text()
      if (disposed || token !== generation) return
      loadConfig(JSON.parse(configText))
    } catch (err) { if (!disposed && generation === token) fail(err) }
  }
  $('ucPreset').onclick = () => loadConfig(defaults)
  $('ucMatrix').onclick = () => download('wavebench-covariance.json',JSON.stringify({
    units:'linear-ri',basis:input.basis,covariance:model.covariance,seed:model.seed,trials:model.trials
  },null,2),'application/json')
  $('ucJson').onclick = () => download('wavebench-uncertainty.json',
    JSON.stringify(reportAtMarker(),null,2),'application/json')
  $('ucCsv').onclick = exportSweep
  syncForm()
  compute(true)
  return {mark,resize,dispose:() => { generation++; disposed = true }}
}
