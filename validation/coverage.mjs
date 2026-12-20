// Regenerate the coverage table directly from the independent simulation.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const labels = new Map([
  ['receiver','Receiver only'],
  ['fixtures','Both fixtures'],
  ['correlated','Correlated inputs'],
  ['high_gain','Higher gain'],
  ['large_errors','60× error scale']
])

export function coverageSvg(study) {
  const text = (x,y,s,size=17,color='#dcebee',anchor='start',bold=false) =>
    '<text x="'+x+'" y="'+y+'" text-anchor="'+anchor+'" font-weight="'+(bold ? 600 : 400)+
    '" font-size="'+size+'" fill="'+color+'">'+s+'</text>'
  const list = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1060 600" role="img" aria-labelledby="title desc">',
    '<title id="title">Coverage of linear 95% S-parameter error ellipses</title>',
    '<desc id="desc">Fraction of nonlinear simulations inside each predicted ellipse. Signed differences from 95% are in percentage points.</desc>',
    '<rect width="1060" height="600" rx="20" fill="#101b21"/>',
    '<g font-family="Segoe UI, Helvetica, Arial, sans-serif">',
    text(36,42,'WAVEBENCH   /   014      +      METROLOGY',15,'#63e1bf','start',true),
    text(1024,42,study.drawsPerCase.toLocaleString('en-US')+' draws per case',16,'#b3c6cd','end'),
    text(36,90,'How often do simulated errors fall inside the 95% ellipse?',31,'#f4f9fa','start',true),
    text(36,127,'Nonlinear inversion with both fixtures   ·   Each cell shows coverage and its difference from 95%.',18,'#b3c6cd'),
    text(36,170,'ERROR MODEL',15,'#a2bcc4','start',true)
  ]
  study.channels.forEach((name,j)=>list.push(text(365+188*j,170,name,18,'#dcebee','middle',true)))
  study.cases.forEach((c,i)=>{
    const y = 184+i*70
    if (!labels.has(c.name)) throw new Error('Unexpected study case')
    list.push(text(36,y+26,labels.get(c.name),20,'#ebf5f6','start',true),
      text(36,y+50,c.frequencyHz/1e9+' GHz',16,'#a2bcc4'))
    c.ellipseCoverage.forEach((v,j)=>{
      if (!Number.isFinite(v) || v<0 || v>1) throw new Error('Invalid coverage')
      const x = 365+188*j
      const d = (v-.95)*100
      const color = d<0 ? '#fa966b' : '#61dcc0'
      const opacity = Math.min(.42,.64*Math.abs(d)).toFixed(3)
      list.push('<rect x="'+(x-90)+'" y="'+y+'" width="180" height="63" rx="8" fill="#1b2b33"/>',
        '<rect x="'+(x-90)+'" y="'+y+'" width="180" height="63" rx="8" fill="'+color+'" opacity="'+opacity+'"/>',
        text(x,y+28,(100*v).toFixed(3)+'%',22,'#ffffff','middle',true),
        text(x,y+51,Math.abs(d)<.0005 ? '|Δ| &lt; 0.001 pp' : (d>=0 ? '+' : '−')+Math.abs(d).toFixed(3)+' pp',16,
          Math.abs(d)<.04 ? '#b6cbd1' : d<0 ? '#ffceb3' : '#75f1cc','middle'))
    })
  })
  const maxSe = Math.max(...study.cases.flatMap(r=>r.coverageSE))
  list.push(text(36,570,'pp = percentage points     ·     Largest coverage standard error '+(maxSe*100).toFixed(3)+' pp',16,'#b3c6cd'),
    text(1024,570,'NumPy  /  scikit-rf',16,'#63e1bf','end'),'</g>','</svg>')
  return list.join('\n')+'\n'
}

if (process.argv[1] && fileURLToPath(import.meta.url)===resolve(process.argv[1])) {
  const input = JSON.parse(readFileSync(new URL('uncertainty-study.json',import.meta.url),'utf8'))
  writeFileSync(new URL('../docs/coverage.svg',import.meta.url),coverageSvg(input))
}
