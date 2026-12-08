import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { keepCandidate } from '../src/review.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-review-'))
  return openStore({ path: join(dir, 'memories.json') })
}

const candidate = (over = {}) => ({
  id: 'cand_test',
  kind: 'semantic',
  scope: 'global',
  namespace: 'owner',
  summary: '',
  text: '',
  source: 'auto',
  ...over,
})

test('keepCandidate：同义改写不再新增，改认已有条目', async () => {
  const store = await setup()
  const existing = store.add({
    text: '在温控/加热方案选择中，用户明确表示不需要为了升温快而牺牲安全性，应优先稳定可控。',
    summary: '用户要求温控方案安全优先，不追求快速升温',
    kind: 'semantic',
  }).item

  const result = keepCandidate({
    store,
    candidate: candidate({
      summary: '用户偏好安全优先，不追求快速升温',
      text: '在温控装置设计中，用户明确表示不需要为了升温快而牺牲安全性，倾向采用更安全、可控的加热方案。',
    }),
  })

  assert.equal(result.deduped, true)
  assert.equal(result.item.id, existing.id)
  assert.ok(result.near >= 0.5)
  assert.equal(store.list().length, 1)
})

test('keepCandidate：数字不同视为更新，不能按重复丢掉', async () => {
  const store = await setup()
  store.add({
    text: '串口波特率是 9600，8N1。',
    summary: '串口配置 9600',
    kind: 'semantic',
  })

  const result = keepCandidate({
    store,
    candidate: candidate({
      summary: '串口配置 115200',
      text: '串口波特率是 115200，8N1。',
    }),
  })

  assert.equal(result.deduped, false)
  assert.equal(store.list().length, 2)
})

test('keepCandidate：带冲突结论的候选跳过去重，正常写入', async () => {
  const store = await setup()
  const existing = store.add({
    text: '串口波特率是 9600，8N1。',
    summary: '串口配置 9600',
    kind: 'semantic',
  }).item

  const result = keepCandidate({
    store,
    candidate: candidate({
      summary: '串口配置 9600 的说明',
      text: '串口波特率是 9600，8N1，用于旧板。',
      supersedes: existing.id,
    }),
  })

  assert.equal(result.deduped, false)
  assert.equal(store.list().length, 2)
})
