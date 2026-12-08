/**
 * 工作区标签：给交接记录一个稳定的归属线索。
 *
 * 旧交接只能靠正文里是否出现完整工作区路径来匹配，正文不写路径就永远匹配不上，
 * 多项目并行时会拿到别的项目的交接。这里用规范化路径的短 hash 做一个标签，
 * 不暴露完整路径、也不受正文写法影响；老条目仍回落到正文路径匹配。
 */

import { createHash } from 'node:crypto'

import { normalizeWorkspacePath } from './store/entry.js'

export function workspaceTag(workspace) {
  const path = normalizeWorkspacePath(workspace)
  if (!path) return ''
  return `ws:${createHash('sha1').update(path).digest('hex').slice(0, 12)}`
}
