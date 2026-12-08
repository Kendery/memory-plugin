import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createTrashStore } from '../src/trash.js'

const DAY = 86_400_000

async function setup({ now = () => Date.now(), retentionDays = 30 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-trash-'))
  return { dir, trash: createTrashStore(join(dir, 'trash.json'), { now, retentionDays }) }
}

test('回收站：add/list/take 保留原 id 与正文', async () => {
  const { trash } = await setup()
  const entry = trash.add({ id: 'mem_1', summary: '部署走 S 盘', text: '部署走 S 盘，不碰 C 盘' }, { by: 'owner', reason: 'test' })
  assert.equal(entry.id, 'mem_1')
  assert.equal(trash.count(), 1)
  assert.equal(trash.list()[0].deletedReason, 'test')
  const taken = trash.take('mem_1')
  assert.equal(taken.id, 'mem_1')
  assert.equal(taken.text, '部署走 S 盘，不碰 C 盘')
  assert.equal(trash.count(), 0)
})

test('回收站：purge / clear / 过期自动清理', async () => {
  let now = 0
  const { trash } = await setup({ now: () => now, retentionDays: 30 })
  trash.add({ id: 'a', text: 'a' })
  trash.add({ id: 'b', text: 'b' })
  assert.equal(trash.purge('a'), true)
  assert.equal(trash.purge('missing'), false)
  assert.equal(trash.count(), 1)
  assert.equal(trash.clear(), 1)
  assert.equal(trash.count(), 0)

  now = 0
  trash.add({ id: 'old', text: 'old' })
  now = 31 * DAY
  assert.equal(trash.count(), 0)
})

test('回收站：同名 id 覆盖旧副本，不重复占位', async () => {
  const { trash } = await setup()
  trash.add({ id: 'x', text: '第一次' })
  trash.add({ id: 'x', text: '第二次' })
  assert.equal(trash.count(), 1)
  assert.equal(trash.list()[0].text, '第二次')
})
