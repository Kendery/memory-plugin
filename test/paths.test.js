import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

import { namespaceFilePath, namespaceSegments, safeSegment, sessionIdForWxid } from '../src/store/paths.js'

test('sessionIdForWxid：与 bridge 同构，稳定且可空', () => {
  const expected = `wechat-${createHash('sha1').update('wxid_a', 'utf8').digest('hex').slice(0, 16)}`
  assert.equal(sessionIdForWxid('wxid_a'), expected)
  assert.equal(sessionIdForWxid('  wxid_a  '), expected)
  assert.equal(sessionIdForWxid(''), '')
})

test('safeSegment：正常名保留，超长名哈希化', () => {
  assert.equal(safeSegment('wechat-abc123'), 'wechat-abc123')
  assert.equal(safeSegment('wxid_a'), 'wxid_a')
  const long = 'x'.repeat(200)
  const hashed = safeSegment(long)
  assert.match(hashed, /^h-[0-9a-f]{32}$/)
  assert.equal(safeSegment(long), hashed, '同一长名必须稳定映射')
})

test('safeSegment：拒绝路径注入与 Windows 保留名', () => {
  for (const bad of ['', ' ', '.', '..', '../x', 'a/b', 'a\\b', 'C:', 'C:\\x', '\\\\server\\share', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'CON', 'nul', 'COM1', 'lpt9.txt']) {
    assert.throws(() => safeSegment(bad), (error) => error.code === 'unsafe-path', `应拒绝：${JSON.stringify(bad)}`)
  }
  assert.throws(() => safeSegment('a\u0000b'), (error) => error.code === 'unsafe-path')
})

test('namespaceSegments / namespaceFilePath：四类主体落到正确目录', () => {
  assert.deepEqual(namespaceSegments('owner'), ['owner'])
  assert.deepEqual(namespaceSegments('shared'), ['shared'])
  const contact = namespaceSegments('contact:wxid_a')
  assert.equal(contact[0], 'contacts')
  assert.equal(contact[1], sessionIdForWxid('wxid_a'))
  const room = namespaceSegments('room:room@chatroom')
  assert.equal(room[0], 'rooms')
  assert.equal(room[1], sessionIdForWxid('room@chatroom'))

  const root = 'S:\\data\\dsh-memory'
  assert.equal(namespaceFilePath(root, 'owner'), join(root, 'owner', 'memories.json'))
  assert.equal(namespaceFilePath(root, 'shared'), join(root, 'shared', 'core.json'))
  assert.equal(namespaceFilePath(root, 'contact:wxid_a'), join(root, 'contacts', sessionIdForWxid('wxid_a'), 'memories.json'))
  assert.equal(namespaceFilePath(root, 'room:room@chatroom'), join(root, 'rooms', sessionIdForWxid('room@chatroom'), 'memories.json'))
})

test('namespaceSegments：非法 namespace 直接拒绝', () => {
  for (const bad of ['', 'other', 'contact:', 'room:bad/name', 'contact:../x']) {
    assert.throws(() => namespaceSegments(bad), (error) => error.code === 'unsafe-path', `应拒绝：${bad}`)
  }
})
