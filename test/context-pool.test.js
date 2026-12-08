import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'

async function stores() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-pool-'))
  return {
    json: openStore({ path: join(dir, 'memories.json') }),
    sqlite: openStore({ adapter: 'sqlite', sqlitePath: join(dir, 'memories.sqlite') }),
    dir,
  }
}

test('contextPool：置顶 + 最近有界，最新交接不因超出 limit 丢失', async () => {
  const { json, sqlite } = await stores()
  for (const store of [json, sqlite]) {
    for (let index = 0; index < 30; index += 1) {
      store.add({ text: `普通记忆 ${index}`, summary: `普通 ${index}`, namespace: 'owner' })
    }
    store.add({ text: '一条置顶', summary: '置顶', namespace: 'owner', pinned: true })
    store.add({ text: '一条很旧的交接', summary: '旧交接', namespace: 'owner', tags: ['handoff'] })
    const pool = store.contextPool({ namespaces: ['owner'], limit: 5 })
    assert.ok(pool.length <= 6)
    assert.ok(pool.some((item) => item.pinned === true))
    assert.ok(pool.some((item) => (item.tags ?? []).includes('handoff')))
    assert.equal(pool.some((item) => item.summary === '普通 0'), false)
    store.close?.()
  }
})

test('contextPool：按 namespace 过滤，不串联系人', async () => {
  const { json, sqlite } = await stores()
  for (const store of [json, sqlite]) {
    store.add({ text: '主人记忆', summary: '主人', namespace: 'owner' })
    store.add({ text: '联系人 A 的记忆', summary: 'A', namespace: 'contact:wxid_a' })
    const owner = store.contextPool({ namespaces: ['', 'owner', 'shared'], limit: 20 })
    assert.ok(owner.some((item) => item.summary === '主人'))
    assert.equal(owner.some((item) => item.summary === 'A'), false)
    const contact = store.contextPool({ namespaces: ['', 'shared', 'contact:wxid_a'], limit: 20 })
    assert.ok(contact.some((item) => item.summary === 'A'))
    store.close?.()
  }
})
