import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { continuityPath, readContinuity, renderContinuity } from '../src/continuity.js'
import { sessionIdForWxid } from '../src/store/paths.js'

function tempRoot() {
  return mkdtempSync(join(tmpdir(), 'dsh-memory-continuity-'))
}

function writePack(root, sid, payload) {
  const dir = join(root, 'contacts', sid)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'continuity.json')
  writeFileSync(file, JSON.stringify(payload), 'utf8')
  return file
}

const basePayload = (over = {}) => ({
  version: 1,
  principal: 'contact:wxid_a',
  fromSegment: 'wechat-a',
  toSegment: 'wechat-a-s2',
  generatedAt: Date.now(),
  source: 'model',
  pack: { text: '【当前话题】简历\n【未完成】明天给意见' },
  ...over,
})

test('接续包路径：contact/room 映射到记忆主体目录，owner 不生成', () => {
  const root = tempRoot()
  const sid = sessionIdForWxid('wxid_a')
  assert.equal(continuityPath(root, 'contact:wxid_a'), join(root, 'contacts', sid, 'continuity.json'))
  assert.equal(continuityPath(root, 'room:123@chatroom'), join(root, 'rooms', sessionIdForWxid('123@chatroom'), 'continuity.json'))
  assert.equal(continuityPath(root, 'owner'), '')
  assert.equal(continuityPath(root, 'shared'), '')
  assert.equal(continuityPath(root, '../bad'), '')
})

test('接续包读取：只认当前段、主体一致、未过期', () => {
  const root = tempRoot()
  const sid = sessionIdForWxid('wxid_a')
  const file = writePack(root, sid, basePayload())
  const now = Date.now()
  const record = readContinuity({ root, principal: 'contact:wxid_a', sessionId: 'wechat-a-s2', now })
  assert.ok(record)
  assert.equal(record.path, file)
  assert.match(record.text, /简历/)

  assert.equal(readContinuity({ root, principal: 'contact:wxid_a', sessionId: 'wechat-a-s3', now }), null)
  assert.equal(readContinuity({ root, principal: 'contact:wxid_b', sessionId: 'wechat-a-s2', now }), null)

  writePack(root, sid, basePayload({
    generatedAt: Date.now() - 13 * 3_600_000, pack: { text: '过期包' },
  }))
  assert.equal(readContinuity({ root, principal: 'contact:wxid_a', sessionId: 'wechat-a-s2' }), null)
  assert.ok(readContinuity({ root, principal: 'contact:wxid_a', sessionId: 'wechat-a-s2', maxAgeHours: 24 }))

  writePack(root, sid, basePayload({ version: 2, pack: { text: '版本不对的包' } }))
  assert.equal(readContinuity({ root, principal: 'contact:wxid_a', sessionId: 'wechat-a-s2' }), null)
  writePack(root, sid, basePayload({ pack: { text: '   ' } }))
  assert.equal(readContinuity({ root, principal: 'contact:wxid_a', sessionId: 'wechat-a-s2' }), null)
})

test('接续包读取：文件被重写后按 mtime 重新加载', () => {
  const root = tempRoot()
  const sid = sessionIdForWxid('wxid_a')
  writePack(root, sid, basePayload({ pack: { text: '旧包' } }))
  const first = readContinuity({ root, principal: 'contact:wxid_a', sessionId: 'wechat-a-s2' })
  assert.match(first.text, /旧包/)
  writePack(root, sid, basePayload({ pack: { text: '新包内容更长一些' } }))
  const second = readContinuity({ root, principal: 'contact:wxid_a', sessionId: 'wechat-a-s2' })
  assert.match(second.text, /新包内容更长一些/)
})

test('接续包渲染：独立成块，明确不是用户消息且不许问候', () => {
  const text = renderContinuity({ text: '【当前话题】X' })
  assert.match(text, /接续资料/)
  assert.match(text, /不是用户消息/)
  assert.match(text, /不要问候/)
  assert.match(text, /【当前话题】X/)
  assert.equal(renderContinuity(null), '')
})
