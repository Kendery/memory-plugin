import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStore } from '../src/store/index.js'
import { createCandidateStore } from '../src/candidates.js'
import { createSettingsStore } from '../src/settings.js'
import { createDailyMemoryService, dayRange, localDayKey } from '../src/daily.js'

const DAY = 86_400_000

function at(dayKey, hour = 10, minute = 0) {
  const [year, month, day] = dayKey.split('-').map(Number)
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime()
}

function message(role, text, time, id = '') {
  return { role, content: [{ type: 'text', text }], createdAt: time, ...(id ? { id } : {}) }
}

function validOutput(dayKey) {
  return JSON.stringify({
    title: '改方案与跑步',
    summary: '这天你聊到项目被退回、情绪有点低；晚上决定周六去跑步，并把方案改到 v2。',
    themes: ['项目', '情绪', '周末'],
    facts: [
      { text: '项目方案改到 v2', evidence: '方案我改到 v2 了', about: 'user' },
    ],
    decisions: ['周六去跑步'],
    openThreads: ['方案等领导确认'],
  })
}

function fakeLlm(output) {
  return {
    calls: 0,
    async *stream() {
      this.calls += 1
      yield { type: 'text-delta', text: output }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
}

function fakeSessions(map) {
  return {
    list: () => Object.entries(map).map(([id, messages]) => ({
      id,
      seq: messages.length,
      deriveMessages: () => messages,
    })),
  }
}

async function setup({ now = at('2026-11-22', 9), output = validOutput(), daily = {} } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-daily-'))
  const store = openStore({ path: join(dir, 'memories.json') })
  const candidates = createCandidateStore(join(dir, 'candidates.json'))
  const settings = createSettingsStore(join(dir, 'settings.json'))
  settings.set({ daily: { enabled: true, provider: 'p', model: 'm', ...daily } })
  const llm = fakeLlm(output)
  const service = createDailyMemoryService({
    settings, store, candidates, dir,
    machine: 'TESTPC',
    llm, now: () => now,
    sleep: async () => {},
  })
  service.setDeps({ llm, sessions: fakeSessions({}), getSessionQuery: () => null })
  return { dir, store, candidates, settings, service, llm }
}

test('每日记忆：模型输出合格时写一条 diary，topicKey 幂等', async () => {
  const { store, service } = await setup()
  const messages = [
    message('user', '今天项目方案被退回了，方案我改到 v2 了', at('2026-11-21', 10), 'u1'),
    message('assistant', '先别急，晚上出去走走。', at('2026-11-21', 10, 1), 'a1'),
    message('user', '晚上去跑步，周六也去', at('2026-11-21', 21), 'u2'),
  ]
  const first = await service.generateDay('2026-11-21', { messages, force: true })
  assert.equal(first.ok, true)
  assert.equal(first.source, 'cloud')
  assert.equal(first.created, true)
  const item = store.list()[0]
  assert.equal(item.source, 'diary')
  assert.equal(item.topicKey, 'daily_2026-11-21@TESTPC')
  assert.ok(item.createdAt >= dayRange('2026-11-21').start && item.createdAt < dayRange('2026-11-21').end)
  assert.match(item.text, /每日记忆/)
  assert.match(item.text, /项目被退回/)
  assert.equal(store.count(), 1)

  const second = await service.generateDay('2026-11-21', { messages, force: true })
  assert.equal(second.item.id, item.id)
  assert.equal(store.count(), 1)
})

test('每日记忆：没有真人发言不生成', async () => {
  const { store, service } = await setup()
  const messages = [message('assistant', '今天聊了很多。', at('2026-11-21', 10))]
  const result = await service.generateDay('2026-11-21', { messages, force: true })
  assert.equal(result.skipped, 'no-user-activity')
  assert.equal(store.count(), 0)
})

test('每日记忆：模型不可用时规则版兜底，不会丢一天', async () => {
  const { store, service } = await setup({ daily: { provider: '', model: '' } })
  const messages = [
    message('user', '今天加班到十点，项目方案改完了', at('2026-11-21', 22), 'u1'),
    message('assistant', '辛苦了，早点睡。', at('2026-11-21', 22, 1), 'a1'),
  ]
  const result = await service.generateDay('2026-11-21', { messages, force: true })
  assert.equal(result.ok, true)
  assert.equal(result.source, 'rule')
  const item = store.list()[0]
  assert.match(item.text, /聊了 2 句/)
  assert.equal(item.originChannel, 'daily:rule')
})

test('每日记忆：4 位数字不在材料里 → 判失败回落规则版', async () => {
  const output = JSON.stringify({
    title: '项目',
    summary: '这天你签下了 2027 年的合同，心情很好。',
    themes: ['项目'],
    facts: [],
  })
  const { store, service } = await setup({ output })
  const messages = [
    message('user', '今天把方案改完了，挺顺利的', at('2026-11-21', 20), 'u1'),
    message('assistant', '不错。', at('2026-11-21', 20, 1), 'a1'),
  ]
  const result = await service.generateDay('2026-11-21', { messages, force: true })
  assert.equal(result.ok, true)
  assert.equal(result.source, 'rule')
  assert.equal(store.list()[0].originChannel, 'daily:rule')
})

test('每日记忆：extractFacts 打开时同一次调用顺带写候选', async () => {
  const { candidates, service } = await setup({ daily: { extractFacts: true } })
  const messages = [
    message('user', '方案我改到 v2 了，周六去跑步', at('2026-11-21', 20), 'u1'),
    message('assistant', '好。', at('2026-11-21', 20, 1), 'a1'),
  ]
  const result = await service.generateDay('2026-11-21', { messages, force: true })
  assert.equal(result.ok, true)
  assert.equal(result.factsAdded, 1)
  assert.equal(candidates.count(), 1)
  assert.match(candidates.list()[0].text, /v2/)
})

test('每日记忆：补生成一次最多 3 天，串行推进', async () => {
  const now = at('2026-11-22', 9)
  const { service } = await setup({ now })
  const messages = []
  for (const day of ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']) {
    messages.push(message('user', `${day} 今天做了点事`, at(day, 20), `u-${day}`))
    messages.push(message('assistant', '好。', at(day, 20, 1), `a-${day}`))
  }
  service.setDeps({ llm: fakeLlm(validOutput()), sessions: fakeSessions({ s1: messages }), getSessionQuery: () => null })
  const first = await service.catchUp()
  assert.equal(first.ok, true)
  assert.equal(first.generated, 3)
  const second = await service.catchUp()
  assert.equal(second.generated, 1)
  const third = await service.catchUp()
  assert.equal(third.generated, 0)
})

test('每日记忆：每天第一轮注入昨天，第二轮不重复；相对日期注入最近两条', async () => {
  const now = at('2026-11-22', 9)
  const { service, store } = await setup({ now })
  const messages = [
    message('user', '昨天聊了项目方案', at('2026-11-21', 20), 'u1'),
    message('assistant', '嗯。', at('2026-11-21', 20, 1), 'a1'),
  ]
  await service.generateDay('2026-11-21', { messages, force: true })
  const first = service.injectText('s1', { query: '' })
  assert.match(first, /每日记忆/)
  assert.match(first, /项目被退回/)
  assert.equal(service.injectText('s1', { query: '' }), '')
  const relative = service.injectText('s1', { query: '昨天聊了什么' })
  assert.match(relative, /每日记忆/)
})

test('每日记忆：默认不生成今天，force 才覆盖', async () => {
  const now = at('2026-11-22', 9)
  const { store, service } = await setup({ now })
  const messages = [message('user', '今天做了点事', at('2026-11-22', 8), 'u1')]
  const skipped = await service.generateDay('2026-11-22', { messages })
  assert.equal(skipped.skipped, 'today')
  const forced = await service.generateDay('2026-11-22', { messages, force: true })
  assert.equal(forced.ok, true)
  assert.equal(store.count(), 1)
  assert.equal(dayRange('2026-11-22').end - dayRange('2026-11-22').start, DAY)
  assert.equal(localDayKey(at('2026-11-22', 23, 59)), '2026-11-22')
})

test('每日记忆：持久化会话通过 readSurface 按事件时间归属', async () => {
  const now = at('2026-11-22', 9)
  const { service, store } = await setup({ now })
  const surface = {
    events: [
      { type: 'user/message', time: at('2026-11-21', 10), data: { role: 'user', id: 'u1', content: [{ type: 'text', text: '昨天把方案改到 v2 了' }] } },
      { type: 'assistant/message', time: at('2026-11-21', 10, 1), data: { message: { role: 'assistant', id: 'a1', content: [{ type: 'text', text: '好。' }] } } },
    ],
  }
  service.setDeps({
    llm: fakeLlm(validOutput()),
    sessions: { list: () => [{ id: 's1' }] },
    getSessionQuery: () => ({ readSurface: async () => surface }),
  })
  const result = await service.catchUp()
  assert.equal(result.ok, true)
  assert.equal(result.generated, 1)
  assert.equal(store.list()[0].topicKey, 'daily_2026-11-21@TESTPC')
  assert.equal(store.list()[0].evidence.messageId, 'u1')
})

test('启动模式 lastActive：只总结最近一个有对话的日子，已有记录不往前补', async () => {
  const now = at('2026-11-22', 9)
  const { service, store } = await setup({ now })
  const messages = [
    message('user', '18 号聊过项目', at('2026-11-18', 20), 'u18'),
    message('assistant', '好。', at('2026-11-18', 20, 1), 'a18'),
    message('user', '20 号聊过方案', at('2026-11-20', 20), 'u20'),
    message('assistant', '好。', at('2026-11-20', 20, 1), 'a20'),
  ]
  service.setDeps({ llm: fakeLlm(validOutput()), sessions: fakeSessions({ s1: messages }), getSessionQuery: () => null })
  const first = await service.catchUp({ mode: 'lastActive' })
  assert.equal(first.mode, 'lastActive')
  assert.equal(first.target, '2026-11-20')
  assert.equal(first.generated, 1)
  assert.equal(store.list()[0].topicKey, 'daily_2026-11-20@TESTPC')
  // 再启动一次：最近一天已有记录，不应该退回去补 18 号。
  const second = await service.catchUp({ mode: 'lastActive' })
  assert.equal(second.generated, 0)
  assert.equal(second.target, '2026-11-20')
  assert.equal(store.count(), 1)
})

test('启动模式 yesterday：只生成昨天，没有就跳过', async () => {
  const now = at('2026-11-22', 9)
  const { service, store } = await setup({ now })
  service.setDeps({
    llm: fakeLlm(validOutput()),
    sessions: fakeSessions({
      s1: [
        message('user', '前天的对话', at('2026-11-20', 20), 'u20'),
        message('user', '昨天的对话', at('2026-11-21', 20), 'u21'),
      ],
    }),
    getSessionQuery: () => null,
  })
  const result = await service.catchUp({ mode: 'yesterday' })
  assert.equal(result.target, '2026-11-21')
  assert.equal(result.generated, 1)
  assert.equal(store.list()[0].topicKey, 'daily_2026-11-21@TESTPC')
})

test('启动模式 off：自动补生成不跑，手动仍可 generate', async () => {
  const now = at('2026-11-22', 9)
  const { service, store } = await setup({ now, daily: { startup: { enabled: true, mode: 'off' } } })
  service.setDeps({
    llm: fakeLlm(validOutput()),
    sessions: fakeSessions({ s1: [message('user', '昨天聊了项目', at('2026-11-21', 20), 'u1')] }),
    getSessionQuery: () => null,
  })
  const auto = await service.catchUp({ mode: 'off', startup: true })
  assert.equal(auto.skipped, 'startup-off')
  assert.equal(store.count(), 0)
  const manual = await service.generateDay('2026-11-21', { force: true })
  assert.equal(manual.ok, true)
  assert.equal(store.count(), 1)
})

test('启动配置默认值：开关开、lastActive、最多 3 天、延迟 20 秒', async () => {
  const { settings } = await setup()
  const startup = settings.get().daily.startup
  assert.equal(startup.enabled, true)
  assert.equal(startup.mode, 'lastActive')
  assert.equal(startup.maxDays, 3)
  assert.equal(startup.delaySeconds, 20)
})

test('每日记忆：两台机器同一天各一条，不互相覆盖；注入标注机器', async () => {
  const now = at('2026-11-22', 9)
  const { store, service } = await setup({ now })
  const messages = [message('user', '这一台做了 A 事', at('2026-11-21', 20), 'u1')]
  const first = await service.generateDay('2026-11-21', { messages, force: true })
  assert.equal(first.ok, true)

  store.add({
    text: '【每日记忆】11 月 21 日 周六：另一台做了 B 事',
    summary: '11 月 21 日 周六 另一台',
    source: 'diary',
    scope: 'global',
    namespace: 'owner',
    topicKey: 'daily_2026-11-21@OTHER',
    tags: ['daily', '每日记忆', '2026-11-21', '机器:OTHER'],
    createdAt: dayRange('2026-11-21').end - 1,
  })

  const entries = service.entriesForDay('2026-11-21')
  assert.equal(entries.length, 2)
  assert.deepEqual(entries.map((entry) => entry.machine).sort(), ['OTHER', 'TESTPC'])
  assert.equal(service.get('2026-11-21').machine, 'TESTPC')

  const injected = service.injectText('s1', { query: '' })
  assert.match(injected, /（TESTPC）/)
  assert.match(injected, /（OTHER）/)

  const status = service.status()
  assert.equal(status.dailyCount, 2)
  assert.equal(status.currentMachine, 'TESTPC')
  assert.deepEqual(status.machines.map((entry) => entry.name).sort(), ['OTHER', 'TESTPC'])
})

test('每日记忆：旧版无机器后缀的条目，只把本机会话生成的归到本机', async () => {
  const now = at('2026-11-22', 9)
  const { settings, store, dir } = await setup({ now })
  store.add({
    text: '【每日记忆】11 月 20 日 周五：本机旧版记录',
    summary: '11 月 20 日 周五 本机旧版',
    source: 'diary',
    scope: 'global',
    namespace: 'owner',
    topicKey: 'daily_2026-11-20',
    tags: ['daily', '每日记忆', '2026-11-20'],
    evidence: { quote: '本机原话', sessionId: 's-local' },
    createdAt: dayRange('2026-11-20').end - 1,
  })
  store.add({
    text: '【每日记忆】11 月 18 日 周三：另一台同步来的旧版记录',
    summary: '11 月 18 日 周三 另一台旧版',
    source: 'diary',
    scope: 'global',
    namespace: 'owner',
    topicKey: 'daily_2026-11-18',
    tags: ['daily', '每日记忆', '2026-11-18'],
    evidence: { quote: '另一台原话', sessionId: 's-other' },
    createdAt: dayRange('2026-11-18').end - 1,
  })

  const next = createDailyMemoryService({ settings, store, dir, machine: 'TESTPC', now: () => now })
  // 会话服务没就绪前不动：两条都还是「旧版」。
  assert.equal(next.entriesForDay('2026-11-20')[0].machine, '旧版')
  assert.equal(next.status().migratedLegacy, 0)

  next.setDeps({ llm: fakeLlm(validOutput()), sessions: fakeSessions({ 's-local': [] }), getSessionQuery: () => null })
  const entries = next.entriesForDay('2026-11-20')
  assert.equal(entries.length, 1)
  assert.equal(entries[0].topicKey, 'daily_2026-11-20@TESTPC')
  assert.equal(entries[0].machine, 'TESTPC')
  assert.ok(entries[0].tags.some((tag) => tag.toLowerCase() === '机器:testpc'))

  // 会话 id 对不上（同步来的）就不认领，保留「旧版」，避免把另一台的日记改名。
  const foreign = next.entriesForDay('2026-11-18')
  assert.equal(foreign.length, 1)
  assert.equal(foreign[0].machine, '旧版')
  assert.equal(foreign[0].topicKey, 'daily_2026-11-18')
  assert.equal(next.status().migratedLegacy, 1)
})
