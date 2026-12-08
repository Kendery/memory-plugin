import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { withFileLock } from '../src/fslock.js'

test('withFileLock：执行后释放锁文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-lock-'))
  const file = join(dir, 'memories.json')
  const value = withFileLock(file, () => 42)
  assert.equal(value, 42)
  // 锁文件已被清理，可以再次获取。
  assert.equal(withFileLock(file, () => 'again'), 'again')
})

test('withFileLock：过期且持有者已退出的锁会被清理', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-lock-stale-'))
  const file = join(dir, 'memories.json')
  const lock = `${file}.lock`
  await writeFile(lock, '99999999:dead', 'utf8')
  const old = new Date(Date.now() - 60_000)
  await utimes(lock, old, old)
  assert.equal(withFileLock(file, () => 'ok', { staleMs: 1_000 }), 'ok')
})

test('withFileLock：持有者仍存活时即使锁很旧也不抢', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-lock-live-'))
  const file = join(dir, 'memories.json')
  const lock = `${file}.lock`
  await writeFile(lock, `${process.pid}:live`, 'utf8')
  const old = new Date(Date.now() - 60_000)
  await utimes(lock, old, old)
  assert.throws(
    () => withFileLock(file, () => 'ok', { staleMs: 1_000, timeoutMs: 50 }),
    /等待锁超时/,
  )
  await rm(lock, { force: true })
})
