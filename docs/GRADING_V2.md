# 检索分级 v2 方案

> 状态：v0.9.0 语义增强与等级筛选、v0.9.1 交接治理、v0.10 P1（正反馈/别名/裁决/合并）、v0.11 评测与证据/搜索收尾均已完成（2026-11-10）；检索分级 v2 主线收尾
>
> 目标版本：v0.8（核心/界面/评测/证据反馈）+ v0.9（语义与 UI 收尾）

## 1. 为什么升级

v0.7.2 的分级只用了四类信号：

- `score`（searchItems 的聚合分）
- `matchedBy`（摘要 / 正文命中）
- `updatedAt`（30 / 90 天阈值）
- `source`（auto 降一级）

实测后暴露的问题：

1. **score 不是 0–1 分**：多词命中时常见 2–4 分，`score ≥ 0.75` 几乎不是门槛；
2. **只测“够不够强”，不测“是不是当前口径”**：旧版本的项目状态、旧交接也会被判“可引用”；
3. **auto 一刀切降级**：高质量自动巩固和低质量自动提炼被同等对待；
4. **没有取代关系**：旧交接、旧决定不会被“新交接/新决定”覆盖；
5. **没有查询意图**：问“现在”与问“以前”使用同一套时效规则；
6. **没有 scope/来源会话信号**：当前会话、当前工作区的记忆和全局记忆同权；
7. **分级只在工具/API**，管理页还看不到。

升级方向不是“更复杂的模型”，而是**把检索证据拆开、逐项计分，并让等级解释得清**。

## 2. 目标与非目标

**目标**

- 每条 `memory_search` 结果给出：`grade`、`confidence`、`reasons[]`、`flags[]`；
- 三个公开等级保持不变：**可引用 / 需谨慎 / 仅联想**；
- 能识别：过期、弱匹配、自动提炼、旧交接、可能重复/冲突、跨 scope；
- 查询意图影响时效判断（“现在” vs “以前”）；
- 纯规则、无额外模型调用，单次检索仍是本地计算；
- 不新增必填存储字段，旧数据无需迁移。

**非目标**

- 不判断语义真假（只判断证据强弱与时效）；
- 不做向量检索、不引入 LLM 裁判；
- 不自动删除或改写记忆；
- 不把“可引用”变成事实保证。

## 3. 核心设计

### 3.1 先把 score 拆成特征

`searchItems()` 在返回 `score` 的同时返回 `features`，分级只读特征，不再猜聚合分：

```js
features: {
  queryTokens,       // 查询词元数
  summaryCoverage,   // 0–1，摘要+标签覆盖
  bodyCoverage,      // 0–1，正文覆盖
  charCoverage,      // 0–1，汉字兜底覆盖
  exact,             // 是否精确子串
  pinned,            // 置顶
  ageDays,           // 距 updatedAt 天数
}
```

`score` 保留，向后兼容；排序暂时不变。

### 3.2 证据权重（source）

| 来源 | 权重 | 说明 |
|---|---|---|
| `chat` / `manual` | 1.00 | 用户明确表达或页面手写 |
| `import` | 0.80 | 来自导出/迁移，来源可能旧 |
| `auto` | 0.60 | 自动提炼，未人工确认 |
| 快照（tag `snapshot`） | 0.20 | 归档用途，通常已失效 |

### 3.3 时效权重（kind + tag）

不同内容的“保质期”不同：

| 类型 | half-life | 说明 |
|---|---|---|
| `procedural` | 365 天 | 做法、流程通常稳定 |
| `semantic` | 180 天 | 事实/偏好，可能变化 |
| `episodic` | 60 天 | 一次发生的事，时效强 |
| tag `handoff` | 14 天 | 交接天然会被下一次交接取代 |
| tag `state` / `status` | 7 天 | 临时状态，过期快 |
| tag `snapshot` | 0 | 直接按失效处理 |

`freshness = exp(-ageDays / halfLife)`，夹在 0–1。

### 3.4 查询意图（intent）

从查询文本判断：

- `current`：现在 / 目前 / 当前 / 最新 / 最近 / 今天 / 这周 / 本月；
- `historical`：以前 / 当时 / 历史 / 过去 / 旧 / 原来 / 曾经；
- `neutral`：其余。

意图影响时效项：

- `current`：freshness 权重 ×1.25；
- `historical`：freshness 权重 ×0.75，并允许旧条目进入“需谨慎”而不是直接“仅联想”；
- `neutral`：默认。

### 3.5 scope 相关性

| 条件 | 权重 |
|---|---|
| `scope=session` 且 sessionId 是当前会话 | 1.00 |
| `scope=workspace` 且 workspace 是当前工作区 | 0.92 |
| `scope=global` | 0.78 |
| 其他可见但非当前 scope | 0.65 |

### 3.6 取代与冲突

纯规则，不需要语义模型：

- **交接取代**：同 tag `handoff`，按 `createdAt` 降序，最新一条正常评级；更早的标 `superseded`，降为「仅联想」，理由写“已被 #id 新交接取代”；
- **重复正文**：归一化正文相同的多条，最新一条正常；旧的标 `duplicate`；
- **高相似同主题**：同 `kind` + tag 交集 ≥ 1 + 摘要二元组重合 ≥ 0.6 + 旧条目超过 30 天，标 `possible-superseded`，降一级；
- **可能冲突**：两条都强匹配、同主题、更新时间相差 ≥ 1 天且关键数字/日期/否定词不同，标 `possible-conflict`，最多判「需谨慎」并提示核对原文。第一版只报告，不选边。

### 3.7 综合分

```text
queryFit  = 0.60*summaryCoverage + 0.30*bodyCoverage + 0.10*charCoverage + exactBonus
evidence  = sourceWeight * (0.55 + 0.45*freshness)
scopeFit  = scopeWeight
confidence = clamp(0.45*queryFit + 0.35*evidence + 0.20*scopeFit - penalties, 0, 1)
```

`penalties`：`superseded` −0.35、`possible-conflict` −0.20、`duplicate` −0.25、`expired` 直接归零。

### 3.8 等级映射

- **可引用**：`confidence ≥ 0.75` 且无 `expired/superseded/possible-conflict`，且 `queryFit ≥ 0.55`；
- **需谨慎**：`confidence ≥ 0.45`，或带有 `possible-conflict/possible-superseded/auto` 标记；
- **仅联想**：`confidence < 0.45`，或 `expired/superseded/weak`。

三个等级不变，避免模型理解成本；细节放进 `flags` 和 `reasons`。

## 4. 输出形状

```json
{
  "id": "mem_xxx",
  "summary": "……",
  "score": 2.4,
  "confidence": 0.81,
  "grade": "cite",
  "gradeLabel": "可引用",
  "gradeReason": "摘要强命中；7 天内；用户明确写入",
  "flags": ["summary-hit", "recent"],
  "features": { "summaryCoverage": 0.8, "bodyCoverage": 0.6, "ageDays": 7 }
}
```

渲染层：

```text
3. #mem_xxx [语义] 摘要……
   更新时间 2026-11-10｜分级：可引用（置信度 81%）
   依据：摘要强命中；7 天内；用户明确写入
```

## 5. 配置与管理页

新增设置分组：

```json
"grading": {
  "enabled": true,
  "strictness": "standard",
  "handoffHalfLifeDays": 14
}
```

- `strictness`: `loose | standard | strict`，只调整 cite/cautious 阈值；
- `handoffHalfLifeDays`: 交接标签的 half-life（默认 14，范围 1–365）；
- 管理页检索结果加等级徽标（已改为调用 API `search`，徽标带置信度，下方显示分级依据）；
- 设置页加“检索分级”开关、严格度选择与交接 half-life；
- 关闭 `enabled` 后 `memory_search` 仍能检索，但不再返回 `grade/confidence/features`，管理页也不显示徽标；
- 旧 `settings.json` 没有 `grading` 分组时，加载时自动补默认值，不需要迁移。

## 6. 测试与验收

**单元测试**

- 特征提取：summary/body/char coverage、exact、age；
- intent：current/historical/neutral；
- source 权重：chat/manual/import/auto/snapshot；
- kind half-life：procedural/semantic/episodic/handoff/state；
- superseded：最新交接 cite，旧交接 associate；
- duplicate：最新保留，旧条降级；
- conflict：两条都强匹配但标记 cautious；
- 旧数据缺字段不崩，全空时降级。

**合成数据回归**

- 用当前 25 条记忆快照 + 20 条固定查询（`test/fixtures/grading-queries-2026-11-10.json`）：
  - “最新交接” → 最新 handoff cite，旧 handoff associate；
  - “以前 P0 做了什么” → 历史条目至少 cautious；
  - “部署” → 部署记忆 cite，仅正文提及的 handoff 不越级；
  - “项目现状 / 压缩快照” → auto / 失效条目最多 cautious；
  - “v0.7.2 交接” → 不同版本条目标 `version-mismatch`，不 cite。
- 指标：
  - cite precision（被判 cite 中人工认可的比例）；
  - stale-cite rate（旧口径被判 cite 的比例）；
  - coverage（应有结果的查询命中率）；
  - missed cite / cautious fail（漏判和误降级）。
- 2026-11-10 基线：**coverage 100%、cite precision 100%、stale-cite 0、missed cite 0、cautious fail 0**。脚本：`node scripts/eval-grading.mjs`；阈值在 `test/grading-metrics.test.js`。

**验收标准**

- `scripts\win.cmd test` 全过；
- 真实查询中“旧版本项目状态”不再被判可引用；
- 最新交接优先于旧交接；
- 模型能在 memory_search 结果里看到等级、置信度和依据。

## 7. 实施阶段

### v0.8.0-dev.1（已完成）

- `score.js` 返回 `features`；
- `grade.js` 重写为特征计分；
- intent + source + half-life + handoff supersession；
- 测试与真实查询回归；
- 工具输出新字段，渲染升级。

### v0.8.0-dev.2（已完成）

- 管理页/API 展示等级徽标；
- 设置页 grading 开关与严格度；
- 旧数据兼容性测试。

### v0.8.1-dev.1（已完成）

- 固定查询集 + 评测脚本 + 指标阈值（覆盖率/可引用精度/失效引用/漏判/误降级）；
- 版本口径：不同版本标 `version-mismatch`，`v0.7.2` 可匹配 `v0.7.2-dev.2`；
- 标签精确命中 queryFit 加成；
- 交接摘要统一「最新交接：」前缀，修全角括号项目路径识别；
- 结果：coverage 100%、cite precision 100%、stale-cite 0（2026-11-10 基线）。

### v0.8.2-dev.1（已完成）

- 轻量证据链：`evidence { quote, sessionId, at }`，写入工具/API 可选带摘录，`memory_read`、管理页和导出可见；
- 有摘录的 source 权重 ×1.06（封顶 1.1），带 `has-evidence` 标记；
- 用户反馈：`wrong` → strength=0、不注入、分级仅联想；`stale` → invalidAt=now、不注入；`clear` 恢复；
- 管理页条目底部增加「不对 / 已过时 / 清除反馈」按钮。

### v0.9.0-dev.1（已完成）

- 同义词/别名命中：`记忆插件 ↔ dsh-memory`、`记日 ↔ 待办`、`记忆库 ↔ 知识库`，queryFit +0.25；
- 近重复：摘要 ≥70% 且正文 ≥90% 相似的旧条标 `duplicate`；
- 状态更新更早识别：30 天内同主题但版本/日期/计数/否定口径变化，标 `possible-superseded`；
- 冲突关键事实从摘要扩展到正文前 300 字；
- 管理页搜索增加等级筛选和分级图例。

## 8. 风险与开放问题

- 阈值仍需用真实查询校准，不能一次定死；
- 关键词意图识别会误判（“以前”出现在引用里不代表历史查询）；
- 自动提炼是否一律降级，还是按 confidence/来源细分；
- 管理页搜索已改为 API `search`，每次输入多一次请求（200ms 防抖）；数据量大时可以再加缓存；
- 证据链消息级 seq 的自动获取仍有难度，第一版先不做。

## 9. 实现备注（v0.9–v0.11）

- `queryFit = 0.6×summary + 0.3×body + 0.1×char + exact×0.15 + tagExact×0.30 + aliasHit×0.25`，结果夹在 0–1；标签精确命中和同义词别名都是强信号。
- 查询里带版本号、条目里也有版本号但前缀不兼容时标 `version-mismatch`，直接仅联想；`v0.5` 可匹配 `v0.5.0-dev.1`，`v0.7.2` 可匹配 `v0.7.2-dev.2`。
- `evidence = sourceWeight × ((1−w) + w×freshness)`，`w` 由意图决定：current `0.5625`、neutral `0.45`、historical `0.3375`。即“问现在更看新鲜度，问以前放宽时效”，而不是直接缩放 freshness。
- 可引用阈值（standard）：`confidence ≥ 0.75`、`queryFit ≥ 0.55`、`freshness ≥ 0.25`，且摘要/标签至少命中一个词元；仅正文精确命中最多「需谨慎」。
- `auto` 来源权重 0.6，最终封顶「需谨慎」；`snapshot` / `invalidAt` 到期直接「仅联想」，置信度记 0。
- 交接取代按项目路径分组：同一项目的旧交接标 `superseded`；不同项目（如 dsh-memory 与 demo-project）不互相取代。历史意图下旧交接保留「需谨慎」。
- `duplicate` 与 `possible-superseded` / `possible-conflict`：正文完全相同或高度相似（摘要≥70%、正文≥90%）都标重复；同主题旧条超过 30 天，或 30 天内版本/日期/计数/否定口径变化，都标可能被取代；冲突事实看摘要和正文前 300 字。
- 阈值与 queryFit 权重仍需用更多真实查询校准。词面检索对同义词（“记忆插件” vs “dsh-memory”）有天然上限，这类查询可能只到「需谨慎」，不代表分级失效。
- 证据链：`evidence { quote, sessionId, at }` 可选字段，不迁移旧数据；有摘录时 `sourceWeight ×1.06`（封顶 1.1），并带 `has-evidence` 标记。
- 用户反馈：`feedback.kind=wrong` 直接置信度 0/仅联想且不注入；`stale` 写 `invalidAt`；`clear` 恢复；对应 `user-rejected` / `user-marked-stale` flags。
- 回归：`test/grading-regression.test.js` 用 2026-11-10 的 22 条合成记忆快照跑固定查询集；`test/grading-metrics.test.js` 用 25 条合成快照 + 20 条标注查询算覆盖率/可引用精度/失效引用；`test/grading-holdout.test.js` 用 50 条 holdout 查询、`test/grading-adversarial.test.js` 用 10 条对抗查询守住独立基线；`test/grading-relations.test.js` 校验 duplicate/possible-conflict/superseded 标记。v0.11.0-dev.1 后共 225 项测试；评测同时统计 search+grade 的 p50/p95/max。
- v0.9.0-dev.1 已补：同义词/别名、近重复、30 天内状态更新、冲突正文事实、管理页等级筛选与图例。
- v0.9.1-dev.2 已补：旧交接不进注入/索引，`memory_search` 默认折叠被取代的旧交接（`includeSuperseded` 展开）；注入按工作区优先选同项目交接；写入边界统一密钥拦截；`clear` 只恢复反馈前的值，不复活快照/其它失效条；工具与导出时间改本地时区。
- v0.10.0-dev.1 已补：`feedback.kind=confirm` 正反馈（+0.03 置信度、`user-confirmed`）；`feedbackHistory` 最近 20 条；每条记忆 `aliases` 参与检索；`conflictWith` 与「以这条为准」；重复组合并；近重复写入提示；`useCount`/`lastUsedAt` 真实更新；holdout 评测集。
- v0.11.0-dev.1 已补：holdout 扩到 50 条、新增 10 条对抗查询、关系标记 precision 测试、search+grade 耗时；证据可编辑、旧证据读时脱敏、反馈历史带 note/sessionId；设置页可配全局别名表；5 字母以上 ASCII 错别字兜底；冲突对比 UI；`memory_feedback` / `memory_resolve` 工具。
- 检索分级 v2 主线收尾；下一步 CHANGELOG/打包检查等发布准备，npm publish 仍暂缓。

## 10. 一句话

**v0.7.2 的分级是“分数 + 日期”的粗筛；v2 要变成“查询意图 × 来源 × 时效 × scope × 取代关系”的可解释置信度。**
