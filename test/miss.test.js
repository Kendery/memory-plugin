import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createMissStore, matchMissPhrase } from '../src/miss.js'

const DAY = 86_400_000

async function setup({ now = () => Date.now() } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-miss-'))
  return { dir, miss: createMissStore(join(dir, 'miss-log.json'), { now, ttlDays: 90 }) }
}

test('漏召回：空检索记录、同 query 一分钟内去重', async () => {
  let now = 1000
  const { miss } = await setup({ now: () => now })
  const first = miss.record({ query: '部署在哪台机器', sessionId: 's1', kind: 'empty' })
  assert.ok(first.id)
  const duplicate = miss.record({ query: '部署在哪台机器', sessionId: 's1', kind: 'empty' })
  assert.equal(duplicate.id, first.id)
  assert.equal(miss.count(), 1)
  now += 61_000
  miss.record({ query: '部署在哪台机器', sessionId: 's1', kind: 'empty' })
  assert.equal(miss.count(), 2)
})

test('漏召回：标记已处理、导出回归题、过期清理', async () => {
  let now = 1000
  const { miss } = await setup({ now: () => now })
  const entry = miss.record({ query: '上次说的端口是多少', sessionId: 's1', kind: 'phrase', text: '我不是说过' })
  const marked = miss.mark(entry.id, true)
  assert.equal(marked.handled, true)
  const questions = miss.exportQuestions()
  assert.equal(questions[0].query, '上次说的端口是多少')
  assert.deepEqual(questions[0].mustFind, [])
  now += 91 * DAY
  assert.equal(miss.count(), 0)
})

test('漏召回：用户原话触发词', () => {
  assert.equal(matchMissPhrase('我不是说过端口是 8080 吗'), '我不是说过')
  assert.equal(matchMissPhrase('今天天气不错'), '')
})
