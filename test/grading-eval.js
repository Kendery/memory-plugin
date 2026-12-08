/**
 * 分级评测：把固定查询集跑成可比较的指标。
 *
 * 标签只在 test/fixtures/grading-queries-*.json 里，不参与线上逻辑；
 * 指标含义：
 *   coverage        mustFind 里实际出现在结果中的比例
 *   citePrecision   判「可引用」的结果里，属于 cite 白名单的比例
 *   staleCite       判「可引用」但明确在 notCite 里的条数（越低越好，目标 0）
 *   missedCite      cite 白名单里没有被判可引用的条数
 *   cautiousFail    要求至少「需谨慎」但掉到「仅联想」的条数
 */

import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'

import { normalizeEntry } from '../src/store/entry.js'
import { searchItems } from '../src/score.js'
import { gradeHits } from '../src/grade.js'

export function loadJson(url) {
  return JSON.parse(readFileSync(url, 'utf8'))
}

export function loadMemories(url) {
  const raw = loadJson(url)
  return raw.items.map((item) => normalizeEntry(item))
}

export function loadCases(url) {
  const raw = loadJson(url)
  if (!raw || raw.format !== 'dsh-memory-grading-eval' || !Array.isArray(raw.queries)) {
    throw new Error('查询集不是 dsh-memory-grading-eval 格式')
  }
  return raw
}

export function defaultNow(items) {
  const latest = Math.max(0, ...items.map((item) => Number(item.updatedAt) || 0))
  return latest + 3_600_000
}

export function evaluateGrading(items, cases, { now, limit = 10, context = {}, search = searchItems } = {}) {
  const at = Number.isFinite(Number(now)) ? Number(now) : defaultNow(items)
  const results = []
  const timings = []
  const totals = {
    mustFind: 0,
    found: 0,
    predictedCite: 0,
    correctCite: 0,
    staleCite: 0,
    missedCite: 0,
    cautiousFail: 0,
    negativeTotal: 0,
    negativePass: 0,
  }

  for (const entry of cases.queries) {
    const startedAt = performance.now()
    const rows = search(items, entry.query, { limit, now: at })
    const grades = gradeHits({
      rows,
      query: entry.query,
      pool: items,
      context,
      now: at,
    })
    timings.push(performance.now() - startedAt)
    const byId = new Map(rows.map((row, index) => [row.item.id, grades[index]]))
    const mustFind = entry.mustFind ?? []
    const cite = entry.cite ?? []
    const cautious = entry.cautious ?? []
    const notCite = entry.notCite ?? []

    const found = mustFind.filter((id) => byId.has(id))
    const predictedCite = rows
      .filter((_row, index) => grades[index].grade === 'cite')
      .map((row) => row.item.id)
    const correctCite = predictedCite.filter((id) => cite.includes(id))
    const staleCite = predictedCite.filter((id) => notCite.includes(id))
    const extraCite = predictedCite.filter((id) => !cite.includes(id))
    const missedCite = cite.filter((id) => !predictedCite.includes(id))
    const cautiousFail = cautious.filter((id) => {
      const grade = byId.get(id)
      return !grade || grade.grade === 'associate'
    })
    const missing = mustFind.filter((id) => !byId.has(id))
    // P2-9 负样本：expectEmpty=true 表示「这个问题不该有记忆被判可引用」。
    // 不要求搜索返回 0 行（词面检索总会给候选），只要求没有 cite 级命中。
    const expectEmpty = entry.expectEmpty === true
    const negativeFail = expectEmpty ? predictedCite.length : 0

    totals.mustFind += mustFind.length
    totals.found += found.length
    totals.predictedCite += predictedCite.length
    totals.correctCite += correctCite.length
    totals.staleCite += staleCite.length
    totals.missedCite += missedCite.length
    totals.cautiousFail += cautiousFail.length
    if (expectEmpty) {
      totals.negativeTotal += 1
      if (!negativeFail) totals.negativePass += 1
    }

    results.push({
      query: entry.query,
      coverage: mustFind.length ? found.length / mustFind.length : 1,
      predictedCite,
      correctCite,
      staleCite,
      extraCite,
      missedCite,
      cautiousFail,
      missing,
      expectEmpty,
      negativeFail,
      rows: rows.map((row, index) => ({
        id: row.item.id,
        summary: row.item.summary,
        grade: grades[index].grade,
        confidence: grades[index].confidence,
        flags: grades[index].flags,
      })),
    })
  }

  const sorted = timings.slice().sort((a, b) => a - b)
  const percent = (value) => (sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.floor(value * (sorted.length - 1)))]
    : 0)

  return {
    now: at,
    cases: results,
    timings: {
      count: timings.length,
      avgMs: Number((timings.reduce((sum, value) => sum + value, 0) / Math.max(1, timings.length)).toFixed(3)),
      p50Ms: Number(percent(0.5).toFixed(3)),
      p95Ms: Number(percent(0.95).toFixed(3)),
      maxMs: Number(Math.max(0, ...timings).toFixed(3)),
    },
    metrics: {
      coverage: totals.mustFind ? totals.found / totals.mustFind : 1,
      citePrecision: totals.predictedCite ? totals.correctCite / totals.predictedCite : 1,
      staleCite: totals.staleCite,
      missedCite: totals.missedCite,
      cautiousFail: totals.cautiousFail,
      predictedCite: totals.predictedCite,
      mustFind: totals.mustFind,
      found: totals.found,
      negativeTotal: totals.negativeTotal,
      negativePass: totals.negativePass,
      negativeFail: totals.negativeTotal - totals.negativePass,
      negativePassRate: totals.negativeTotal ? totals.negativePass / totals.negativeTotal : 1,
    },
  }
}

export function formatReport(result) {
  const lines = []
  lines.push('query'.padEnd(26) + 'cover  cite  ok  stale  miss  cautious')
  for (const item of result.cases) {
    lines.push(
      item.query.padEnd(26)
      + `${Math.round(item.coverage * 100)}%`.padStart(5)
      + String(item.predictedCite.length).padStart(6)
      + String(item.correctCite.length).padStart(4)
      + String(item.staleCite.length).padStart(7)
      + String(item.missedCite.length).padStart(6)
      + String(item.cautiousFail.length).padStart(10),
    )
    if (item.missing.length) lines.push(`  missing: ${item.missing.join(', ')}`)
    if (item.expectEmpty) lines.push(`  negative: ${item.negativeFail ? `误判可引用 ${item.negativeFail} 条` : '通过（无可引用命中）'}`)
    if (item.staleCite.length) lines.push(`  stale:   ${item.staleCite.join(', ')}`)
    if (item.missedCite.length) lines.push(`  missed:  ${item.missedCite.join(', ')}`)
  }
  const m = result.metrics
  lines.push('')
  lines.push(`coverage=${Math.round(m.coverage * 100)}%  citePrecision=${Math.round(m.citePrecision * 100)}%  staleCite=${m.staleCite}  missedCite=${m.missedCite}  cautiousFail=${m.cautiousFail}`)
  if (result.timings) {
    const t = result.timings
    lines.push(`search+grade  p50=${t.p50Ms}ms  p95=${t.p95Ms}ms  max=${t.maxMs}ms  (${t.count} queries)`)
  }
  return lines.join('\n')
}
