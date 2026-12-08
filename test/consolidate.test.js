import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { createSettingsStore } from '../src/settings.js'
import { resolveConfig } from '../src/config.js'
import { createConsolidator, buildConsolidationPrompt, parseFacts, renderTranscript, streamText, evaluateAutoWrite, autoWritesToday } from '../src/consolidate.js'
import { keepCandidate } from '../src/review.js'

const FACTS = JSON.stringify([
  {
    summary: '部署前先跑测试再打包',
    text: '部署脚本统一放 scripts 目录；改完先跑 npm test，再 npm pack。上次跳过测试直接打包，构建失败。',
    kind: 'procedural',
    scope: 'global',
    reason: '用户说「改完先跑测试再打包，别直接推」',
    confidence: 0.9,
  },
])

function fakeLlm(output = FACTS) {
  return {
    calls: 0,
    async *stream() {
      this.calls += 1
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: output.slice(0, 10) }
      yield { type: 'text-delta', index: 0, text: output.slice(10) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
}

/** 依次返回多段输出的假模型：第 1 次提炼、第 2 次冲突判定…… */
function fakeLlmSequence(outputs = []) {
  return {
    calls: 0,
    async *stream() {
      const output = outputs[Math.min(this.calls, outputs.length - 1)] ?? '[]'
      this.calls += 1
      yield { type: 'text-delta', index: 0, text: output }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
}

test('streamText：捕获 usage 分片，回调异常不影响正文', async () => {
  const llm = {
    async *stream() {
      yield { type: 'text-delta', index: 0, text: '好' }
      yield { type: 'usage', usage: { inputTokens: 3, outputTokens: 2, cacheReadTokens: 1 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const seen = []
  const text = await streamText(llm, 'provider-x', 'model-y', 'x', {
    onUsage(usage, meta) {
      seen.push({ usage, meta })
      throw new Error('记账失败也不该影响生成')
    },
  })
  assert.equal(text, '好')
  assert.equal(seen.length, 1)
  assert.deepEqual(seen[0].usage, { inputTokens: 3, outputTokens: 2, cacheReadTokens: 1 })
  assert.deepEqual(seen[0].meta, { provider: 'provider-x', model: 'model-y' })
})

function fakeSessions(messages) {
  const session = { id: 'session-test', seq: 10, deriveMessages: () => messages }
  return { list: () => [session] }
}

const MESSAGES = [
  { role: 'system', content: [{ type: 'text', text: '系统提示' }] },
  { role: 'user', content: [{ type: 'text', text: '以后日期都用 ISO 吧，别每次问我。另外部署脚本统一放 scripts 目录，改完先跑测试再打包，别直接推。' }] },
  { role: 'assistant', content: [{ type: 'text', text: '好，记下了：日期用 ISO、脚本放 scripts、先测试再打包。' }] },
]

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-cons-'))
  const store = openStore({ path: join(dir, 'memories.json') })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  const settings = createSettingsStore(join(dir, 'settings.json'))
  const options = resolveConfig({ path: join(dir, 'memories.json') })
  const consolidator = createConsolidator({ settings, store, candidates, options })
  return { dir, store, candidates, settings, options, consolidator }
}

test('提示词里的条数跟着配置走', () => {
  assert.match(buildConsolidationPrompt(8), /最多 8 条/)
  assert.match(buildConsolidationPrompt(20), /最多 20 条/)
  assert.match(buildConsolidationPrompt(0), /最多 8 条/) // 非法值回落默认
})

test('parseFacts：容忍围栏与废话，过滤空条目', () => {
  assert.equal(parseFacts('```json\n' + FACTS + '\n```').length, 1)
  assert.equal(parseFacts('好的，结果如下：\n' + FACTS).length, 1)
  assert.equal(parseFacts('{"not":"array"}').length, 0)
  assert.equal(parseFacts('[').length, 0)
  const filtered = parseFacts('[{"summary":"x"},{"text":"  "},{"text":"ok","kind":"episodic"}]')
  assert.equal(filtered.length, 1)
  assert.equal(filtered[0].kind, 'episodic')
})

test('parseFacts：保留 factKey，提示词要求稳定事实给键', () => {
  const facts = parseFacts(JSON.stringify([
    { text: '项目串口配置为 115200', kind: 'semantic', factKey: ' 项目.串口配置 ' },
  ]))
  assert.equal(facts.length, 1)
  assert.equal(facts[0].factKey, '项目.串口配置')
  assert.match(buildConsolidationPrompt(8), /factKey/)
})

test('C2：候选分支的冲突先记在候选上，确认后才软取代旧记忆', async () => {
  const { settings, consolidator, store, candidates } = await setup()
  const oldItem = store.add({
    text: '部署前先跑 npm test 再打包，跳过测试直接打包会构建失败。',
    summary: '部署前先测试',
    source: 'chat',
  }).item
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm', autoWrite: false } })
  const conflicts = JSON.stringify([{ oldId: oldItem.id, newIndex: 0, confidence: 0.8, reason: '新事实给了不同做法' }])
  const llm = fakeLlmSequence([FACTS, conflicts])
  consolidator.setDeps({ llm, sessions: fakeSessions(MESSAGES) })

  const result = await consolidator.runOnce()
  assert.equal(result.conflicts, 0)
  assert.equal(result.deferredConflicts, 1)
  assert.equal(result.conflictVerdicts, 1)

  const candidate = candidates.list()[0]
  assert.equal(candidate.supersedes, oldItem.id)
  // 确认前不碰旧记忆：不能出现指向 cand_* 的悬空指针。
  assert.equal(store.get(oldItem.id).possibleSupersededBy, '')

  keepCandidate({ store, candidate })
  const fresh = store.list().find((item) => item.source === 'auto')
  const updated = store.get(oldItem.id)
  assert.equal(updated.possibleSupersededBy, fresh.id)
  assert.equal(updated.invalidAt, null)
  assert.ok(updated.links.includes(fresh.id))
})

test('C3：同 factKey 的旧条目即使字面不相似也进入冲突检测', async () => {
  const { settings, consolidator, store, candidates } = await setup()
  const oldItem = store.add({
    text: '打包前先跑测试，不要直接推。',
    summary: '部署前先测试',
    kind: 'semantic',
    factKey: '项目.部署流程',
    source: 'chat',
  }).item
  const facts = JSON.stringify([{
    summary: '部署脚本放 scripts 目录',
    text: '部署脚本统一放 scripts 目录，改完先跑测试再打包。',
    kind: 'semantic',
    scope: 'global',
    about: 'project',
    factKey: '项目.部署流程',
    reason: '部署脚本统一放 scripts 目录',
    confidence: 0.9,
  }])
  const conflicts = JSON.stringify([{ oldId: oldItem.id, newIndex: 0, confidence: 0.9, reason: '同一部署流程的新说法' }])
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm', autoWrite: true, autoWriteThreshold: 0.8 } })
  const llm = fakeLlmSequence([facts, conflicts])
  consolidator.setDeps({ llm, sessions: fakeSessions(MESSAGES) })

  const result = await consolidator.runOnce()
  assert.equal(llm.calls, 2, '字面不相似也要因为同 factKey 走冲突检测')
  assert.equal(result.conflictCandidates, 1)
  assert.equal(result.conflictVerdicts, 1)
  assert.equal(result.deferredConflicts, 1)
  assert.equal(result.conflicts, 0)

  const candidate = candidates.list()[0]
  assert.equal(candidate.supersedes, oldItem.id)
  assert.equal(store.get(oldItem.id).invalidAt, null)
  keepCandidate({ store, candidate })
  assert.ok(store.get(oldItem.id).possibleSupersededBy)
})

test('renderTranscript：只取用户与助手，超长截断', () => {
  const text = renderTranscript([
    { role: 'system', content: [{ type: 'text', text: '不该出现' }] },
    { role: 'user', content: [{ type: 'text', text: '用户说的话' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(2000) }] },
  ])
  assert.match(text, /\[用户\] 用户说的话/)
  assert.ok(!text.includes('不该出现'))
  assert.ok(text.length < 2000)
})

test('renderTranscript：超预算时保留最新消息', () => {
  const messages = Array.from({ length: 30 }, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    content: [{ type: 'text', text: `${index === 0 ? '最早消息' : `消息 ${index}`}：${'长'.repeat(900)}` }],
  }))
  messages.push({ role: 'user', content: [{ type: 'text', text: '最新一条必须出现' }] })
  const text = renderTranscript(messages)
  assert.match(text, /最新一条必须出现/)
  assert.doesNotMatch(text, /最早消息/)
})

test('renderTranscript：goal / runtime 等系统通知不算用户原话', () => {
  const text = renderTranscript([
    { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '这是主人真说的' }] },
    { role: 'user', source: { kind: 'goal' }, content: [{ type: 'text', text: 'goal 轮不该出现' }] },
    { role: 'user', source: { kind: 'tool-goal' }, content: [{ type: 'text', text: 'goal 完成通知不该出现' }] },
    { role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '运行时上下文不该出现' }] },
    { role: 'user', source: { kind: 'skill-catalog' }, content: [{ type: 'text', text: '技能目录不该出现' }] },
    { role: 'user', source: { kind: 'time-context' }, content: [{ type: 'text', text: '时间上下文不该出现' }] },
    { role: 'assistant', content: [{ type: 'text', text: '助手回复可以出现' }] },
  ])
  assert.match(text, /这是主人真说的/)
  assert.match(text, /助手回复可以出现/)
  assert.doesNotMatch(text, /不该出现/)
})

test('parseFacts：巩固只产出 global scope，忽略模型自造的 workspace/session', () => {
  const facts = parseFacts(JSON.stringify([
    { text: 'workspace 孤儿', scope: 'workspace' },
    { text: 'session 孤儿', scope: 'session' },
  ]))
  assert.deepEqual(facts.map((fact) => fact.scope), ['global', 'global'])
})

test('streamText：模型流挂住时按超时失败', async () => {
  const hanging = {
    stream() {
      return {
        async *[Symbol.asyncIterator]() {
          await new Promise((resolve) => setTimeout(resolve, 400))
          yield { type: 'text-delta', text: '太晚了' }
        },
      }
    },
  }
  await assert.rejects(
    () => streamText(hanging, 'p', 'm', 'x', { timeoutMs: 100 }),
    (error) => error?.code === 'timeout',
  )
})

test('未开启且非强制：完全不调模型', async () => {
  const { settings, consolidator } = await setup()
  settings.set({ consolidate: { enabled: false } })
  const result = await consolidator.runOnce()
  assert.equal(result.reason, 'disabled')
})

test('没有依赖或模型：返回明确原因', async () => {
  const { settings, consolidator } = await setup()
  settings.set({ consolidate: { enabled: true, provider: '', model: '' } })
  assert.equal((await consolidator.runOnce()).reason, 'not-ready')

  consolidator.setDeps({ llm: fakeLlm(), sessions: fakeSessions(MESSAGES) })
  assert.equal((await consolidator.runOnce()).reason, 'no-model')
})

test('成功：提炼出的候选进队列，且不进记忆库', async () => {
  const { settings, consolidator, candidates, store } = await setup()
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm' } })
  const llm = fakeLlm()
  consolidator.setDeps({ llm, sessions: fakeSessions(MESSAGES) })

  const result = await consolidator.runOnce()
  assert.equal(result.ok, true)
  assert.equal(result.added, 1)
  assert.equal(llm.calls, 1)
  assert.equal(candidates.count(), 1)
  assert.equal(store.count(), 0)
  assert.equal(candidates.list()[0].source, 'auto')
})

test('与已有记忆重复的候选不重复入队', async () => {
  const { settings, consolidator, candidates, store } = await setup()
  store.add({ text: '部署脚本统一放 scripts 目录；改完先跑 npm test，再 npm pack。上次跳过测试直接打包，构建失败。' })
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm' } })
  consolidator.setDeps({ llm: fakeLlm(), sessions: fakeSessions(MESSAGES) })

  const result = await consolidator.runOnce()
  assert.equal(result.added, 0)
  assert.equal(candidates.count(), 0)
})

test('同一会话没有新事件时不再跑', async () => {
  const { settings, consolidator } = await setup()
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm' } })
  const llm = fakeLlm()
  consolidator.setDeps({ llm, sessions: fakeSessions(MESSAGES) })
  assert.equal((await consolidator.runOnce()).added, 1)
  assert.equal((await consolidator.runOnce()).reason, 'no-new-activity')
  assert.equal(llm.calls, 1)
})

test('模型失败：不抛错、不产生候选、记录原因', async () => {
  const { settings, consolidator, candidates } = await setup()
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm' } })
  const broken = {
    async *stream() {
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT' } } }
    },
  }
  consolidator.setDeps({ llm: broken, sessions: fakeSessions(MESSAGES) })
  const result = await consolidator.runOnce()
  assert.equal(result.ok, false)
  assert.match(result.error, /RATE_LIMIT/)
  assert.equal(candidates.count(), 0)
  assert.match(consolidator.status().lastError, /RATE_LIMIT/)
})

test('单条超长 fact 跳过而不是整轮失败，水位照常推进', async () => {
  const { settings, consolidator, candidates, store } = await setup()
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm' } })
  const output = JSON.stringify([
    {
      summary: '超长条目',
      text: 'x'.repeat(2100),
      kind: 'semantic',
      scope: 'global',
      reason: '用户原话：这是一条超长的事实，需要被跳过',
      confidence: 0.9,
    },
    {
      summary: '正常条目',
      text: '部署脚本统一放 scripts 目录；改完先跑 npm test，再 npm pack。',
      kind: 'procedural',
      scope: 'global',
      reason: '用户原话：先跑测试再打包',
      confidence: 0.9,
    },
  ])
  const llm = fakeLlm(output)
  consolidator.setDeps({ llm, sessions: fakeSessions(MESSAGES) })
  const first = await consolidator.runOnce()
  assert.equal(first.ok, true)
  assert.equal(first.rejectedReasons.tooLong, 1)
  assert.equal(llm.calls, 1)
  assert.ok(store.count() + candidates.count() >= 1)
  // 水位已推进：同一会话不再重复调模型。
  const second = await consolidator.runOnce()
  assert.equal(second.reason, 'no-new-activity')
  assert.equal(llm.calls, 1)
})

test('会话太短时跳过并推进水位', async () => {
  const { settings, consolidator } = await setup()
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm' } })
  const llm = fakeLlm()
  consolidator.setDeps({ llm, sessions: fakeSessions([{ role: 'user', content: [{ type: 'text', text: '嗯' }] }]) })
  assert.equal((await consolidator.runOnce()).reason, 'too-short')
  assert.equal(llm.calls, 0)
})

test('高置信直写：autoWrite 开 + 置信度够 → 直接进记忆库', async () => {
  const { settings, consolidator, candidates, store } = await setup()
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm', autoWrite: true, autoWriteThreshold: 0.8 } })
  consolidator.setDeps({ llm: fakeLlm(), sessions: fakeSessions(MESSAGES) })

  const result = await consolidator.runOnce()
  assert.equal(result.autoWritten, 1)
  assert.equal(result.proposed, 0)
  assert.equal(store.count(), 1)
  assert.equal(store.list()[0].source, 'auto')
  assert.equal(candidates.count(), 0)
})

test('置信度不够的仍进候选', async () => {
  const { settings, consolidator, candidates, store } = await setup()
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm', autoWrite: true, autoWriteThreshold: 0.95 } })
  consolidator.setDeps({ llm: fakeLlm(), sessions: fakeSessions(MESSAGES) })

  const result = await consolidator.runOnce()
  assert.equal(result.autoWritten, 0)
  assert.equal(result.proposed, 1)
  assert.equal(store.count(), 0)
  assert.equal(candidates.count(), 1)
})

test('像密钥的内容一律拒绝', async () => {
  const { settings, consolidator, candidates, store } = await setup()
  const secret = JSON.stringify([{ summary: 'key', text: 'api_key = sk-abcdefghijklmnop', confidence: 0.99 }])
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm', autoWrite: true, autoWriteThreshold: 0.8 } })
  consolidator.setDeps({ llm: fakeLlm(secret), sessions: fakeSessions(MESSAGES) })

  const result = await consolidator.runOnce()
  assert.equal(result.rejected, 1)
  assert.equal(store.count(), 0)
  assert.equal(candidates.count(), 0)
})

test('evaluateAutoWrite：四判据命中 ≥2 才合格，营销直接拒，无证据不收', () => {
  const pass = evaluateAutoWrite({
    text: '部署脚本放 scripts；改完跑 npm test；上次跳过测试导致构建失败。',
    reason: '用户说「改完先跑测试再打包」',
  })
  assert.equal(pass.eligible, true)
  assert.ok(pass.hits >= 2)
  assert.deepEqual(pass.criteria, { command: true, number: false, failure: true, systematic: false })

  const one = evaluateAutoWrite({ text: '版本号改成 0.26.0', reason: '用户明确说要把版本号改成 0.26.0' })
  assert.equal(one.eligible, false)
  assert.equal(one.reason, 'criteria')

  const marketing = evaluateAutoWrite({ text: '口播文案：3 句话涨粉 10 万，加微信领资料', reason: '用户分享的文案' })
  assert.equal(marketing.marketing, true)
  assert.equal(marketing.eligible, false)
  assert.equal(marketing.reason, 'marketing')

  const noEvidence = evaluateAutoWrite({ text: 'npm test 失败，原因是缺少依赖', reason: '' })
  assert.equal(noEvidence.eligible, false)
  assert.equal(noEvidence.reason, 'no-evidence')
})

test('直写条目带 originSessionId / evidence / confidence，配额满了进候选', async () => {
  const { settings, consolidator, candidates, store, options } = await setup()
  const now = Date.now()
  store.add({
    text: '今天已经直写过的旧事实：npm test 失败过 3 次',
    summary: '旧事实',
    source: 'auto',
    createdAt: now,
    updatedAt: now,
  })
  settings.set({ consolidate: {
    enabled: true, provider: 'p', model: 'm', autoWrite: true, autoWriteThreshold: 0.8, autoWritePerDay: 1,
  } })
  consolidator.setDeps({ llm: fakeLlm(), sessions: fakeSessions(MESSAGES) })

  const result = await consolidator.runOnce()
  assert.equal(result.autoWritten, 0)
  assert.equal(result.proposed, 1)
  assert.equal(result.quotaLeft, 0)
  const item = candidates.list()[0]
  assert.match(item.reason, /闸门：quota/)
  assert.equal(item.originSessionId, 'session-test')
  assert.ok(item.evidence && item.evidence.quote)

  // 清掉占额度的旧条目，换一个新会话再跑：应该直写，且写入字段完整。
  for (const entry of store.list()) store.remove(entry.id)
  candidates.clear()
  const fresh = createConsolidator({ settings, store, candidates, options })
  fresh.setDeps({
    llm: fakeLlm(),
    sessions: { list: () => [{ id: 'session-test-2', seq: 1, deriveMessages: () => MESSAGES }] },
  })
  const second = await fresh.runOnce({ force: true })
  assert.equal(second.autoWritten, 1)
  const written = store.list()[0]
  assert.equal(written.source, 'auto')
  assert.equal(written.originSessionId, 'session-test-2')
  assert.equal(written.confidence, 0.9)
  assert.ok(written.evidence && written.evidence.quote)
  assert.equal(autoWritesToday(store, Date.now()), 1)
})

test('纯助手轮不提炼，也不调模型', async () => {
  const { settings, consolidator } = await setup()
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm' } })
  const llm = fakeLlm()
  consolidator.setDeps({
    llm,
    sessions: fakeSessions([
      { role: 'assistant', content: [{ type: 'text', text: '这是一段足够长的助手输出，用来测试纯助手轮不会产生用户记忆；重复几次让它超过最小长度限制，确保先命中说话人门槛而不是 too-short。' }] },
    ]),
  })
  const result = await consolidator.runOnce()
  assert.equal(result.reason, 'no-user-turn')
  assert.equal(llm.calls, 0)
})

test('证据对不上：用户事实引用助手原话 → 拒绝且不进候选', async () => {
  const { settings, consolidator, candidates, store } = await setup()
  const output = JSON.stringify([{
    summary: '用户喜欢露营',
    text: '用户喜欢露营；这是助手说的，不是用户说的。',
    kind: 'semantic',
    scope: 'global',
    about: 'user',
    reason: '听起来挺冷的，后来呢？',
    confidence: 0.99,
  }])
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm', autoWrite: true, autoWriteThreshold: 0.8 } })
  consolidator.setDeps({ llm: fakeLlm(output), sessions: fakeSessions(MESSAGES) })
  const result = await consolidator.runOnce()
  assert.equal(result.autoWritten, 0)
  assert.equal(result.proposed, 0)
  assert.equal(result.rejectedReasons.ungrounded, 1)
  assert.equal(store.count(), 0)
  assert.equal(candidates.count(), 0)
})

test('A：同义改写（非逐字）也不重复入队', async () => {
  const { settings, consolidator, candidates, store } = await setup()
  store.add({
    text: '部署脚本统一放在 scripts 目录；改完先跑 npm test 再 npm pack；上次跳过测试直接打包导致构建失败。',
  })
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm' } })
  consolidator.setDeps({ llm: fakeLlm(), sessions: fakeSessions(MESSAGES) })

  const result = await consolidator.runOnce()
  assert.equal(result.rejectedReasons.duplicate, 1)
  assert.equal(result.added, 0)
  assert.equal(candidates.count(), 0)
  assert.equal(store.count(), 1)
})

test('C：新事实推翻旧记忆时自动标失效并互链', async () => {
  const { settings, consolidator, store } = await setup()
  const oldItem = store.add({
    text: '部署前先跑 npm test 再打包，跳过测试直接打包会构建失败。',
    summary: '部署前先测试',
    source: 'chat',
  }).item
  settings.set({ consolidate: { enabled: true, provider: 'p', model: 'm', autoWrite: true, autoWriteThreshold: 0.8 } })
  const conflicts = JSON.stringify([{ oldId: oldItem.id, newIndex: 0, confidence: 0.9, reason: '新事实给了不同做法' }])
  const llm = fakeLlmSequence([FACTS, conflicts])
  consolidator.setDeps({ llm, sessions: fakeSessions(MESSAGES) })

  const result = await consolidator.runOnce()
  assert.equal(result.autoWritten, 1)
  assert.equal(result.conflicts, 1)
  assert.equal(llm.calls, 2)

  const updated = store.get(oldItem.id)
  const fresh = store.list().find((item) => item.source === 'auto')
  assert.ok(updated.invalidAt)
  assert.equal(updated.possibleSupersededBy, fresh.id)
  assert.ok(updated.links.includes(fresh.id))
  assert.match(String(updated.feedbackHistory?.[0]?.note ?? ''), /自动冲突检测/)
})
