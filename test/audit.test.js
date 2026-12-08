import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuditLog } from '../src/audit.js'

test('审计：超过 512 KB 轮转 .1，旧记录仍能查到且新的在前', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-audit-'))
  const file = join(dir, 'audit.jsonl')
  // 造一个已经超限的旧文件，模拟长期运行后的第一次写入。
  const oldLine = '{"at":1,"actor":"owner","action":"old.event","target":"x"}\n'
  writeFileSync(file, oldLine.repeat(20_000), 'utf8')
  assert.ok(!existsSync(`${file}.1`))

  const audit = createAuditLog(file)
  audit.append({ action: 'new.event', target: 'a' })
  assert.ok(existsSync(`${file}.1`), '应轮转出一份 .1')
  audit.append({ action: 'newest.event', target: 'b' })

  const items = audit.list({ limit: 5 })
  assert.equal(items[0].action, 'newest.event')
  assert.equal(items[1].action, 'new.event')
  assert.ok(items.some((item) => item.action === 'old.event'), '.1 里的旧记录仍可查')
})

test('审计：连续轮转保留 .1/.2 两代，旧记录仍可查', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-audit-'))
  const file = join(dir, 'audit.jsonl')
  const line = '{"at":1,"actor":"owner","action":"old.event","target":"x"}\n'
  const filler = `${JSON.stringify({ at: 1, action: 'filler', data: 'x'.repeat(600_000) })}\n`
  const audit = createAuditLog(file)

  writeFileSync(file, line.repeat(20_000), 'utf8')
  audit.append({ action: 'first.new' })
  writeFileSync(file, `${readFileSync(file, 'utf8')}${filler}`, 'utf8')
  audit.append({ action: 'second.new' })
  audit.append({ action: 'newest' })

  assert.ok(existsSync(`${file}.1`))
  assert.ok(existsSync(`${file}.2`))
  const actions = audit.list({ limit: 20 }).map((item) => item.action)
  assert.equal(actions[0], 'newest')
  assert.ok(actions.includes('second.new'))
  assert.ok(actions.includes('first.new'))
  assert.ok(actions.includes('old.event'))
})

test('审计：坏行跳过，缺失文件返回空', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-audit-'))
  const file = join(dir, 'audit.jsonl')
  writeFileSync(file, 'not json\n{"action":"ok"}\n', 'utf8')
  const audit = createAuditLog(file)
  assert.deepEqual(audit.list().map((item) => item.action), ['ok'])
  writeFileSync(file, '', 'utf8')
  assert.deepEqual(audit.list(), [])
})
