import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import {
  MAX_FACT_KEY_CHARS,
  assertFieldLimits,
  markSameFactKey,
  normalizeEntry,
  normalizeFactKey,
} from '../src/store/entry.js'
import { gradeHits } from '../src/grade.js'
import { createCandidateStore } from '../src/candidates.js'
import { createSettingsStore } from '../src/settings.js'
import { createPersonaStore } from '../src/personas.js'
import { createSessionStore } from '../src/sessions.js'
import { resolveConfig } from '../src/config.js'
import { createApi } from '../src/api.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-factkey-'))
  const file = join(dir, 'memories.json')
  const store = openStore({ path: file })
  return { dir, file, store }
}

test('factKey 归一化：全角点、空白、大小写、首尾点', () => {
  assert.equal(normalizeFactKey('  用户．咖啡偏好 '), '用户.咖啡偏好')
  assert.equal(normalizeFactKey('用户..咖啡偏好.'), '用户.咖啡偏好')
  assert.equal(normalizeFactKey('DSH-Memory.版本'), 'dsh-memory.版本')
  assert.equal(normalizeFactKey(''), '')
  assert.equal(normalizeFactKey(null), '')
})

test('factKey 超长拒绝、写入后落库', async () => {
  const { store } = await setup()
  assert.throws(
    () => assertFieldLimits({ factKey: 'x'.repeat(MAX_FACT_KEY_CHARS + 1) }),
    /超过上限/,
  )
  const { item } = store.add({ text: '用户喜欢喝美式，不加糖', kind: 'semantic', factKey: '用户.咖啡偏好' })
  const saved = store.get(item.id)
  assert.equal(saved.factKey, '用户.咖啡偏好')
  assert.equal(saved.possibleSupersededBy, '')
  const normalized = normalizeEntry({ text: 'x', factKey: ' A．B ' })
  assert.equal(normalized.factKey, 'a.b')
})

test('同键落库：新 semantic 把旧条目标成 possible-superseded，但不失效', async () => {
  const { store } = await setup()
  const first = store.add({
    text: '用户喜欢喝美式，不加糖',
    summary: '用户喜欢美式咖啡',
    kind: 'semantic',
    tags: ['咖啡'],
    factKey: '用户.咖啡偏好',
  })
  const second = store.add({
    text: '用户改喝拿铁，少糖',
    summary: '用户改喝拿铁咖啡',
    kind: 'semantic',
    tags: ['饮品'],
    factKey: '用户．咖啡偏好',
  })
  const old = store.get(first.item.id)
  assert.equal(old.possibleSupersededBy, second.item.id)
  assert.ok(old.possibleSupersededAt > 0)
  assert.equal(old.invalidAt, null)
  assert.equal(old.feedback, null)
  assert.equal(store.get(second.item.id).possibleSupersededBy, '')
  assert.equal(store.count(), 2)
})

test('同键落库的边界：跨范围、非 semantic、已失效/已标错、更新更晚的条目不标', async () => {
  const { store } = await setup()
  const ownerOld = store.add({
    text: '主人的偏好是美式', kind: 'semantic', factKey: 'owner.咖啡', namespace: 'owner',
  })
  store.add({
    text: '联系人的偏好是拿铁', kind: 'semantic', factKey: 'owner.咖啡', namespace: 'contact:wxid_a',
    scope: 'session', sessionId: 'wechat-a',
  })
  assert.equal(store.get(ownerOld.item.id).possibleSupersededBy, '')

  const episodic = store.add({ text: '某天喝了美式', kind: 'episodic', factKey: 'day.咖啡' })
  store.add({ text: '某天又喝了拿铁', kind: 'semantic', factKey: 'day.咖啡' })
  assert.equal(store.get(episodic.item.id).possibleSupersededBy, '')

  const expired = store.add({ text: '旧偏好：美式', kind: 'semantic', factKey: 'user.咖啡2' })
  store.update(expired.item.id, { invalidAt: Date.now() - 1000 })
  store.add({ text: '新偏好：拿铁', kind: 'semantic', factKey: 'user.咖啡2' })
  assert.equal(store.get(expired.item.id).possibleSupersededBy, '')

  const rejected = store.add({ text: '误记：喜欢速溶', kind: 'semantic', factKey: 'user.咖啡3' })
  store.update(rejected.item.id, { feedback: { kind: 'wrong', at: Date.now() } })
  store.add({ text: '实情：只喝手冲', kind: 'semantic', factKey: 'user.咖啡3' })
  assert.equal(store.get(rejected.item.id).possibleSupersededBy, '')
})

test('markSameFactKey 纯函数：只标同键同范围的旧条目，最多 limit 条', () => {
  const base = { id: 'new', kind: 'semantic', factKey: 'a.b', createdAt: 100, updatedAt: 100, text: '新' }
  const items = [
    { id: 'old1', kind: 'semantic', factKey: 'a.b', createdAt: 1, updatedAt: 1, text: '旧1', namespace: 'owner' },
    { id: 'old2', kind: 'episodic', factKey: 'a.b', createdAt: 1, updatedAt: 1, text: '旧2', namespace: 'owner' },
    { id: 'old3', kind: 'semantic', factKey: 'a.b', createdAt: 1, updatedAt: 1, text: '旧3', namespace: 'contact:x' },
  ]
  const result = markSameFactKey([...items, { ...base, namespace: 'owner' }], { ...base, namespace: 'owner' }, { at: 101 })
  assert.deepEqual(result.superseded, ['old1'])
  assert.equal(result.items.find((item) => item.id === 'old2').possibleSupersededBy, undefined)
  assert.equal(result.items.find((item) => item.id === 'old3').possibleSupersededBy, undefined)
  const limited = markSameFactKey([
    ...Array.from({ length: 3 }, (_, index) => ({
      id: `o${index}`, kind: 'semantic', factKey: 'a.b', createdAt: 1, updatedAt: 1, text: `旧${index}`, namespace: 'owner',
    })),
    { ...base, namespace: 'owner' },
  ], { ...base, namespace: 'owner' }, { at: 101, limit: 2 })
  assert.equal(limited.superseded.length, 2)
})

test('编辑正文或事实键会清掉旧的「可能被取代」指针', async () => {
  const { store } = await setup()
  const first = store.add({ text: '旧事实：美式', kind: 'semantic', factKey: 'user.咖啡' })
  store.add({ text: '新事实：拿铁', kind: 'semantic', factKey: 'user.咖啡' })
  assert.equal(store.get(first.item.id).possibleSupersededBy !== '', true)

  const edited = store.update(first.item.id, { text: '补充：周日喝美式' })
  assert.equal(edited.possibleSupersededBy, '')
  assert.equal(edited.possibleSupersededAt, 0)
})

test('分级：写入时留下的同键指针会降级并给出「同键」理由', async () => {
  const { store } = await setup()
  const first = store.add({
    text: '用户喜欢喝美式',
    summary: '用户喜欢美式咖啡',
    kind: 'semantic',
    tags: ['咖啡'],
    factKey: '用户.咖啡偏好',
  })
  const second = store.add({
    text: '用户改喝拿铁',
    summary: '用户改喝拿铁咖啡',
    kind: 'semantic',
    tags: ['饮品'],
    factKey: '用户.咖啡偏好',
  })
  const pool = store.list()
  const rows = [
    { item: store.get(first.item.id) },
    { item: store.get(second.item.id) },
  ]
  const graded = gradeHits({
    rows, query: '用户 咖啡', pool, now: Date.now(),
  })
  const [oldRow, newRow] = graded
  assert.ok(oldRow.flags.includes('possible-superseded'))
  assert.match(oldRow.reason, /同键/)
  assert.match(oldRow.reason, new RegExp(second.item.id))
  assert.equal(oldRow.possibleSupersededBy, second.item.id)
  assert.notEqual(oldRow.grade, 'cite')
  assert.ok(!newRow.flags.includes('possible-superseded'))
})

test('分级：目标被删或指针过时就不算（不靠陈旧指针降级）', async () => {
  const { store } = await setup()
  const first = store.add({
    text: '用户喜欢喝美式',
    summary: '用户喜欢美式咖啡',
    kind: 'semantic',
    tags: ['咖啡'],
    factKey: '用户.咖啡偏好',
  })
  const second = store.add({
    text: '用户改喝拿铁',
    summary: '用户改喝拿铁咖啡',
    kind: 'semantic',
    tags: ['饮品'],
    factKey: '用户.咖啡偏好',
  })
  store.remove(second.item.id)
  const pool = store.list()
  const graded = gradeHits({ rows: [{ item: store.get(first.item.id) }], query: '用户 咖啡', pool, now: Date.now() })
  const oldRow = graded[0]
  assert.ok(!oldRow.flags.includes('possible-superseded'))
  assert.equal(oldRow.possibleSupersededBy, null)
})

test('API：write 接受 factKey，read 返回指针，graph.l1 画出取代边', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-factkey-api-'))
  const file = join(dir, 'memories.json')
  const store = openStore({ path: file })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  const settings = createSettingsStore(join(dir, 'settings.json'))
  const personas = createPersonaStore(join(dir, 'personas.json'))
  const sessions = createSessionStore(join(dir, 'sessions.json'))
  const options = resolveConfig({ path: file })
  const api = createApi({
    store, candidates, settings, options, personas, sessions,
    context: () => ({ sessionId: 'session-1', workspace: 'S:\\ws' }),
  })
  async function call(body) {
    const response = await api(new Request('http://localhost/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }))
    return { status: response.status, body: await response.json() }
  }
  const first = await call({ action: 'write', text: '旧：喜欢美式', kind: 'semantic', factKey: '用户.咖啡偏好' })
  assert.equal(first.status, 200)
  assert.equal(first.body.item.factKey, '用户.咖啡偏好')
  const second = await call({ action: 'write', text: '新：改喝拿铁', kind: 'semantic', factKey: '用户.咖啡偏好' })
  assert.equal(second.status, 200)

  const read = await call({ action: 'read', id: first.body.item.id })
  assert.equal(read.body.item.possibleSupersededBy, second.body.item.id)

  const graph = await call({ action: 'graph.l1', sessionId: 'owner' })
  assert.equal(graph.status, 200)
  assert.ok(graph.body.edges.some((edge) => edge.source === first.body.item.id
    && edge.target === second.body.item.id && edge.kind === 'superseded'))
})
