import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { resolveConfig } from '../src/config.js'
import { buildTools } from '../src/tools.js'
import { normalizeEntry, visibleEntries } from '../src/store/entry.js'
import { createAuditLog } from '../src/audit.js'

const defineTool = (definition) => definition

function fakeContacts() {
  const entries = [
    { sessionId: 'wechat-a', wxid: 'wxid_a', name: 'A', kind: 'contact' },
    { sessionId: 'wechat-b', wxid: 'wxid_b', name: 'B', kind: 'contact' },
  ]
  const map = new Map(entries.map((entry) => [entry.sessionId, entry]))
  return { get: (id) => map.get(id) ?? null, list: () => entries.slice() }
}

test('visibleEntries：sharedWith 只对指定联系人可见，空数组仍是全部', () => {
  const items = [
    normalizeEntry({ text: '只给 A 的', scope: 'global', sharedWithContacts: true, sharedWith: ['wxid_a'] }),
    normalizeEntry({ text: '给所有人的', scope: 'global', sharedWithContacts: true, sharedWith: [] }),
    normalizeEntry({ text: '没共享的', scope: 'global' }),
  ]
  const a = visibleEntries(items, { principal: 'contact:wxid_a', sessionId: 'wechat-a' }).map((item) => item.text)
  const b = visibleEntries(items, { principal: 'contact:wxid_b', sessionId: 'wechat-b' }).map((item) => item.text)
  assert.deepEqual(a.sort(), ['只给 A 的', '给所有人的'].sort())
  assert.deepEqual(b, ['给所有人的'])
})

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-share-'))
  const file = join(dir, 'memories.json')
  const store = openStore({ path: file })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  const options = resolveConfig({ path: file })
  const contacts = fakeContacts()
  const audit = { entries: [], append(entry) { this.entries.push(entry) } }
  let context = { sessionId: 'session-1', workspace: 'S:\\ws' }
  const tools = buildTools({
    defineTool, store, candidates, options, contacts, audit,
    consolidator: { runOnce: async () => ({ ok: true }) },
    context: () => context,
  })
  return { store, tools, audit, setContext: (next) => { context = next } }
}

test('工具：逐联系人共享只对指定的人生效', async () => {
  const { tools, setContext } = await setup()
  await tools.write.execute({
    text: '周末有空，可以约饭',
    scope: 'global',
    sharedWithContacts: true,
    sharedWith: 'wxid_a',
  })

  setContext({ sessionId: 'wechat-a', workspace: '' })
  assert.equal((await tools.search.execute({ query: '周末' })).count, 1)
  setContext({ sessionId: 'wechat-b', workspace: '' })
  assert.equal((await tools.search.execute({ query: '周末' })).count, 0)
})

test('审计：跨会话检索与读取会记动作，但不抄正文', async () => {
  const { tools, audit, setContext } = await setup()
  setContext({ sessionId: 'wechat-a', workspace: '' })
  const secret = await tools.write.execute({ text: 'A 说下周去杭州' })

  setContext({ sessionId: 'session-1', workspace: 'S:\\ws' })
  const cross = await tools.search.execute({ query: '杭州', includeContacts: true })
  assert.equal(cross.count, 1)
  const searchLog = audit.entries.find((entry) => entry.action === 'memory.search.contacts')
  assert.ok(searchLog)
  assert.equal(searchLog.detail.query, '杭州')
  assert.deepEqual(searchLog.detail.ids, [secret.id])
  // 只记查询词与 id，不抄联系人正文。
  assert.doesNotMatch(JSON.stringify(searchLog), /A 说下周去杭州/)

  await tools.read.execute({ id: secret.id })
  const readLog = audit.entries.find((entry) => entry.action === 'memory.read.contact')
  assert.ok(readLog)
  assert.equal(readLog.target, secret.id)
})

test('审计日志：追加、倒序读取、坏行跳过', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-audit-'))
  const file = join(dir, 'audit.jsonl')
  const log = createAuditLog(file)
  log.append({ action: 'a', target: '1' })
  log.append({ action: 'b', target: '2', detail: { x: 1 } })
  await writeFile(file, `${readFileSync(file, 'utf8')}broken line\n`, 'utf8')

  const items = log.list({ limit: 10 })
  assert.equal(items.length, 2)
  assert.equal(items[0].action, 'b')
  assert.equal(items[1].action, 'a')
  assert.deepEqual(items[0].detail, { x: 1 })
})
