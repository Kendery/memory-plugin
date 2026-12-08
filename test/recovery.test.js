import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { listBrokenFiles } from '../src/store/layout.js'

const SCRIPT = fileURLToPath(new URL('../scripts/recover-broken.mjs', import.meta.url))

test('listBrokenFiles：只列 *.broken-*，按 mtime 新到旧', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-broken-'))
  writeFileSync(join(root, 'memories.json.broken-1'), '{"version":1,"items":[{"id":"m1","text":"旧"}]}', 'utf8')
  writeFileSync(join(root, 'personas.json.broken-2'), '{"items":[]}', 'utf8')
  writeFileSync(join(root, 'settings.json'), '{}', 'utf8')
  const found = listBrokenFiles(root)
  assert.equal(found.count, 2)
  assert.ok(found.files.some((file) => file.name === 'memories.json.broken-1'))
  assert.ok(found.files.some((file) => file.name === 'personas.json.broken-2'))
  assert.ok(!found.files.some((file) => file.name === 'settings.json'))
})

test('recover-broken CLI：--list 和 --from/--out 只写新目录', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-broken-cli-'))
  const broken = join(root, 'memories.json.broken-20261112')
  writeFileSync(broken, JSON.stringify({ version: 1, items: [{ id: 'm1', text: '可以恢复' }] }), 'utf8')
  writeFileSync(join(root, 'memories.json.broken-bad'), 'not json', 'utf8')

  const listed = spawnSync(process.execPath, [SCRIPT, '--root', root, '--list'], { encoding: 'utf8' })
  assert.equal(listed.status, 0, listed.stderr)
  assert.match(listed.stdout, /memories\.json\.broken-20261112/)
  assert.match(listed.stdout, /可解析，1 条/)

  const out = join(root, 'recovered')
  const run = spawnSync(process.execPath, [SCRIPT, '--root', root, '--from', 'memories.json.broken-20261112', '--out', out], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.ok(existsSync(join(out, 'memories.json')))
  const recovered = JSON.parse(readFileSync(join(out, 'memories.json'), 'utf8'))
  assert.equal(recovered.items[0].text, '可以恢复')
  // 线上文件不被改动。
  assert.ok(existsSync(broken))

  const bad = spawnSync(process.execPath, [SCRIPT, '--root', root, '--from', 'memories.json.broken-bad', '--out', join(root, 'bad-out')], { encoding: 'utf8' })
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /解析失败/)
})
