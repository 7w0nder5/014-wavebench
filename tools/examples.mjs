import { kitDemo } from '../src/kit-demo.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { filter, cableDemo, fixtureDemo, loadDemo, oslDemo } from '../src/lab.mjs'
import { touchstone } from '../src/touchstone.mjs'
import { repeatDemo } from '../src/repeat.mjs'
import { cascade } from '../src/network.mjs'
import { coilDemo } from '../src/extract.mjs'

const save = (name, net) => writeFileSync(new URL('../examples/'+name+'.s'+net.ports+'p', import.meta.url), touchstone(net))
mkdirSync(new URL('../examples', import.meta.url), {recursive:true})
save('filter',filter().net)
save('antenna',loadDemo())
save('cable',cableDemo())
save('coil',coilDemo())
for (const [name, net] of Object.entries(fixtureDemo())) if (name !== 'dut') save('fixture-'+name, net)
for (const [name, net] of Object.entries(oslDemo())) if (name !== 'dut') save('osl-'+name, net)
mkdirSync(new URL('../examples/repeat/',import.meta.url),{recursive:true})
mkdirSync(new URL('../examples/repeat-raw/',import.meta.url),{recursive:true})
const {sweeps,mean} = repeatDemo()
const grid = new Set(mean.points.map(p=>p.f))
const onGrid = net => ({...net,points:net.points.filter(p=>grid.has(p.f))})
const fixtures = fixtureDemo()
const left = onGrid(fixtures.left), right = onGrid(fixtures.right)
save('repeat-left',left)
save('repeat-right',right)
for (const sweep of sweeps) {
  writeFileSync(new URL('../examples/repeat/'+sweep.name,import.meta.url),touchstone(sweep))
  const raw = cascade(left,cascade(sweep,right))
  writeFileSync(new URL('../examples/repeat-raw/'+sweep.name,import.meta.url),touchstone(raw))
}

const kitFolder = new URL('../examples/kit/',import.meta.url)
mkdirSync(kitFolder,{recursive:true})
const calibration = kitDemo()
for (const net of [calibration.raw,...calibration.rows.flatMap(r=>[r.measured,r.definition])]) {
  writeFileSync(new URL(net.name,kitFolder),touchstone(net))
}
writeFileSync(new URL('standards.json',kitFolder),JSON.stringify(calibration.kit)+'\n')
