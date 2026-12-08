import test from 'node:test'
import assert from 'node:assert/strict'

import { evaluateGrading, formatReport, loadCases, loadMemories } from './grading-eval.js'

const items = loadMemories(new URL('./fixtures/memories-2026-11-10-1430.json', import.meta.url))
const cases = loadCases(new URL('./fixtures/grading-adversarial-2026-11-10.json', import.meta.url))

test('分级评测：对抗查询不产生失效引用', () => {
  const result = evaluateGrading(items, cases)
  const report = formatReport(result)
  assert.ok(result.metrics.coverage >= 0.9, `对抗查询覆盖率太低\n${report}`)
  assert.ok(result.metrics.citePrecision >= 0.9, `对抗查询可引用精度太低\n${report}`)
  assert.equal(result.metrics.staleCite, 0, `对抗查询把旧口径判成可引用\n${report}`)
  assert.ok(result.metrics.cautiousFail <= 1, `对抗查询误降级\n${report}`)
})
