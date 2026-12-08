#!/usr/bin/env node
/**
 * SQLite 存储运维：查状态 / 手动迁移 / 回滚。
 *
 * 用法（数据目录默认 <DSH_HOME>/storages/dsh-memory）：
 *   node scripts/storage-sqlite.mjs status
 *   node scripts/storage-sqlite.mjs migrate
 *   node scripts/storage-sqlite.mjs rollback --confirm
 */

import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { prepareStorage, readStorageMeta, rollbackStorage, sqlitePathFor } from '../src/store/sqlite-migrate.js'
import { openStore } from '../src/store/index.js'

const args = process.argv.slice(2)
const action = args.find((arg) => !arg.startsWith('-')) || 'status'
const home = process.env.DSH_HOME || join(homedir(), '.dsh')
const dir = resolve(process.env.DSH_MEMORY_DIR || join(home, 'storages', 'dsh-memory'))
const jsonPath = join(dir, 'memories.json')
const sqlitePath = sqlitePathFor(jsonPath)

function status() {
  const meta = readStorageMeta(dir)
  const hasSqlite = existsSync(sqlitePath)
  const hasJson = existsSync(jsonPath)
  let count = 0
  let adapter = hasSqlite ? 'sqlite' : (hasJson ? 'json' : 'none')
  if (hasSqlite) {
    try {
      const store = openStore({ adapter: 'sqlite', sqlitePath })
      count = store.count()
      store.close()
    } catch (error) {
      console.error('SQLite 打开失败：', error?.message ?? error)
    }
  } else if (hasJson) {
    try {
      const store = openStore({ path: jsonPath })
      count = store.count()
    } catch (error) {
      console.error('JSON 打开失败：', error?.message ?? error)
    }
  }
  console.log(JSON.stringify({
    dir,
    adapter,
    count,
    sqlite: hasSqlite ? { path: sqlitePath, bytes: statSync(sqlitePath).size } : null,
    json: hasJson ? { path: jsonPath, bytes: statSync(jsonPath).size } : null,
    meta,
  }, null, 2))
}

if (action === 'status') {
  status()
} else if (action === 'migrate') {
  const result = prepareStorage({ requested: 'sqlite', layout: 'single', jsonPath, dir })
  console.log(JSON.stringify(result, null, 2))
  if (result.adapter !== 'sqlite') process.exitCode = 1
} else if (action === 'rollback') {
  if (!args.includes('--confirm')) {
    console.error('回滚会把 memories.sqlite 改名并恢复 JSON 快照；确认请加 --confirm')
    process.exitCode = 1
  } else {
    const result = rollbackStorage({ dir, jsonPath })
    console.log(JSON.stringify(result, null, 2))
    if (!result.ok) process.exitCode = 1
  }
} else {
  console.error('未知动作：' + action + '（status / migrate / rollback --confirm）')
  process.exitCode = 1
}
