import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { sessionIdForWxid } from '../src/store/paths.js'

import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { createSettingsStore } from '../src/settings.js'
import { createPersonaStore } from '../src/personas.js'
import { createSessionStore } from '../src/sessions.js'
import { createPersonaEvolutionStore } from '../src/persona-evolution.js'
import { createApi } from '../src/api.js'
import { resolveConfig } from '../src/config.js'
import { createMoodStore } from '../src/mood-store.js'
import { createProactiveStore } from '../src/proactive-store.js'

async function setup({ sessionQuery = null } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-purge-'))
  const file = join(dir, 'memories.json')
  const store = openStore({ path: file })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  const settings = createSettingsStore(join(dir, 'settings.json'))
  const personas = createPersonaStore(join(dir, 'personas.json'))
  const sessions = createSessionStore(join(dir, 'sessions.json'))
  const personaEvolution = createPersonaEvolutionStore(join(dir, 'persona-evolution.json'))
  const moodStore = createMoodStore(join(dir, 'mood.json'))
  const proactiveStore = createProactiveStore(dir)
  const options = resolveConfig({ path: file })
  const entries = [{ sessionId: 'wechat-a', wxid: 'wxid_a', name: '测试联系人甲', kind: 'contact', personaId: '' }]
  const contacts = {
    list: () => entries.slice(),
    get: (id) => entries.find((entry) => entry.sessionId === id) ?? null,
    upsert: (sessionId, patch) => {
      const index = entries.findIndex((entry) => entry.sessionId === sessionId)
      if (index >= 0) entries[index] = { ...entries[index], ...patch }
      return entries[index]
    },
    remove: (sessionId) => {
      const index = entries.findIndex((entry) => entry.sessionId === sessionId)
      if (index < 0) return false
      entries.splice(index, 1)
      return true
    },
  }
  const audit = {
    entries: [],
    append(entry) { this.entries.push(entry) },
    list({ limit = 50 } = {}) { return this.entries.slice(-limit).reverse() },
  }
  const api = createApi({
    store, candidates, settings, options, personas, sessions, contacts, personaEvolution, audit, moodStore, proactiveStore,
    getSessionQuery: () => sessionQuery,
    personaEvolver: { status: () => ({ ready: true }), runOnce: async () => ({ ok: true }) },
    lastSession: () => 'session-1',
    context: () => ({ sessionId: 'session-1', workspace: '' }),
  })
  async function call(body) {
    const response = await api(new Request('http://localhost/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }))
    return { status: response.status, body: await response.json() }
  }
  return { dir, store, candidates, personas, sessions, personaEvolution, contacts, entries, audit, moodStore, proactiveStore, call }
}

test('contacts.purge：0.28 物理目录存在时整目录删除并通过二次验证', async () => {
  const { dir, call } = await setup()
  const physicalDir = join(dir, 'contacts', sessionIdForWxid('wxid_a'))
  mkdirSync(physicalDir, { recursive: true })
  writeFileSync(join(physicalDir, 'memories.json'), JSON.stringify({
    version: 1,
    items: [{ id: 'm_physical', text: '物理目录里的私密记忆', summary: '物理' }],
  }), 'utf8')
  assert.equal(existsSync(physicalDir), true)

  const res = await call({ action: 'contacts.purge', sessionId: 'wechat-a', dryRun: false, confirm: true })
  assert.equal(res.status, 200)
  assert.equal(res.body.physicalRemoved, true)
  assert.equal(res.body.physicalMemories, 1)
  assert.equal(existsSync(physicalDir), false)
  assert.equal(res.body.verification.ok, true)
})

test('contacts.purge：单步失败不中断，返回 partial 且 verification 记录错误', async () => {
  const { store, candidates, entries, audit, call } = await setup()
  store.add({ text: '删不掉的私密记忆', scope: 'session', sessionId: 'wechat-a' })
  candidates.add({ text: 'A 的候选', sessionId: 'wechat-a' })

  const originalRemove = store.remove
  store.remove = () => { throw new Error('disk full') }
  const res = await call({ action: 'contacts.purge', sessionId: 'wechat-a', dryRun: false, confirm: true })
  store.remove = originalRemove

  assert.equal(res.status, 200)
  assert.equal(res.body.partial, true)
  assert.equal(res.body.verification.ok, false)
  assert.ok(res.body.verification.errors.some((row) => row.step === 'memory.remove'))
  // 记忆删失败，但后面的候选/注册项继续清。
  assert.equal(candidates.list().length, 0)
  assert.equal(entries.length, 0)
  assert.ok(audit.entries.some((entry) => entry.action === 'contacts.purge'
    && entry.detail.verificationOk === false))

  const manifest = JSON.parse(readFileSync(res.body.manifestPath, 'utf8'))
  assert.equal(manifest.verification.ok, false)
  assert.ok(manifest.verification.errors.some((row) => row.step === 'memory.remove'))
  assert.ok(Number(manifest.verification.completedAt) > 0)
})

test('contacts.purge：清空该联系人的记忆/候选/提案/关系档案并移除注册项', async () => {
  const { store, candidates, personas, personaEvolution, entries, audit, call, sessions } = await setup()

  const memory = store.add({ text: '联系人 A 的私密记忆', scope: 'session', sessionId: 'wechat-a' }).item
  store.add({ text: '主人的全局记忆', scope: 'global' })
  const candidate = candidates.add({ text: 'A 的候选', sessionId: 'wechat-a' }).item
  const persona = personas.add({ name: '测试联系人甲 · 相处方式', text: '基础人格', principal: 'contact:wxid_a' })
  entries[0].personaId = persona.id
  sessions.set('wechat-a', 'persona', persona.id)
  const proposal = personaEvolution.add({
    principal: 'contact:wxid_a',
    section: 'style',
    text: '回复短一点',
    evidence: [{ quote: '短一点' }],
  }).item

  const result = await call({ action: 'contacts.purge', sessionId: 'wechat-a', dryRun: false, confirm: true })
  assert.equal(result.body.memories, 1)
  assert.equal(result.body.candidates, 1)
  assert.equal(result.body.proposals, 1)
  assert.equal(result.body.personaRemoved, true)

  assert.equal(store.get(memory.id), null)
  assert.equal(store.list().some((item) => item.text === '主人的全局记忆'), true)
  assert.equal(candidates.get(candidate.id), null)
  assert.equal(personaEvolution.get(proposal.id), null)
  assert.equal(personas.get(persona.id), null)
  assert.equal(entries.length, 0)
  assert.equal(sessions.get('wechat-a'), null)
  assert.equal(audit.entries.some((entry) => entry.action === 'contacts.purge'), true)
})

test('contacts.purge：清理只共享给该联系人的记忆时不把范围放大成「所有人」', async () => {
  const { store, call } = await setup()
  const item = store.add({
    text: '只给测试联系人甲看的安排', scope: 'global', sharedWithContacts: true, sharedWith: ['wxid_a'],
  }).item
  const result = await call({ action: 'contacts.purge', sessionId: 'wechat-a', dryRun: false, confirm: true })
  assert.equal(result.body.sharedUnshared, 1)
  const after = store.get(item.id)
  assert.equal(after.sharedWithContacts, false)
  assert.deepEqual(after.sharedWith, [])
})

test('contacts.purge：注册表绑定丢失时，仍按 principal 删除孤儿关系档案', async () => {
  const { personas, entries, call } = await setup()
  const orphan = personas.add({
    name: '测试联系人甲 · 相处方式', text: '自动建的关系档案', principal: 'contact:wxid_a',
  })
  // 模拟自动建档案后 contacts.upsert 失败/被清空：注册表没有绑定。
  entries[0].personaId = ''
  const result = await call({ action: 'contacts.purge', sessionId: 'wechat-a', dryRun: false, confirm: true })
  assert.equal(result.body.personaRemoved, true)
  assert.equal(personas.get(orphan.id), null)
})

test('contacts.purge：不删被联系人借用的 owner 人格', async () => {
  const { personas, entries, call } = await setup()
  const ownerPersona = personas.add({ name: '主人的人格', text: '主人正文', principal: 'owner' })
  entries[0].personaId = ownerPersona.id
  const result = await call({ action: 'contacts.purge', sessionId: 'wechat-a', dryRun: false, confirm: true })
  assert.equal(result.body.personaRemoved, false)
  assert.ok(personas.get(ownerPersona.id))
})

test('API：联系人档案列表 + 标签停用/恢复', async () => {
  const { personas, entries, call } = await setup()
  const persona = personas.add({ name: '测试联系人甲 · 相处方式', text: '底稿', principal: 'contact:wxid_a' })
  const applied = personas.addTraits(persona.id, [{ section: 'style', text: '活泼一点', confidence: 0.9 }])
  entries[0].personaId = persona.id

  const listed = await call({ action: 'persona.contacts.list' })
  assert.equal(listed.body.items.length, 1)
  assert.equal(listed.body.items[0].name, '测试联系人甲')
  assert.equal(listed.body.items[0].active, 1)
  assert.equal(listed.body.items[0].traits[0].text, '活泼一点')

  const traitId = applied.item.traits[0].id
  const retired = await call({ action: 'persona.trait.retire', personaId: persona.id, traitId })
  assert.equal(retired.body.trait.status, 'retired')
  assert.equal(retired.body.item.traits[0].status, 'retired')

  const restored = await call({ action: 'persona.trait.restore', personaId: persona.id, traitId })
  assert.equal(restored.body.trait.status, 'active')
})

test('API：memory.context 从来源会话取原话前后文', async () => {
  const sessionQuery = {
    readSession: async (id) => ({
      session: { id },
      events: [
        { seq: 1, time: 1000, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '我不喜欢喝乌龙茶，以后别点。' }] } },
        { seq: 2, time: 1100, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: '好，记下了。' }] } } },
      ],
    }),
  }
  const { store, call } = await setup({ sessionQuery })
  const item = store.add({
    text: '不喜欢乌龙茶',
    evidence: { quote: '我不喜欢喝乌龙茶', sessionId: 'session-1', at: 1000 },
  }).item

  const result = await call({ action: 'memory.context', id: item.id })
  assert.equal(result.status, 200)
  assert.equal(result.body.ok, true)
  assert.match(result.body.rendered, /来源会话/)
  assert.match(result.body.rendered, /\[用户\] 我不喜欢喝乌龙茶/)
  assert.match(result.body.rendered, /\[助手\] 好，记下了/)
})

test('contacts.purge：先写 manifest（摘要哈希/计数），再删 mood/主动，最后二次验证', async () => {
  const { store, moodStore, proactiveStore, call } = await setup()
  store.add({
    text: '联系人 A 的私密记忆', summary: '私密摘要', scope: 'session', sessionId: 'wechat-a',
  })
  await call({ action: 'mood.set', principal: 'contact:wxid_a', event: 'happy' })
  proactiveStore.addCandidates([{
    id: 'pc_1', principal: 'contact:wxid_a', channel: 'wechat', text: '周末去露营吗？',
    status: 'approved', mode: 'auto', score: 1,
  }])
  const state = proactiveStore.stateDefaults()
  state.principals['contact:wxid_a'] = { lastCandidateId: 'pc_1' }
  state.by.wxid_a = 1
  proactiveStore.writeState(state)

  const result = await call({ action: 'contacts.purge', sessionId: 'wechat-a', dryRun: false, confirm: true, reason: 'test purge' })
  assert.equal(result.status, 200)
  assert.equal(result.body.verification.ok, true)
  assert.equal(result.body.moodRemoved, 1)
  assert.equal(result.body.proactiveCandidatesRemoved, 1)
  assert.equal(result.body.proactiveStateRemoved, 1)
  assert.ok(result.body.manifestPath)

  const manifest = JSON.parse(readFileSync(result.body.manifestPath, 'utf8'))
  assert.equal(manifest.format, 'dsh-memory-purge')
  assert.equal(manifest.actor, 'owner')
  assert.equal(manifest.reason, 'test purge')
  assert.equal(manifest.counts.memories, 1)
  assert.equal(manifest.counts.moodEvents, 1)
  assert.equal(manifest.counts.proactiveCandidates, 1)
  assert.equal(manifest.summaryHashes.length, 1)
  assert.ok(manifest.dataRoots.includes('mood'))
  assert.ok(manifest.dataRoots.includes('exports'))
  assert.equal(manifest.verification.ok, true)

  assert.equal((moodStore.get('contact:wxid_a')?.events ?? []).length, 0)
  assert.equal(proactiveStore.readCandidates().items.length, 0)
  assert.equal(proactiveStore.readState().principals['contact:wxid_a'], undefined)
})

test('contacts.purge：请求体里的 actor 不被采信，一律记 owner', async () => {
  const { store, call } = await setup()
  store.add({ text: '联系人 B 的记忆', scope: 'session', sessionId: 'wechat-a' })
  const result = await call({
    action: 'contacts.purge',
    sessionId: 'wechat-a',
    actor: 'intruder',
    dryRun: false,
    confirm: true,
    reason: 'actor spoofing',
  })
  assert.equal(result.status, 200)
  const manifest = JSON.parse(readFileSync(result.body.manifestPath, 'utf8'))
  assert.equal(manifest.actor, 'owner')
})

test('contacts.purge：默认 dry-run 只出计数，不写 manifest、不删数据', async () => {
  const { dir, store, call } = await setup()
  const item = store.add({
    text: '联系人 A 的私密记忆', summary: '私密摘要', scope: 'session', sessionId: 'wechat-a',
  }).item

  const preview = await call({ action: 'contacts.purge', sessionId: 'wechat-a' })
  assert.equal(preview.status, 200)
  assert.equal(preview.body.dryRun, true)
  assert.equal(preview.body.requires.confirm, true)
  assert.equal(preview.body.counts.memories, 1)
  assert.equal(preview.body.preview.counts.memories, 1)
  assert.equal(existsSync(join(dir, 'purge-manifests')), false)
  assert.ok(store.get(item.id))

  const refused = await call({ action: 'contacts.purge', sessionId: 'wechat-a', dryRun: false })
  assert.equal(refused.status, 400)
  assert.equal(refused.body.error.code, 'confirm-required')
  assert.ok(store.get(item.id))
})

test('contacts.purge：manifest 写失败时中止删除', async () => {
  const { dir, store, call } = await setup()
  const item = store.add({ text: '不能删的记忆', scope: 'session', sessionId: 'wechat-a' }).item
  // 用文件占住 purge-manifests 目录名，让 mkdir 失败。
  writeFileSync(join(dir, 'purge-manifests'), 'block', 'utf8')
  const result = await call({ action: 'contacts.purge', sessionId: 'wechat-a', dryRun: false, confirm: true })
  assert.equal(result.status, 500)
  assert.equal(result.body.error.code, 'manifest-failed')
  assert.ok(store.get(item.id))
})

test('API：audit.list 按类别筛选', async () => {
  const { audit, call } = await setup()
  audit.append({ action: 'memory.search.contacts', target: 'a' })
  audit.append({ action: 'persona.auto.apply', target: 'b' })
  audit.append({ action: 'contacts.purge', target: 'c' })

  const persona = await call({ action: 'audit.list', category: 'persona' })
  assert.equal(persona.body.items.length, 1)
  assert.equal(persona.body.items[0].action, 'persona.auto.apply')

  const all = await call({ action: 'audit.list' })
  assert.equal(all.body.items.length, 3)
  assert.equal(all.body.category, 'all')
})
