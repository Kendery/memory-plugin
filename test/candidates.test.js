import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createCandidateStore } from '../src/candidates.js'

async function setup(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-cand-'))
  const file = join(dir, 'candidates.json')
  const store = createCandidateStore(file, options)
  return { dir, file, store }
}

test('提议进候选队列，同文去重', async () => {
  const { store } = await setup()
  const first = store.add({ text: '日期统一用 ISO', reason: '用户说以后都这样' })
  assert.equal(first.deduped, false)
  assert.match(first.item.id, /^cand_[0-9a-f]{10}$/)
  assert.equal(first.item.source, 'model')
  assert.equal(first.item.confidence, null)

  const second = store.add({ text: '日期统一用 ISO' })
  assert.equal(second.deduped, true)
  assert.equal(store.count(), 1)
})

test('候选带过期时间，过期后读取即清理', async () => {
  const { file, store } = await setup({ ttlDays: 1 })
  const { item } = store.add({ text: '会过期的候选' })
  assert.ok(item.expiresAt > item.createdAt)

  const raw = JSON.parse(await readFile(file, 'utf8'))
  raw.items[0].expiresAt = Date.now() - 1000
  await writeFile(file, JSON.stringify(raw), 'utf8')

  assert.equal(store.count(), 0)
  assert.deepEqual(store.list(), [])
})

test('候选过期天数跟随 getTtlDays（设置页热改）', async () => {
  let ttl = 2
  const { store } = await setup({ ttlDays: 14, getTtlDays: () => ttl })
  const first = store.add({ text: '两天候选' }).item
  assert.equal(Math.round((first.expiresAt - first.createdAt) / 86_400_000), 2)

  ttl = 5
  const second = store.add({ text: '五天候选' }).item
  assert.equal(Math.round((second.expiresAt - second.createdAt) / 86_400_000), 5)
})

test('remove 与 clear', async () => {
  const { store } = await setup()
  const a = store.add({ text: 'a' })
  const b = store.add({ text: 'b' })
  assert.equal(store.remove(a.item.id), true)
  assert.equal(store.remove(a.item.id), false)
  assert.equal(store.clear(), 1)
  assert.equal(store.count(), 0)
  assert.ok(b)
})

test('坏文件改名备份后从空队列开始', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-cand-'))
  const file = join(dir, 'candidates.json')
  await writeFile(file, 'not json', 'utf8')
  const store = createCandidateStore(file)
  assert.equal(store.count(), 0)
  assert.equal(store.add({ text: '还能继续' }).deduped, false)
})

test('候选内容为空或超长会被拒', async () => {
  const { store } = await setup()
  assert.throws(() => store.add({ text: '   ' }), /不能为空/)
  assert.throws(() => store.add({ text: 'x'.repeat(2100) }), /超过上限/)
})
