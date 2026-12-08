import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { evaluateGrading, loadCases, loadMemories } from './grading-eval.js'

const items = loadMemories(new URL('./fixtures/goldset-memories.json', import.meta.url))
const baseline = JSON.parse(readFileSync(new URL('./fixtures/grading-baseline-2026-11-23.json', import.meta.url), 'utf8'))
const gold = loadCases(new URL('./fixtures/grading-gold-2026-11-23.json', import.meta.url))
const negative = loadCases(new URL('./fixtures/grading-negative-2026-11-23.json', import.meta.url))

test('金标集正样本：覆盖率/可引用精度不低于基线 -2%', () => {
  const result = evaluateGrading(items, gold)
  const m = result.metrics
  assert.ok(m.coverage >= baseline.gold.coverage - 0.02, `coverage 回退：${m.coverage}`)
  assert.ok(m.citePrecision >= baseline.gold.citePrecision - 0.02, `citePrecision 回退：${m.citePrecision}`)
  assert.ok(m.staleCite <= baseline.gold.staleCite, `失效引用增加：${m.staleCite}`)
  assert.equal(m.missedCite, 0)
})

test('金标集负样本：无关问题不得判可引用', () => {
  const result = evaluateGrading(items, negative)
  const m = result.metrics
  assert.equal(m.negativeTotal, negative.queries.length)
  assert.ok(m.negativePassRate >= baseline.negative.negativePassRate - 0.02, `负样本通过率回退：${m.negativePassRate}`)
  assert.equal(m.negativeFail, 0)
})
