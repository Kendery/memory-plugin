import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const require = createRequire(import.meta.url)
globalThis.__DSH_MEMORY_CLIENT_TEST__ = true
globalThis.window = {
  __ModuleLoader__: {
    load({ id, factory }) { globalThis.__timelineClient = { id, mod: factory(require) } },
  },
  addEventListener() {},
  removeEventListener() {},
  innerWidth: 1200,
  localStorage: { getItem: () => null, setItem() {} },
  confirm: () => true,
}
await import('../src/client.js')
const mod = (globalThis.__timelineClient && globalThis.__timelineClient.mod) || globalThis.__DSH_MEMORY_CLIENT__
const ui = mod.__test

test('时间页：年轮/漏召回/回收站三块，每日记忆已拆到独立页签', () => {
  const html = renderToStaticMarkup(React.createElement(ui.TimelineTab))
  assert.match(html, /年轮与日志开关/)
  assert.match(html, /记忆年轮/)
  assert.match(html, /那年的今天/)
  assert.match(html, /漏召回/)
  assert.match(html, /回收站/)
  assert.ok(!html.includes('生成昨天'), '时间页不应再有每日记忆生成按钮')
})

test('左侧导航有「时间」入口，每日记忆另有页签', () => {
  const html = renderToStaticMarkup(React.createElement(ui.MemoryPage))
  assert.match(html, /时间/)
  assert.match(html, /年轮、漏召回与回收站/)
  assert.match(html, /每日记忆/)
})
