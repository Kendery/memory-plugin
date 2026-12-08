import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { defaultSettings } from '../src/settings.js'

const require = createRequire(import.meta.url)

globalThis.__DSH_MEMORY_CLIENT_TEST__ = true
globalThis.window = {
  __ModuleLoader__: {
    load({ id, factory }) {
      globalThis.__mergedClient = { id, mod: factory(require) }
    },
  },
  addEventListener() {},
  removeEventListener() {},
  innerWidth: 1200,
  localStorage: { getItem: () => null, setItem() {} },
  confirm: () => true,
}

await import('../src/client.js')
const mod = (globalThis.__mergedClient && globalThis.__mergedClient.mod) || globalThis.__DSH_MEMORY_CLIENT__
const ui = mod.__test

test('记忆工作台：左侧分组导航、总览与功能区入口', () => {
  const html = renderToStaticMarkup(React.createElement(ui.MemoryPage))
  for (const label of ['概览', '记忆', '待审', '记日', '每日记忆', '时间', '归档', '设置']) {
    assert.ok(html.includes(label), `缺少导航：${label}`)
  }
  for (const gone of ['主动', '微信', '星图', '人格']) {
    assert.ok(!html.includes(gone), `Lite 版不应再有导航/入口：${gone}`)
  }
  assert.ok(!html.includes('>待办</button>'), '待办页签应该已经移除')
  assert.match(html, /把重要的留下来/)
  assert.match(html, /需要处理/)
  assert.match(html, /快速入口/)
  assert.match(html, /系统状态/)
  assert.match(html, /Memory Workbench/)

  const noop = () => {}
  const memories = renderToStaticMarkup(React.createElement(ui.MemoriesTab, {
    items: [], total: 0, loaded: 0, hasMore: false, loadingMore: false,
    query: '', setQuery: noop, searching: false, gradingEnabled: true,
    sessions: [], sessionFilter: '', setSessionFilter: noop,
    viewFilter: 'all', setViewFilter: noop,
    layerFilter: 'all', setLayerFilter: noop,
    shareFilter: 'all', setShareFilter: noop,
    timeFilter: 'all', setTimeFilter: noop,
    layerCounts: { all: 0, core: 0, active: 0, archive: 0 },
    gradeFilter: 'all', setGradeFilter: noop,
    selected: [], onToggle: noop, onClear: noop,
    onBatchScope: noop, onBatchPin: noop, onBatchDelete: noop,
    onCreate: noop, onRead: noop, onUpdate: noop, onDelete: noop,
    onScope: noop, onFeedback: noop, onResolve: noop,
    contacts: [], context: '', onContext: noop, onCloseContext: noop,
    newMemoryNonce: 0, onReload: noop,
  }))
  assert.match(memories, /生命周期推演/)
  assert.match(memories, /把归档阈值往后推/)
  assert.match(memories, /全部层级/)
  assert.match(memories, /全部时间/)
  assert.match(memories, /近 7 天更新/)
  assert.match(memories, /新建记忆/)
})

test('每日记忆：独立页签排在记日之后，页内可生成/补生成', () => {
  const keys = ui.NAV_GROUPS.flatMap((group) => group.items.map((item) => item.key))
  assert.ok(keys.includes('daily'), '缺少每日记忆页签')
  assert.equal(keys.indexOf('daily'), keys.indexOf('jiri') + 1, '每日记忆应紧跟记日')
  assert.ok(keys.indexOf('daily') < keys.indexOf('timeline'), '每日记忆应排在时间页之前')
  const html = renderToStaticMarkup(React.createElement(ui.DailyTab))
  assert.match(html, /每日记忆/)
  assert.match(html, /生成昨天/)
  assert.match(html, /补最近 3 天/)
  assert.match(html, /自动生成设置/)
  assert.match(html, /摘要模型/)
  assert.match(html, /周报/)
  assert.match(html, /生成上周/)
  assert.match(html, /近 12 周/)
  assert.match(html, /近 30 天/)
  assert.match(html, /共 0 条/)
})

test('归档页：项目列表、立即归档、保留策略与设置入口', () => {
  const html = renderToStaticMarkup(React.createElement(ui.ArchiveTab, {
    settings: defaultSettings(),
    onPatch() {},
  }))
  assert.match(html, /项目归档/)
  assert.match(html, /立即归档/)
  assert.match(html, /还没有归档项目/)
  assert.match(html, /归档根/)
  assert.match(html, /最近/)
  assert.match(html, /实时监视/)
  assert.match(html, /保存设置/)
})

test('候选：显示剩余保留天数，3 天内过期会在顶部提醒', () => {
  const now = Date.now()
  const items = [
    { id: 'c1', summary: '马上过期', text: 'a', kindLabel: '事实', source: 'auto', confidence: 0.8, expiresAt: now + 86400000 },
    { id: 'c2', summary: '还早', text: 'b', kindLabel: '事实', source: 'auto', confidence: null, expiresAt: now + 86400000 * 10 },
  ]
  const html = renderToStaticMarkup(React.createElement(ui.CandidatesTab, {
    items, onDecide() {}, onBulk() {},
  }))
  assert.match(html, /1 条候选将在 3 天内过期/)
  assert.match(html, /还有 1 天过期/)
  assert.match(html, /还有 10 天过期/)
  assert.match(html, /提炼一次/)
})

test('总览 0.40：统计、需要处理、快速入口与系统状态', () => {
  const now = Date.now()
  const html = renderToStaticMarkup(React.createElement(ui.OverviewTab, {
    items: [{ id: 'm1', summary: '一条记忆', updatedAt: now }],
    counts: { all: 1, active: 1, core: 0 },
    candidates: [{ id: 'c1', summary: '候选', expiresAt: now + 86400000 }],
    contacts: [{ sessionId: 'wechat-a', name: '张三' }],
    proactiveItems: [],
    doctor: { orphaned: [] },
    systemInfo: {
      storage: { layout: 'single', path: 'S:\\data\\memories.json', broken: { count: 0 } },
      assets: { ok: true },
      backups: { items: [] },
    },
    wechatState: { enabled: false },
    jiriUpcoming: [{ id: 'j1', title: '待办' }],
    health: null,
    healthLoading: false,
    onNavigate() {}, onNewMemory() {}, onHealth() {}, onRefresh() {},
  }))
  assert.match(html, /把重要的留下来/)
  assert.match(html, /需要处理/)
  assert.match(html, /1 条候选将在 3 天内过期/)
  assert.match(html, /快速入口/)
  assert.match(html, /系统状态/)
  assert.match(html, /S:\\data\\memories.json/)
  assert.match(html, /内置资产/)
})

test('成功提示不再借 setError 渲染成红框（P2-16）', () => {
  const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
  assert.equal((source.match(/setError\('已/g) || []).length, 0, '成功文案不应再走 setError')
  assert.match(source, /const \[notice, setNotice\] = useState\(''\)/)
  assert.match(source, /styles\.notice/)
})

test('记日筛选：类型 / 未完成 / 标签 / 关键词都还能用（原待办视图的能力）', () => {
  const rows = [
    { id: 'a', title: '交房租', kind: 'todo', tags: ['生活'], doneNow: false },
    { id: 'b', title: '买菜', kind: 'todo', tags: [], doneNow: true },
    { id: 'c', title: '妈妈生日', kind: 'anniversary', tags: ['家人'], doneNow: false },
    { id: 'd', title: '修水管', kind: 'memo', tags: [], doneNow: false },
  ]
  const ids = (list) => list.map((row) => row.id)
  assert.deepEqual(ids(ui.filterRows(rows, {})), ['a', 'b', 'c', 'd'])
  assert.deepEqual(ids(ui.filterRows(rows, { kind: 'todo' })), ['a', 'b'])
  assert.deepEqual(ids(ui.filterRows(rows, { kind: 'todo', openOnly: true })), ['a'])
  assert.deepEqual(ids(ui.filterRows(rows, { openOnly: true })), ['a', 'c', 'd'])
  assert.deepEqual(ids(ui.filterRows(rows, { tag: '家人' })), ['c'])
  assert.deepEqual(ids(ui.filterRows(rows, { keyword: '房租' })), ['a'])
  assert.deepEqual(ids(ui.filterRows(rows, { keyword: '家' })), ['c'])
})

test('记日页签：JiriUI 能独立渲染', () => {
  const html = renderToStaticMarkup(React.createElement(ui.JiriPage))
  assert.match(html, /记日|加载|月历|今天/)
})

test('微信页签：默认关闭，仍能看到助手 / 联系人记忆 / 接入', () => {
  const html = renderToStaticMarkup(React.createElement(ui.WechatPage, {
    contacts: [],
    personas: { items: [] },
  }))
  assert.match(html, /助手/)
  assert.match(html, /联系人记忆/)
  assert.match(html, /接入/)
  assert.match(html, /未接入|检查接入状态/)
})

test('微信页：开启接入后自动刷新桥状态，桥没起来给出日志提示', () => {
  const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
  // 桥是异步拉起的：只靠挂载时 refresh 一次会把「桥未运行」一直留在页面上。
  assert.match(source, /if \(!state\.enabled\) return undefined/)
  assert.match(source, /setInterval\(function \(\) \{ refresh\(\) \}, 5000\)/)
  assert.match(source, /桥没起来/)
})

test('微信接入页：桥在跑但微信没开时显示就绪状态与重试提示', () => {
  const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
  assert.match(source, /桥运行中 · 微信未就绪/)
  assert.match(source, /微信客户端没就绪/)
  assert.match(source, /上次发送/)
})

test('日记页：筛选、导出与空态入口都在', () => {
  const html = renderToStaticMarkup(React.createElement(ui.DiaryTab))
  assert.match(html, /微信日记/)
  assert.match(html, /全部类型/)
  assert.match(html, /全部联系人/)
  assert.match(html, /导出 Markdown/)
  assert.match(html, /导出 JSON/)
  assert.match(html, /生成今天/)
})

test('微信助手 UI：原三栏页面可独立渲染', () => {
  const html = renderToStaticMarkup(React.createElement(ui.WechatAssistantPage))
  assert.match(html, /微信助手/)
  assert.match(html, /会话/)
})

test('微信联系人资料：每行有「资料」入口和风格摘要', () => {
  const html = renderToStaticMarkup(React.createElement(ui.WechatContactsTab, {
    contacts: [{
      sessionId: 'wechat-demo', wxid: 'wxid_demo', name: '张三', kind: 'contact', enabled: true,
      personaId: '', memoryCount: 3, lastSeenAt: Date.now(),
      profile: { nickname: '老张', relation: '朋友' },
      style: { formality: 'casual', length: 'short', emoji: 'light', split: 'auto', delayMs: [800, 2200] },
    }],
    personas: { items: [] },
    onReload() {}, onPersona() {}, onEnabled() {}, onOpenContact() {}, onOpenL1() {},
  }))
  assert.match(html, /资料/)
  assert.match(html, /老张/)
  assert.match(html, /朋友/)
  assert.match(html, /随意 · 短句 · 少表情/)
})

test('角色页：轻角色 / 状态卡 / 标签分组 / 群角色可渲染', () => {
  const now = Date.now()
  const noop = () => {}
  const html = renderToStaticMarkup(React.createElement(ui.PersonasTab, {
    items: [{ id: 'p_owner', principal: 'owner', name: '主人通用', text: '通用助手', traits: [], versions: [] }],
    activeId: 'p_owner',
    defaultMode: 'normal',
    session: { sessionId: 'session-1', title: '测试会话', mode: 'normal' },
    draft: { id: '', name: '', text: '' },
    preview: '',
    evolution: { status: {}, items: [] },
    evolutionNote: '',
    evolutionScope: 'owner',
    evolutionContact: '',
    contacts: [{ sessionId: 'wechat-a', wxid: 'wxid_a', name: '阿甲', kind: 'contact' }],
    contactPersonas: [{
      id: 'p_contact', principal: 'contact:wxid_a', name: '阿甲', sessionId: 'wechat-a',
      personaEnabled: true, presetId: 'preset_default_light',
      active: 1, dormant: 1, retired: 0, lastEvolvedAt: now,
      status: {
        familiarity: 0.62, familiaritySource: 'auto', lastInteractionAt: now, proactive: 'off',
        mood: { line: '【你现在的心情】开心（刚刚）', label: '开心' },
      },
      traits: [
        { id: 'tr_a', section: 'style', tag: '语气', text: '回复短一点', status: 'active', pinned: false, evidence: [] },
        { id: 'tr_b', section: 'traits', tag: '习惯', text: '不用感叹号', status: 'dormant', pinned: false, evidence: [] },
      ],
      versions: [],
    }],
    roomPersonas: [{
      id: 'p_room', principal: 'room:room@chatroom', name: '测试群', sessionId: 'wechat-r',
      personaEnabled: true, presetId: 'preset_default_light', active: 0, dormant: 0, retired: 0,
      traits: [], versions: [],
    }],
    personaPresets: [{ id: 'preset_default_light', name: '默认轻角色' }],
    onSelect: noop, onNew: noop, onDraft: noop, onSave: noop, onActivate: noop, onDelete: noop,
    onSession: noop, onDefaultMode: noop, onPreview: noop, onEvolutionScope: noop,
    onEvolutionContact: noop, onReloadContactPersonas: noop, onRetireTrait: noop,
    onRestoreTrait: noop, onPinTrait: noop, onEditTrait: noop, onRunEvolution: noop,
    onDecideEvolution: noop, onToggleEvolution: noop, onToggleContactAuto: noop,
    onApplyEvolution: noop, onRollback: noop, onToggleContactPersona: noop,
    onChangeContactPreset: noop, onToggleRoomPersona: noop, onChangeRoomPreset: noop,
    onEditRoleCard: noop,
  }))
  for (const label of ['私聊子助手', '状态卡', '默认轻角色', '编辑角色卡', '群助手', '休眠', '熟悉度 62%', '锁定 72h']) {
    assert.ok(html.includes(label), `缺少 ${label}`)
  }
  assert.match(html, /语气/)
  assert.match(html, /习惯/)
})

test('子助手演化：principal 映射与按联系人过滤', () => {
  assert.equal(ui.contactPrincipalOf({ wxid: 'wxid_a', sessionId: 'wechat-a', kind: 'contact' }), 'contact:wxid_a')
  assert.equal(ui.contactPrincipalOf({ wxid: '123@chatroom', sessionId: 'wechat-room', kind: 'room' }), 'room:123@chatroom')
  assert.equal(ui.contactPrincipalOf(null), '')
  const items = [
    { id: 'a', principal: 'contact:wxid_a', text: 'A 的提案' },
    { id: 'b', principal: 'contact:wxid_b', text: 'B 的提案' },
  ]
  assert.deepEqual(ui.filterEvolutionForPrincipal(items, 'contact:wxid_a').map((item) => item.id), ['a'])
  assert.deepEqual(ui.filterEvolutionForPrincipal(items, 'contact:wxid_b').map((item) => item.id), ['b'])
  assert.equal(ui.filterEvolutionForPrincipal(items, '').length, 2)
})

test('体验增强：统一观测卡片仍可渲染', () => {
  const metrics = renderToStaticMarkup(React.createElement(ui.RuntimeMetricsCard, {
    doctor: { memories: 3, candidates: 1, inject: { recentCount: 8, maxChars: 2000, indexEnabled: true } },
  }))
  assert.match(metrics, /运行指标/)
  assert.match(metrics, /检索/)
  assert.match(metrics, /注入/)
  assert.match(metrics, /存储/)
})

test('关系温度：熟悉度曲线 + 情绪采样', () => {
  const now = Date.now()
  const series = ui.familiaritySeries({
    messages: 100,
    last30d: 40,
    windowDays: 30,
    lastMessageAt: now,
    daily: { [new Date(now).toISOString().slice(0, 10)]: 4 },
  }, now, 30)
  assert.equal(series.length, 30)
  assert.ok(series.every((point) => point.value >= 0 && point.value <= 1))
  assert.ok(series[series.length - 1].value > series[0].value)

  const mood = ui.moodSeries([
    { t: now - 2 * 86400000, v: -0.4, a: 0.2 },
    { t: now - 86400000, v: 0.5, a: 0.3 },
    { t: now - 90 * 86400000, v: 0.9, a: 0.9 },
  ], now, 30)
  assert.deepEqual(mood.map((point) => point.v), [-0.4, 0.5])

  const html = renderToStaticMarkup(React.createElement(ui.RelationTemperatureCard, {
    stats: { messages: 100, last30d: 40, windowDays: 30, lastMessageAt: now },
    relationship: { familiarity: 0.6, manualOverride: false },
    moodSamples: mood,
    days: 30,
  }))
  assert.match(html, /关系温度/)
  assert.match(html, /熟悉度/)
  assert.match(html, /情绪价/)
  assert.match(html, /% 熟悉度|%<\/span>/)
  assert.match(html, /<svg/)
})

test('星图页：时间推演滑杆与四档留存', () => {
  const now = Date.now()
  const graph = {
    nodes: [{ id: 'owner', type: 'owner', label: '主人', count: 3, personaId: '' }],
    edges: [],
    sharedCount: 0,
  }
  const l1 = {
    sessionId: 'owner',
    center: { id: 'owner', label: '主人' },
    total: 3,
    truncated: false,
    nodes: [
      { id: 'm1', summary: '语义记忆', kind: 'semantic', kindLabel: '语义', layer: 'core', pinned: true, useCount: 3, updatedAt: now, halfLife: 180, tags: ['a'] },
      { id: 'm2', summary: '交接记忆', kind: 'procedural', kindLabel: '程序', layer: 'active', pinned: false, useCount: 0, updatedAt: now, halfLife: 14, tags: ['a'] },
      { id: 'm3', summary: '压缩快照', kind: 'episodic', kindLabel: '情景', layer: 'archive', invalidAt: now, useCount: 0, updatedAt: now, halfLife: 0 },
    ],
    edges: [{ source: 'm1', target: 'm2', kind: 'tag' }],
  }
  const html = renderToStaticMarkup(React.createElement(ui.GraphTab, {
    graph, l1, l1Detail: null,
    onOpenL1() {}, onSelectMemory() {}, onCloseDetail() {}, onCloseL1() {},
  }))
  assert.match(html, /时间推演/)
  assert.match(html, /type="range"/)
  assert.match(html, /记忆星图/)
  assert.match(html, /查看记忆详情/)
  assert.match(html, /分组 · 记忆类型/)
  assert.match(html, /沉底 \/ 失效/)
  assert.match(html, /留存/)
  assert.match(html, /清晰 2/)
  assert.match(html, /模糊 0/)
  assert.match(html, /影子 0/)
  assert.match(html, /沉底 1/)
  assert.match(html, /今天/)
  // 白圈会在这套界面里发亮，星点描边应跟随自身颜色。
  assert.ok(!html.includes('stroke="#fff"'))
})

test('星图页：全量节点不提示 200 上限，旧宿主截断时显示已显示/总数', () => {
  const now = Date.now()
  const nodes = [
    { id: 'm1', summary: '语义记忆', kind: 'semantic', kindLabel: '语义', layer: 'core', pinned: true, useCount: 3, updatedAt: now, halfLife: 180, tags: ['a'] },
    { id: 'm2', summary: '交接记忆', kind: 'procedural', kindLabel: '程序', layer: 'active', pinned: false, useCount: 0, updatedAt: now, halfLife: 14, tags: ['a'] },
    { id: 'm3', summary: '压缩快照', kind: 'episodic', kindLabel: '情景', layer: 'archive', invalidAt: now, useCount: 0, updatedAt: now, halfLife: 0 },
  ]
  const render = (l1) => renderToStaticMarkup(React.createElement(ui.GraphTab, {
    graph: { nodes: [], edges: [], sharedCount: 0 },
    l1, l1Detail: null,
    onOpenL1() {}, onSelectMemory() {}, onCloseDetail() {}, onCloseL1() {},
  }))
  const full = render({
    sessionId: 'owner', center: { id: 'owner', label: '主人' }, total: 3, truncated: false, nodes, edges: [],
  })
  assert.ok(!full.includes('仅显示前 200'))
  assert.ok(!full.includes('仅显示 3/3'))
  // 新页面 + 旧宿主（还没重启）的过渡态：明确显示只拿到一部分。
  const legacy = render({
    sessionId: 'owner', center: { id: 'owner', label: '主人' }, total: 354, truncated: true, nodes, edges: [],
  })
  assert.match(legacy, /仅显示 3\/354/)
})

test('联系人星图：游戏化舞台、图例与主人入口', () => {
  const html = renderToStaticMarkup(React.createElement(ui.GraphTab, {
    graph: {
      nodes: [
        { id: 'owner', type: 'owner', label: '主人', count: 12, personaId: '' },
        { id: 'wechat-a', type: 'contact', label: '张三', count: 3, personaId: '', kind: 'contact', enabled: true },
        { id: 'wechat-room', type: 'contact', label: '项目群', count: 2, personaId: '', kind: 'room', enabled: true },
      ],
      edges: [{ source: 'owner', target: 'wechat-a', kind: 'shared', weight: 2 }],
      sharedCount: 2,
    },
    l1: null,
    l1Detail: null,
    onOpenL1() {}, onSelectMemory() {}, onCloseDetail() {}, onCloseL1() {},
  }))
  assert.match(html, /联系人星图/)
  assert.match(html, /查看主人记忆/)
  assert.match(html, /共享给联系人的记忆/)
  assert.match(html, /项目群/)
})

test('星图留存：半衰期与四档阈值', () => {
  const now = Date.now()
  assert.ok(ui.retentionOf({ halfLife: 180, updatedAt: now }, 0) > 0.99)
  assert.ok(Math.abs(ui.retentionOf({ halfLife: 180, updatedAt: now }, 180) - Math.exp(-1)) < 0.001)
  assert.equal(ui.retentionOf({ halfLife: 0, updatedAt: now }, 0), 0)
  // 旧宿主没有 halfLife 时按 kind 回退，不能让整张图直接归零。
  assert.ok(ui.retentionOf({ kind: 'semantic', updatedAt: now }, 0) > 0.99)
  assert.equal(ui.retentionOf({ halfLife: 180, updatedAt: now - 360 * 864e5 }, 0) < 0.2, true)
  assert.equal(ui.retentionStateOf(0.7), 'vivid')
  assert.equal(ui.retentionStateOf(0.3), 'faded')
  assert.equal(ui.retentionStateOf(0.1), 'trace')
  assert.equal(ui.retentionStateOf(0.01), 'gone')
})

test('日记页签：初始渲染有生成/做梦入口', () => {
  const html = renderToStaticMarkup(React.createElement(ui.DiaryTab))
  assert.match(html, /微信日记/)
  assert.match(html, /生成今天/)
  assert.match(html, /做梦/)
})

test('设置页：微信/主动/人格/情绪卡片已移除', () => {
  const settings = defaultSettings()
  const html = renderToStaticMarkup(React.createElement(ui.SettingsTab, {
    settings,
    doctor: {
      adapter: 'json', path: 'memories.json', memories: 0, pinned: 0, candidates: 0,
      sessionScoped: 0, orphaned: [], orphanCheck: 'ok',
    },
    patch() {},
    proactiveState: {
      available: true,
      proactive: {
        master: false,
        principals: [{ principal: 'owner', label: '主人助手', mode: 'observe', channel: 'inbox', enabled: true, candidates: 0 }],
      },
    },
    proactiveItems: [{
      id: 'pc_demo',
      principal: 'owner',
      text: '周五前交方案',
      reason: '待办：明天',
      status: 'candidate',
      score: 1.2,
      source: { kind: 'jiri', quote: '周五前交方案' },
    }],
    onProactiveGenerate() {},
    onProactiveAction() {},
    onProactiveOwner() {},
    moodState: {
      principal: 'owner',
      current: { v: 0.2, a: 0.3, label: '还不错', atBaseline: false, updatedAt: Date.now() },
    },
    onMoodSet() {},
    onMoodReset() {},
    onExport() {}, onImport() {}, onMerge() {}, onFixOrphan() {}, onFixOrphans() {},
    onHealth() {}, onToggleHealth() {}, onDefaultScope() {},
    audit: [], health: null, healthLoading: false, healthExpanded: false, exportPath: '', importInfo: null,
  }))
  assert.doesNotMatch(html, /主动会话/)
  assert.doesNotMatch(html, /站内信箱/)
  assert.doesNotMatch(html, /微信子助手/)
  assert.doesNotMatch(html, /人格演化/)
  assert.doesNotMatch(html, /模型评价/)
  assert.doesNotMatch(html, /人格注入字符上限/)
  assert.match(html, /备份\/JSON 导出加密/)
  assert.match(html, /加密状态：明文备份/)
})

test('备份加密状态文案：环境变量 / 本机 key / 明文', () => {
  assert.equal(ui.backupEncryptionLabel(false, 'none'), '明文备份')
  assert.match(ui.backupEncryptionLabel(true, 'env'), /环境变量口令/)
  assert.match(ui.backupEncryptionLabel(true, 'file'), /backup-key/)
  assert.match(ui.backupEncryptionLabel(true, 'none'), /backup-key/)
})

test('主动页：总览 / 主体状态 / 候选 / 最近结果可渲染', () => {
  const html = renderToStaticMarkup(React.createElement(ui.ProactiveTab, {
    state: {
      available: true,
      proactive: {
        master: true,
        wechat: { enabled: false },
        owner: { mode: 'observe' },
        principals: [{
          principal: 'owner', kind: 'owner', label: '主人助手', mode: 'observe',
          candidates: 1, approved: 0, blockedLabel: '只建议', familiarity: null,
        }],
        recent: [{ at: Date.now(), principal: 'owner', candidateId: 'pc_1', status: 'sent', blockedBy: '' }],
      },
    },
    items: [{
      id: 'pc_1', principal: 'owner', text: '周末去露营吗', reason: '最近记住的事',
      status: 'candidate', mode: 'observe', score: 1, source: { quote: '露营' },
    }],
    onGenerate() {}, onEdit() {}, onAction() {}, onReload() {}, onOpenSettings() {},
  }))
  assert.match(html, /主动会话/)
  assert.match(html, /主人助手/)
  assert.match(html, /只建议/)
  assert.match(html, /周末去露营吗/)
  assert.match(html, /立即发送/)
  assert.match(html, /已发送/)
})


