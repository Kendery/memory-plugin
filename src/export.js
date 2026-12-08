/**
 * 导出与快照：把记忆落成人可读的 Markdown / 可迁移的 JSON。
 *
 * 目的不是「备份给程序看」，而是「十年后没有这个插件也能打开」——所以 Markdown
 * 是主格式，JSON 是给迁移用的。
 */

import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { KIND_LABELS } from './store/entry.js'
import { safeEvidence } from './secret.js'
import { formatLocalDateTime } from './time.js'
import { encryptPayload } from './crypto-box.js'

const GROUPS = [
  ['semantic', '语义（事实 / 偏好）'],
  ['procedural', '程序（做法 / 流程）'],
  ['episodic', '情景（发生过的事）'],
]

export function monthStamp(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export function dayStamp(date = new Date()) {
  return `${monthStamp(date)}-${String(date.getDate()).padStart(2, '0')}`
}

function stamp(ts) {
  return formatLocalDateTime(ts)
}

function lineOf(item) {
  const tags = item.tags.length ? ` · 标签：${item.tags.join(', ')}` : ''
  const aliases = item.aliases?.length ? ` · 别名：${item.aliases.join(', ')}` : ''
  const pinned = item.pinned ? ' · 置顶' : ''
  const safe = safeEvidence(item.evidence)
  const evidence = safe?.quote ? ` · 来源摘录：${safe.quote}` : ''
  return `- \`${item.id}\` · ${stamp(item.updatedAt)}${pinned}${tags}${aliases}${evidence}`
}

/** 按类型分组的 Markdown 快照。 */
export function toMarkdown(items, { exportedAt = new Date() } = {}) {
  const head = [
    `# 记忆快照 ${monthStamp(exportedAt)}`,
    '',
    `导出时间：${stamp(exportedAt.getTime())} · 共 ${items.length} 条`,
    '',
    '> 纯文本存档：删掉插件也能读。正文按类型分组，条目顺序为创建时间。',
    '',
  ]
  const sections = []
  for (const [kind, title] of GROUPS) {
    const group = items.filter((item) => item.kind === kind).sort((a, b) => a.createdAt - b.createdAt)
    if (!group.length) continue
    sections.push(`## ${title}`, '')
    for (const item of group) {
      sections.push(`### ${item.summary}`, '', lineOf(item), '', item.text, '')
    }
  }
  const rest = items.filter((item) => !GROUPS.some(([kind]) => kind === item.kind))
  if (rest.length) {
    sections.push('## 其它', '')
    for (const item of rest) {
      sections.push(`### ${item.summary}`, '', lineOf(item), '', item.text, '')
    }
  }
  return `${[...head, ...sections].join('\n').trimEnd()}\n`
}

export function toJsonExport(items, { exportedAt = new Date() } = {}) {
  return `${JSON.stringify({
    format: 'dsh-memory-export',
    version: 1,
    exportedAt: exportedAt.toISOString(),
    count: items.length,
    items: items.map((item) => ({ ...item, evidence: safeEvidence(item.evidence) })),
  }, null, 2)}\n`
}

/**
 * 写一份导出文件。
 * @param {object} options
 * @param {string} options.dir 导出目录（默认 <storage>/exports，由调用方传）
 * @param {'json'|'markdown'} options.format
 * @param {Array} options.items
 * @param {string} [options.suffix] 文件名后缀，默认当天日期
 * @param {boolean} [options.skipIfExists] 已存在就不覆盖（月度快照用）
 */
export function exportMemories({ dir, format = 'json', items, suffix, skipIfExists = false, now = new Date(), passphrase = '' }) {
  mkdirSync(dir, { recursive: true })
  const markdown = format === 'markdown'
  const encrypted = !markdown && Boolean(passphrase)
  const name = `memory-${suffix ?? dayStamp(now)}.${markdown ? 'md' : (encrypted ? 'json.enc' : 'json')}`
  const path = join(dir, name)
  if (skipIfExists && existsSync(path)) {
    return { path, written: false, count: items.length, format: markdown ? 'markdown' : (encrypted ? 'json-encrypted' : 'json'), encrypted }
  }
  const text = markdown ? toMarkdown(items, { exportedAt: now }) : toJsonExport(items, { exportedAt: now })
  const body = encrypted
    ? `${JSON.stringify(encryptPayload(text, passphrase), null, 2)}\n`
    : text
  writeFileSync(path, body, { encoding: 'utf8', mode: 0o600 })
  // 已存在的文件不会被 mode 改写：导出含全文/证据，尽量收紧到仅本人可读。
  try { chmodSync(path, 0o600) } catch { /* Windows / 无权限时尽力而为 */ }
  return { path, written: true, count: items.length, format: markdown ? 'markdown' : (encrypted ? 'json-encrypted' : 'json'), encrypted }
}

/**
 * 每月第一次加载时自动落一份 Markdown 快照 + JSON 备份；已存在就跳过。
 * Markdown 给人看，JSON 用于完整恢复（保留 id/时间戳/反馈/证据）。
 * 返回 Markdown 那份的结果，另带 json 结果；空库不写。
 */
export function ensureMonthlySnapshot({ dir, items, now = new Date(), passphrase = '' }) {
  if (!items.length) return null
  const markdown = exportMemories({
    dir,
    format: 'markdown',
    items,
    suffix: monthStamp(now),
    skipIfExists: true,
    now,
  })
  const json = exportMemories({
    dir,
    format: 'json',
    items,
    suffix: monthStamp(now),
    skipIfExists: true,
    now,
    passphrase,
  })
  return { ...markdown, json }
}

export { KIND_LABELS }
