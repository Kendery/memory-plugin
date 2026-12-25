# @sunr/dsh-memory

给 **DeepSeek Harness（DSH）** 的本地优先记忆插件：跨会话记忆 + 记日/待办 + 归档。数据默认在本机 SQLite，也可切回 JSON。

> 所有数据默认保存在本机；仓库只带合成测试数据，不含真实记忆或联系人。

## 功能

- **跨会话记忆**：每轮自动注入置顶 + 最近记忆，历史内容用 `memory_search` 按需检索；支持 SQLite 词元倒排与 JSON 回退。
- **记忆治理**：候选确认、巩固（默认开启，只产候选）、近似重复/冲突检测、体检、反馈、回收站、备份/恢复、Markdown/JSON 导出。
- **事实新鲜度审计（只读）**：`node tools/mem-freshness.mjs` 按用户说出时间（`evidence.at`）与 IDF 加权主题重合，列出更新措辞、关键事实差异、同键分组候选；只供人工复核，不自动修改记忆。
- **可选语义检索（默认关闭）**：配置 `semantic.enabled` 后 `memory_search` 增加本地中文向量召回臂（默认 `Xenova/bge-small-zh-v1.5`），门控 RRF + 技术标识锚定，词法强项（型号/函数名/版本串）不被稀释；语义独有命中最高「需谨慎」，运行时缺失或失败自动回退纯词法。开启需自备 `@huggingface/transformers` 运行时并配置 `semantic.runtimeDir`（不随主包安装）。
- **记日/待办**：农历、重复规则、提前提醒、每日简报，数据在本机 `jiri/`。
- **时间层**：每日记忆、年轮、漏召回、回收站。
- **归档**：项目只读快照、恢复与保留策略。
- **共 31 个工具**：记忆/归档 22 个 + 记日 9 个；**8 个导航区（总览 + 七个功能区）**。
- **零额外服务**：记忆核心没有常驻进程、没有外部数据库、没有网络自动化。

## 安装

要求：Node.js `^22.19.0 || >=24.0.0`、DSH `>=0.2.0-rc.2`。

```powershell
git clone https://github.com/Kendery/memory-plugin.git
cd memory-plugin
pnpm install
pnpm test            # 717 项 JS 单元测试
pnpm pack --pack-destination dist
```

把 `dist/sunr-dsh-memory-<版本>.tgz` 装进 DSH profile；Windows 开发机也可以直接运行 `scripts\win.cmd install`（测试 + 打包 + 装进 desktop profile）。装完**彻底退出桌面端（含托盘）再启动**。

## 数据在哪

默认在 `<DSH_HOME>/storages/dsh-memory/`：

```text
memories.sqlite / memories.json   # 记忆
candidates.json                   # 待审候选
settings.json                     # 设置
jiri/                             # 记日/待办
backups/                          # 备份
exports/                          # 导出
```

数据目录跟着 `DSH_HOME` 走；SQLite 首次启动会从 JSON/物理目录自动迁移，原文件改名 `.migrated-*` 保留回滚。

## 文档

- 功能说明：[docs/FEATURES.md](docs/FEATURES.md)
- 检索分级：[docs/GRADING_V2.md](docs/GRADING_V2.md)
- Windows/macOS 边界：[docs/PORTABILITY.md](docs/PORTABILITY.md)、[docs/MACOS.md](docs/MACOS.md)
- 仓库与数据安全：[docs/REPO_SECURITY.md](docs/REPO_SECURITY.md)
- 发布流程：[docs/RELEASING.md](docs/RELEASING.md)
- 完整变更史：[CHANGELOG.md](CHANGELOG.md)

## 使用边界与免责声明

- 本项目是非官方开源项目，与 DeepSeek、DSH 官方及其他第三方无隶属或合作关系。
- 软件按 MIT **“AS IS”** 提供，不保证无错误；请自行备份数据，重要信息请核对原文。
- 记忆提炼、摘要、检索分级可能不准确，不要用于法律、医疗、财务、安全等高风险决策。
- 处理他人个人信息需有合法依据；禁止批量抓取、监控、骚扰或非法提供个人信息。
- 开启模型调用时，相关内容会发送到你配置的模型服务商；请遵守其条款与隐私政策。
- 完整声明见 [DISCLAIMER.md](DISCLAIMER.md)；第三方依赖许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 许可

MIT。见 [LICENSE](LICENSE)。
