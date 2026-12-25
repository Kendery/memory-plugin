# 发布流程

1. 确认 `git status` 干净，`package.json` 版本已更新。
2. 跑全量测试与文档校验：

   ```powershell
   node --test test/*.test.js
   node scripts/verify-docs.mjs
   ```

3. 改了 `docs/persona-cards.json` 或 `bundles/cordis.patch.yml` 时，重跑资产清单：

   ```powershell
   node scripts/gen-assets-manifest.mjs
   ```

4. 打包并检查产物：

   ```powershell
   pnpm pack --pack-destination dist
   ```

5. 打 tag 并推送（`<remote>` 换成 `origin` 或 `github`）：

   ```powershell
git tag v0.49.0-dev.2-lite
git push <remote> HEAD:main
git push <remote> v0.49.0-dev.2-lite
   ```

6. 在 GitHub Release 里附上 `dist/sunr-dsh-memory-0.49.0-dev.2-lite.tgz`。

## 公开仓库的数据边界

- 只提交代码、文档和**合成**测试数据；不提交真实记忆、联系人、聊天记录、客户数据。
- `test/fixtures/memories-*.json` 是合成数据，不要用真实库导出替换。
- 运行数据（`storages/`、`backups/`、`exports/`）、密钥、日志、pid、`node_modules/`、`dist/` 都不入库。
- 发现误传后先吊销/轮换密钥，再清理工作区和 Git 历史。
