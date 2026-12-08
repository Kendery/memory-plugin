import test from 'node:test'
import assert from 'node:assert/strict'

import { createCompactionSnapshots } from '../src/snapshot.js'

function setup({ enabled = true, addError = null, namespaceFor = null } = {}) {
  const added = []
  const warnings = []
  const snapshot = createCompactionSnapshots({
    store: {
      add(input) {
        if (addError) throw addError
        added.push(input)
        return { item: { id: 'mem_snap' }, deduped: false }
      },
    },
    settings: { get: () => ({ snapshot: { enabled } }) },
    options: { maxTextChars: 2000 },
    logger: { warn: (message) => warnings.push(message) },
    namespaceFor,
    now: () => 2000,
  })
  return { snapshot, added, warnings }
}

test('compaction/summary 写一条会话范围、已失效的快照', () => {
  const { snapshot, added } = setup()
  const result = snapshot.handle({ id: 's-1' }, {
    type: 'compaction/summary',
    time: 1794282550878,
    data: { summary: '  前面的  关键结论  ' },
  })
  assert.equal(added.length, 1)
  assert.equal(added[0].text, '前面的 关键结论')
  assert.equal(added[0].scope, 'session')
  assert.equal(added[0].sessionId, 's-1')
  assert.equal(added[0].originSessionId, 's-1')
  assert.equal(added[0].source, 'auto')
  assert.equal(added[0].invalidAt, 1794282550878)
  assert.match(added[0].tags, /snapshot/)
  assert.equal(result.item.id, 'mem_snap')
})

test('快照写入带 namespace（0.28 physical 路由用）', () => {
  const { snapshot, added } = setup({ namespaceFor: (id) => (id === 'wechat-a' ? 'contact:wxid_a' : 'owner') })
  snapshot.handle({ id: 'wechat-a' }, { type: 'compaction/summary', data: { summary: '联系人会话压缩' } })
  assert.equal(added.length, 1)
  assert.equal(added[0].namespace, 'contact:wxid_a')
  assert.equal(added[0].sessionId, 'wechat-a')
})

test('关闭开关、非压缩事件、空摘要都不写', () => {
  const off = setup({ enabled: false })
  off.snapshot.handle({ id: 's-1' }, { type: 'compaction/summary', data: { summary: 'x' } })
  assert.equal(off.added.length, 0)

  const { snapshot, added } = setup()
  snapshot.handle({ id: 's-1' }, { type: 'user/message', data: { content: [] } })
  snapshot.handle({ id: 's-1' }, { type: 'compaction/summary', data: { summary: '   ' } })
  snapshot.handle({}, { type: 'compaction/summary', data: { summary: 'x' } })
  assert.equal(added.length, 0)
})

test('compaction/summary 的 summary 是 text block 数组时也能提取正文', () => {
  const { snapshot, added } = setup()
  snapshot.handle({ id: 's-1' }, {
    type: 'compaction/summary',
    time: 1,
    data: {
      summary: [
        { type: 'text', text: '第一段结论' },
        { type: 'text', text: '第二段待办' },
      ],
    },
  })
  assert.equal(added[0].text, '第一段结论 第二段待办')
})

test('超长摘要截断到 8000 字，避免撑爆记忆库', () => {
  const { snapshot, added } = setup()
  snapshot.handle({ id: 's-1' }, {
    type: 'compaction/summary',
    time: 1,
    data: { summary: '字'.repeat(9000) },
  })
  assert.equal(added[0].text.length, 8000 + '…（快照截断）'.length)
  assert.ok(added[0].maxTextChars >= added[0].text.length)
})

test('摘要里出现密钥/口令时不落盘', () => {
  const { snapshot, added } = setup()
  snapshot.handle({ id: 's-1' }, {
    type: 'compaction/summary',
    time: 1,
    data: { summary: '用户说 api_key=sk-1234567890abcdef 要保密' },
  })
  assert.equal(added.length, 0)
})

test('写入失败只记日志，不抛给会话', () => {
  const { snapshot, warnings } = setup({ addError: new Error('disk full') })
  assert.doesNotThrow(() => snapshot.handle({ id: 's-1' }, {
    type: 'compaction/summary',
    time: 1,
    data: { summary: '摘要' },
  }))
  assert.match(warnings[0], /压缩快照写入失败/)
})
