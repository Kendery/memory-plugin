import test from 'node:test'
import assert from 'node:assert/strict'

import { evaluateGrading, formatReport, loadCases, loadMemories } from './grading-eval.js'

const items = loadMemories(new URL('./fixtures/memories-2026-11-10-1430.json', import.meta.url))
const cases = loadCases(new URL('./fixtures/grading-holdout-2026-11-10.json', import.meta.url))

test('分级评测：holdout 查询集的基线（不参与调参）', () => {
  const result = evaluateGrading(items, cases)
  const report = formatReport(result)
  assert.ok(result.metrics.coverage >= 0.95, `coverage 太低\n${report}`)
  assert.ok(result.metrics.citePrecision >= 0.9, `citePrecision 太低\n${report}`)
  assert.equal(result.metrics.staleCite, 0, `旧口径/失效条目被误判可引用\n${report}`)
  assert.ok(result.metrics.missedCite <= 1, `漏判可引用\n${report}`)
  assert.ok(result.metrics.cautiousFail <= 1, `应至少需谨慎却落到仅联想\n${report}`)
  assert.ok(result.timings.p95Ms < 100, `单次 search+grade 过慢\n${report}`)
})
