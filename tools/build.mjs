import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { createHash } from 'node:crypto'

// All imports in this small module graph are single-line named imports with
// unique declarations. Reject syntax outside the bundle's intentionally small scope.
const read = name => readFileSync(new URL('../'+name,import.meta.url),'utf8').replaceAll('\r\n','\n')
const names = ['src/complex','src/network','src/touchstone','src/measure','src/noise','src/time',
  'src/match','src/lab','src/circuit','src/extract','src/oneport','src/covariance','src/uncertainty',
  'src/repeat','src/kit-demo','web/plots','web/ellipse','web/uncertainty','web/repeat','web/kit','web/finder','web/app']
const source = names.map(name => {
  const body = read(name+'.mjs')
    .replace(/^import \{ [\w, ]+ \} from '[^']+'\n/gm,'')
    .replace(/^export (?=const |function |class )/gm,'')
  if (/^(?:import|export)\b|<\/script/i.test(body)) throw new Error('Unsupported bundle syntax in '+name)
  return '// '+name+'\n'+body
}).join('\n')
new Script("'use strict';\n"+source)
const hash=createHash('sha256').update(source).digest('base64')
const html = read('web/index.html').replace('__SCRIPT_HASH__',hash).replace('/*STYLE*/',() => read('web/style.css')).replace('/*SOURCE*/',() => source)
mkdirSync(new URL('../docs/',import.meta.url),{recursive:true})
writeFileSync(new URL('../docs/index.html',import.meta.url),html)
console.log('Standalone app · '+Buffer.byteLength(html)+' bytes')
