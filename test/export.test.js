import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ensureMonthlySnapshot, exportMemories, toJsonExport, toMarkdown } from '../src/export.js'
import { readEncryptedFile } from '../src/crypto-box.js'

const item = (over = {}) => ({
  id: over.id ?? 'mem_test01',
  kind: over.kind ?? 'semantic',
  scope: over.scope ?? 'global',
  summary: over.summary ?? '摘要',
  text: over.text ?? '正文',
  tags: over.tags ?? [],
  links: [],
  evidence: over.evidence ?? null,
  pinned: over.pinned ?? false,
  strength: 1,
  lastUsedAt: 0,
  validFrom: null,
  invalidAt: null,
  source: over.source ?? 'chat',
  createdAt: over.createdAt ?? 1,
  updatedAt: over.updatedAt ?? 1,
  useCount: 0,
  usedAt: 0,
})

test('Markdown：按类型分组、带 id 与正文、标题含总数', () => {
  const md = toMarkdown([
    item({
      id: 'mem_a', kind: 'semantic', summary: '事实一', text: '正文一',
      evidence: { quote: '用户原话', sessionId: 's1', at: 1 },
    }),
    item({ id: 'mem_b', kind: 'procedural', summary: '流程一', text: '正文二' }),
  ], { exportedAt: new Date('2026-11-10T02:00:00Z') })
  assert.match(md, /^# 记忆快照 2026-11/)
  assert.match(md, /共 2 条/)
  assert.match(md, /## 语义/)
  assert.match(md, /## 程序/)
  assert.match(md, /`mem_a`/)
  assert.match(md, /正文一/)
  assert.match(md, /来源摘录：用户原话/)
})

test('JSON 导出：格式标记与条目完整', () => {
  const json = JSON.parse(toJsonExport([item({
    id: 'mem_x',
    evidence: { quote: '用户原话', sessionId: 's1', at: 1 },
  })], { exportedAt: new Date('2026-11-10T02:00:00Z') }))
  assert.equal(json.format, 'dsh-memory-export')
  assert.equal(json.count, 1)
  assert.equal(json.items[0].id, 'mem_x')
  assert.equal(json.items[0].evidence.quote, '用户原话')
  assert.ok(json.exportedAt.startsWith('2026-11-10'))
})

test('手动导出按当天命名，重复导出会覆盖', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-export-'))
  const now = new Date('2026-11-10T02:00:00Z')
  const first = exportMemories({ dir, format: 'markdown', items: [item()], now })
  assert.equal(first.written, true)
  assert.match(first.path, /memory-2026-11-10\.md$/)
  assert.ok(existsSync(first.path))

  const second = exportMemories({ dir, format: 'json', items: [item()], now })
  assert.match(second.path, /memory-2026-11-10\.json$/)
  const body = await readFile(second.path, 'utf8')
  assert.match(body, /dsh-memory-export/)
})

test('月度快照：同月只写一次，空库不写；同时落 JSON 备份', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-export-'))
  const now = new Date('2026-11-10T02:00:00Z')
  assert.equal(ensureMonthlySnapshot({ dir, items: [], now }), null)

  const first = ensureMonthlySnapshot({ dir, items: [item()], now })
  assert.equal(first.written, true)
  assert.match(first.path, /memory-2026-11\.md$/)
  assert.equal(first.json.written, true)
  assert.match(first.json.path, /memory-2026-11\.json$/)
  const json = JSON.parse(await readFile(first.json.path, 'utf8'))
  assert.equal(json.format, 'dsh-memory-export')
  assert.equal(json.count, 1)

  const second = ensureMonthlySnapshot({ dir, items: [item({ text: '改了' })], now })
  assert.equal(second.written, false)
  assert.equal(second.json.written, false)
  const body = await readFile(first.path, 'utf8')
  assert.match(body, /正文/)
  assert.ok(!body.includes('改了'), '已存在的月度快照不该被覆盖')
  const jsonBody = await readFile(first.json.path, 'utf8')
  assert.ok(!jsonBody.includes('改了'), '已存在的月度 JSON 备份不该被覆盖')
})

test('月度 JSON 备份可重新导入（格式与导出文件一致）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-export-'))
  const now = new Date('2026-11-10T02:00:00Z')
  const result = ensureMonthlySnapshot({
    dir,
    items: [item({ id: 'mem_restore', text: '可以恢复的正文' })],
    now,
  })
  const parsed = JSON.parse(await readFile(result.json.path, 'utf8'))
  assert.equal(parsed.items[0].id, 'mem_restore')
  assert.equal(parsed.items[0].text, '可以恢复的正文')
})

test('月度快照：传入口令时 JSON 写 .json.enc，Markdown 仍明文', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-export-'))
  const now = new Date('2026-11-10T02:00:00Z')
  const result = ensureMonthlySnapshot({
    dir,
    items: [item({ id: 'mem_secret', text: '私密正文' })],
    now,
    passphrase: 'monthly-pass',
  })
  assert.equal(result.json.written, true)
  assert.equal(result.json.encrypted, true)
  assert.match(result.json.path, /memory-2026-11\.json\.enc$/)
  assert.equal(existsSync(join(dir, 'memory-2026-11.json')), false)
  const parsed = JSON.parse(readEncryptedFile(result.json.path, 'monthly-pass'))
  assert.equal(parsed.items[0].text, '私密正文')
  assert.throws(() => readEncryptedFile(result.json.path, 'wrong-pass'), /口令不对|解密失败/)
  // Markdown 按约定保持十年可读的明文。
  assert.match(await readFile(result.path, 'utf8'), /私密正文/)
})
