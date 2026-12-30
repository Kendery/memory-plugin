import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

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

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('首屏渐进加载：list/candidates 先发并各自落地，其余接口后台补齐且失败隔离', async () => {
  const events = []
  const listD = deferred()
  const candidatesD = deferred()
  const settingsD = deferred()
  const moodD = deferred()
  const handle = ui.startProgressiveLoad([
    {
      name: 'list',
      run() { events.push('run:list'); return listD.promise },
      apply(value) { events.push('apply:list:' + value) },
    },
    {
      name: 'candidates',
      run() { events.push('run:candidates'); return candidatesD.promise },
      apply() { events.push('apply:candidates') },
    },
  ], [
    {
      name: 'settings',
      run() { events.push('run:settings'); return settingsD.promise },
      apply() { events.push('apply:settings') },
    },
    {
      name: 'mood',
      run() { events.push('run:mood'); return moodD.promise },
      apply() { events.push('apply:mood') },
    },
  ])

  assert.deepEqual(events, ['run:list', 'run:candidates'], '首屏先只请求 list + candidates')
  assert.ok(!events.includes('run:settings'), 'primary 未落定前不应发 secondary')

  listD.resolve('rows')
  await flush()
  assert.ok(events.includes('apply:list:rows'), 'list 返回后应立即落地，不等 candidates')
  assert.ok(!events.includes('run:settings'), 'candidates 还没落定，secondary 仍不应发')

  candidatesD.reject(new Error('candidates down'))
  await flush()
  const primary = await handle.primaryDone
  assert.equal(primary.ok, false)
  assert.deepEqual(primary.failed.map((item) => item.name), ['candidates'])
  assert.deepEqual(events.slice(-2), ['run:settings', 'run:mood'], 'primary 落定后其余接口全部异步补齐')

  settingsD.resolve({ ok: true })
  moodD.reject(new Error('mood down'))
  const settled = await handle.finished
  assert.equal(settled.primary.ok, false)
  assert.equal(settled.secondary.ok, false)
  assert.deepEqual(settled.secondary.failed.map((item) => item.name), ['mood'])
  assert.ok(events.includes('apply:settings'), '单个可选接口失败不影响其它接口落地')
  assert.ok(!events.includes('apply:mood'))
})

test('首屏渐进加载：全部成功时两组都返回 ok', async () => {
  const settled = await ui.startProgressiveLoad([
    { name: 'list', run: () => Promise.resolve({ items: [] }), apply() {} },
    { name: 'candidates', run: () => Promise.resolve({ items: [] }), apply() {} },
  ], [
    { name: 'settings', run: () => Promise.resolve({ settings: {} }), apply() {} },
  ]).finished
  assert.equal(settled.primary.ok, true)
  assert.equal(settled.secondary.ok, true)
  assert.deepEqual(settled.secondary.failed, [])
})

test('首屏主数据落定后即结束加载态，不等慢的可选接口', async () => {
  const slow = deferred()
  const handle = ui.startProgressiveLoad([
    { name: 'list', run: () => Promise.resolve({ items: [] }), apply() {} },
    { name: 'candidates', run: () => Promise.resolve({ items: [] }), apply() {} },
  ], [
    { name: 'sessions', run: () => slow.promise, apply() {} },
  ])
  const primary = await handle.primaryDone
  assert.equal(primary.ok, true)
  let finished = false
  handle.finished.then(() => { finished = true })
  await flush()
  assert.equal(finished, false, '慢的可选接口未返回时，finished 仍未完成')
  slow.resolve({ items: [] })
  const settled = await handle.finished
  assert.equal(settled.secondary.ok, true)
  await flush()
  assert.equal(finished, true)
})

test('首轮失败退避重试：300/800/1500ms，成功即停', async () => {
  const delays = []
  const queue = []
  let calls = 0
  const timers = {
    setTimeout(fn, ms) {
      delays.push(ms)
      queue.push(fn)
      return delays.length
    },
    clearTimeout() {},
  }
  const stop = ui.scheduleInitialLoad(function () {
    calls += 1
    return Promise.resolve(calls >= 4)
  }, ui.INITIAL_LOAD_RETRY_DELAYS, timers)

  await flush()
  assert.equal(calls, 1)
  assert.deepEqual(delays, [300])
  queue.shift()()
  await flush()
  assert.equal(calls, 2)
  assert.deepEqual(delays, [300, 800])
  queue.shift()()
  await flush()
  assert.equal(calls, 3)
  assert.deepEqual(delays, [300, 800, 1500])
  queue.shift()()
  await flush()
  assert.equal(calls, 4)
  assert.deepEqual(delays, [300, 800, 1500], '成功后不再安排重试')
  assert.equal(queue.length, 0)
  stop()
})

test('首轮失败退避重试：最多 3 次后停止，交给自动刷新兜底', async () => {
  const delays = []
  const queue = []
  let calls = 0
  const timers = {
    setTimeout(fn, ms) {
      delays.push(ms)
      queue.push(fn)
      return delays.length
    },
    clearTimeout() {},
  }
  const stop = ui.scheduleInitialLoad(function () {
    calls += 1
    return Promise.resolve(false)
  }, ui.INITIAL_LOAD_RETRY_DELAYS, timers)

  await flush()
  assert.equal(calls, 1)
  for (let index = 0; index < 3; index += 1) {
    queue.shift()()
    await flush()
  }
  assert.equal(calls, 4)
  assert.deepEqual(delays, [300, 800, 1500])
  assert.equal(queue.length, 0)
  stop()
})

test('首轮失败退避重试：卸载时取消未触发的定时器', async () => {
  const cancelled = []
  const timers = {
    setTimeout(fn, ms) {
      assert.equal(ms, 300)
      return 7
    },
    clearTimeout(id) { cancelled.push(id) },
  }
  const stop = ui.scheduleInitialLoad(() => Promise.resolve(false), ui.INITIAL_LOAD_RETRY_DELAYS, timers)
  await flush()
  stop()
  assert.deepEqual(cancelled, [7])
})

test('记忆插件首屏：数据未返回前显示占位符，不显示 0/0', () => {
  const html = renderToStaticMarkup(React.createElement(ui.MemoryPage))
  assert.match(html, /记忆\s*(?:<!-- -->\s*)?<b[^>]*>—<\/b>/)
  assert.match(html, /待审\s*(?:<!-- -->\s*)?<b[^>]*>—<\/b>/)
  assert.ok(!/记忆\s*(?:<!-- -->\s*)?<b[^>]*>0<\/b>/.test(html), '首屏不应显示「记忆 0」')
  assert.ok(!/待审\s*(?:<!-- -->\s*)?<b[^>]*>0<\/b>/.test(html), '首屏不应显示「待审 0」')
  assert.match(html, /加载中…/)
  assert.match(html, /读取中…/)
})

test('总览首屏：计数与列表未返回时显示加载占位，不出现 0 计数', () => {
  const html = renderToStaticMarkup(React.createElement(ui.OverviewTab, {
    loading: { list: true, candidates: true, contacts: true, jiri: true, daily: true, doctor: true, system: true },
    items: [],
    candidates: [],
    contacts: [],
    proactiveItems: [],
    jiriUpcoming: [],
    dailyCount: 0,
    doctor: { orphaned: [] },
    systemInfo: null,
    wechatState: null,
    onNavigate() {}, onNewMemory() {}, onHealth() {}, onRefresh() {},
  }))
  assert.match(html, /读取中…/)
  assert.match(html, /加载中…/)
  assert.match(html, />—</)
  assert.ok(!html.includes('>0<'), '总览首屏不应出现 0 计数')
  assert.ok(!html.includes('还没有记忆'))
})

test('记忆库与待审页首屏：加载中不再误报「还没有 / 没有待审」', () => {
  const noop = () => {}
  const memories = renderToStaticMarkup(React.createElement(ui.MemoriesTab, {
    items: [], total: 0, loaded: 0, hasMore: false, loadingMore: false, loading: true,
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
  assert.match(memories, /加载中…/)
  assert.ok(!memories.includes('还没有记忆'))
  assert.ok(!memories.includes('显示 0 条'))

  const candidates = renderToStaticMarkup(React.createElement(ui.CandidatesTab, {
    items: [], loading: true, onDecide: noop, onBulk: noop, onDistill: noop,
  }))
  assert.match(candidates, /加载中…/)
  assert.ok(!candidates.includes('没有待审候选'))
})

test('首屏不再靠固定 2500ms 补载一次', () => {
  const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
  assert.ok(!source.includes("setTimeout(function () { load() }, 2500)"))
  assert.match(source, /scheduleInitialLoad\(load, INITIAL_LOAD_RETRY_DELAYS\)/)
  assert.match(source, /primaryReadyRef\.current/)
})
