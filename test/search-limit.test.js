import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSearchLimit } from '../src/wechat/search-limit.js'

async function setup(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-search-limit-'))
  let now = 1_790_000_000_000
  const file = join(dir, 'wechat-search.json')
  const limiter = createSearchLimit(file, { now: () => now, ...options })
  return { dir, file, limiter, tick: (ms) => { now += ms }, get now() { return now } }
}

test('滑动窗口：60 秒内第 3 次被拒', async () => {
  const s = await setup()
  assert.equal(s.limiter.allow('contact:wxid_a').ok, true)
  assert.equal(s.limiter.allow('contact:wxid_a').ok, true)
  const third = s.limiter.allow('contact:wxid_a')
  assert.equal(third.ok, false)
  assert.equal(third.reason, 'window')
  s.tick(61_000)
  assert.equal(s.limiter.allow('contact:wxid_a').ok, true)
})

test('每日上限落盘：新实例仍计数', async () => {
  const s = await setup({ perDay: 2, perWindow: 10 })
  assert.equal(s.limiter.allow('contact:wxid_b').ok, true)
  assert.equal(s.limiter.allow('contact:wxid_b').ok, true)
  const limited = s.limiter.allow('contact:wxid_b')
  assert.equal(limited.ok, false)
  assert.equal(limited.reason, 'daily')

  const again = createSearchLimit(s.file, { now: () => s.now, perDay: 2, perWindow: 10 })
  const third = again.allow('contact:wxid_b')
  assert.equal(third.ok, false)
  assert.equal(third.reason, 'daily')
  assert.equal(again.status('contact:wxid_b').dayCount, 2)
})

test('不同主体互不影响；owner/未知主体被拒', async () => {
  const s = await setup()
  assert.equal(s.limiter.allow('contact:wxid_a').ok, true)
  assert.equal(s.limiter.allow('contact:wxid_a').ok, true)
  assert.equal(s.limiter.allow('contact:wxid_a').ok, false)
  assert.equal(s.limiter.allow('contact:wxid_c').ok, true)
  assert.equal(s.limiter.allow('owner').ok, false)
  assert.equal(s.limiter.allow('').ok, false)
})

test('status 返回剩余额度', async () => {
  const s = await setup()
  s.limiter.allow('contact:wxid_d')
  const status = s.limiter.status('contact:wxid_d')
  assert.equal(status.windowCount, 1)
  assert.equal(status.dayCount, 1)
  assert.equal(status.remainingWindow, 1)
  assert.equal(status.remainingDay, 19)
})

test('新一轮用户消息 resetWindow：窗口清零、当日计数保留', async () => {
  const s = await setup({ perWindow: 2, perDay: 5 })
  assert.equal(s.limiter.allow('contact:wxid_e').ok, true)
  assert.equal(s.limiter.allow('contact:wxid_e').ok, true)
  assert.equal(s.limiter.allow('contact:wxid_e').ok, false)
  s.limiter.resetWindow('contact:wxid_e')
  const after = s.limiter.status('contact:wxid_e')
  assert.equal(after.windowCount, 0)
  assert.equal(after.dayCount, 2)
  assert.equal(s.limiter.allow('contact:wxid_e').ok, true)
  assert.equal(s.limiter.status('contact:wxid_e').dayCount, 3)
})
