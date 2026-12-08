import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { detectStorageLayout } from '../src/store/layout.js'

async function emptyRoot() {
  return mkdtemp(join(tmpdir(), 'dsh-memory-layout-'))
}

test('空目录：single', async () => {
  const dir = await emptyRoot()
  const result = detectStorageLayout({ path: join(dir, 'memories.json') })
  assert.equal(result.layout, 'single')
  assert.equal(result.warning, '')
})

test('只有单文件：single', async () => {
  const dir = await emptyRoot()
  await writeFile(join(dir, 'memories.json'), '{"version":1,"items":[]}', 'utf8')
  const result = detectStorageLayout({ path: join(dir, 'memories.json'), requested: 'single', explicit: true })
  assert.equal(result.layout, 'single')
})

test('只有物理目录：即使显式 single 也按 physical 打开并警告', async () => {
  const dir = await emptyRoot()
  await mkdir(join(dir, 'owner'), { recursive: true })
  await writeFile(join(dir, 'owner', 'memories.json'), '{"version":1,"items":[]}', 'utf8')
  const result = detectStorageLayout({ path: join(dir, 'memories.json'), requested: 'single', explicit: true })
  assert.equal(result.layout, 'physical')
  assert.match(result.warning, /配置为 single/)
})

test('未显式配置 + 物理目录：physical 并说明是自动探测', async () => {
  const dir = await emptyRoot()
  await mkdir(join(dir, 'contacts'), { recursive: true })
  const result = detectStorageLayout({ path: join(dir, 'memories.json'), requested: 'single', explicit: false })
  assert.equal(result.layout, 'physical')
  assert.match(result.warning, /未显式配置/)
})

test('单文件与物理目录同时存在：physical 优先并警告', async () => {
  const dir = await emptyRoot()
  await writeFile(join(dir, 'memories.json'), '{"version":1,"items":[]}', 'utf8')
  await mkdir(join(dir, 'owner'), { recursive: true })
  await writeFile(join(dir, 'owner', 'memories.json'), '{"version":1,"items":[]}', 'utf8')
  const result = detectStorageLayout({ path: join(dir, 'memories.json'), requested: 'single' })
  assert.equal(result.layout, 'physical')
  assert.match(result.warning, /同时发现/)
})

test('配置 physical 但只有旧单文件：仍按 physical，旧文件只读兜底', async () => {
  const dir = await emptyRoot()
  await writeFile(join(dir, 'memories.json'), '{"version":1,"items":[]}', 'utf8')
  const result = detectStorageLayout({ path: join(dir, 'memories.json'), requested: 'physical', explicit: true })
  assert.equal(result.layout, 'physical')
  assert.match(result.warning, /只找到旧单文件/)
})
