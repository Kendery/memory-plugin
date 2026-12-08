# 在 macOS 上安装 dsh-memory

> 适用：`0.48.3`。核心功能（记忆 / 记日 / 每日记忆 / 归档 / 备份 / 管理页）在 macOS 上可用。

## 0. 前置

```bash
xcode-select --install          # 已装可跳过
brew install node@22             # Node >= 22.19
corepack enable                  # 提供 pnpm
node -v && pnpm -v
```

另外需要：

- 已安装 **DSH 桌面端 for macOS**；
- 能访问 npm registry（`pnpm install` 拉 `astronomy-engine` / `lunar-javascript`）。

## 1. 拉代码

```bash
mkdir -p ~/code && cd ~/code
git clone https://github.com/Kendery/memory-plugin.git dsh-memory
cd dsh-memory
pnpm install
```

## 2. 自测

```bash
node --test "test/*.test.js"   # 696 项
node scripts/verify-docs.mjs
```

## 3. 打包并安装

```bash
pnpm pack --pack-destination dist
ls dist/sunr-dsh-memory-0.48.3.tgz
```

安装二选一：

1. 在 DSH 的插件入口选择 `dist/sunr-dsh-memory-0.48.3.tgz`；
2. 在 DSH profile 的 `package.json` 里加：

```json
{
  "dependencies": {
    "@sunr/dsh-memory": "file:/Users/<你>/code/dsh-memory/dist/sunr-dsh-memory-0.48.3.tgz"
  }
}
```

装完彻底退出桌面端（含托盘）再启动。

## 4. 数据位置

默认 `<DSH_HOME>/storages/dsh-memory/`；可以用 `settings.json` 或 profile 配置改路径。SQLite 不建议放 SMB/网络盘。

## 5. 说明

- 核心功能不需要 Python、ffmpeg 或 Windows 组件，直接使用 Node 与 DSH。
- 备份加密、导出、归档等与 Windows 行为一致。
