/**
 * 用法（仓库根目录）：
 *   node scripts/eval-grading.mjs
 *   node scripts/eval-grading.mjs --holdout
 *   node scripts/eval-grading.mjs --adversarial
 *   node scripts/eval-grading.mjs --negative
 *   node scripts/eval-grading.mjs <memories.json> <queries.json>
 *
 * 默认跑调参集；--holdout / --adversarial 跑两套独立查询集；
 * 也可以指向线上 memories.json 做人工校准。
 */

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { evaluateGrading, formatReport, loadCases, loadMemories } from '../test/grading-eval.js'

const holdout = process.argv.includes('--holdout')
const adversarial = process.argv.includes('--adversarial')
const negative = process.argv.includes('--negative')
const args = process.argv.slice(2).filter((arg) => !['--holdout', '--adversarial', '--negative'].includes(arg))
const fixture = args[0]
  ? pathToFileURL(resolve(args[0]))
  : new URL('../test/fixtures/memories-2026-11-10-1430.json', import.meta.url)
const casesFile = args[1]
  ? pathToFileURL(resolve(args[1]))
  : new URL(negative
    ? '../test/fixtures/grading-negative-2026-11-23.json'
    : adversarial
      ? '../test/fixtures/grading-adversarial-2026-11-10.json'
      : holdout
        ? '../test/fixtures/grading-holdout-2026-11-10.json'
        : '../test/fixtures/grading-queries-2026-11-10.json', import.meta.url)

const items = loadMemories(fixture)
const cases = loadCases(casesFile)
const result = evaluateGrading(items, cases)
console.log(formatReport(result))
if (negative) {
  const m = result.metrics
  console.log(`负样本通过：${m.negativePass}/${m.negativeTotal}（通过率 ${Math.round(m.negativePassRate * 100)}%）`)
  process.exitCode = m.negativeFail ? 1 : 0
}
