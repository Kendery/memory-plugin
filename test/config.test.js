import test from 'node:test'
import assert from 'node:assert/strict'

import { DEFAULTS, expandHome, resolveConfig } from '../src/config.js'

test('不传 path 时用 DSH_HOME 下的默认位置', () => {
  const old = process.env.DSH_HOME
  process.env.DSH_HOME = '<DSH_HOME>'
  try {
    const options = resolveConfig({})
    assert.match(options.path, /storages[\\/]dsh-memory[\\/]memories\.json$/)
    assert.equal(options.promptMaxChars, DEFAULTS.promptMaxChars)
    assert.equal(options.adapter, 'auto')
  } finally {
    if (old === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = old
  }
})

test('显式 path 覆盖默认，且支持 ~ 展开', () => {
  const explicit = resolveConfig({ path: '<DSH_DATA>\\memory\\memories.json' })
  assert.equal(explicit.path, '<DSH_DATA>\\memory\\memories.json')

  const home = expandHome('~/memory/memories.json')
  assert.ok(!home.startsWith('~'))
  assert.match(home, /memory[\\/]memories\.json$/)
})

test('非法数值回落默认并留下警告', () => {
  const options = resolveConfig({
    path: 'x.json',
    promptMaxChars: 10,
    promptRecentCount: -1,
    searchLimitDefault: 'abc',
    lineMaxChars: 160,
  })
  assert.equal(options.promptMaxChars, DEFAULTS.promptMaxChars)
  assert.equal(options.promptRecentCount, DEFAULTS.promptRecentCount)
  assert.equal(options.searchLimitDefault, DEFAULTS.searchLimitDefault)
  assert.equal(options.lineMaxChars, 160)
  assert.equal(options.warnings.length, 3)
})

test('promptRecentCount 允许 0（只注入置顶）', () => {
  const options = resolveConfig({ path: 'x.json', promptRecentCount: 0 })
  assert.equal(options.promptRecentCount, 0)
  assert.equal(options.warnings.length, 0)
})

test('storageLayout：默认 single；physical 合法；非法回落并警告', () => {
  assert.equal(resolveConfig({ path: 'x.json' }).storageLayout, 'single')
  assert.equal(resolveConfig({ path: 'x.json' }).storageLayoutExplicit, false)
  assert.equal(resolveConfig({ path: 'x.json', storageLayout: 'physical' }).storageLayout, 'physical')
  assert.equal(resolveConfig({ path: 'x.json', storageLayout: 'physical' }).storageLayoutExplicit, true)
  const bad = resolveConfig({ path: 'x.json', storageLayout: 'nope' })
  assert.equal(bad.storageLayout, 'single')
  assert.equal(bad.storageLayoutExplicit, false)
  assert.ok(bad.warnings.some((line) => line.includes('storageLayout')))
})

test('adapter 可显式指定，缺省 auto', () => {
  assert.equal(resolveConfig({ path: 'x.json' }).adapter, 'auto')
  assert.equal(resolveConfig({ path: 'x.json', adapter: 'sqlite' }).adapter, 'sqlite')
})

test('索引与候选的默认值', () => {
  const options = resolveConfig({ path: 'x.json' })
  assert.equal(options.indexEnabled, true)
  assert.equal(options.indexMaxChars, DEFAULTS.indexMaxChars)
  assert.equal(options.candidateTtlDays, DEFAULTS.candidateTtlDays)
  assert.equal(resolveConfig({ path: 'x.json', indexEnabled: false }).indexEnabled, false)
  assert.equal(resolveConfig({ path: 'x.json', indexMaxChars: 0 }).warnings.length, 1)
})

test('modules / wechat 配置：Lite 版默认关闭微信，路径与 autoStart 仍可覆盖', () => {
  const options = resolveConfig({ path: 'x.json' })
  assert.deepEqual(options.modules, { jiri: true, wechat: false })
  assert.equal(options.wechat.autoStart, true)
  assert.match(options.wechat.bridgeDir, /wechat-bridge$/)
  assert.equal(options.jiri.file, '')

  const sdk = resolveConfig({
    path: 'x.json',
    modules: { jiri: false, wechat: false },
    wechat: { bridgeDir: 'D:\\bridge', pythonPath: 'D:\\python.exe', autoStart: false },
    jiri: { file: 'D:\\jiri\\items.json' },
  })
  assert.deepEqual(sdk.modules, { jiri: false, wechat: false })
  assert.equal(sdk.wechat.bridgeDir, 'D:\\bridge')
  assert.equal(sdk.wechat.pythonPath, 'D:\\python.exe')
  assert.equal(sdk.wechat.autoStart, false)
  assert.equal(sdk.jiri.file, 'D:\\jiri\\items.json')
})
