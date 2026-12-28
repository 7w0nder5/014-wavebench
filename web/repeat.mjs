import { check } from '../src/complex.mjs'
import { nearest } from '../src/measure.mjs'
import { repeatSet, repeatPoint, repeatCsv, repeatLimit, resampleBand } from '../src/repeat.mjs'
import { frequency, compact } from './plots.mjs'

function marginHistogram(histogram,tr) {
  const {min,max,buckets} = histogram
  const peak = Math.max(...buckets)
  const width = (max-min)/buckets.length
  const bars = buckets.map((count,i) => {
    const start = min+i*width, end = start+width
    const name = compact(start,4)+' … '+compact(end,4)+' dB · '+count
    const cls = start >= 0 ? 'positive' : end <= 0 ? 'negative' : 'mixed'
    return '<div class="'+cls+'" title="'+name+'" style="height:'+100*count/peak+'%"></div>'
  }).join('')
  const zero = min < 0 && max > 0 ? '<span style="left:'+(-100*min/(max-min))+'%">0 dB</span>' : ''
  return '<div class="bootLegend">'+tr('最小裕量分布 · 次数','Minimum margin · count')+' ↑ '+peak+'</div>'+
    '<div class="bootBars" role="img" aria-label="'+tr('最小裕量直方图','Minimum margin histogram')+'">'+bars+zero+'</div>'+
    '<div class="bar muted"><span>'+compact(min,4)+' dB</span><span>'+compact(max,4)+' dB</span></div>'
}

export function repeatLab(group,initial,ui) {
  const {tr,$,html,write,hint,field,button,choose,asHz,val,mhz,download,readLocal,load,example,
    inspectMean,save,setMarker,band,demo,preferences} = ui
  let disposed = false, generation = 0, last = null, marker = initial
  const stop = () => { generation++; disposed = true }
  const header = '<div class="ucTop"><div><h3>'+tr('重复扫频与频带裕量','Repeatability and band margin')+'</h3>'+
    hint(tr('选择同一校准状态、相同频点和参考阻抗下的 3–64 份扫频。均值协方差与误差椭圆仍假设各次测量独立。',
      'Select 3–64 sweeps on the same grid, reference and calibration. Mean covariance and ellipses assume independent repeats.'))+
    '</div><div class="row">'+button('repeatOpen',tr('导入多份扫频','Open repeats'),true)+
    '<input id="repeatFiles" type="file" multiple hidden accept=".s1p,.s2p,.ts">'+
    button('repeatDemo',tr('载入 12 次仿真','Try 12 sweeps'))+'</div></div>'
  html('work',header+'<p class="bad" role="alert" id="repeatError"></p><div id="repeatContent"></div>')
  $('repeatOpen').onclick = () => $('repeatFiles').click()
  $('repeatDemo').onclick = example
  $('repeatFiles').onchange = async () => {
    const files = [...$('repeatFiles').files]
    $('repeatFiles').value = ''
    if (!files.length) return
    const token = ++generation
    try {
      write('repeatError','')
      check(files.length >= 3 && files.length <= 64,tr('请选择 3–64 份文件','Select 3–64 files'))
      const sweeps = []
      let samples = 0
      for (const file of files) {
        const net = await readLocal(file)
        if (disposed || token !== generation) return
        samples += net.points.length
        check(samples <= repeatLimit,'Repeated sweep set exceeds the sample limit')
        sweeps.push(net)
      }
      load(repeatSet(sweeps))
    } catch (error) {
      if (!disposed && token === generation) {
        write('repeatError',error.message)
        if (group) busy(false)
      }
    }
  }
  if (!group) return {dispose:stop}
  const {mean,n} = group, two = mean.ports === 2
  const settings = preferences.params ?? {startHz:demo ? 2.35e9 : mean.points[0].f,
    stopHz:demo ? 2.55e9 : mean.points.at(-1).f,s11MaxDb:-10,s21MinDb:demo ? -1.15 : -2,trials:4096,seed:14}
  html('repeatContent','<div class="repeatStats"><div id="repeatMarker"></div><div class="row">'+
    button('repeatEllipse',tr('均值误差椭圆','Mean ellipse'))+button('repeatCsv',tr('重复性 CSV','Repeat CSV'))+'</div></div>'+
    hint(tr('块长 1 表示独立抽取整条扫频。若相邻采集有关联，可连抽多条并从末尾绕回开头。先核对导入顺序。',
      'Length 1 draws individual sweeps. To explore dependence between neighbors, draw consecutive sweeps with wraparound. Check the order first.'))+
    '<details><summary>'+tr('导入顺序','Input order')+'</summary><ol id="repeatOrder"></ol></details>'+
    '<div class="row" id="repeatParameters">'+field(tr('起点','Start')+' · MHz','repeatStart',mhz(settings.startHz))+
    field(tr('终点','Stop')+' · MHz','repeatStop',mhz(settings.stopHz))+
    field('S11 ≤ dB','repeatRl',settings.s11MaxDb)+(two ? field('S21 ≥ dB','repeatIl',settings.s21MinDb) : '')+
    (n <= 8 ? choose(tr('方法','Method'),'repeatMode',[['sampled',tr('随机重抽','Random draws')],
      ['exact',tr('精确枚举','Exact enumeration')]]) : '')+
    field(tr('重抽次数','Resamples'),'repeatTrials',settings.trials ?? 4096,1)+field(tr('种子','Seed'),'repeatSeed',settings.seed ?? 14,1)+
    field(tr('块长','Block length')+' · 1–'+(n-1),'repeatBlock',settings.blockLength ?? 1,1)+
    button('repeatRun',tr('重抽样','Bootstrap'),true)+button('repeatCancel',tr('取消','Cancel'))+'</div>'+
    '<div class="hint" id="repeatStatus" role="status"></div><div id="repeatOutput"></div>')
  for (const sweep of group.sweeps) {
    const item = document.createElement('li')
    item.textContent = sweep.name
    $('repeatOrder').append(item)
  }
  const isExact = () => n <= 8 && $('repeatMode').value === 'exact'
  if (n <= 8) {
    const toggleMode = () => {
      for (const id of ['repeatTrials','repeatSeed','repeatBlock']) $(id).closest('label').hidden = isExact()
    }
    $('repeatMode').value = settings.mode ?? 'sampled'
    $('repeatMode').onchange = () => { invalidate(); toggleMode() }
    toggleMode()
  }
  function mark(i) {
    marker = i
    const stats = repeatPoint(group,i)
    const fields = stats.terms.map(t=>'<span>'+t.channel+' <b>'+compact(t.sampleRms,4)+' → '+
      compact(t.meanRms,4)+'</b></span>').join('')
    html('repeatMarker','<strong>'+frequency(stats.frequencyHz)+' · '+n+tr(' 次扫频',' sweeps')+'</strong> &nbsp; '+
      tr('样本 RMS → 均值标准不确定度','Sample RMS → Standard uncertainty of mean')+
      '<div class="repeatRms">'+fields+'</div>')
    save({point:stats,bootstrap:last})
  }
  function busy(on) {
    $('repeatRun').disabled = on
    $('repeatCancel').hidden = !on
    $('repeatOpen').disabled = on
  }
  function invalidate() {
    generation++
    last = null
    busy(false)
    band(null)
    write('repeatError','')
    write('repeatStatus','')
    html('repeatOutput','')
    mark(marker)
  }
  function diagnostics(result) {
    const {worstLocations,failureLocations,leaveOneOut,trials,passes} = result
    const strongest = worstLocations[0]
    const flips = leaveOneOut.filter(r=>r.flipped).length
    const table = (labels,rows) => '<div class="table"><table><thead><tr>'+
      labels.map(s=>'<th>'+s+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>'
    const go = r => '<button data-hz="'+r.frequencyHz+'">'+frequency(r.frequencyHz,9)+'</button>'
    const signed = x => (x > 0 ? '+' : '')+x.toFixed(5)
    const outcome = r => r.pass ? '<span class="good">'+tr('通过','Pass')+'</span>' :
      '<span class="bad">'+tr('超限','Fail')+'</span>'
    const label = tr('最差频点','Worst point')
    const locationTable = table([label,tr('通道','Term'),tr('最差次数','Count'),tr('占比','Share'),
      tr('其中超限','Of which failed')],worstLocations.slice(0,10).map(r =>
      '<tr><td>'+go(r)+'</td><td>'+r.channel+'</td><td>'+r.count+'</td><td>'+
      (100*r.count/trials).toFixed(2)+'%</td><td>'+r.failures+'</td></tr>'))
    const failures = failureLocations.length ? '<h3>'+tr('仅统计超限抽样','Failed draws only')+
      ' · '+(trials-passes)+'</h3>'+table([label,tr('通道','Term'),tr('超限次数','Failed draws'),
      tr('占全部超限','Share of failures')],failureLocations.slice(0,10).map(r =>
      '<tr><td>'+go(r)+'</td><td>'+r.channel+'</td><td>'+r.failures+'</td><td>'+
      (100*r.failures/(trials-passes)).toFixed(2)+'%</td></tr>')) : ''
    const influence = table([tr('暂时去掉','Omitted'),label,tr('通道','Term'),tr('裕量','Margin')+' · dB',
      'Δ dB',tr('判定','Decision')],leaveOneOut.map(r=>'<tr><td id="omitted'+r.omitted+'"></td><td>'+
      go(r)+'</td><td>'+r.channel+'</td><td>'+signed(r.marginDb)+'</td><td>'+signed(r.changeDb)+'</td><td>'+
      outcome(r)+(r.flipped ? ' · '+tr('改变','Changed') : '')+'</td></tr>'))
    return '<div id="repeatDiagnostics"><details class="ucMatrixPanel" id="repeatLocations"><summary>'+
      tr('最小裕量集中在哪','Frequent limiting points')+' · '+strongest.channel+' '+frequency(strongest.frequencyHz)+
      ' · '+strongest.count+' / '+trials+'</summary>'+hint(tr(
      '每次只记一个最差位置。裕量相等时取最低频率，再优先取 S11。显示出现最多的前十项，完整计数见 JSON。',
      'One minimum per trial. Ties use the lower frequency, then S11. The top ten appear here. JSON includes all counts.'))+
      locationTable+failures+'</details><details class="ucMatrixPanel" id="repeatInfluence"><summary>'+
      tr('逐条留一检查','Leave-one-out check')+' · '+flips+' / '+n+tr(' 次改变判定',' decisions changed')+
      '</summary>'+hint(tr('每次暂时去掉一条扫频，重算其余扫频的复数均值。Δ 是相对原始最小裕量的变化。该检查不修改原始数据，也不能作为删去数据的依据。',
        'Recompute the complex mean without one sweep. Δ is the change from the original minimum margin. This diagnostic leaves the data intact and does not justify excluding observations.'))+
      influence+'</details></div>'
  }
  function display(result) {
    const {marginQuantilesDb:q,nominal:r} = result
    const format = value => value.toFixed(4)+' dB'
    const row = (name,value) => '<div><span>'+name+'</span><strong>'+value+'</strong></div>'
    html('repeatOutput','<div class="bootResult"><div class="bootChart">'+marginHistogram(result.histogram,tr)+'</div>'+
      '<div class="bootNumbers">'+row(tr('复数均值判定','Complex mean'),r.pass ?
        '<span class="good">'+tr('通过','Pass')+'</span>' : '<span class="bad">'+tr('超限','Fail')+'</span>')+
      row(tr('原始最小裕量','Original margin'),format(r.worstMarginDb.value))+
      row(tr('中位裕量','Median margin'),format(q[1]))+
      row(tr('2.5% – 97.5% 分位','2.5% – 97.5%'),format(q[0])+' … '+format(q[2]))+
      row(tr('重抽样通过','Passing resamples'),result.passes+' / '+result.trials+' · '+
        (100*result.passFraction).toFixed(2)+'%')+
      button('repeatWorst',tr('定位最低裕量','Go to minimum'))+'</div></div>'+
      hint(tr('该比例只描述这批扫频均值对重抽样的敏感度，不能当作量产良率或合格概率。重复测量无法揭示共同的系统偏差。小样本和漂移会限制解释。',
        'The fraction describes resampled means only. It cannot establish production yield or compliance probability. Common bias, small samples and drift limit interpretation.'))+
      diagnostics(result))
    group.sweeps.forEach((net,i) => write('omitted'+(i+1),(i+1)+' · '+net.name))
    $('repeatDiagnostics').onclick = event => {
      const item = event.target.closest('button[data-hz]')
      if (item) setMarker(nearest(mean,+item.dataset.hz))
    }
    $('repeatWorst').onclick = () => setMarker(nearest(mean,r.worstMarginDb.f))
  }
  async function run() {
    invalidate()
    const token = generation
    try {
      const limits = {startHz:asHz('repeatStart'),stopHz:asHz('repeatStop'),s11MaxDb:val('repeatRl'),
        s21MinDb:two ? val('repeatIl') : undefined}
      const exact = isExact()
      const trials = exact ? 'exact' : val('repeatTrials'), seed = exact ? undefined : val('repeatSeed')
      const blockLength = exact ? 1 : val('repeatBlock')
      const stream = resampleBand(group,limits,trials,seed,blockLength)
      busy(true)
      let part = stream.next()
      while (!part.done) {
        write('repeatStatus',exact ? tr('已枚举组合数 ','Combinations evaluated ')+part.value : part.value+' / '+trials)
        await new Promise(resolve=>setTimeout(resolve,0))
        if (token !== generation || disposed) return
        part = stream.next()
      }
      last = part.value
      const prior = preferences.params ?? settings
      preferences.params = {...limits,mode:last.mode,trials:exact ? prior.trials : trials,seed:exact ? prior.seed : seed,
        blockLength:exact ? prior.blockLength : blockLength}
      band([limits.startHz,limits.stopHz])
      write('repeatStatus',last.nominal.samples+tr(' 个频点',' points')+' · '+(exact ?
        tr('精确枚举 ','Exact enumeration ')+last.evaluations+tr(' 种计数组合 · 等价有序抽样 ',' count vectors · ordered draws ')+last.trials :
        tr('种子 ','Seed ')+seed+tr(' · 块长 ',' · Block length ')+blockLength))
      display(last)
      mark(marker)
    } catch (err) {
      if (!disposed && token === generation) write('repeatError',err.message)
    } finally {
      if (!disposed && token === generation) busy(false)
    }
  }
  for (const e of $('repeatParameters').querySelectorAll('input')) e.oninput = invalidate
  $('repeatCancel').onclick = invalidate
  $('repeatRun').onclick = run
  $('repeatEllipse').onclick = inspectMean
  $('repeatCsv').onclick = () => download('wavebench-repeat.csv',repeatCsv(group),'text/csv')
  busy(false)
  mark(initial)
  if (demo || preferences.params) run()
  return {mark,dispose:stop}
}
