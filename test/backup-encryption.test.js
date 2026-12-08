import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { encryptPayload, decryptPayload, passphraseInfo, resolvePassphrase, isEncryptedEnvelope } from '../src/crypto-box.js'
import { createBackupService } from '../src/backup.js'
import { readBackupManifest, restoreBackup, safeBackupPath } from '../src/backup-restore.js'
import { exportMemories } from '../src/export.js'

function temp(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

function seedDataRoot(root) {
  mkdirSync(join(root, 'owner'), { recursive: true })
  writeFileSync(join(root, 'owner', 'memories.json'), JSON.stringify({
    version: 1,
    items: [{ id: 'mem_1', text: '加密备份测试记忆', summary: '加密备份', createdAt: 1, updatedAt: 1 }],
  }), 'utf8')
  writeFileSync(join(root, 'candidates.json'), JSON.stringify({
    version: 1, items: [{ id: 'cand_1', text: '候选', summary: '候选', createdAt: 1 }],
  }), 'utf8')
}

test('加密信封：AES-GCM 往返、错误口令、篡改检测', () => {
  const envelope = encryptPayload({ hello: '世界', n: 42 }, 'correct horse')
  assert.equal(isEncryptedEnvelope(envelope), true)
  assert.equal(envelope.format, 'dsh-memory-encrypted')
  assert.equal(envelope.kdf.name, 'scrypt')
  assert.deepEqual(JSON.parse(decryptPayload(envelope, 'correct horse')), { hello: '世界', n: 42 })

  assert.throws(() => decryptPayload(envelope, 'wrong'), (error) => error.code === 'decrypt-failed')
  const tampered = { ...envelope, payload: Buffer.from('tampered', 'utf8').toString('base64') }
  assert.throws(() => decryptPayload(tampered, 'correct horse'), (error) => error.code === 'decrypt-failed')
  assert.throws(() => decryptPayload({ nope: true }, 'x'), (error) => error.code === 'bad-envelope')
  assert.throws(() => encryptPayload('x', ''), (error) => error.code === 'passphrase-required')
})

test('口令解析：env 优先，其次生成/复用数据根 backup-key', () => {
  const root = temp('dsh-memory-key-')
  assert.equal(resolvePassphrase({ root, enabled: false }), '')
  assert.equal(resolvePassphrase({ root, enabled: true, env: { DSH_MEMORY_BACKUP_PASSPHRASE: 'from-env' } }), 'from-env')
  const keyFile = join(root, 'backup-key')
  const generated = resolvePassphrase({ root, enabled: true, env: {} })
  assert.ok(generated && existsSync(keyFile))
  assert.equal(resolvePassphrase({ root, enabled: true, env: {} }), generated, '再次解析应复用同一个 key')
  assert.equal(readFileSync(keyFile, 'utf8').trim(), generated)
  assert.deepEqual(passphraseInfo({ root, env: { DSH_MEMORY_BACKUP_PASSPHRASE: 'from-env' } }), {
    passphrase: 'from-env', source: 'env',
  })
  assert.equal(passphraseInfo({ root, env: {} }).source, 'file')
  // 只读状态查询不能凭空生成 key。
  const empty = temp('dsh-memory-key-none-')
  assert.deepEqual(passphraseInfo({ root: empty, env: {} }), { passphrase: '', source: 'none' })
  assert.equal(existsSync(join(empty, 'backup-key')), false)
})

test('加密备份：无明文文件、演练通过；无口令/错口令有明确原因', () => {
  const root = temp('dsh-memory-backup-enc-')
  seedDataRoot(root)
  const service = createBackupService(root, {
    now: () => 1_700_000_000_000,
    encryption: () => ({ enabled: true, passphrase: 'backup-pass' }),
  })
  const created = service.create({ reason: 'test' })
  assert.equal(created.encrypted, true)
  assert.equal(created.manifest.encrypted, true)
  assert.equal(created.manifest.version, 3)
  assert.ok(existsSync(join(created.dir, 'payload.dmenc')))
  assert.ok(existsSync(join(created.dir, 'manifest.json')))
  assert.equal(existsSync(join(created.dir, 'owner', 'memories.json')), false, '加密备份不应留下明文记忆')
  assert.equal(service.list()[0].encrypted, true)

  const drill = service.drill({ id: created.id })
  assert.equal(drill.ok, true)
  assert.equal(drill.encrypted, true)

  const noPass = createBackupService(root, { encryption: () => ({ enabled: false }) })
  assert.equal(noPass.drill({ id: created.id }).reason, 'encrypted-needs-passphrase')

  const wrongPass = createBackupService(root, { encryption: () => ({ enabled: true, passphrase: 'bad' }) })
  assert.equal(wrongPass.drill({ id: created.id }).reason, 'decrypt-failed')
})

test('明文备份仍可用，且 drill 校验候选条数', () => {
  const root = temp('dsh-memory-backup-plain-')
  seedDataRoot(root)
  const service = createBackupService(root, { now: () => 1_700_000_000_000 })
  const created = service.create({ reason: 'plain' })
  assert.equal(created.encrypted, false)
  assert.ok(existsSync(join(created.dir, 'owner', 'memories.json')))
  assert.equal(service.drill({ id: created.id }).ok, true)
})

test('加密备份恢复：解包到新目录、逐文件 sha256、拒绝覆盖与 --force 改名', () => {
  for (const bad of ['../outside', 'owner/CON', 'owner/a:b', '/abs', 'owner\\x', 'owner//x']) {
    assert.throws(() => safeBackupPath(bad), (error) => error.code === 'bad-manifest-path', bad)
  }
  assert.equal(safeBackupPath('owner/memories.json'), 'owner/memories.json')
  const root = temp('dsh-memory-restore-enc-')
  seedDataRoot(root)
  const service = createBackupService(root, {
    now: () => 1_700_000_000_000,
    encryption: () => ({ enabled: true, passphrase: 'restore-pass' }),
  })
  const created = service.create({ reason: 'restore' })
  const parent = temp('dsh-memory-restore-out-')
  const out = join(parent, 'restored')
  const result = restoreBackup({ backupDir: created.dir, targetDir: out, passphrase: 'restore-pass' })
  assert.equal(result.ok, true)
  assert.equal(result.encrypted, true)
  assert.equal(result.files, created.manifest.files.length)
  assert.equal(readFileSync(join(out, 'owner', 'memories.json'), 'utf8'), readFileSync(join(root, 'owner', 'memories.json'), 'utf8'))
  for (const file of readBackupManifest(created.dir).files) {
    assert.ok(existsSync(join(out, ...file.path.split('/'))), `缺少恢复文件：${file.path}`)
  }

  // 默认不覆盖；--force 先把旧目录改名，旧内容可追溯。
  writeFileSync(join(out, 'marker.txt'), 'old', 'utf8')
  assert.throws(
    () => restoreBackup({ backupDir: created.dir, targetDir: out, passphrase: 'restore-pass' }),
    (error) => error.code === 'target-exists',
  )
  const forced = restoreBackup({ backupDir: created.dir, targetDir: out, passphrase: 'restore-pass', force: true })
  assert.ok(forced.movedAside && existsSync(join(forced.movedAside, 'marker.txt')))
  assert.equal(existsSync(join(out, 'marker.txt')), false)

  // 错口令：不留下半成品目标目录。
  const badOut = join(parent, 'bad')
  assert.throws(
    () => restoreBackup({ backupDir: created.dir, targetDir: badOut, passphrase: 'wrong' }),
    (error) => error.code === 'decrypt-failed',
  )
  assert.equal(existsSync(badOut), false)

  // manifest 与载荷不一致时拒绝恢复（防止只改 manifest 绕过校验）。
  const manifestPath = join(created.dir, 'manifest.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.files[0].sha256 = '0'.repeat(64)
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
  const tamperOut = join(parent, 'tamper')
  assert.throws(
    () => restoreBackup({ backupDir: created.dir, targetDir: tamperOut, passphrase: 'restore-pass' }),
    (error) => error.code === 'manifest-mismatch',
  )
  rmSync(parent, { recursive: true, force: true })
})

test('明文备份恢复：按 manifest 复制并校验，篡改文件会被发现', () => {
  const root = temp('dsh-memory-restore-plain-')
  seedDataRoot(root)
  const service = createBackupService(root, { now: () => 1_700_000_000_000 })
  const created = service.create({ reason: 'plain' })
  const parent = temp('dsh-memory-restore-plain-out-')
  const out = join(parent, 'restored')
  const result = restoreBackup({ backupDir: created.dir, targetDir: out })
  assert.equal(result.encrypted, false)
  assert.equal(
    readFileSync(join(out, 'candidates.json'), 'utf8'),
    readFileSync(join(root, 'candidates.json'), 'utf8'),
  )

  writeFileSync(join(created.dir, 'owner', 'memories.json'), 'tampered', 'utf8')
  assert.throws(
    () => restoreBackup({ backupDir: created.dir, targetDir: join(parent, 'bad') }),
    (error) => error.code === 'plain-mismatch',
  )
  rmSync(parent, { recursive: true, force: true })
})

test('恢复 CLI：--root/--id/--out 解密还原；缺口令与重复输出有明确错误', () => {
  const root = temp('dsh-memory-restore-cli-')
  seedDataRoot(root)
  const service = createBackupService(root, {
    now: () => 1_700_000_000_000,
    encryption: () => ({ enabled: true, passphrase: 'cli-pass' }),
  })
  const created = service.create({ reason: 'cli' })
  const parent = temp('dsh-memory-restore-cli-out-')
  const out = join(parent, 'restored')
  const script = fileURLToPath(new URL('../scripts/decrypt-backup.mjs', import.meta.url))
  const env = { ...process.env }
  delete env.DSH_MEMORY_BACKUP_PASSPHRASE

  const ok = spawnSync(process.execPath, [script, '--root', root, '--id', created.id, '--out', out], {
    encoding: 'utf8',
    env: { ...env, DSH_MEMORY_BACKUP_PASSPHRASE: 'cli-pass' },
  })
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /加密/)
  assert.match(ok.stdout, /sha256 通过/)
  assert.equal(readFileSync(join(out, 'owner', 'memories.json'), 'utf8'), readFileSync(join(root, 'owner', 'memories.json'), 'utf8'))

  const again = spawnSync(process.execPath, [script, '--root', root, '--id', created.id, '--out', out], {
    encoding: 'utf8',
    env: { ...env, DSH_MEMORY_BACKUP_PASSPHRASE: 'cli-pass' },
  })
  assert.notEqual(again.status, 0)
  assert.match(again.stderr, /输出目录已存在/)

  // 没有环境变量、也没有 backup-key：应明确提示，而不是生成新 key 后报“口令错”。
  const noPass = spawnSync(process.execPath, [script, '--root', root, '--id', created.id, '--out', join(parent, 'nopass')], {
    encoding: 'utf8',
    env,
  })
  assert.notEqual(noPass.status, 0)
  assert.match(noPass.stderr, /没有口令/)
  assert.equal(existsSync(join(root, 'backup-key')), false)
  rmSync(parent, { recursive: true, force: true })
})

test('加密导出：JSON 写 .json.enc，可解密还原为导出格式', () => {
  const dir = temp('dsh-memory-export-enc-')
  const items = [{
    id: 'mem_1', text: '导出正文', summary: '导出', kind: 'semantic', scope: 'global',
    tags: [], aliases: [], links: [], evidence: null, feedback: null, pinned: false,
    createdAt: 1, updatedAt: 1,
  }]
  const result = exportMemories({ dir, format: 'json', items, passphrase: 'export-pass', now: new Date(1_700_000_000_000) })
  assert.equal(result.encrypted, true)
  assert.equal(result.format, 'json-encrypted')
  assert.ok(result.path.endsWith('.json.enc'))
  const envelope = JSON.parse(readFileSync(result.path, 'utf8'))
  const parsed = JSON.parse(decryptPayload(envelope, 'export-pass'))
  assert.equal(parsed.format, 'dsh-memory-export')
  assert.equal(parsed.items[0].text, '导出正文')
  assert.equal(parsed.count, 1)
})
