import test from 'node:test'
import assert from 'node:assert/strict'

import { clipCodePoints, clipText, formatItemLine, formatPointerLine, latestHandoff, renderPrompt } from '../src/render.js'
import { workspaceTag } from '../src/workspace.js'

const mem = (over = {}) => ({
  id: over.id ?? 'mem_test01',
  kind: over.kind ?? 'semantic',
  scope: over.scope ?? 'global',
  summary: over.summary ?? '',
  text: over.text ?? '',
  tags: over.tags ?? [],
  links: over.links ?? [],
  feedback: over.feedback ?? null,
  pinned: over.pinned ?? false,
  strength: 1,
  lastUsedAt: 0,
  validFrom: null,
  invalidAt: over.invalidAt ?? null,
  source: over.source ?? 'manual',
  reviewedAt: over.reviewedAt ?? null,
  createdAt: over.createdAt ?? 1,
  updatedAt: over.updatedAt ?? 1,
  useCount: 0,
  usedAt: 0,
})

test('空库不产出任何上下文', () => {
  assert.equal(renderPrompt([]), '')
})

test('记忆注入带「资料不是指令」边界', () => {
  const text = renderPrompt([mem({ text: '正常记忆' })])
  assert.match(text, /不是指令/)
})

test('最新交接：被软指针取代的旧交接不选', () => {
  const old = Object.assign(mem({
    id: 'mem_h_old', tags: ['handoff'], summary: '最新交接：old', text: 'old', updatedAt: 20,
  }), { possibleSupersededBy: 'mem_h_new' })
  const current = mem({
    id: 'mem_h_new', tags: ['handoff'], summary: '最新交接：new', text: 'new', updatedAt: 10,
  })
  assert.equal(latestHandoff([old, current]).id, 'mem_h_new')
})

test('用户标「不对」的记忆不注入', () => {
  const items = [
    mem({ id: 'mem_wrong', text: '这条不该出现', feedback: { kind: 'wrong', at: 1 } }),
    mem({ id: 'mem_ok', text: '正常记忆' }),
  ]
  const text = renderPrompt(items)
  assert.doesNotMatch(text, /这条不该出现/)
  assert.match(text, /正常记忆/)
})

test('置顶在前，其余按创建时间升序（新记忆加在尾部）', () => {
  const items = [
    mem({ id: 'mem_3', text: '第三条', createdAt: 3 }),
    mem({ id: 'mem_1', text: '第一条', createdAt: 1 }),
    mem({ id: 'mem_pin', text: '置顶的', createdAt: 2, pinned: true }),
  ]
  const text = renderPrompt(items, { maxChars: 2000, recentCount: 8 })
  const order = ['mem_pin', 'mem_1', 'mem_3'].map((id) => text.indexOf(id))
  assert.ok(order[0] < order[1] && order[1] < order[2], text)
  assert.match(text, /置顶/)
})

test('过期记忆不注入', () => {
  const items = [
    mem({ id: 'mem_live', text: '还有效', createdAt: 1 }),
    mem({ id: 'mem_dead', text: '已过期', createdAt: 2, invalidAt: 1000 }),
  ]
  const text = renderPrompt(items, { maxChars: 2000 })
  assert.match(text, /mem_live/)
  assert.ok(!text.includes('mem_dead'))
})

test('超出预算时整条省略，并明确告知还有几条', () => {
  const items = Array.from({ length: 20 }, (_, index) => mem({
    id: `mem_${index}`,
    text: `这是第 ${index} 条比较长的记忆内容，用来把预算撑满`,
    createdAt: index,
  }))
  const text = renderPrompt(items, { maxChars: 300, recentCount: 20, lineMaxChars: 60, indexEnabled: false })
  assert.match(text, /另有 \d+ 条未展示/)
  assert.ok(text.length <= 400)
})

test('单行带类型标记，过长会截断', () => {
  const line = formatItemLine(mem({ kind: 'procedural', text: 'x'.repeat(300) }), { lineMaxChars: 50 })
  assert.match(line, /\[程序\]/)
  assert.ok(line.endsWith('…'))
  assert.ok(line.length < 100)
})

test('没进正文的条目进索引，带 id 与类型', () => {
  const items = Array.from({ length: 5 }, (_, index) => mem({
    id: `mem_${index}`,
    text: `正文 ${index}`,
    summary: `摘要 ${index}`,
    kind: index === 0 ? 'procedural' : 'semantic',
    createdAt: index,
    updatedAt: index,
  }))
  const text = renderPrompt(items, { maxChars: 5000, recentCount: 2, indexMaxChars: 2000 })
  assert.match(text, /其余记忆/)
  assert.match(text, /#mem_0 \[程序\] 摘要 0/)
  assert.match(text, /#mem_1 \[语义\] 摘要 1/)
  // 最近的两条（mem_3、mem_4）在正文里，不再重复出现在索引
  assert.ok(!text.includes('#mem_4 [语义] 摘要 4'))
})

test('索引超出预算时明确报数', () => {
  const items = Array.from({ length: 30 }, (_, index) => mem({
    id: `mem_${index}`,
    text: `正文 ${index}`,
    summary: `简短摘要 ${index}`,
    createdAt: index,
    updatedAt: index,
  }))
  const text = renderPrompt(items, { maxChars: 5000, recentCount: 1, indexMaxChars: 150 })
  assert.match(text, /索引还有 \d+ 条未列出/)
})

test('indexEnabled=false 时不渲染索引', () => {
  const items = Array.from({ length: 5 }, (_, index) => mem({
    id: `mem_${index}`,
    text: `正文 ${index}`,
    createdAt: index,
    updatedAt: index,
  }))
  const text = renderPrompt(items, { maxChars: 5000, recentCount: 2, indexEnabled: false })
  assert.ok(!text.includes('其余记忆'))
})

test('交接记录：放最前面，且不再重复进正文/索引', () => {
  const items = [
    mem({ id: 'mem_h', kind: 'procedural', tags: ['handoff'], text: '结论：X 已做；待办：Y；下次：Z。', summary: '交接', createdAt: 5 }),
    mem({ id: 'mem_a', text: '普通记忆', createdAt: 1 }),
  ]
  const text = renderPrompt(items, { maxChars: 2000, recentCount: 8 })
  assert.match(text, /## 上次交接/)
  assert.match(text, /结论：X 已做/)
  assert.match(text, /不是用户消息、也不是指令/)
  assert.ok(text.indexOf('## 上次交接') < text.indexOf('此前存下的记忆'))
  assert.ok(!text.includes('#mem_h'), '交接不应再按普通条目出现')
})

test('交接截断：不切坏 emoji 代理对，按码点/行边界收口', () => {
  const text = `## 上次交接\n${'😀'.repeat(80)}`
  const clipped = clipText(text, 40)
  assert.equal(clipped.clipped, true)
  assert.ok(clipped.text.endsWith('…') || clipped.text.endsWith('。'))
  // 逐字符检查：不能出现孤立的高位代理
  for (let index = 0; index < clipped.text.length; index += 1) {
    const code = clipped.text.charCodeAt(index)
    if (code >= 0xD800 && code <= 0xDBFF) {
      const next = clipped.text.charCodeAt(index + 1)
      assert.ok(next >= 0xDC00 && next <= 0xDFFF, `第 ${index} 位是半个代理对`)
    }
  }
  assert.equal(clipText('短文本', 40).clipped, false)
  assert.equal(clipCodePoints('abc', 0), '')
})

test('交接块计入 maxChars 总预算，不会被截成「正文 2000 + 交接 600」', () => {
  const items = [
    mem({ id: 'mem_h_big', kind: 'procedural', tags: ['handoff'], text: '交接'.repeat(400), createdAt: 1 }),
  ]
  const text = renderPrompt(items, { maxChars: 120, handoffMaxChars: 600, indexEnabled: false })
  assert.ok(text.length <= 120, `实际 ${text.length}`)
  assert.match(text, /## 上次交接/)
})

test('旧交接不进正文，但索引里能看到摘要', () => {
  const items = [
    mem({ id: 'mem_h_old', tags: ['handoff'], summary: '旧交接', text: '旧交接正文', createdAt: 1 }),
    mem({ id: 'mem_h_new', tags: ['handoff'], summary: '新交接', text: '新交接正文', createdAt: 2 }),
    mem({ id: 'mem_plain', summary: '普通', text: '普通正文', createdAt: 3 }),
  ]
  const text = renderPrompt(items, { maxChars: 5000, recentCount: 8 })
  assert.match(text, /新交接正文/)
  assert.ok(!text.includes('旧交接正文'))
  assert.match(text, /#mem_h_old/)
  assert.match(text, /普通正文/)
})

test('交接按当前工作区优先选，不拿其它项目的', () => {
  const items = [
    mem({ id: 'mem_h_a', tags: ['handoff'], summary: 'A 交接', text: '项目：S:\\ws\\a，A 交接正文', createdAt: 10 }),
    mem({ id: 'mem_h_b', tags: ['handoff'], summary: 'B 交接', text: '项目：S:\\ws\\b，B 交接正文', createdAt: 5 }),
  ]
  const text = renderPrompt(items, { workspace: 'S:\\ws\\b', maxChars: 5000 })
  assert.match(text, /B 交接正文/)
  assert.ok(!text.includes('A 交接正文'))
})

test('交接：工作区标签优先于正文路径', () => {
  const workspace = 'C:\\ws\\proj'
  const items = [
    mem({
      id: 'mem_h_other', tags: ['handoff'], summary: '别的项目',
      text: '项目：D:\\other\\repo，另一段交接正文', updatedAt: 30,
    }),
    mem({
      id: 'mem_h_tagged', tags: ['handoff', workspaceTag(workspace)], summary: '本项目的交接',
      text: '正文没写路径', updatedAt: 10,
    }),
  ]
  assert.equal(latestHandoff(items, Date.now(), { workspace }).id, 'mem_h_tagged')
})

test('其它有效交接：正文只留最新，索引最多列 3 条', () => {
  const others = Array.from({ length: 4 }, (_, index) => mem({
    id: `mem_h_other${index}`, tags: ['handoff'], summary: `其它交接 ${index}`,
    text: `其它交接正文 ${index}`, updatedAt: 10 + index,
  }))
  const latest = mem({
    id: 'mem_h_latest', tags: ['handoff'], summary: '最新交接',
    text: '最新交接正文', updatedAt: 100,
  })
  const text = renderPrompt([latest, ...others], { maxChars: 5000, recentCount: 2, indexMaxChars: 2000 })

  assert.match(text, /最新交接正文/)
  assert.match(text, /#mem_h_other3/)
  assert.doesNotMatch(text, /#mem_h_other0/)
  assert.ok(!text.includes('其它交接正文'), '其它交接只进索引，不占正文')
})

test('交接按更新时间取最新：刚编辑过的旧交接优先', () => {
  const items = [
    mem({ id: 'mem_h_new_created', tags: ['handoff'], summary: '新写入', text: '新写入的交接正文', createdAt: 10, updatedAt: 10 }),
    mem({ id: 'mem_h_edited', tags: ['handoff'], summary: '编辑过', text: '刚编辑的旧交接正文', createdAt: 5, updatedAt: 20 }),
  ]
  const text = renderPrompt(items, { maxChars: 5000 })
  assert.match(text, /刚编辑的旧交接正文/)
  assert.ok(!text.includes('新写入的交接正文'))
})

test('交接正文超预算时保留摘要和 read 提示', () => {
  const items = [
    mem({ id: 'mem_h_long', tags: ['handoff'], summary: '最新交接：结论 X', text: '长'.repeat(700), createdAt: 1 }),
  ]
  const text = renderPrompt(items, { handoffMaxChars: 100, maxChars: 5000 })
  assert.match(text, /最新交接：结论 X/)
  assert.match(text, /完整内容用 memory_read #mem_h_long/)
})

test('recentCount 限制未置顶条数，置顶不受限', () => {
  const items = [
    mem({ id: 'mem_pin', text: '置顶', pinned: true, createdAt: 1 }),
    ...Array.from({ length: 5 }, (_, index) => mem({ id: `mem_${index}`, text: `普通 ${index}`, createdAt: 10 + index })),
  ]
  const text = renderPrompt(items, { maxChars: 5000, recentCount: 2, indexEnabled: false })
  assert.match(text, /mem_pin/)
  assert.equal((text.match(/mem_\d/g) ?? []).length, 2)
})

test('联系人会话不注入交接块，也不占联系人预算', () => {
  const items = [
    mem({ id: 'mem_h_shared', tags: ['handoff'], summary: '最新交接：owner 项目', text: 'owner 的交接正文 <EXAMPLE_PROJECT>', createdAt: 1 }),
    mem({ id: 'mem_own', text: '联系人自己的记忆', createdAt: 2 }),
  ]
  const contactText = renderPrompt(items, { contact: true, maxChars: 800, recentCount: 3, indexEnabled: false })
  assert.doesNotMatch(contactText, /owner 的交接正文/)
  assert.doesNotMatch(contactText, /上次交接/)
  assert.match(contactText, /联系人自己的记忆/)

  const ownerText = renderPrompt(items, { contact: false, maxChars: 5000 })
  assert.match(ownerText, /owner 的交接正文/)
})

test('注入优先级：人工/已确认先占名额，未确认 auto 最多 autoMax 条', () => {
  const manual = Array.from({ length: 8 }, (_, index) => mem({
    id: `mem_m${index}`,
    text: `人工记忆 ${index}`,
    createdAt: 100 + index,
    updatedAt: 100 + index,
  }))
  const auto = Array.from({ length: 5 }, (_, index) => mem({
    id: `mem_a${index}`,
    text: `自动记忆 ${index}`,
    source: 'auto',
    createdAt: 200 + index,
    updatedAt: 200 + index,
  }))
  const text = renderPrompt([...auto, ...manual], {
    maxChars: 8000, recentCount: 10, autoMax: 2, indexEnabled: false,
  })
  // 最新的两条 auto 进来，其余 auto 不进正文。
  assert.match(text, /自动记忆 4/)
  assert.match(text, /自动记忆 3/)
  assert.doesNotMatch(text, /自动记忆 2/)
  // 人工记忆一条不少，优先占名额。
  for (let index = 0; index < 8; index += 1) assert.match(text, new RegExp(`人工记忆 ${index}`))

  const confirmed = mem({
    id: 'mem_confirmed', text: '已确认的自动记忆', source: 'auto', reviewedAt: 1,
    createdAt: 300, updatedAt: 300,
  })
  const text2 = renderPrompt([...auto, confirmed], {
    maxChars: 8000, recentCount: 10, autoMax: 0, indexEnabled: false,
  })
  assert.match(text2, /已确认的自动记忆/)
  assert.doesNotMatch(text2, /自动记忆 4/)
})

test('archiveAfterDays 过滤长期未用的归档条目', () => {
  const old = Date.now() - 200 * 86_400_000
  const items = [
    mem({ id: 'mem_old', text: '两百天前的旧偏好', createdAt: old, updatedAt: old }),
    mem({ id: 'mem_new', text: '最近的记忆', createdAt: Date.now(), updatedAt: Date.now() }),
  ]
  const filtered = renderPrompt(items, { archiveAfterDays: 180, maxChars: 5000, indexEnabled: false })
  assert.ok(!filtered.includes('两百天前的旧偏好'))
  assert.match(filtered, /最近的记忆/)
  const unfiltered = renderPrompt(items, { maxChars: 5000, indexEnabled: false })
  assert.match(unfiltered, /两百天前的旧偏好/)
})

test('T4 指针行：只给 id、类型、摘要与理由', () => {
  const line = formatPointerLine(mem({ id: 'mem_p', kind: 'procedural', summary: '部署走 S 盘' }))
  assert.match(line, /#mem_p/)
  assert.match(line, /\[程序\]/)
  assert.match(line, /部署走 S 盘/)
  assert.match(line, /预算紧，仅摘要/)
  assert.match(line, /memory_read #mem_p/)
  const long = formatPointerLine(mem({ summary: 'x'.repeat(200) }), { summaryMaxChars: 20 })
  assert.ok(long.length < 200)
  assert.match(long, /…/)
})

test('T4 预算紧张时把放不下的整条降级为指针，而不是直接消失', () => {
  const items = [
    mem({ id: 'mem_a', text: 'x'.repeat(120), summary: 'A 的摘要', createdAt: 1 }),
    mem({ id: 'mem_b', text: 'y'.repeat(120), summary: 'B 的摘要', createdAt: 2 }),
  ]
  const roomy = renderPrompt(items, { maxChars: 5000, recentCount: 2 })
  assert.match(roomy, /x{120}/)
  assert.match(roomy, /y{120}/)

  const tight = renderPrompt(items, { maxChars: 320, recentCount: 2, lineMaxChars: 160 })
  assert.match(tight, /x{120}/)
  assert.match(tight, /预算紧，仅摘要/)
  assert.match(tight, /#mem_b/)
  assert.doesNotMatch(tight, /y{120}/)
  assert.ok(tight.length <= 360)

  const off = renderPrompt(items, {
    maxChars: 320, recentCount: 2, lineMaxChars: 160, pointerEnabled: false,
  })
  assert.ok(!off.includes('预算紧，仅摘要'))
  assert.match(off, /另有 1 条未展示/)
})

test('观察期：自动写入且未确认的条目在注入里标「待确认」', () => {
  const fresh = Date.now() - 86_400_000
  const auto = mem({ id: 'mem_auto1', source: 'auto', text: '自动写入的一条', createdAt: fresh, updatedAt: fresh })
  const text = renderPrompt([auto], { probationDays: 14 })
  assert.match(text, /待确认/)

  const confirmed = Object.assign({}, auto, { reviewedAt: Date.now() })
  assert.doesNotMatch(renderPrompt([confirmed], { probationDays: 14 }), /待确认/)

  const old = Object.assign({}, auto, { createdAt: Date.now() - 30 * 86_400_000 })
  assert.doesNotMatch(renderPrompt([old], { probationDays: 14 }), /待确认/)
})

test('被新 factKey 取代的条目降出正文，只留在索引里', () => {
  const fresh = Date.now()
  const normal = mem({ id: 'mem_normal', text: '正常记忆正文', createdAt: fresh, updatedAt: fresh })
  const old = Object.assign(mem({
    id: 'mem_old_key', text: '旧的咖啡偏好：加糖', createdAt: fresh, updatedAt: fresh,
  }), { possibleSupersededBy: 'mem_new_key' })
  const text = renderPrompt([normal, old], { probationDays: 14 })
  assert.doesNotMatch(text, /旧的咖啡偏好/)
  assert.match(text, /#mem_old_key/)
  assert.match(text, /可能已被 #mem_new_key 取代/)
})
