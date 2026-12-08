import test from 'node:test'
import assert from 'node:assert/strict'

import { createContextPressure } from '../src/pressure.js'

function setup({ pressureTokens = 79360, contextWindow = 128000, enabled = true, warnAt = 0.6, handoffAt = 0.7 } = {}) {
  const session = { id: 's-1' }
  return createContextPressure({
    getMeter: () => ({
      contextPressure(target) {
        if (target !== session) throw new Error('wrong session')
        return { pressureTokens, contextWindow }
      },
    }),
    getSessions: () => ({ get: (id) => (id === 's-1' ? session : null) }),
    settings: { get: () => ({ context: { enabled, warnAt, handoffAt } }) },
  })
}

test('上下文 62%：提醒交接，带真实数字', () => {
  const pressure = setup()
  const info = pressure.snapshot('s-1')
  assert.equal(info.level, 1)
  assert.equal(info.ratio, 0.62)
  const text = pressure.reminder('s-1')
  assert.match(text, /62%/)
  assert.match(text, /79k \/ 128k/)
  assert.match(text, /memory_handoff/)
  assert.equal(pressure.reminder('s-1', { contact: true }), '')
})

test('上下文 75%：进入交接警戒区', () => {
  const pressure = setup({ pressureTokens: 96000 })
  assert.equal(pressure.snapshot('s-1').level, 2)
  assert.match(pressure.reminder('s-1'), /警戒区/)
})

test('低于阈值、关闭开关、缺少会话或窗口时静默', () => {
  assert.equal(setup({ pressureTokens: 40000 }).reminder('s-1'), '')
  assert.equal(setup({ enabled: false }).reminder('s-1'), '')
  assert.equal(setup().reminder('s-2'), '')
  assert.equal(setup().reminder(''), '')
  const noWindow = createContextPressure({
    getMeter: () => ({ contextPressure: () => ({ pressureTokens: 80000 }) }),
    getSessions: () => ({ get: () => ({ id: 's-1' }) }),
    settings: { get: () => ({ context: { enabled: true } }) },
  })
  assert.equal(noWindow.snapshot('s-1'), null)
})

test('阈值可调，handoffAt 不低于 warnAt', () => {
  const pressure = setup({ warnAt: 0.8, handoffAt: 0.7 })
  assert.equal(pressure.snapshot('s-1').warnAt, 0.8)
  assert.equal(pressure.snapshot('s-1').handoffAt, 0.8)
  assert.equal(pressure.reminder('s-1'), '')
})
