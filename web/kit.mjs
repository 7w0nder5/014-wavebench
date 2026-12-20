import { abs, check, db } from '../src/complex.mjs'
import { nearest } from '../src/measure.mjs'
import { fileLimit, touchstone } from '../src/touchstone.mjs'
import { applyKit, fitKitSteps, kitCsv, kitLimit, packKit, unpackKit } from '../src/oneport.mjs'
import { kitDemo } from '../src/kit-demo.mjs'
import { frame, freqUnit, frequency, compact, ink } from './plots.mjs'

export function kitLab(raw,initial,prefs,ui) {
  const {tr,$,write,html,hint,button,choose,asTable,save,download,setMarker,apply,readLocal,example,open} = ui
  let disposed = false, generation = 0, marker = initial, plot, solution, corrected, current
  const stop = () => { disposed = true; generation++ }
  const num = (x,d=5) => x == null ? '—' : compact(x,d)
  const peak = row => button('kitJump'+row.row,frequency(row.correctedError.worstHz,8))
  const blank = () => ({role:'fit',measured:null,definition:null})
  const header = '<div class="ucTop"><div><h3>'+tr('单端口标准件校准','One-port standards')+'</h3>'+
    hint(tr('给出标准件的仪器读数和已知响应。独立核查件不参与拟合。','Pair each reading with its definition. Check standards stay out of the fit.'))+
    '</div><div class="row">'+button('kitExample',tr('仿真示例','Try example'))+
    button('kitOpen',tr('打开被测件','Open DUT'))+'</div></div>'
  if (raw.ports!==1) {
    html('work',header+'<div class="kitEmpty">'+tr('打开未校准的单端口文件，或载入含寄生参数的仿真实验。',
      'Open a raw one-port sweep or try the model with parasitic standards.')+'</div>')
    $('kitExample').onclick = example
    $('kitOpen').onclick = open
    return {dispose:stop}
  }
  const modeLabels = [['ideal',tr('理想三件','Ideal three')],['defined',tr('建模三件','Defined three')],
    ['multi',tr('建模四件','Defined four')]]
  const blankRows = () => [blank(),blank(),blank()]
  if (!prefs.rows) prefs.rows = prefs.mode ? kitDemo(prefs.mode).rows : blankRows()
  html('work',header+
    '<div class="kitStrip"><div id="kitModes" class="seg">'+modeLabels.map(([id,label])=>button('kit_'+id,label)).join('')+'</div>'+
    '<div class="row">'+button('kitImport',tr('导入校准组','Load kit'))+
    '<input type="file" id="kitFile" accept=".json" hidden>'+button('kitEdit',tr('编辑配对','Edit pairs'))+
    button('kitRun',tr('计算校准','Solve'),true)+button('kitCancel',tr('取消','Cancel'))+'</div></div>'+
    '<div id="kitEditor" hidden><div id="kitPairs"></div><div class="row">'+
    button('kitAdd',tr('添加一组','Add pair'))+button('kitReset',tr('清空配对','Clear pairs'))+'</div>'+
    hint(tr('每行选择两份同网格的一端口文件。3–8 组拟合，另可加 1–4 组核查。标准件定义指该件在目标参考面上的复数 S11。',
      'Select two aligned one-port files per row. Use 3–8 fitted pairs and up to 4 check pairs. Definitions are complex S11 at the target reference plane.'))+'</div>'+
    '<div role="status" class="hint" id="kitStatus"></div><p class="bad" role="alert" id="kitError"></p>'+
    '<div id="kitResults" hidden><div class="kitSplit"><section class="kitGraph">'+
    '<div class="bar">'+choose(tr('诊断图','Diagnostics'),'kitView',[
      ['error',tr('校正误差','Corrected error')],['terms',tr('三项误差系数','Error terms')],['condition',tr('条件数','Condition number')]])+
    '<strong id="kitAt"></strong></div><div class="canvas"><canvas id="kitPlot" aria-label="标准件诊断 / Standard diagnostics"></canvas></div>'+
    '<div id="kitLegend"></div></section><section id="kitSummary"></section></div>'+
    '<div class="row">'+button('kitApply',tr('应用到被测件','Apply to DUT'),true)+
    button('kitPropagate',tr('校准并分析不确定度','Apply and propagate'))+
    button('kitDut',tr('校正后 S1P','Corrected S1P'))+button('kitSave',tr('校准组 JSON','Save kit'))+
    button('kitReport',tr('报告 JSON','Report JSON'))+button('kitCsv',tr('逐点 CSV','Sweep CSV'))+'</div>'+
    '<details id="kitDetails" class="ucMatrixPanel"><summary>'+tr('标准件核查与逐件留一','Standards and leave-one-out diagnostics')+
    '</summary><div id="kitTable"></div><div id="kitNotes" class="hint"></div></details></div>')
  $('kitExample').onclick = example
  $('kitOpen').onclick = open
  function busy(value) {
    $('kitRun').disabled = value
    $('kitCancel').hidden = !value
    $('kitImport').disabled = value
  }
  function invalidate() {
    generation++
    prefs.solved = false
    plot = solution = current = corrected = null
    save(null)
    $('kitResults').hidden = true
    for (const b of $('kitResults').querySelectorAll('button')) b.disabled = true
    write('kitError','')
    write('kitStatus','')
    busy(false)
  }
  function fail(err) {
    invalidate()
    write('kitError',err.message)
  }
  function refreshModes() {
    $('kitModes').hidden = !prefs.demo
    for (const [key] of modeLabels) $('kit_'+key).setAttribute('aria-pressed',String(key===prefs.mode))
  }
  function dirty() {
    invalidate()
    prefs.mode = null
    refreshModes()
  }
  function editRows() {
    const roles = [['fit',tr('拟合','Fit')],['check',tr('仅核查','Check only')]]
    html('kitPairs',prefs.rows.map((row,i)=>'<div class="kitPair"><span>'+(i+1)+'</span>'+
      choose(tr('用途','Role'),'kitRole'+i,roles)+['measured','definition'].map((key,j)=>
        '<div class="kitPick"><label for="kitPick'+i+'_'+j+'">'+(j ? tr('已知定义','Definition') : tr('仪器读数','Reading'))+
        '</label><button id="kitPick'+i+'_'+j+'"></button><input id="kitUpload'+i+'_'+j+'" hidden type="file" accept=".s1p,.ts"></div>').join('')+
      button('kitRemove'+i,tr('移除','Remove'))+'</div>').join(''))
    prefs.rows.forEach((row,i)=>{
      const role = $('kitRole'+i)
      role.value = row.role
      role.onchange = () => { dirty(); row.role = role.value }
      $('kitRemove'+i).onclick = () => { dirty(); prefs.rows.splice(i,1); editRows() }
      for (const [j,key] of ['measured','definition'].entries()) {
        const pick = $('kitPick'+i+'_'+j), upload = $('kitUpload'+i+'_'+j)
        pick.textContent = row[key]?.name ?? tr('选择文件','Choose file')
        pick.title = pick.textContent
        pick.onclick = () => upload.click()
        upload.onchange = async () => {
          const file = upload.files[0]
          upload.value = ''
          if (!file) return
          dirty()
          row[key] = null
          const token = generation
          pick.textContent = tr('读取中','Loading')
          setEditorBusy(true)
          try {
            const net = await readLocal(file)
            if (disposed || token!==generation) return
            check(net.ports===1 && net.points.length<=kitLimit/3,'Expected a single-port sweep with up to 40000 points')
            check(net.z0===raw.z0 && net.points.length===raw.points.length &&
              net.points.every((p,k)=>p.f===raw.points[k].f),'Match DUT reference and frequency grid')
            row[key] = net
          } catch (e) { if (!disposed && token===generation) write('kitError',e.message) }
          finally {
            if (!disposed && token===generation) {
              setEditorBusy(false)
              pick.textContent = row[key]?.name ?? tr('选择文件','Choose file')
              pick.title = pick.textContent
            }
          }
        }
      }
    })
    $('kitAdd').disabled = prefs.rows.length>=12
  }
  function setEditorBusy(value) {
    for (const e of document.querySelectorAll('#kitEditor button,#kitEditor select,#kitModes button,#kitImport,#kitRun,#kitEdit')) e.disabled = value
    if (!value) $('kitAdd').disabled = prefs.rows.length>=12
  }
  function editor(show) {
    $('kitEditor').hidden = !show
    $('kitEdit').setAttribute('aria-expanded',String(show))
    if (show) editRows()
  }
  $('kitEdit').onclick = () => editor($('kitEditor').hidden)
  $('kitAdd').onclick = () => { dirty(); prefs.rows.push(blank()); editRows() }
  $('kitReset').onclick = () => { dirty(); prefs.rows = blankRows(); editRows() }

  const chartSeries = () => {
    const {samples,standards} = solution.report
    const mode = $('kitView').value
    if (mode==='terms') return [
      [tr('方向性','Directivity'),s=>Math.max(-160,db(s.directivity)),ink[2]],
      [tr('源匹配','Source match'),s=>Math.max(-160,db(s.sourceMatch)),ink[1]],
      [tr('反射跟踪','Tracking'),s=>Math.max(-160,db(s.reflectionTracking)),ink[0]]]
    if (mode==='condition') return [['κF',s=>s.conditionF,ink[2]]]
    const maxError = role => s=>Math.max(...standards.map((r,j)=>r.role===role ? s.errors[j] : 0))
    const curves = [[tr('拟合件','Fit'),maxError('fit'),ink[0]]]
    if (solution.report.checkCount) curves.push([tr('核查件','Check'),maxError('check'),ink[1]])
    return curves
  }
  let series, multiplier
  function resize() {
    const canvas = $('kitPlot')
    if (disposed || !solution || !canvas.clientWidth || !canvas.clientHeight) return
    const {samples,firstHz,lastHz} = solution.report
    const [factor,unit] = freqUnit(lastHz)
    const xs = samples.map(s=>s.frequencyHz/factor)
    const mode = $('kitView').value
    let low = 0, high = 0
    series = chartSeries().map(([name,fn,color])=>{
      const ys = samples.map(s=>{
        const y = fn(s)
        low = Math.min(low,y)
        high = Math.max(high,y)
        return y
      })
      return {name,color,xs,ys}
    })
    multiplier = mode==='error' && high<.02 ? 1000 : 1
    const yUnit = mode==='terms' ? 'dB' : mode==='condition' ? 'κF' : multiplier===1 ? '|ΔΓ|' : '10⁻³'
    const paint = series.map(row=>({...row,ys:row.ys.map(y=>multiplier*y)}))
    plot = frame(canvas,{x0:firstHz/factor,x1:lastHz/factor,low:low*multiplier,
      high:Math.max(1e-6,high*multiplier*1.06),unit,yUnit},paint,{index:marker})
    canvas.onclick = e=>setMarker(nearest(raw,plot.invert(e.clientX-canvas.getBoundingClientRect().left)*factor))
    mark(marker)
  }
  function mark(i) {
    marker = i
    if (!solution || disposed) return
    const {samples,worstCheck,worstCondition,standards,fitCount} = solution.report
    const row = samples[i]
    write('kitAt',frequency(row.frequencyHz,8))
    if (plot) {
      plot.mark(i)
      html('kitLegend',series.map(s=>'<span><i style="background:'+s.color+'"></i>'+s.name+' <b>'+
        num(s.ys[i],4)+'</b></span>').join(''))
    }
    const stat = (a,b)=>'<div class="kitStat"><span>'+a+'</span><b>'+b+'</b></div>'
    const label = worstCheck ? tr('核查件最大 |ΔΓ|','Peak check |ΔΓ|') : tr('最差条件数 κF','Peak condition κF')
    const worst = worstCheck ?? worstCondition
    const checkRows = standards.filter(r=>r.role==='check')
    const rms = checkRows.length ? Math.sqrt(checkRows.reduce((s,r)=>s+r.correctedError.rms**2,0)/checkRows.length) : null
    const note = !worstCheck ? tr('未提供独立核查件，无法评估拟合之外的误差。','No independent check standard supplied.') :
      fitCount===3 ? tr('三件能精确拟合。请用独立核查件判断误差。','Three standards fit exactly. Inspect the independent check.') :
      tr('橙线为核查件最大误差，绿线为拟合件最大误差。','Error view shows the largest error per group.')
    html('kitSummary','<div class="label">'+label+'</div><strong class="kitBig">'+num(worst.value)+'</strong>'+
      '<button id="kitWorst">'+frequency(worst.frequencyHz,8)+' ↗</button>'+
      stat(tr('核查 RMS · 全带','Check RMS · sweep'),num(rms))+
      stat(tr('条件数 κF · 频标','Condition κF · marker'),num(row.conditionF))+
      stat(tr('方程残差 RMS · 频标','Fit residual RMS · marker'),num(row.fitResidualRms,4))+
      stat(tr('校正后 S11 · 频标','Corrected S11 · marker'),num(Math.max(-300,db(corrected.points[i].s[0])),5)+' dB')+
      hint(note))
    $('kitWorst').onclick = () => setMarker(nearest(raw,worst.frequencyHz))
  }
  function details() {
    const {standards} = solution.report
    const labels = [tr('仪器读数','Reading'),tr('已知定义','Definition'),tr('用途','Role'),'RMS |ΔΓ|',
      tr('最大 |ΔΓ|','Peak |ΔΓ|'),tr('最差频点','Worst point'),tr('留一 RMS','Held-out RMS')]
    html('kitTable',asTable(labels,standards.map(r=>['','',r.role==='fit'?tr('拟合','Fit'):tr('核查','Check'),
      num(r.correctedError.rms),num(r.correctedError.peak),peak(r),num(r.leaveOneOut?.rms)])))
    const body = $('kitTable').querySelector('tbody')
    standards.forEach((row,i)=>{
      body.rows[i].cells[0].textContent = row.measuredName
      body.rows[i].cells[1].textContent = row.definitionName
      $('kitJump'+row.row).onclick = () => setMarker(nearest(raw,row.correctedError.worstHz))
    })
    const failures = standards.filter(r=>r.leaveOneOutFailure).map(r=>'#'+r.row+' · '+
      frequency(r.leaveOneOutFailure.frequencyHz,9)+' · '+r.leaveOneOutFailure.reason)
    write('kitNotes',tr('至少四个拟合件才做留一。每次用其余拟合件重算，并预测留出的那件。导出的校准组包含所有标准件原始数据，复用前请确认仪器与连接状态一致。',
      'With four or more fitted standards, omit each in turn and predict it. Saved kits include all standard data. Verify instrument and connection state before reuse.')+' '+failures.join(' / '))
  }
  async function run() {
    invalidate()
    const token = generation
    try {
      check(prefs.rows.every(r=>r.measured && r.definition),tr('请补齐每行的读数和定义。','Complete both files in each row.'))
      const data = packKit(prefs.rows)
      const stream = fitKitSteps(data)
      busy(true)
      let step = stream.next()
      while (!step.done) {
        write('kitStatus',step.value+' / '+data.frequenciesHz.length)
        await new Promise(resolve=>setTimeout(resolve,0))
        if (disposed || token!==generation) return
        step = stream.next()
      }
      const result = step.value
      corrected = applyKit(raw,result)
      solution = result
      current = data
      prefs.solved = true
      save(result.report)
      busy(false)
      $('kitResults').hidden = false
      for (const b of $('kitResults').querySelectorAll('button')) b.disabled = false
      const {fitCount,checkCount,points} = result.report
      write('kitStatus',fitCount+tr(' 件拟合',' fit')+'  ·  '+checkCount+tr(' 件独立核查',' check')+
        '  ·  '+points+tr(' 个频点',' points')+'  ·  '+tr('复数 QR','Complex QR'))
      details()
      resize()
    } catch (e) { if (!disposed && token===generation) fail(e) }
  }
  for (const [mode] of modeLabels) $('kit_'+mode).onclick = () => {
    prefs.mode = mode
    prefs.rows = kitDemo(mode).rows
    refreshModes()
    editor(false)
    run()
  }
  $('kitImport').onclick = () => $('kitFile').click()
  $('kitFile').onchange = async () => {
    const file = $('kitFile').files[0]
    $('kitFile').value = ''
    if (!file) return
    dirty()
    const token = generation
    prefs.rows = blankRows()
    editor(false)
    setEditorBusy(true)
    try {
      check(file.size<=fileLimit,'Calibration JSON exceeds 24 MiB')
      const data = JSON.parse((await file.text()).replace(/^\uFEFF/,''))
      if (disposed || token!==generation) return
      prefs.rows = unpackKit(data)
      setEditorBusy(false)
      run()
    } catch (err) {
      if (!disposed && token===generation) { setEditorBusy(false); fail(err); editor(true) }
    }
  }
  $('kitView').onchange = resize
  $('kitRun').onclick = run
  $('kitCancel').onclick = () => { invalidate(); write('kitStatus',tr('已取消','Cancelled')) }
  $('kitApply').onclick = () => apply(corrected,solution,false)
  $('kitPropagate').onclick = () => apply(corrected,solution,true)
  $('kitSave').onclick = () => download('wavebench-kit.json',JSON.stringify(current),'application/json')
  $('kitCsv').onclick = () => download('wavebench-kit.csv',kitCsv(solution.report),'text/csv')
  $('kitReport').onclick = () => download('wavebench-kit-report.json',JSON.stringify(solution.report,null,2),'application/json')
  $('kitDut').onclick = () => download('wavebench-corrected.s1p',touchstone(corrected),'text/plain')
  refreshModes()
  editor(!prefs.solved)
  busy(false)
  if (prefs.solved) run()
  return {dispose:stop,mark,resize}
}
