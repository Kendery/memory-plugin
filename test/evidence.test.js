import test from 'node:test'
import assert from 'node:assert/strict'

import { groundFact, evidenceFrom, hasRealUserTurn, parseFacts } from '../src/consolidate.js'

const MESSAGES = [
  {
    role: 'user',
    id: 'msg-u1',
    seq: 3,
    content: [{ type: 'text', text: '我把方案改到 v2 了，端口还是 8080，别改。' }],
  },
  {
    role: 'assistant',
    id: 'msg-a1',
    content: [{ type: 'text', text: '好，方案 v2，端口 8080。' }],
  },
]

test('证据闸门：用户事实必须来自 user turn', () => {
  const fromUser = groundFact({ text: '方案改到 v2', summary: '', reason: '方案改到 v2', about: 'user' }, MESSAGES)
  assert.equal(fromUser.ok, true)
  const fromAssistant = groundFact({ text: '端口是 8080', summary: '', reason: '端口 8080', about: 'user' }, MESSAGES)
  assert.equal(fromAssistant.ok, false)
  assert.equal(fromAssistant.reason, 'evidence-not-from-user')
})

test('证据闸门：技术事实可以来自助手/工具上下文', () => {
  const project = groundFact({ text: '端口是 8080', summary: '', reason: '端口 8080', about: 'project' }, MESSAGES)
  assert.equal(project.ok, true)
})

test('证据闸门：4 位数字必须在材料里出现', () => {
  const good = groundFact({ text: '端口 8080', summary: '', reason: '端口还是 8080', about: 'user' }, MESSAGES)
  assert.equal(good.ok, true)
  const bad = groundFact({ text: '预算 9000', summary: '', reason: '端口还是 8080', about: 'user' }, MESSAGES)
  assert.equal(bad.ok, false)
  assert.equal(bad.reason, 'number-not-in-source')
})

test('证据闸门：evidence 带 messageId/seq', () => {
  const grounding = groundFact({ text: '方案改到 v2', summary: '', reason: '方案改到 v2' }, MESSAGES)
  const evidence = evidenceFrom(grounding, { sessionId: 's1', at: 123 })
  assert.equal(evidence.sessionId, 's1')
  assert.equal(evidence.messageId, 'msg-u1')
  assert.equal(evidence.seq, 3)
  assert.equal(evidence.at, 123)
})

test('真人发言门槛：纯助手轮不算', () => {
  assert.equal(hasRealUserTurn(MESSAGES), true)
  assert.equal(hasRealUserTurn(MESSAGES.filter((message) => message.role === 'assistant')), false)
  assert.equal(hasRealUserTurn([
    { role: 'user', source: { kind: 'goal' }, content: [{ type: 'text', text: 'goal 通知' }] },
  ]), false)
})

test('parseFacts：about 缺省按 user，project 保留', () => {
  const facts = parseFacts(JSON.stringify([
    { text: '用户偏好', reason: '原话' },
    { text: '项目端口', reason: '原话', about: 'project' },
  ]))
  assert.equal(facts[0].about, 'user')
  assert.equal(facts[1].about, 'project')
})
