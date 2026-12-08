# 跨平台边界

本插件是纯 Node 插件，没有原生模块；Windows、macOS、Linux 都能跑核心功能：

| 功能 | Windows | macOS | 说明 |
|---|---|---|---|
| 记忆 / 待审 / 检索 / 注入 | ✅ | ✅ | 纯 Node |
| 记日/待办 / 每日记忆 / 时间 | ✅ | ✅ | 纯 Node |
| 归档 / 备份 / 导出 / 体检 | ✅ | ✅ | 文件系统 + `node:sqlite` |
| 管理页 | ✅ | ✅ | Web 客户端，无平台分支 |

## 数据与存储

- 默认数据根：`<DSH_HOME>/storages/dsh-memory/`。
- `node:sqlite` 需要 Node 22.5+；不建议把 SQLite 放在 SMB/网络盘，本地磁盘优先。
- 时区、权限、归档路径按本机平台处理；JSON 文件不要带 BOM。

## 平台一致性

- 记忆、记日、归档、备份与管理页在 Windows、macOS、Linux 上行为一致。
- 不需要 Python、ffmpeg 或其他额外的桌面客户端。
- 数据目录、时区与文件权限按本机平台处理。
