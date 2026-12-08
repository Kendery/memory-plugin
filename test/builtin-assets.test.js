import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  loadAssetManifest,
  normalizeAssetPath,
  readBuiltinAsset,
  verifyBuiltinAssets,
  assetSummary,
} from '../src/builtin-assets.js'
import { createPersonaStore } from '../src/personas.js'
import { ensureContactPersona } from '../src/contact-persona.js'
import { cardDigest, lightPersonaText, presetCards } from '../src/persona-presets.js'
import { inspectPresetPersonas, refreshPresetPersonas } from '../src/persona-preset-refresh.js'

test('内置资产 manifest：全部文件存在且 hash 一致', () => {
  const manifest = loadAssetManifest()
  assert.equal(manifest.format, 'dsh-memory-assets')
  assert.ok(manifest.files.length >= 2)
  const status = verifyBuiltinAssets()
  assert.equal(status.ok, true)
  assert.equal(status.manifest, true)
  assert.equal(status.total, manifest.files.length)
  assert.equal(status.verified, status.total)
  assert.deepEqual(status.missing, [])
  assert.deepEqual(status.mismatched, [])
  assert.deepEqual(status.unexpected, [])
  assert.equal(assetSummary().ok, true)

  const cards = readBuiltinAsset('docs/persona-cards.json')
  assert.equal(cards.verified, true)
  assert.ok(cards.bytes > 1000)
  const bundles = verifyBuiltinAssets({ prefix: 'bundles' })
  assert.equal(bundles.ok, true)
  assert.ok(bundles.total >= 1)
})

test('资产路径白名单：拒绝越界、绝对路径、盘符、非白名单根与保留名', () => {
  assert.equal(normalizeAssetPath('bundles/cordis.patch.yml'), 'bundles/cordis.patch.yml')
  assert.equal(normalizeAssetPath('docs\\persona-cards.json'), 'docs/persona-cards.json')
  for (const bad of [
    '../secret', 'docs/../../x', '/etc/passwd', '//host/share', 'C:/windows/x', 'src/index.js',
    'docs/CON', 'py/COM1.py', '', 'docs//x', 'docs/./x',
  ]) {
    assert.throws(
      () => normalizeAssetPath(bad),
      (error) => String(error?.code ?? '').startsWith('asset-path-'),
      `应拒绝：${bad}`,
    )
  }
  assert.throws(() => readBuiltinAsset('src/index.js'), /白名单根目录/)
  assert.throws(() => readBuiltinAsset('bundles/not-there.yml'), /manifest/)
})

test('预设卡基线：未修改的默认人格可刷新，改过的和无基线的不动', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-presets-'))
  const personas = createPersonaStore(join(dir, 'personas.json'))
  const entries = [
    { sessionId: 'wechat-a', wxid: 'wxid_a', name: '小A', kind: 'contact' },
    { sessionId: 'wechat-b', wxid: 'wxid_b', name: '小B', kind: 'contact' },
    { sessionId: 'wechat-c', wxid: 'wxid_c', name: '小C', kind: 'contact' },
  ]
  const contacts = {
    list: () => entries,
    upsert: (sessionId, patch) => {
      const entry = entries.find((item) => item.sessionId === sessionId)
      if (entry) Object.assign(entry, patch)
      return entry
    },
  }
  const settings = { get: () => ({ persona: { contacts: { defaultLight: true } } }) }

  const clean = ensureContactPersona({ personas, contacts, settings, entry: entries[0] })
  assert.ok(clean.presetHash)
  assert.ok(clean.presetTextHash)
  const custom = ensureContactPersona({ personas, contacts, settings, entry: entries[1] })
  personas.update(custom.id, { text: '这是我手写的相处方式，不要覆盖。' })
  const noBaseline = personas.add({
    name: '无基线段', text: '老版本生成的人格', principal: 'contact:wxid_c', presetId: 'preset_default_light',
  })

  const card = presetCards().find((item) => item.id === 'preset_default_light')
  const upgraded = { ...card, persona: `${card.persona}（新版默认卡）` }
  const before = inspectPresetPersonas({ personas, contacts, cards: [upgraded] })
  assert.equal(before.total, 3)
  assert.equal(before.canRefresh, 1)
  const cleanRow = before.items.find((item) => item.id === clean.id)
  assert.equal(cleanRow.cardChanged, true)
  assert.equal(cleanRow.edited, false)
  assert.equal(cleanRow.canRefresh, true)
  const customRow = before.items.find((item) => item.id === custom.id)
  assert.equal(customRow.status, 'edited')
  assert.equal(customRow.canRefresh, false)
  const baseRow = before.items.find((item) => item.id === noBaseline.id)
  assert.equal(baseRow.status, 'no-baseline')
  assert.equal(baseRow.canRefresh, false)

  const result = refreshPresetPersonas({ personas, contacts, cards: [upgraded] })
  assert.equal(result.updated, 1)
  assert.deepEqual(result.ids, [clean.id])
  const refreshed = personas.get(clean.id)
  assert.equal(refreshed.text, lightPersonaText(entries[0], upgraded))
  assert.equal(refreshed.presetHash, cardDigest(upgraded))
  assert.equal(personas.get(custom.id).text, '这是我手写的相处方式，不要覆盖。')
  assert.equal(personas.get(noBaseline.id).text, '老版本生成的人格')

  const after = inspectPresetPersonas({ personas, contacts, cards: [upgraded] })
  assert.equal(after.canRefresh, 0)
  assert.equal(after.items.find((item) => item.id === clean.id).status, 'unchanged')
})
