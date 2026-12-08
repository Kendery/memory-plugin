import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { upsertTopic, findByTopicKey } from '../src/store/topic.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-topic-'))
  const store = openStore({ path: join(dir, 'memories.json') })
  return { dir, store }
}

test('topicKey：同键再次写入覆盖同一条，id/createdAt 不变', async () => {
  const { store } = await setup()
  const first = upsertTopic(store, {
    text: '【每日记忆】11 月 21 日：第一版',
    summary: '11 月 21 日 第一版',
    topicKey: 'daily_2026-11-21',
    source: 'diary',
  })
  assert.equal(first.created, true)
  const second = upsertTopic(store, {
    text: '【每日记忆】11 月 21 日：第二版',
    summary: '11 月 21 日 第二版',
    topicKey: 'daily_2026-11-21',
    source: 'diary',
  })
  assert.equal(second.created, false)
  assert.equal(second.item.id, first.item.id)
  assert.equal(store.count(), 1)
  assert.match(store.list()[0].text, /第二版/)
  assert.equal(findByTopicKey(store, 'daily_2026-11-21').id, first.item.id)
})

test('topicKey：不同 namespace 不互相覆盖', async () => {
  const { store } = await setup()
  upsertTopic(store, { text: 'owner', topicKey: 'daily_2026-11-21', namespace: 'owner' })
  upsertTopic(store, { text: 'contact', topicKey: 'daily_2026-11-21', namespace: 'contact:wxid_1' })
  assert.equal(store.count(), 2)
})
