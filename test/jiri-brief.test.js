import test from 'node:test'
import assert from 'node:assert/strict'

import { todoBrief } from '../src/jiri/brief.js'

const TODAY = '2026-11-11'

function item(patch) {
  return {
    id: patch.id ?? `jiri_${Math.random().toString(16).slice(2, 12)}`,
    title: patch.title,
    kind: patch.kind ?? 'todo',
    calendar: 'gregorian',
    date: patch.date,
    repeat: 'none',
    done: patch.done ?? [],
    ...patch,
  }
}

test('todoBrief：只取未完成待办，覆盖过期/今天/未来 7 天', () => {
  const items = [
    item({ title: '逾期两天', date: '2026-11-09' }),
    item({ title: '今天交房租', date: TODAY }),
    item({ title: '明天体检', date: '2026-11-12' }),
    item({ title: '七天后还书', date: '2026-11-18' }),
    item({ title: '八天后太远', date: '2026-11-19' }),
    item({ title: '已完成', date: TODAY, done: [TODAY] }),
    item({ title: '妈妈生日', date: '2026-11-12', kind: 'anniversary' }),
    item({ title: '一条备忘', date: TODAY, kind: 'memo' }),
  ]
  const brief = todoBrief(items, { today: TODAY, days: 7 })
  assert.equal(brief.count, 4)
  assert.match(brief.text, /已过期 2 天：逾期两天/)
  assert.match(brief.text, /今天：今天交房租/)
  assert.match(brief.text, /明天：明天体检/)
  assert.match(brief.text, /11-18：七天后还书/)
  assert.doesNotMatch(brief.text, /八天后太远/)
  assert.doesNotMatch(brief.text, /已完成/)
  assert.doesNotMatch(brief.text, /妈妈生日/)
})

test('todoBrief：空数据返回空串', () => {
  assert.equal(todoBrief([], { today: TODAY }).text, '')
  assert.equal(todoBrief([item({ title: '远期', date: '2027-01-01' })], { today: TODAY, days: 7 }).text, '')
})

test('todoBrief：maxChars 截断后不再超长', () => {
  const items = Array.from({ length: 40 }, (_, index) => item({
    title: `待办事项 ${index} ${'很长的标题'.repeat(4)}`,
    date: TODAY,
  }))
  const brief = todoBrief(items, { today: TODAY, days: 7, maxChars: 300 })
  assert.ok(brief.text.length <= 360, `实际 ${brief.text.length}`)
  assert.match(brief.text, /还有更多/)
  assert.equal(brief.count, 40)
})
