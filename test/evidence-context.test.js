import test from 'node:test'
import assert from 'node:assert/strict'

import { extractEvidenceContext, messagesFromEvents, renderEvidenceContext } from '../src/evidence-context.js'

const EVENTS = [
  { seq: 1, time: 1000, type: 'system/message', data: { role: 'system', content: [{ type: 'text', text: '系统提示' }] } },
  { seq: 2, time: 1100, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '我不喜欢喝绿茶，以后别给我点。' }] } },
  { seq: 3, time: 1200, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: '好，记下了。' }] } } },
  { seq: 4, time: 1300, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '还有，我最近胃不太好，别太辣。' }] } },
  { seq: 5, time: 1400, type: 'tool/result', data: { message: { role: 'tool', content: [{ type: 'text', text: '工具结果' }] } } },
]

test('messagesFromEvents：只取用户与助手文本', () => {
  const messages = messagesFromEvents(EVENTS)
  assert.equal(messages.length, 3)
  assert.equal(messages[0].role, 'user')
  assert.match(messages[0].text, /绿茶/)
  assert.equal(messages[1].role, 'assistant')
})

test('extractEvidenceContext：按 quote 定位并取前后文', () => {
  const result = extractEvidenceContext(EVENTS, { quote: '我不喜欢喝绿茶', before: 0, after: 1 })
  assert.equal(result.found, true)
  assert.equal(result.index, 0)
  assert.equal(result.messages.length, 2)
  assert.match(result.messages[0].text, /绿茶/)
  assert.match(result.messages[1].text, /记下了/)
})

test('extractEvidenceContext：quote 对不上时按时间就近兜底', () => {
  const result = extractEvidenceContext(EVENTS, { quote: '这句被摘要改写了', at: 1300, before: 1, after: 0 })
  assert.equal(result.found, true)
  assert.equal(result.messages.length, 2)
  assert.match(result.messages.at(-1).text, /胃不太好/)
})

test('renderEvidenceContext：带来源、区间与证据摘录', () => {
  const result = extractEvidenceContext(EVENTS, { quote: '绿茶', before: 1, after: 1 })
  const text = renderEvidenceContext(result, { sessionId: 'session-abc', quote: '我不喜欢喝绿茶' })
  assert.match(text, /来源会话 session-abc/)
  assert.match(text, /\[用户\]/)
  assert.match(text, /证据摘录/)
})
