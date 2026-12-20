import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTouchstone as parse, touchstone, fileLimit } from '../src/touchstone.mjs'
import { filter, loadDemo } from '../src/lab.mjs'
import { csv, inspect, intervals, nearest, screen, vswr } from '../src/measure.mjs'

const one = text => parse(text,'file.s1p')
const two = text => parse(text,'file.s2p')
const v2 = '[Version] 2.0\n# kHz S RI R 50\n[Number of Ports] 2\n[Two-Port Data Order] 12_21\n'+
  '[Number of Frequencies] 1\n[Matrix Format] Full\n[Reference] 75 75\n'+
  '[Network Data]\n1 1 2 3 4 5 6 7 8\n[End]\n'

test('Touchstone defaults and case-insensitive options', () => {
  const n = one('!\n#\n1 0.5 90 ! load')
  assert.equal(n.z0,50)
  assert.equal(n.points[0].f,1e9)
  assert.equal(n.points[0].s[0][1],0.5)
  assert.equal(parse('# R 25 db mhz s\r\n2 -20 0','x.S1P').points[0].s[0][0],0.1)
})
test('S21 precedes S12 in v1, even with continuations', () => {
  const n = two('# hz S RI\n0 1 2 3 4\n! continuation\n5 6 7 8\n')
  assert.deepEqual(n.points,[{f:0,s:[[1,2],[3,4],[5,6],[7,8]]}])
})
test('explicit v2 order and reference', () => {
  const n = parse(v2,'a.ts')
  assert.equal(n.z0,75)
  assert.deepEqual(n.points,[{f:1000,s:[[1,2],[5,6],[3,4],[7,8]]}])
  assert.equal(parse(v2.replace('12_21','21_12'),'a.ts').points[0].s[1][0],3)
})
test('round trips preserve doubles and metadata', () => {
  for (const n of [filter().net,loadDemo()]) {
    const file = touchstone(n)
    assert.match(file,/^[\x00-\x7F]+$/)
    const p = parse(file,'a.s'+n.ports+'p')
    assert.deepEqual({...p,name:n.name},n)
  }
})
for (const [key,text] of Object.entries({
  'nondecimal':'#\n0x40 0 0','nonfinite':'#\n1 1e400 0','typo':'# HZ SW RI\n0 0 0',
  'negative reference':'# R -12\n1 0 0','multiple options':'#\n#\n1 0 0',
  'no options':'1 0 0','negative MA':'# MA\n1 -1 90','out of range':'# DB\n1 2000 0',
  'repeated unit':'# HZ MHZ\n1 0 0','duplicate sample':'#\n0 0 0\n0 0 0',
  'bad row':'#\n1 1','descending':'#\n2 1 0\n1 1 0','port reference':'#\n1 0 0\n! Port Impedance 50 0.1',
  'wrong parameter':'# Z\n1 0 0','empty':'#\n! no data'
})) test('reject '+key,() => assert.throws(() => one(text)))

for (const [what,a,b] of [
  ['truncated','[End]',''],['extra','[End]','[End]\n1 0 0'], ['port mismatch','Ports] 2','Ports] 1'],
  ['unequal Z0','75 75','50 75'],['count','Frequencies] 1','Frequencies] 2'],
  ['noise','[End]','[Noise Data]\n[End]'],['triangular','Full','Lower'],['unknown version','2.0','2.1'],
  ['bad order','12_21','21_21'],['missing order','[Two-Port Data Order] 12_21','']
]) test('reject v2 '+what,() => assert.throws(() => two(v2.replace(a,b))))
test('reject missing extension and oversize records',() => {
  assert.throws(() => parse('#\n1 0 0','x.dat'))
  assert.throws(() => one(' '.repeat(fileLimit+1)))
  assert.throws(() => two('#\n1 1 0'))
})
test('open input has blank impedance, undefined VSWR and no one-point delay', () => {
  assert.equal(csv(one('#\n1 1 0')).split('\n')[1].trim(),'1000000000,1,0,0,0,,,,,1')
  assert.equal(vswr([1.1,0]),null)
})
test('band boundaries inclusive, out of range and empty selections rejected', () => {
  const n = one('# HZ S DB\n0 -11 0\n5 -10 0\n7 -9 0\n15 -20 0')
  const run = (startHz,stopHz) => screen(n,{startHz,stopHz,s11MaxDb:-10})
  assert.equal(run(0,5).pass,true)
  assert.deepEqual(run(0,15).failing,[{start:7,stop:7,samples:1}])
  assert.throws(() => run(1,4))
  assert.throws(() => run(0,16))
  assert.equal(nearest(n,6),1)
  assert.equal(nearest(n,50),3)
})
test('relative passband excludes all-zero transmission', () => {
  const n = two('#\n1 0 0 0 0 0 0 0 0')
  assert.deepEqual(inspect(n).relative3dB,[])
  assert.deepEqual(intervals(n.points,() => false),[])
})
