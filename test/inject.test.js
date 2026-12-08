import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSettingsStore } from '../src/settings.js'
import { createPersonaStore } from '../src/personas.js'
import { createSessionStore } from '../src/sessions.js'
import { moodTextFor, personaFor, personaPartsFor } from '../src/inject.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-inject-'))
  const settings = createSettingsStore(join(dir, 'settings.json'))
  const personas = createPersonaStore(join(dir, 'personas.json'))
  const sessions = createSessionStore(join(dir, 'sessions.json'))
  const persona = personas.add({ name: '搭档', text: '你是一个务实的工程搭档。' })
  settings.set({ persona: { activeId: persona.id } })
  return { settings, personas, sessions, persona }
}

test('情绪段：owner/联系人按开关注入，基线/群聊/关闭为空', () => {
  const now = 1_760_000_000_000
  const baseMood = {
    enabled: true,
    inject: true,
    owner: { enabled: true },
    contacts: { enabled: true },
    halfLifeHours: { v: 12, a: 2, d: 6 },
    baseline: { v: 0, a: 0.25, d: 0 },
    promptMaxChars: 120,
  }
  const settings = { get: () => ({ mood: baseMood }) }
  const moodStore = {
    get: (principal) => ((principal === 'owner' || principal === 'contact:wxid_a')
      ? { v: 0.5, a: 0.5, d: 0, updatedAt: now, holdUntil: 0 }
      : null),
  }
  const principalFor = (id) => (id === 'owner-s' ? 'owner' : id === 'room-s' ? 'room:1' : 'contact:wxid_a')

  assert.match(moodTextFor('owner-s', { settings, moodStore, principalFor, now: () => now }), /你现在的心情/)
  assert.match(moodTextFor('owner-s', { settings, moodStore, principalFor, now: () => now + 60 * 60_000 }), /开心/)
  assert.match(moodTextFor('contact-s', { settings, moodStore, principalFor, now: () => now }), /你现在的心情/)
  assert.equal(moodTextFor('room-s', { settings, moodStore, principalFor, now: () => now }), '')
  assert.equal(moodTextFor('contact-s', {
    settings: { get: () => ({ mood: { ...baseMood, contacts: { enabled: false } } }) },
    moodStore, principalFor, now: () => now,
  }), '')
  assert.equal(moodTextFor('owner-s', {
    settings: { get: () => ({ mood: { ...baseMood, enabled: false } }) },
    moodStore, principalFor, now: () => now,
  }), '')
  assert.equal(moodTextFor('owner-s', {
    settings: { get: () => ({ mood: { ...baseMood, owner: { enabled: false } } }) },
    moodStore, principalFor, now: () => now,
  }), '')
})

test('总开关关掉：不注入', async () => {
  const { settings, personas, sessions } = await setup()
  settings.set({ persona: { enabled: false } })
  assert.equal(personaFor('s1', { settings, personas, sessions }), '')
})

test('没绑定会话时按 defaultMode：默认 normal 不注入', async () => {
  const { settings, personas, sessions } = await setup()
  assert.equal(personaFor('s1', { settings, personas, sessions }), '')
})

test('defaultMode=persona 时，未绑定会话也注入 active 人格', async () => {
  const { settings, personas, sessions, persona } = await setup()
  settings.set({ persona: { defaultMode: 'persona' } })
  assert.equal(personaFor('s1', { settings, personas, sessions }), persona.text)
})

test('会话绑定优先于默认模式', async () => {
  const { settings, personas, sessions, persona } = await setup()
  sessions.set('s1', 'persona')
  assert.equal(personaFor('s1', { settings, personas, sessions }), persona.text)

  sessions.set('s2', 'normal')
  settings.set({ persona: { defaultMode: 'persona' } })
  assert.equal(personaFor('s2', { settings, personas, sessions }), '')
})

test('activeId 悬空时回落到 personas.active()，不让 owner 人格静默消失', async () => {
  const { settings, personas, sessions, persona } = await setup()
  settings.set({ persona: { activeId: 'p_deleted', defaultMode: 'persona' } })
  assert.equal(personaFor('s1', { settings, personas, sessions }), persona.text)
})

test('联系人借用 owner 人格时只注入身份底稿，不继承 owner 的 style/traits/state', async () => {
  const { settings, personas, sessions, persona } = await setup()
  settings.set({ persona: { activeId: persona.id } })
  personas.addTraits(persona.id, [
    { section: 'style', text: '主人专用：先给结论', confidence: 0.95 },
    { section: 'state', text: '主人最近在赶发布', confidence: 0.9 },
  ])
  const contacts = {
    get: (id) => (id === 'wechat-a'
      ? { sessionId: 'wechat-a', wxid: 'wxid_a', kind: 'contact', personaId: persona.id }
      : null),
  }
  sessions.set('wechat-a', 'persona', persona.id)
  const parts = personaPartsFor('wechat-a', {
    settings, personas, sessions, contacts, isContact: (id) => id === 'wechat-a',
  })
  assert.equal(parts.text, persona.text)
  assert.equal(parts.state, '')
  assert.doesNotMatch(parts.text, /主人专用|赶发布/)
})

test('绑定里指定了 personaId 时用那一个', async () => {
  const { settings, personas, sessions } = await setup()
  const other = personas.add({ name: '另一个', text: '另一个人格正文。' })
  sessions.set('s1', 'persona', other.id)
  assert.equal(personaFor('s1', { settings, personas, sessions }), other.text)
})

test('没有 sessionId 或没有 active 人格时返回空', async () => {
  const { settings, personas, sessions } = await setup()
  assert.equal(personaFor(null, { settings, personas, sessions }), '')
  settings.set({ persona: { activeId: '' } })
  personas.setActive('')
  settings.set({ persona: { defaultMode: 'persona' } })
  assert.equal(personaFor('s1', { settings, personas, sessions }), '')
})

test('注入拆两段：稳定段不含 state，状态段只含 state', async () => {
  const { settings, personas, sessions, persona } = await setup()
  settings.set({ persona: { defaultMode: 'persona' } })
  personas.addTraits(persona.id, [
    { section: 'style', text: '先说结论', confidence: 0.9 },
    { section: 'state', text: '最近在赶发布', confidence: 0.8 },
  ])
  const parts = personaPartsFor('s1', { settings, personas, sessions })
  assert.match(parts.text, /先说结论/)
  assert.doesNotMatch(parts.text, /最近在赶发布/)
  assert.equal(parts.state, '【状态】\n- 最近在赶发布')
  assert.equal(personaFor('s1', { settings, personas, sessions }), parts.text)
})

test('注入预算：规则多时先裁低优先级，底稿保留', async () => {
  const { settings, personas, sessions, persona } = await setup()
  settings.set({ persona: { defaultMode: 'persona', injectMaxChars: 200 } })
  personas.addTraits(persona.id, [
    { section: 'style', text: '甲'.repeat(80), confidence: 0.9 },
    { section: 'traits', text: '乙'.repeat(80), confidence: 0.8 },
    { section: 'traits', text: '丙'.repeat(80), confidence: 0.7 },
  ])
  const parts = personaPartsFor('s1', { settings, personas, sessions })
  assert.match(parts.text, /你是一个务实的工程搭档/)
  assert.ok(parts.text.length <= 200)
  assert.match(parts.text, /甲/)
  assert.doesNotMatch(parts.text, /丙/)
})

test('群聊只注入群角色：不继承 owner 人格，也不注入状态段', async () => {
  const { settings, personas, sessions, persona } = await setup()
  settings.set({ persona: { defaultMode: 'persona' } })
  const room = {
    sessionId: 'wechat-room', wxid: 'room@chatroom', kind: 'room', name: '测试群',
    personaId: persona.id, personaEnabled: true,
  }
  const contacts = {
    get: (id) => (id === 'wechat-room' ? room : null),
    list: () => [room],
    upsert: () => {},
  }
  sessions.set('wechat-room', 'persona', persona.id)
  const parts = personaPartsFor('wechat-room', {
    settings, personas, sessions, contacts, isContact: () => true,
  })
  // 0.27：群有默认固定角色，但绝不继承 owner 的底稿/规则。
  assert.match(parts.text, /微信群助手/)
  assert.match(parts.text, /只回 @/)
  assert.doesNotMatch(parts.text, /务实的工程搭档/)
  assert.equal(parts.state, '')
  assert.equal(personas.list().filter((item) => item.principal === 'room:room@chatroom').length, 1)
})

test('联系人默认注入轻角色：没绑定也会生成；personaEnabled=false 不注入', async () => {
  const { settings, personas, sessions } = await setup()
  const entry = {
    sessionId: 'wechat-a', wxid: 'wxid_a', kind: 'contact', name: '阿甲', personaEnabled: true,
  }
  const contacts = {
    get: (id) => (id === 'wechat-a' ? entry : null),
    list: () => [entry],
    upsert: () => {},
  }
  const parts = personaPartsFor('wechat-a', {
    settings, personas, sessions, contacts, isContact: (id) => id === 'wechat-a',
  })
  assert.match(parts.text, /阿甲/)
  assert.match(parts.text, /聊天搭子/)
  assert.match(parts.text, /不假装人类/)
  // 不能继承 owner 当前人格的底稿。
  assert.doesNotMatch(parts.text, /务实的工程搭档/)
  assert.equal(parts.state, '')
  const created = personas.list().find((item) => item.principal === 'contact:wxid_a')
  assert.ok(created)
  assert.equal(created.presetId, 'preset_default_light')

  entry.personaEnabled = false
  assert.equal(personaFor('wechat-a', {
    settings, personas, sessions, contacts, isContact: (id) => id === 'wechat-a',
  }), '')
})

test('文件传输助手按 owner 处理：不生成子助手轻角色', async () => {
  const { settings, personas, sessions } = await setup()
  const entry = { sessionId: 'wechat-file', wxid: 'filehelper', kind: 'contact', name: '文件传输助手' }
  const contacts = { get: () => entry, list: () => [entry], upsert: () => {} }
  const parts = personaPartsFor('wechat-file', {
    settings, personas, sessions, contacts,
    // principalOf 把 filehelper 判成 owner，所以这里 isContact=false。
    isContact: () => false,
  })
  assert.deepEqual(parts, { text: '', state: '' })
  assert.equal(personas.list().length, 1, '只有 setup 建的那一条 owner 人格')
})

test('群角色默认生成；群注入开关可关', async () => {
  const { settings, personas, sessions } = await setup()
  const room = {
    sessionId: 'wechat-room', wxid: 'room@chatroom', kind: 'room', name: '测试群', personaEnabled: true,
  }
  const contacts = {
    get: (id) => (id === 'wechat-room' ? room : null),
    list: () => [room],
    upsert: () => {},
  }
  const deps = { settings, personas, sessions, contacts, isContact: () => true }
  const parts = personaPartsFor('wechat-room', deps)
  assert.match(parts.text, /测试群/)
  assert.match(parts.text, /不站队/)
  assert.equal(parts.state, '')

  room.personaEnabled = false
  assert.equal(personaFor('wechat-room', deps), '')

  room.personaEnabled = true
  settings.set({ persona: { rooms: { enabled: false } } })
  assert.equal(personaFor('wechat-room', deps), '')
})
