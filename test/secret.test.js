import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { looksLikeSecret, redactSecrets, safeEvidence, secretFieldOf } from '../src/secret.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-secret-'))
  return {
    store: openStore({ path: join(dir, 'memories.json') }),
    candidates: createCandidateStore(join(dir, 'candidates.json')),
  }
}

test('looksLikeSecret：常见密钥/口令命中，普通词不误伤', () => {
  assert.equal(looksLikeSecret('api_key = sk-abcdefghijklmnop'), true)
  assert.equal(looksLikeSecret('密码：hunter2'), true)
  assert.equal(looksLikeSecret('token: abcdefgh'), true)
  assert.equal(looksLikeSecret('token 过期策略'), false)
  assert.equal(looksLikeSecret('部署走 S 盘，不碰 C 盘'), false)
})

test('secretFieldOf：指出命中的字段', () => {
  assert.equal(secretFieldOf({ text: '正常', summary: '密码：1234' }), 'summary')
  assert.equal(secretFieldOf({ text: '正常', evidence: { quote: 'sk-abcdefghijklmnop' } }), 'evidence')
  assert.equal(secretFieldOf({ text: '正常' }), '')
})

test('read/export 前脱敏：旧证据里的密钥样式替换掉', () => {
  assert.equal(redactSecrets('api_key=sk-abcdefghijklmnop 后面正常'), 'api_key=[已脱敏] 后面正常')
  const safe = safeEvidence({ quote: '密码：hunter2', sessionId: 's1', at: 1 })
  assert.equal(safe.quote, '[已脱敏]')
  assert.equal(safe.sessionId, 's1')
  assert.equal(safeEvidence(null), null)
})

test('store.add：正文/摘要/证据命中密钥都拒绝', async () => {
  const { store } = await setup()
  await assert.rejects(
    async () => store.add({ text: 'api_key = sk-abcdefghijklmnop' }),
    (error) => error.code === 'secret-rejected',
  )
  await assert.rejects(async () => store.add({ text: '正常', summary: 'password: abcdefgh' }), /密钥/)
  await assert.rejects(async () => store.add({ text: '正常', evidence: { quote: '密码：hunter2' } }), /密钥/)
  assert.equal(store.count(), 0)
})

test('store.update：只有改到密钥字段才拒绝', async () => {
  const { store } = await setup()
  const { item } = store.add({ text: '正常记忆' })
  await assert.rejects(async () => store.update(item.id, { text: 'api_key = sk-abcdefghijklmnop' }), /密钥/)
  const updated = store.update(item.id, { pinned: true })
  assert.equal(updated.pinned, true)
})

test('importItems：密钥条目跳过并回报原因，其它照常导入', async () => {
  const { store } = await setup()
  const result = store.importItems([
    { text: '正常导入' },
    { text: 'api_key = sk-abcdefghijklmnop' },
  ])
  assert.equal(result.imported, 1)
  assert.equal(result.skipped, 1)
  assert.equal(result.errors[0].reason, 'secret')
  assert.equal(store.count(), 1)
})

test('candidates.add：候选也走同一道密钥闸', async () => {
  const { candidates } = await setup()
  assert.throws(() => candidates.add({ text: '密码：hunter2' }), /密钥/)
  assert.equal(candidates.count(), 0)
})
