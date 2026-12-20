import { mkdirSync, writeFileSync } from 'node:fs'
import { filter, cableDemo, fixtureDemo, loadDemo, oslDemo } from '../src/lab.mjs'
import { touchstone } from '../src/touchstone.mjs'

const save = (name, net) => writeFileSync(new URL('../examples/'+name+'.s'+net.ports+'p', import.meta.url), touchstone(net))
mkdirSync(new URL('../examples', import.meta.url), {recursive:true})
save('filter',filter().net)
save('antenna',loadDemo())
save('cable',cableDemo())
for (const [name, net] of Object.entries(fixtureDemo())) if (name !== 'dut') save('fixture-'+name, net)
for (const [name, net] of Object.entries(oslDemo())) if (name !== 'dut') save('osl-'+name, net)
