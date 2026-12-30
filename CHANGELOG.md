# CHANGELOG

## 0.49.0-dev.3-lite — 首屏渐进加载与加载态修复

- **首屏不再先显示 0/0**：管理页顶部「记忆 / 待审 / 联系人 / 近期记日 / 每日记忆」计数在各自数据首次返回前显示「—」；总览统计、快速入口、记忆库/待审空态、系统状态与导航路径同步显示「读取中… / 加载中…」，不再把默认空数组或默认值渲染成 0。
- **渐进加载与局部降级**：`Page.load()` 拆分首屏请求：先只发 `list` 与 `candidates`，各自成功即更新顶部计数和列表；其余状态接口等主数据落定后在后台并发补齐，不阻塞主数据返回与「更新于」状态，每个接口独立捕获失败并局部降级，任一接口失败不再导致整批 `Promise.all` 失败、整页什么都不更新。失败项汇总提示，已成功数据保留，后台旧结果不会覆盖新一轮刷新。
- **退避重试**：移除首屏固定 2500ms 补载一次；首轮失败改为 300ms / 800ms / 1500ms 短间隔退避（已成功数据保留），仍未恢复时由 8 秒自动刷新 tick 兜底重载。
- **测试**：JS **727** 项（新增 `test/client-loading.test.js` 10 项，覆盖渐进顺序、失败隔离、后台慢接口不阻塞、退避时间与首屏占位），本机全通过。

## 0.49.0-dev.2-lite — 事实新鲜度审计 + 可选语义召回

- **事实新鲜度只读审计**：新增 `src/freshness.js` 与 `tools/mem-freshness.mjs`。先后按用户说出时间 `evidence.at`（缺失才退回记录时间）；主题重合用 IDF 加权摘要词元并先剥离「项目/方案/用户/决定」等泛词；输出更新措辞候选（统一/改为/不再/取消/停止/只保留/…）、关键事实差异候选（版本/日期/数字/否定口径，误报较多仅复核）、同键分组（related / collision）。只列候选，不自动修改任何记忆。
- **分级：跨事实键软指针可信校验**：`grade.js` 中 `possibleSupersededBy` 允许跨 factKey，但目标须同 kind、非交接/快照/失效、按 evidence 时间确实更新、摘要主题相关（common≥2 且 score≥0.35），否则忽略；理由区分同键与主题相近。
- **可选语义召回通道（默认关闭）**：新增 `src/semantic.js`，开启后 `memory_search` 在现有词法检索外增加本地中文向量臂（默认 `Xenova/bge-small-zh-v1.5`，q8，512 维）：
  - 门控 RRF（`lexGate=1.0`、`lexWeight=1.5`）+ 技术标识锚定（`lexAnchor=1.5`，含字母且长度≥4 的型号/函数名/版本串保留词法顺序）；
  - 语义独有命中的摘要覆盖封顶 0.5，最高只能到「需谨慎」，不会直接成为「可引用」，带 `semantic` 标记与相似度理由；
  - 运行时依赖 `@huggingface/transformers` 不写入主包依赖；未安装/加载失败自动回退纯词法；
  - 向量缓存为独立 sidecar SQLite（默认 `~/.dsh/cache/dsh-memory-semantic/`），不改 `memories.sqlite` 结构；按内容 hash 增量更新，开启后后台预热；
  - 开启方式：环境变量 `DSH_MEMORY_SEMANTIC=1`，或 `dsh-memory` 配置 `semantic.enabled: true` 并指定 `semantic.runtimeDir`（或可解析 `@huggingface/transformers` 的目录）；可选键：`model/dtype/cacheDir/runtimeDir/endpoint/lexGate/lexWeight/lexAnchor/minSim/rrfK/topK/batchSize`。
- 测试：JS **717** 项（新增 `test/freshness.test.js` 10 项与 `test/semantic.test.js` 11 项）。

## 0.48.3 — 默认开启巩固

- 巩固默认开启：每 30 分钟从最近会话提炼候选。
- 默认模型 `deepseek-account` / `deepseek-flash`，可在设置页改。
- `autoWrite` 仍默认关闭：巩固只进候选队列，不会直接写记忆库。
- 不涉及数据格式变化；测试仍为 **696** 项。

## 0.48.2 — 文案统一

- README 与文档只描述当前插件功能，不再提及其他功能分支。
- 保留免责声明、第三方许可说明与数据边界。
- 不涉及功能与数据格式变化；测试仍为 **696** 项。

## 0.48.1 — 免责声明与第三方许可

- 新增 `DISCLAIMER.md`：非官方项目、按“现状”提供、数据与隐私、AI 输出准确性、合法使用、责任限制。
- 新增 `THIRD_PARTY_NOTICES.md`：运行时/开发依赖及 MIT 许可说明。
- README 增加“使用边界与免责声明”；`SECURITY.md` 补充数据与免责声明链接。

## 0.48.0 — 首个公开版本

- 跨会话记忆：SQLite/JSON 存储、自动注入、检索分级、候选与体检。
- 记日/待办、每日记忆、时间层、归档、备份/恢复与导出。
- **31 个工具**（记忆/归档 22 + 记日 9）、**8 个导航区（总览 + 7 个功能区）**。
- JS **696** 项测试。
