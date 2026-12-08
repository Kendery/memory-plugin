import test from 'node:test'
import assert from 'node:assert/strict'

import { formatLocalDate, formatLocalDateTime } from '../src/time.js'

const pad = (value) => String(value).padStart(2, '0')

test('时间按本地时区格式化，不再直接输出 UTC', () => {
  const ts = Date.UTC(2026, 0, 2, 3, 4)
  const date = new Date(ts)
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  assert.equal(formatLocalDate(ts), day)
  assert.equal(formatLocalDateTime(ts), `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`)

  // 非 UTC 时区下，结果必须和 toISOString 的 UTC 展示不同（这正是之前的 bug）。
  if (date.getTimezoneOffset() !== 0) {
    const utc = new Date(ts).toISOString().slice(0, 16).replace('T', ' ')
    assert.notEqual(formatLocalDateTime(ts), utc)
  }
})

test('空值与非法值显示占位符', () => {
  assert.equal(formatLocalDate(null), '—')
  assert.equal(formatLocalDate(0), '—')
  assert.equal(formatLocalDateTime('not-a-time'), '—')
})
