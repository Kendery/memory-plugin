import test from 'node:test'
import assert from 'node:assert/strict'

import { createSessionMeta } from '../src/session-meta.js'

function service(over = {}) {
  return {
    calls: 0,
    async readTitleSnapshots(ids) {
      this.calls += 1
      return ids.map((id) => ({
        sessionId: id,
        status: 'fulfilled',
        value: { title: { title: `标题-${id}` } },
      }))
    },
    async listSessions() {
      return [{ header: { id: 's-1' } }, { header: { id: 's-2' } }]
    },
    ...over,
  }
}

test('titlesFor：批量读标题，返回字符串，并在 TTL 内命中缓存', async () => {
  const query = service()
  let clock = 1000
  const meta = createSessionMeta({ getQuery: () => query, now: () => clock, ttlMs: 100 })

  const first = await meta.titlesFor(['s-1', 's-2', 's-1', ''])
  assert.deepEqual([...first.entries()], [['s-1', '标题-s-1'], ['s-2', '标题-s-2']])
  assert.equal(query.calls, 1)

  clock = 1050
  await meta.titlesFor(['s-1'])
  assert.equal(query.calls, 1, 'TTL 内不该重复读')

  clock = 1200
  await meta.titlesFor(['s-1'])
  assert.equal(query.calls, 2, 'TTL 过期后应重读')
})

test('titlesFor：读失败 / 服务缺失时降级为空，不抛错', async () => {
  const broken = service({ async readTitleSnapshots() { throw new Error('boom') } })
  const meta = createSessionMeta({ getQuery: () => broken })
  assert.deepEqual([...(await meta.titlesFor(['s-1'])).entries()], [])

  const missing = createSessionMeta({ getQuery: () => null })
  assert.equal(await missing.titleOf('s-1'), '')
})

test('titlesFor：没有标题事件时缓存空标题，但不同步报错', async () => {
  let calls = 0
  const query = service({
    async readTitleSnapshots(ids) {
      calls += 1
      return ids.map((id) => ({ sessionId: id, status: 'fulfilled', value: { title: null } }))
    },
  })
  const meta = createSessionMeta({ getQuery: () => query })
  assert.equal(await meta.titleOf('s-1'), '')
  assert.equal(await meta.titleOf('s-1'), '')
  assert.equal(calls, 1, '空标题也要缓存，避免每次刷新都读日志')
})

test('existingSessionIds：返回实时/持久化的会话 id，失败返回 null', async () => {
  const meta = createSessionMeta({ getQuery: () => service() })
  const ids = await meta.existingSessionIds()
  assert.ok(ids.has('s-1'))
  assert.ok(ids.has('s-2'))

  const broken = createSessionMeta({ getQuery: () => service({ async listSessions() { throw new Error('boom') } }) })
  assert.equal(await broken.existingSessionIds(), null)
  assert.equal(await createSessionMeta({ getQuery: () => null }).existingSessionIds(), null)

  const noPersistence = createSessionMeta({ getQuery: () => service(), hasPersistence: () => false })
  assert.equal(await noPersistence.existingSessionIds(), null, '没有持久化时不能把旧会话误判为已删除')
})
