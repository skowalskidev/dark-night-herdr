import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { createSkillIndex } from '../../mods/skill-index.js'
import { watch } from 'node:fs'

const exec = promisify(execFile)
const backend = fileURLToPath(new URL('./backend.py', import.meta.url))

test('a changed snapshot supersedes in-flight loads, failures retain data, close releases watchers', async () => {
  const waits = [], cancelled = [], errors = []
  let dirty
  const index = createSkillIndex({
    load: () => new Promise((resolve,reject) => waits.push({resolve,reject})),
    watch(root, changed) { dirty = changed; return () => cancelled.push(root) },
    onError: error => errors.push(error.message)
  })
  const first = index.start()
  assert.deepEqual(index.complete('/',1).items,[])
  waits.shift().resolve({skills:[{name:'one'}],watchPaths:['/fixture/a']})
  await first
  await index.start()
  const updating = dirty()
  dirty()
  waits.shift().resolve({skills:[{name:'obsolete'}]})
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(index.complete('/',1).items[0].value, 'one')
  waits.shift().resolve({skills:[{name:'two',description:'second'}],watchPaths:['/fixture/b']})
  await updating
  const failed = dirty()
  waits.shift().reject(Error('fixture unavailable'))
  await failed
  assert.deepEqual(errors,['fixture unavailable'])
  assert.equal(index.complete('/s',2).items[0].description,'second')
  const closing = dirty()
  index.close()
  waits.shift().resolve({skills:[],watchPaths:['/fixture/c']})
  await closing
  assert.deepEqual(cancelled,['/fixture/a','/fixture/b'])
})

test('real directory watches refresh edited, added, removed, and externally linked plugin skills', async t => {
  const home = await mkdtemp(join(tmpdir(), 'watched-skills-'))
  t.after(() => rm(home, {recursive:true,force:true}))
  const root = join(home,'.agents/skills')
  const plugin = join(home,'linked-fixture')
  await mkdir(root,{recursive:true})
  await mkdir(join(plugin,'.claude-plugin'),{recursive:true})
  const manifest = join(plugin,'.claude-plugin/plugin.json')
  await writeFile(manifest,'{"name":"demo"}')
  await symlink(plugin,join(root,'alias'))
  async function skill(dir,desc) {
    await mkdir(dir,{recursive:true})
    await writeFile(join(dir,'SKILL.md'),'---\nname: '+dir.split('/').pop()+'\ndescription: '+desc+'\n---\n')
  }
  await skill(join(plugin,'one'),'old')
  let loads = 0
  const index = createSkillIndex({
    async load() {
      loads++
      const {stdout} = await exec('python3',[backend,'skills','--home',home])
      return JSON.parse(stdout)
    }, watch(path, dirty) {
      let timer
      const observer = watch(path,{recursive:true},() => { clearTimeout(timer); timer=setTimeout(dirty,75) })
      return () => {clearTimeout(timer); observer.close()}
    }
  })
  t.after(() => index.close())
  await index.start()
  for (let n=0;n<10;n++) assert.equal(index.complete('/one',4).items[0].description,'old')
  assert.equal(loads,1)
  async function until(matches) {
    for (let n=0;n<100;n++) {
      if (matches(index.complete('/',1).items)) return
      await new Promise(resolve => setTimeout(resolve,50))
    }
    assert.fail('Watch refresh missed a fixture change')
  }
  await skill(join(plugin,'one'),'edited')
  await until(items => items[0]?.description === 'edited')
  await skill(join(plugin,'nested','two'),'added')
  await until(items => items.some(item => item.value === 'demo:two'))
  await writeFile(manifest,'{"name":"updated"}')
  await until(items => items.some(item => item.value === 'updated:two'))
  await rm(join(plugin,'one'),{recursive:true})
  await until(items => items.length === 1 && items[0].value === 'updated:two')
})

test('Unicode drafts preserve text around a replaced token', async () => {
  const index = createSkillIndex({load: async () => ({skills:[{name:'verify',description:'Inspect a fixture'}]})})
  await index.start()
  const text = '🐈\nPlease 🦊 /verXX then send.'
  const cursor = text.indexOf('XX')
  const result = index.complete(text,cursor)
  assert.deepEqual(result.range,{location:cursor-4,length:6})
  const applied = index.apply(text,cursor,result.items[0])
  assert.equal(applied.text,'🐈\nPlease 🦊 /verify then send.')
  assert.equal(applied.cursor,applied.text.indexOf('then'))
  index.close()
})

const shipSkills = [
  {name:'sk:ship-full-detailed-workflow',description:'Full ship harness'},
  {name:'sk:ship-finish-line-merge-or-close',description:'Merge or close'},
  {name:'sk:ship-pr'},{name:'sk:work-full-detailed-workflow'},{name:'ship'},{name:'verify',description:'Check it'},
  ...Array.from({length:300},(_,n) => ({name:`pack${n % 7}:group-${n}-tool-${n % 13}`,description:'filler skill '+n}))
]
async function shipIndex() {
  const index = createSkillIndex({load: async () => ({skills:shipSkills})})
  await index.start()
  const top = query => index.complete(query, query.length).items.map(item => item.value)
  return {index, top}
}

test('words match in any order, across dashes, colons and extra trailing words', async () => {
  const {index, top} = await shipIndex()
  for (const query of ['/full ship','/ship full','/full-ship','/sk:ship full','/full ship extra','/full_ship','/FULL Ship','/full ship-'])
    assert.equal(top(query)[0],'sk:ship-full-detailed-workflow',query)
  assert.ok(top('/ship fin').includes('sk:ship-finish-line-merge-or-close'))
  assert.equal(top('/ship fin')[0],'sk:ship-finish-line-merge-or-close')
  assert.ok(top('/full ship').includes('sk:work-full-detailed-workflow'),'one-word partial matches still listed below')
  assert.equal(top('/ship')[0],'ship','an exact name ranks first')
  assert.equal(top('/sk:ship-pr')[0],'sk:ship-pr')
  index.close()
})

test('the menu closes on a trailing space and a sentence after an exact skill opens none', async () => {
  const {index, top} = await shipIndex()
  assert.deepEqual(top('/full ship '),[])
  assert.deepEqual(top('/verify the result'),[])
  assert.deepEqual(top('/verify a'),[])
  assert.deepEqual(top('/full ship then do one two three four'),[],'more than six words is prose')
  index.close()
})

test('accepting a multi-word query replaces the whole span and keeps surrounding text', async () => {
  const {index} = await shipIndex()
  const text = 'please /ship full and more'
  const cursor = text.indexOf(' and')
  const result = index.complete(text, cursor)
  assert.equal(result.prefix,'/ship full')
  const applied = index.apply(text, cursor, result.items[0])
  assert.equal(applied.text,'please /sk:ship-full-detailed-workflow and more')
  index.close()
})

test('matching about 300 skills stays well under a frame', async () => {
  const {index, top} = await shipIndex()
  const started = performance.now()
  for (let n = 0; n < 50; n++) top('/group tool ' + n)
  assert.ok((performance.now() - started) / 50 < 8)
  index.close()
})
