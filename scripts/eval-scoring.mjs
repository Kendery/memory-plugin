/**
 * R4 检索评分试验：默认 searchItems vs 实验版（IDF/标题权重/长度惩罚/近失兜底）。
 * 只读评测，不改默认检索；结果写进 docs/RETRIEVAL_EXPERIMENT_0.26.md。
 *
 * 用法（仓库根目录）：
 *   node scripts/eval-scoring.mjs
 */
import { writeFileSync } from 'node:fs'

import { evaluateGrading, loadCases, loadMemories } from '../test/grading-eval.js'
import { searchItems, searchItemsExperimental } from '../src/score.js'

const fixture = new URL('../test/fixtures/memories-2026-11-10-1430.json', import.meta.url)
const sets = [
  ['tuning', new URL('../test/fixtures/grading-queries-2026-11-10.json', import.meta.url)],
  ['holdout', new URL('../test/fixtures/grading-holdout-2026-11-10.json', import.meta.url)],
  ['adversarial', new URL('../test/fixtures/grading-adversarial-2026-11-10.json', import.meta.url)],
]

const items = loadMemories(fixture)
const lines = [
  '# R4 检索评分试验（0.26）',
  '',
  '> 只读评测；默认检索仍是 `searchItems`，实验版只在脚本里跑。',
  '',
  '| 查询集 | 方案 | coverage | citePrecision | staleCite | missedCite | cautiousFail | p50 | p95 |',
  '|---|---|---|---|---|---|---|---|---|',
]
for (const [name, casesUrl] of sets) {
  const cases = loadCases(casesUrl)
  for (const [label, search] of [['默认', searchItems], ['实验版', searchItemsExperimental]]) {
    const result = evaluateGrading(items, cases, { search })
    const m = result.metrics
    lines.push([
      name,
      label,
      `${Math.round(m.coverage * 100)}%`,
      `${Math.round(m.citePrecision * 100)}%`,
      m.staleCite,
      m.missedCite,
      m.cautiousFail,
      `${result.timings.p50Ms}ms`,
      `${result.timings.p95Ms}ms`,
    ].join(' | ').replace(/^/, '| ').replace(/$/, ' |'))
  }
}
lines.push('', '结论：先看 coverage/citePrecision/staleCite 是否变好；没有稳定收益就不改默认。')
const text = lines.join('\n') + '\n'
writeFileSync(new URL('../docs/RETRIEVAL_EXPERIMENT_0.26.md', import.meta.url), text, 'utf8')
console.log(text)
