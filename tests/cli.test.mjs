import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { filter, loadDemo, cableDemo, fixtureDemo, oslDemo } from '../src/lab.mjs'
import { touchstone, parseTouchstone } from '../src/touchstone.mjs'
import { components, bom, spice, schematic } from '../src/circuit.mjs'

const run = (...args) => spawnSync(process.execPath,['cli.mjs',...args],{encoding:'utf8'})
const success = (...args) => {
  const p = run(...args)
  assert.equal(p.status,0,p.stderr)
  return p.stdout
}
const file = 'examples/filter.s2p'
test('stable generated app contains no external scripts',() => {
  const read = () => readFileSync('docs/index.html','utf8').replaceAll('\r\n','\n')
  const before = read()
  const p = spawnSync(process.execPath,['tools/build.mjs'],{encoding:'utf8'})
  assert.equal(p.status,0,p.stderr)
  assert.equal(read(),before)
  // Permit the embedded SVG favicon only. All scripts and styles remain local.
  const icon = /<link rel="icon" href="data:image\/svg\+xml,[\w%./-]+">/
  assert.match(before,icon)
  assert.doesNotMatch(before.replace(icon,''),/<script[^>]+src=|<link[^>]+href=|\/\*SOURCE\*\/|__SCRIPT_HASH__|@import /i)
  const scripts=Array.from(before.matchAll(/<script type="module">([\s\S]*?)<\/script>/g))
  assert.equal(scripts.length,1)
  const digest=createHash('sha256').update(scripts[0][1]).digest('base64')
  assert.ok(before.includes("script-src 'sha256-"+digest+"';"))
  assert.match(before,/default-src 'none'/)
})
test('checked-in fixtures regenerate from source models',() => {
  const nets = {filter:filter().net, antenna:loadDemo(), cable:cableDemo()}
  for (const [prefix,data] of [['fixture',fixtureDemo()],['osl',oslDemo()]]) {
    for (const [name,net] of Object.entries(data)) if (name !== 'dut') nets[prefix+'-'+name] = net
  }
  for (const [k,n] of Object.entries(nets)) {
    const name = 'examples/'+k+'.s'+n.ports+'p'
    const read = parseTouchstone(readFileSync(name,'utf8'),name)
    assert.equal(read.points.length,n.points.length)
    read.points.forEach((p,i) => {
      assert.equal(p.f,n.points[i].f)
      p.s.flat().forEach((v,j) => assert.ok(Math.abs(v-n.points[i].s.flat()[j]) < 1e-10))
    })
  }
})
test('screen distinguishes rejection from errors',() => {
  const args = ['check',file,'2.35e9','2.55e9','-10']
  assert.equal(JSON.parse(success(...args,'-2')).samples,55)
  const blocked = run(...args,'-0.5')
  assert.equal(blocked.status,1)
  assert.equal(JSON.parse(blocked.stdout).pass,false)
  for (const a of [args,['check',file,'1','2','-10','-2'],['reference',file,'0x23'],['typo']]) {
    const r = run(...a)
    assert.equal(r.status,2)
    assert.equal(r.stdout,'')
  }
})
test('network CLI operations emit readable data',() => {
  for (const args of [
    ['reference',file,75],['extend',file,1e-9],['cascade',file,file],
    ['deembed','examples/fixture-raw.s2p','examples/fixture-left.s2p','examples/fixture-right.s2p']
  ]) assert.equal(parseTouchstone(success(...args),'net.s2p').points.length,501)
  assert.equal(parseTouchstone(success('osl',...['raw','open','short','load'].map(k => 'examples/osl-'+k+'.s1p')),
    'net.s1p').points.length,501)
  assert.equal(success('csv',file).trim().split('\n').length,502)
})
test('matching, echo and reproducible simulation',() => {
  const args = ['match','examples/antenna.s1p','2.45e9',5,60,0.05]
  assert.equal(JSON.parse(success(...args)).rows.length,18)
  assert.equal(parseTouchstone(success(...args,1),'matched.s1p').ports,1)
  assert.equal(run(...args,0).status,2)
  assert.ok(Math.abs(JSON.parse(success('echo','examples/cable.s1p','S11',0.66)).peakSeconds - 24e-9) < 1e-10)
  const sim = JSON.parse(success('simulate','bandpass',3,2.45e9,6e8,50,90,250,0.05,20,14,2.35e9,2.55e9,2))
  assert.equal(sim.trials,20)
})
test('schematic and BOM use the same component names and circuit nodes',() => {
  const m = filter({loss:'esr'})
  const parts = components(m)
  assert.deepEqual(parts.map(p => p.ref),['L1','C1','L2','C2','L3','C3'])
  assert.deepEqual(parts.map(p => p.end),['n1','n2','0','0','n5','n6'])
  assert.equal(bom(m).trim().split('\n').length,7)
  for (const part of parts) {
    assert.ok(schematic(m).includes('>'+part.ref+'<'))
    assert.ok(spice(m).includes('R'+part.ref+' '+part.node+' '))
  }
  assert.throws(() => spice(filter()))
  assert.match(spice(m),/wrdata wavebench-ac.dat v\(in\) v\(n6\)/)
  assert.notEqual(touchstone(m.net),touchstone(filter().net))
  assert.deepEqual(m.net.points[250],filter().net.points[250])
})
test('CLI circuit export and ESR model',() => {
  const args = ['highpass',2,1e9,0,75,90,250]
  assert.ok(success('bom',...args).startsWith('ref,'))
  assert.ok(success('schematic',...args).startsWith('<svg'))
  assert.ok(success('spice',...args).includes('Rload n1 0 75'))
  assert.equal(parseTouchstone(success('filter-esr',...args),'x.s2p').z0,75)
})
