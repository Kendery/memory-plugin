import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { readFile, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSettingsStore, defaultSettings, normalizeSettings } from '../src/settings.js'
import { DEFAULTS } from '../src/config.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-settings-'))
  const file = join(dir, 'settings.json')
  return { dir, file, store: createSettingsStore(file) }
}

test('默认设置：注入开、巩固开（只产候选）、索引开', async () => {
  const { store } = await setup()
  const s = store.get()
  assert.equal(s.inject.enabled, true)
  assert.equal(s.inject.recentCount, DEFAULTS.promptRecentCount)
  assert.equal(s.inject.indexEnabled, true)
  assert.equal(s.consolidate.enabled, true)
  assert.equal(s.consolidate.provider, 'deepseek-account')
  assert.equal(s.consolidate.model, 'deepseek-flash')
  assert.equal(s.consolidate.autoWrite, false)
  assert.equal(s.consolidate.maxCandidates, 8)
  assert.equal(s.grading.enabled, true)
  assert.equal(s.grading.strictness, 'standard')
  assert.equal(s.grading.handoffHalfLifeDays, 14)
})

test('部分更新只覆盖传进来的字段，并落盘', async () => {
  const { file, store } = await setup()
  store.set({ inject: { enabled: false } })
  assert.equal(store.get().inject.enabled, false)
  assert.equal(store.get().inject.recentCount, DEFAULTS.promptRecentCount)

  store.set({ consolidate: { enabled: true, provider: 'deepseek-account', model: 'deepseek-flash' } })
  assert.equal(store.get().consolidate.enabled, true)

  store.set({ grading: { enabled: false, strictness: 'strict', handoffHalfLifeDays: 30 } })
  assert.equal(store.get().grading.enabled, false)
  assert.equal(store.get().grading.strictness, 'strict')
  assert.equal(store.get().grading.handoffHalfLifeDays, 30)

  const reopened = createSettingsStore(file)
  assert.equal(reopened.get().inject.enabled, false)
  assert.equal(reopened.get().consolidate.provider, 'deepseek-account')
  assert.equal(reopened.get().grading.strictness, 'strict')
})

test('联系人注入预算与索引段上限可写可读', async () => {
  const { file, store } = await setup()
  store.set({
    inject: { indexMaxChars: 2000 },
    wechat: { context: { contactRecentCount: 5, contactMaxChars: 1200 } },
  })
  const s = store.get()
  assert.equal(s.inject.indexMaxChars, 2000)
  assert.equal(s.wechat.context.contactRecentCount, 5)
  assert.equal(s.wechat.context.contactMaxChars, 1200)

  const reopened = createSettingsStore(file)
  assert.equal(reopened.get().inject.indexMaxChars, 2000)
  assert.equal(reopened.get().wechat.context.contactRecentCount, 5)
  assert.equal(reopened.get().wechat.context.contactMaxChars, 1200)
})

test('非法值回落默认，不抛错', async () => {
  const { store } = await setup()
  store.set({ inject: { recentCount: -1, maxChars: 'abc' } })
  assert.equal(store.get().inject.recentCount, DEFAULTS.promptRecentCount)
  assert.equal(store.get().inject.maxChars, DEFAULTS.promptMaxChars)

  store.set({ grading: { strictness: '乱写', handoffHalfLifeDays: 0 } })
  assert.equal(store.get().grading.strictness, 'standard')
  assert.equal(store.get().grading.handoffHalfLifeDays, 14)
})

test('normalizeSettings 对未知分组与缺字段都宽容', () => {
  const s = normalizeSettings({ inject: { enabled: false }, 乱写: 1 })
  assert.equal(s.inject.enabled, false)
  assert.equal(s.consolidate.enabled, true)
  assert.equal(s.context.enabled, true)
  assert.equal(s.context.warnAt, 0.6)
  assert.equal(s.context.handoffAt, 0.7)
  assert.equal(s.snapshot.enabled, true)
  assert.equal(s.grading.enabled, true)
  assert.ok(s.aliases.groups.length >= 3)
  assert.deepEqual(Object.keys(s).sort(), ['aliases', 'archive', 'backup', 'consolidate', 'context', 'daily', 'defaultScope', 'grading', 'health', 'inject', 'jiri', 'missLog', 'mood', 'persona', 'proactive', 'pyramid', 'snapshot', 'starmap', 'trash', 'version', 'wechat'])
  assert.equal(s.jiri.todoBrief.enabled, true)
  assert.equal(s.jiri.todoBrief.days, 7)
  assert.equal(s.wechat.enabled, false)
  assert.equal(s.wechat.autoStart, true)
  assert.equal(s.wechat.profile.enabled, true)
  assert.equal(s.wechat.profile.maxChars, 400)
  assert.equal(s.wechat.context.contactRecentCount, 3)
  assert.equal(s.wechat.context.contactMaxChars, 800)
  assert.equal(s.wechat.context.contactIndexEnabled, false)
  assert.equal(s.wechat.diary.enabled, true)
  assert.equal(s.wechat.diary.generateAt, '23:30')
  assert.equal(s.wechat.proactive.enabled, false)
  assert.equal(s.wechat.familiarity.enabled, true)
})

test('aliases：默认三组，自定义组覆盖并忽略单词组', () => {
  const defaults = normalizeSettings({})
  assert.equal(defaults.aliases.groups.length, 3)
  const custom = normalizeSettings({
    aliases: { groups: [['数据盘', '存储盘'], ['单个'], ['x', 'y']] },
  })
  assert.deepEqual(custom.aliases.groups, [['数据盘', '存储盘'], ['x', 'y']])
})

test('context 阈值：越界回落，handoffAt 不低于 warnAt', async () => {
  const { store } = await setup()
  store.set({ context: { warnAt: 0.8, handoffAt: 0.7 } })
  assert.equal(store.get().context.warnAt, 0.8)
  assert.equal(store.get().context.handoffAt, 0.8)
  store.set({ context: { warnAt: 9, handoffAt: -2 } })
  assert.equal(store.get().context.warnAt, 0.8)
  assert.equal(store.get().context.handoffAt, 0.8)
  store.set({ snapshot: { enabled: false } })
  assert.equal(store.get().snapshot.enabled, false)
})

test('reset 回到默认', async () => {
  const { store } = await setup()
  store.set({ inject: { enabled: false } })
  store.reset()
  assert.deepEqual(store.get(), defaultSettings())
})

test('defaultScope：默认 global，可改成 workspace/session，非法值保持原值', async () => {
  const { store } = await setup()
  assert.equal(store.get().defaultScope, 'global')
  store.set({ defaultScope: 'session' })
  assert.equal(store.get().defaultScope, 'session')
  store.set({ defaultScope: '乱写' })
  assert.equal(store.get().defaultScope, 'session')
  store.set({ defaultScope: 'workspace' })
  assert.equal(store.get().defaultScope, 'workspace')
})

test('外部编辑 settings.json 后，get() 能看到', async () => {
  const { file, store } = await setup()
  store.set({ inject: { enabled: true } })
  const raw = JSON.parse(await readFile(file, 'utf8'))
  raw.inject.enabled = false
  await writeFile(file, JSON.stringify(raw), 'utf8')
  assert.equal(store.get().inject.enabled, false)
})

test('wechat 分组：部分更新不覆盖同组其它字段', async () => {
  const { store } = await setup()
  store.set({ wechat: { profile: { maxChars: 600 } } })
  assert.equal(store.get().wechat.profile.maxChars, 600)
  assert.equal(store.get().wechat.profile.enabled, true)
  assert.equal(store.get().wechat.context.contactMaxChars, 800)

  store.set({ wechat: { diary: { generateAt: '22:45', enabled: false } } })
  assert.equal(store.get().wechat.diary.generateAt, '22:45')
  assert.equal(store.get().wechat.diary.enabled, false)
  assert.equal(store.get().wechat.profile.maxChars, 600)

  store.set({ wechat: { context: { contactMaxChars: 50, contactRecentCount: 99 } } })
  assert.equal(store.get().wechat.context.contactMaxChars, 800)
  assert.equal(store.get().wechat.context.contactRecentCount, 3)
})

test('wechat.budget：默认关闭、字段归一、部分更新保留其它字段', async () => {
  const { store } = await setup()
  const before = store.get().wechat.budget
  assert.equal(before.enabled, false)
  assert.equal(before.limitTokens, 200000)
  assert.equal(before.period, 'monthly')
  assert.equal(before.warnEnabled, false)
  assert.equal(before.warnPercent, 80)

  store.set({ wechat: { budget: { enabled: true, limitTokens: 50000 } } })
  assert.equal(store.get().wechat.budget.enabled, true)
  assert.equal(store.get().wechat.budget.limitTokens, 50000)
  assert.equal(store.get().wechat.budget.period, 'monthly')

  store.set({ wechat: { budget: { period: 'weekly', warnEnabled: true } } })
  assert.equal(store.get().wechat.budget.period, 'weekly')
  assert.equal(store.get().wechat.budget.warnEnabled, true)
  assert.equal(store.get().wechat.budget.limitTokens, 50000)

  store.set({ wechat: { budget: { warnPercent: 200, period: 'nope', reminderText: '   ' } } })
  assert.equal(store.get().wechat.budget.warnPercent, 80)
  assert.equal(store.get().wechat.budget.period, 'weekly')
  assert.equal(store.get().wechat.budget.reminderText.length > 0, true)

  store.set({ wechat: { budget: { enabled: true, limitTokens: 0 } } })
  assert.equal(store.get().wechat.budget.enabled, true)
  assert.equal(store.get().wechat.budget.limitTokens, 50000) // 回落到上一次合法额度
})

test('带 BOM 的 settings.json 也能读（Windows 记事本 / PowerShell 写的）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-settings-bom-'))
  const file = join(dir, 'settings.json')
  await writeFile(file, '\uFEFF' + JSON.stringify({ inject: { enabled: false } }), 'utf8')
  const store = createSettingsStore(file)
  assert.equal(store.get().inject.enabled, false)
  assert.equal(store.get().grading.enabled, true)
  assert.equal(store.get().grading.strictness, 'standard')
  assert.equal(store.get().grading.handoffHalfLifeDays, 14)
})

test('starmap：默认值、部分更新、非法值回落与落盘', async () => {
  const { file, store } = await setup()
  const before = store.get().starmap
  assert.equal(before.autoRotate, false)
  assert.equal(before.labelDensity, 24)
  assert.deepEqual(before.edgeTypes, { link: true, superseded: true, tag: true, conflict: true })

  store.set({ starmap: { autoRotate: true } })
  assert.equal(store.get().starmap.autoRotate, true)
  assert.equal(store.get().starmap.labelDensity, 24)
  assert.equal(store.get().starmap.edgeTypes.link, true)

  store.set({ starmap: { labelDensity: 0, edgeTypes: { tag: false } } })
  assert.equal(store.get().starmap.labelDensity, 0)
  assert.equal(store.get().starmap.edgeTypes.tag, false)
  assert.equal(store.get().starmap.edgeTypes.link, true)

  store.set({ starmap: { labelDensity: 999, autoRotate: 'yes' } })
  assert.equal(store.get().starmap.labelDensity, 0)
  assert.equal(store.get().starmap.autoRotate, true)

  const reopened = createSettingsStore(file)
  assert.equal(reopened.get().starmap.autoRotate, true)
  assert.equal(reopened.get().starmap.labelDensity, 0)
  assert.equal(reopened.get().starmap.edgeTypes.tag, false)
})

test('archive：默认根/触发/保留、部分更新与非法值回落', async () => {
  const { file, store } = await setup()
  const before = store.get().archive
  assert.equal(before.root, join(homedir(), 'DSHArchive'))
  assert.deepEqual(before.triggers, { sessionEnd: true, daily: true, watch: false, idleMinutes: 15, source: 'projects' })
  assert.equal(before.retention.recent, 20)
  assert.equal(before.diskWarnPercent, 90)

  store.set({ archive: { root: 'T:\\Archive', triggers: { watch: true } } })
  assert.equal(store.get().archive.root, 'T:\\Archive')
  assert.equal(store.get().archive.triggers.watch, true)
  assert.equal(store.get().archive.triggers.sessionEnd, true)
  assert.equal(store.get().archive.triggers.idleMinutes, 15)
  store.set({ archive: { triggers: { idleMinutes: 999 } } })
  assert.equal(store.get().archive.triggers.idleMinutes, 15)
  store.set({ archive: { triggers: { source: 'bogus' } } })
  assert.equal(store.get().archive.triggers.source, 'projects')
  store.set({ archive: { triggers: { source: 'cwd' } } })
  assert.equal(store.get().archive.triggers.source, 'cwd')
  store.set({ archive: { retention: { recent: 5 }, maxFiles: 10 } })
  assert.equal(store.get().archive.retention.recent, 5)
  assert.equal(store.get().archive.retention.dailyDays, 30)
  assert.equal(store.get().archive.maxFiles, 50_000)

  const reopened = createSettingsStore(file)
  assert.equal(reopened.get().archive.root, 'T:\\Archive')
  assert.equal(reopened.get().archive.retention.recent, 5)
  assert.equal(reopened.get().archive.triggers.watch, true)
})

test('proactive/mood 默认全关，子开关保留', () => {
  const s = normalizeSettings({})
  assert.equal(s.proactive.enabled, false)
  assert.equal(s.proactive.owner.enabled, false)
  assert.equal(s.proactive.owner.mode, 'off')
  assert.equal(s.proactive.owner.channel, 'inbox')
  assert.equal(s.proactive.wechat.enabled, false)
  assert.equal(s.proactive.wechat.globalMaxPerDay, 5)
  assert.equal(s.proactive.content.maxChars, 60)
  assert.equal(s.mood.enabled, false)
  assert.equal(s.mood.perception, 'manual')
  assert.equal(s.mood.owner.enabled, true)
  assert.equal(s.mood.contacts.enabled, true)
  assert.equal(s.mood.halfLifeHours.v, 12)
  assert.equal(s.mood.halfLifeHours.a, 2)
})

test('旧 wechat.proactive 迁移到新 proactive.wechat，并镜像回旧字段', () => {
  const s = normalizeSettings({
    wechat: { proactive: { enabled: true, globalMaxPerDay: 7 } },
  })
  assert.equal(s.proactive.enabled, true)
  assert.equal(s.proactive.wechat.enabled, true)
  assert.equal(s.proactive.wechat.globalMaxPerDay, 7)
  assert.equal(s.wechat.proactive.enabled, true)
  assert.equal(s.wechat.proactive.globalMaxPerDay, 7)
})

test('新 proactive 块优先于旧 wechat.proactive', () => {
  const s = normalizeSettings({
    proactive: { enabled: true, wechat: { enabled: false, globalMaxPerDay: 3 } },
    wechat: { proactive: { enabled: true, globalMaxPerDay: 9 } },
  })
  assert.equal(s.proactive.enabled, true)
  assert.equal(s.proactive.wechat.enabled, false)
  assert.equal(s.proactive.wechat.globalMaxPerDay, 3)
  assert.equal(s.wechat.proactive.enabled, false)
  assert.equal(s.wechat.proactive.globalMaxPerDay, 3)
})

test('owner 打开但没写 mode 时默认 observe，不直接 auto', () => {
  const s = normalizeSettings({ proactive: { owner: { enabled: true } } })
  assert.equal(s.proactive.owner.enabled, true)
  assert.equal(s.proactive.owner.mode, 'observe')
})

test('proactive/mood 部分更新不覆盖同组字段，旧 wechat.proactive 补丁也能写进新块', async () => {
  const { store } = await setup()
  store.set({ proactive: { owner: { enabled: true, mode: 'observe' } } })
  assert.equal(store.get().proactive.owner.enabled, true)
  assert.equal(store.get().proactive.owner.mode, 'observe')
  assert.equal(store.get().proactive.owner.channel, 'inbox')
  assert.equal(store.get().proactive.wechat.globalMaxPerDay, 5)

  store.set({ wechat: { proactive: { enabled: true, globalMaxPerDay: 4 } } })
  assert.equal(store.get().proactive.wechat.enabled, true)
  assert.equal(store.get().proactive.wechat.globalMaxPerDay, 4)
  assert.equal(store.get().wechat.proactive.enabled, true)

  store.set({ mood: { enabled: true, halfLifeHours: { a: 4 } } })
  assert.equal(store.get().mood.enabled, true)
  assert.equal(store.get().mood.halfLifeHours.a, 4)
  assert.equal(store.get().mood.halfLifeHours.v, 12)
  assert.equal(store.get().mood.owner.enabled, true)

  const reopened = createSettingsStore(store.path)
  assert.equal(reopened.get().proactive.owner.mode, 'observe')
  assert.equal(reopened.get().proactive.wechat.globalMaxPerDay, 4)
  assert.equal(reopened.get().mood.halfLifeHours.a, 4)
})
