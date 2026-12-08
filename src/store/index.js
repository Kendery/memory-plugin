/**
 * 仓储入口：按配置选适配器。
 *
 * 上层（工具、注入、命令）只认这里返回的接口：
 *   list / get / add / importItems / update / remove / search / count / path
 * 换 SQLite 或 Markdown 时只新增一个适配器，不改调用方。
 */

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { createJsonStore } from './json.js'
import { createPhysicalStore } from './physical.js'
import { createSqliteStore } from './sqlite.js'
import { sqlitePathFor } from './sqlite-migrate.js'

export const ADAPTERS = Object.freeze(['auto', 'json', 'sqlite'])
export const LAYOUTS = Object.freeze(['single', 'physical'])

/** 默认落在 DSH_HOME 下（本机 = <DSH_HOME>\storages\dsh-memory）。 */
export function defaultStorePath() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'storages', 'dsh-memory', 'memories.json')
}

export function openStore(options = {}) {
  const adapter = options.adapter ?? 'json'
  const layout = options.layout ?? 'single'
  if (adapter === 'sqlite') {
    return createSqliteStore(options.sqlitePath ?? sqlitePathFor(options.path ?? defaultStorePath()), { now: options.now })
  }
  if (adapter === 'auto') {
    const path = options.path ?? defaultStorePath()
    const sqlitePath = options.sqlitePath ?? sqlitePathFor(path)
    return existsSync(sqlitePath)
      ? createSqliteStore(sqlitePath, { now: options.now })
      : createJsonStore(path, { now: options.now })
  }
  if (adapter !== 'json') {
    throw new Error(`未知存储适配器：${adapter}（可选：${ADAPTERS.join(' / ')}）`)
  }
  if (layout === 'physical') {
    const path = resolve(options.path ?? defaultStorePath())
    return createPhysicalStore({
      root: options.root ?? dirname(path),
      legacyPath: path,
      includeLegacy: options.includeLegacy !== false,
      inferNamespace: options.inferNamespace,
      readOnly: options.readOnly === true,
      now: options.now,
    })
  }
  if (!LAYOUTS.includes(layout)) {
    throw new Error(`未知存储布局：${layout}（可选：${LAYOUTS.join(' / ')}）`)
  }
  return createJsonStore(options.path ?? defaultStorePath(), { now: options.now })
}

export * from './entry.js'
