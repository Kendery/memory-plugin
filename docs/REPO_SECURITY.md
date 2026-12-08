# 仓库与数据安全

这份文档说明本仓库放什么、不放什么。

## 一、仓库边界

**入库**：`src/`、`test/`、`docs/`、`bundles/`、`scripts/`、`README.md`、`CHANGELOG.md`、`package.json`、许可证与仓库配置。

**不入库**（已在 `.gitignore` 中排除）：

- `storages/`、`data/`、`exports/`、`backups/`、`purge-manifests/`：记忆、日记、备份；
- `_backup/`、`_tmp*`、`*.log`：本机临时文件与测试日志；
- `dist/`、`*.tgz`：打包产物，需要时用 `pnpm pack` 重新生成；
- `node_modules/`、`__pycache__/`；
- `.env`、`*.pem`、`*.key`、`*.local.json`：密钥与本机配置。

原则：**代码与数据分离**。仓库只保存可公开审阅的源码、文档和合成测试数据。

## 二、数据与隐私

- 不提交真实记忆、联系人、聊天记录、身份证/手机号、真实姓名、客户数据。
- `test/fixtures/memories-*.json` 是合成数据，不要用真实库导出替换。
- 备份/导出默认留在本机，可以在设置页开启加密。
- 需要共享给协作者时，按最小权限添加成员，不用时及时移除。

## 三、报告安全问题

- 不要在公开 issue 里粘贴 API Key、真实记忆或聊天记录。
- 使用 GitHub 仓库 **Security** 标签页的 **Private vulnerability reporting** 私下报告。

## 四、发布前检查

```powershell
git status --ignored
git ls-files | Measure-Object
git grep -n -I -E "sk-|ghp_|wxid_[a-z0-9]{6,}|api[_-]?key|password"
git log --stat --oneline -5
```

重点确认：没有 `storages/`、`exports/`、`backups/`、日志、`.env`、私钥；没有大文件（GitHub 单文件上限 100MB）。

## 五、误传敏感内容后的处理

1. **先吊销/轮换**：令牌、密码、密钥立即作废并重新生成。
2. 从工作区删除文件并提交。
3. 如果已经 push，用 `git filter-repo` 清理历史后强制推送。
4. 通知平台删除缓存或 fork（如果已经产生）。
