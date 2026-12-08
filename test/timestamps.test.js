import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeEntry } from '../src/store/entry.js'

const NOW = 1_760_000_000_000

function normalize(raw) {
  return normalizeEntry(raw, { now: () => NOW })
}

test('O11：未来 createdAt/updatedAt/lastUsedAt 夹到当前时间', () => {
  const item = normalize({
    text: '未来时间戳',
    createdAt: NOW + 3_600_000,
    updatedAt: NOW + 7_200_000,
    lastUsedAt: NOW + 86_400_000,
    usedAt: NOW + 60_000,
  })
  assert.equal(item.createdAt, NOW)
  assert.equal(item.updatedAt, NOW)
  assert.equal(item.lastUsedAt, NOW)
  assert.equal(item.usedAt, NOW)
})

test('O11：正常过去时间保留，坏值回落', () => {
  const item = normalize({
    text: '正常时间戳',
    createdAt: NOW - 60_000,
    updatedAt: NOW - 30_000,
    lastUsedAt: NOW - 90_000,
  })
  assert.equal(item.createdAt, NOW - 60_000)
  assert.equal(item.updatedAt, NOW - 30_000)
  assert.equal(item.lastUsedAt, NOW - 90_000)

  const fallback = normalize({ text: '坏值', createdAt: 'x', updatedAt: null })
  assert.equal(fallback.createdAt, NOW)
  assert.equal(fallback.updatedAt, NOW)
})
