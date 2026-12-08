import test from 'node:test'
import assert from 'node:assert/strict'

import { aliasGroupsFor, hasAliasHit } from '../src/aliases.js'

test('别名：中文叫法能命中英文名，同义写法才算命中', () => {
  assert.equal(hasAliasHit('记忆插件现在什么版本', 'dsh-memory 项目现状 v0.8.2'), true)
  assert.equal(hasAliasHit('dsh-memory 怎么部署', '记忆插件的部署说明'), true)
  assert.equal(hasAliasHit('字幕核对', 'subtitle_check 工具'), true)
  assert.equal(hasAliasHit('微信桥', 'wechat-bridge 已打通'), true)
  assert.equal(hasAliasHit('记忆插件', '记忆插件本身'), false, '同一种写法不算别名')
  assert.equal(hasAliasHit('量子纠缠', 'dsh-memory'), false)
  assert.equal(aliasGroupsFor('记忆插件').length, 1)
})
