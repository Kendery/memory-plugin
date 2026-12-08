import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply } from '../src/index.js'

function fakeCtx() {
  const sections = []
  const tools = []
  const effects = []
  const events = []
  return {
    sections,
    tools: {
      register: (tool) => tools.push(tool),
      guard: (fn, name) => { effects.push({ name, fn }); return () => {} },
    },
    registered: tools,
    effects,
    events,
    systemPrompt: { section: (section) => { sections.push(section); return section } },
    inject: () => {},
    effect: (fn, name) => { effects.push({ name, fn }); try { return fn() } catch { return () => {} } },
    on: (name, fn) => { events.push({ name, fn }) },
    logger: { info() {}, warn() {} },
  }
}

test('插件入口：能加载，注册 22 个工具与每日/年轮注入段', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-load-'))
  const ctx = fakeCtx()
  apply(ctx, {
    path: join(dir, 'memories.json'),
    modules: { jiri: false, wechat: false },
  })
  assert.equal(ctx.registered.length, 22)
  const names = ctx.registered.map((tool) => tool.name)
  for (const name of ['memory_daily', 'memory_weekly', 'memory_timeline', 'memory_miss', 'memory_restore', 'memory_trash']) {
    assert.ok(names.includes(name), `缺少 ${name}`)
  }
  const sectionNames = ctx.sections.map((section) => section.name)
  assert.ok(sectionNames.includes('dsh-memory:daily'))
  assert.ok(sectionNames.includes('dsh-memory:pyramid'))
  assert.ok(sectionNames.includes('dsh-memory:recall'))

  const daily = ctx.sections.find((section) => section.name === 'dsh-memory:daily')
  const text = daily.text({ agent: { session: { id: 's1' } }, messages: [] })
  assert.equal(typeof text, 'string')

  const recall = ctx.sections.find((section) => section.name === 'dsh-memory:recall')
  assert.equal(typeof recall.text({ agent: { session: { id: 's1' } }, messages: [] }), 'string')
})
