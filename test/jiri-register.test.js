import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { registerJiri } from '../src/jiri/index.js'

const defineTool = (definition) => definition

function fakeCtx() {
  const tools = []
  return {
    tools: { register: (tool) => tools.push(tool) },
    inject: () => {},
    effect: () => {},
    logger: { info() {}, warn() {} },
    registered: tools,
  }
}

test('registerJiri：注册 9 个工具并能在临时目录读写', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-jiri-merge-'))
  const file = join(dir, 'jiri', 'items.json')
  const ctx = fakeCtx()
  const handle = registerJiri(ctx, { file, defineTool })

  assert.equal(ctx.registered.length, 9)
  assert.deepEqual(
    ctx.registered.map((tool) => tool.name).sort(),
    ['jiri_add', 'jiri_brief', 'jiri_delete', 'jiri_done', 'jiri_export', 'jiri_list', 'jiri_lunar', 'jiri_reminders', 'jiri_update'],
  )

  const add = ctx.registered.find((tool) => tool.name === 'jiri_add')
  const list = ctx.registered.find((tool) => tool.name === 'jiri_list')
  await add.execute({ title: '合并后的第一条待办', date: handle.today() })
  const rows = await list.execute({ scope: 'today' })
  assert.equal(rows.count, 1)
  assert.equal(rows.rows[0].title, '合并后的第一条待办')
  assert.ok(existsSync(file))
})

test('registerJiri：从旧 dsh-reminder 目录复制数据，且不删除旧文件', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-jiri-home-'))
  const oldDir = join(home, 'storages', 'dsh-reminder')
  await mkdir(oldDir, { recursive: true })
  const legacy = join(oldDir, 'items.json')
  await writeFile(legacy, JSON.stringify({ version: 1, items: [{ id: 'jiri_legacy', title: '旧数据', kind: 'todo', date: '2026-11-11', repeat: 'none', done: [] }] }), 'utf8')

  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const ctx = fakeCtx()
    const handle = registerJiri(ctx, { defineTool })
    assert.equal(handle.file, join(home, 'storages', 'dsh-memory', 'jiri', 'items.json'))
    assert.ok(existsSync(handle.file), '新路径应复制出 items.json')
    assert.ok(existsSync(legacy), '旧文件应保留')
    const list = ctx.registered.find((tool) => tool.name === 'jiri_list')
    const rows = await list.execute({ scope: 'all' })
    assert.equal(rows.count, 1)
    assert.equal(rows.rows[0].title, '旧数据')
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
})

test('registerJiri：没有 defineTool 时明确报错', () => {
  assert.throws(() => registerJiri(fakeCtx(), {}), /defineTool/)
})
