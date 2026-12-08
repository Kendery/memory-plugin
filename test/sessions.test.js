import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSessionStore, sessionIdOf } from '../src/sessions.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-session-'))
  const file = join(dir, 'sessions.json')
  return { dir, file, store: createSessionStore(file) }
}

test('绑定、读取、移除', async () => {
  const { store } = await setup()
  assert.equal(store.get('s1'), null)
  const bound = store.set('s1', 'persona', 'p_1')
  assert.equal(bound.mode, 'persona')
  assert.equal(store.get('s1').personaId, 'p_1')

  assert.equal(store.set('s1', 'normal').mode, 'normal')
  assert.equal(store.remove('s1'), true)
  assert.equal(store.remove('s1'), false)
  assert.equal(store.get('s1'), null)
})

test('非法 mode 报错；缺 sessionId 报错', async () => {
  const { store } = await setup()
  assert.throws(() => store.set('s1', 'weird'), /mode/)
  assert.throws(() => store.set('', 'persona'), /sessionId/)
})

test('落盘可恢复', async () => {
  const { file, store } = await setup()
  store.set('s2', 'normal')
  const reopened = createSessionStore(file)
  assert.equal(reopened.get('s2').mode, 'normal')
})

test('sessionIdOf 兼容三种 assembly 形状', () => {
  assert.equal(sessionIdOf({ agent: { session: { id: 'a' } } }), 'a')
  assert.equal(sessionIdOf({ agent: { sessionId: 'b' } }), 'b')
  assert.equal(sessionIdOf({ sessionId: 'c' }), 'c')
  assert.equal(sessionIdOf({}), null)
})
