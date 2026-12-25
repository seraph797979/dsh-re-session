# dsh-re-session 打包/上传标准

> 目的：以后要发布到 npm / DSH 插件市场时按此执行；当前已发布 GitHub Release `v1.1.1`，尚未上传 npm / 插件市场。
> 当前包名 `dsh-re-session`，版本 `1.1.1`，根许可 `Elastic-2.0`（ELv2）。

## 1. 发布前硬门槛

- [ ] `package.json`：`name` 唯一、`version` 已递增、`license` 为 `Elastic-2.0`、`author`/`description` 准确、`exports` 覆盖 `./client`、`./typert`、`./remote`、`./locale/*.json`、`./icon`。
- [ ] `dsh.bundle.patch` 指向 `./cordis.patch.yml`；`dsh.client.platform` 与 `inject` 与实际依赖一致。
- [ ] `peerDependencies` 不写 `*`（发布前钉到兼容范围，至少 `@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-typert-protocol`、`zod`；必要时加 `engines.dsh`）。
- [ ] `files` 白名单只包含运行所需文件（见第 2 节），不包含个人数据、参考克隆、探针目录、临时测试脚本。
- [ ] `LICENSE` 为 ELv2 原文（含原版权与本次新增版权）；`THIRD-PARTY-NOTICES.md` 随包发布。
- [ ] `src/vendor/context-mode/` 保留原文件头来源注释；不得删除或改写 context-mode 的版权/许可声明。
- [ ] 所有测试通过（见第 4 节），并在一个干净 profile 里安装验证过启动。
- [ ] 版本说明 `CHANGES.md` 写明本版本行为与兼容范围。

## 2. 建议的包内容（`npm pack` 白名单）

应包含：

- `index.js`、`client.js`、`typert.host.js`、`typert.remote-client.js`
- `src/`（含 `src/vendor/context-mode/`；不包含 `_verify-copy/`）
- `cordis.patch.yml`、`package.json`
- `locale/zh.json`、`locale/en.json`、`icon.svg`
- `README.md`、`LICENSE`、`THIRD-PARTY-NOTICES.md`、`CHANGES.md`、`docs/`（FLOW/PACKAGING；不含个人测试日志）

不应包含：

- `_verify-copy/`、`_asar-probe/`、`_ctxmode-ref/`（参考克隆，非发布物）
- 任何 `$DSH_HOME` 运行时文件（`re-session-controls.json`、`archive.db`、handoff 输出）
- 个人路径、token、日志、截图草稿
- `node_modules/`

打包后必须解包检查（`npm pack --dry-run` 输出 + `tar -tf` 列表），确认没有上述禁项。

## 3. 许可与署名标准（已按最严格处理）

- 根 `LICENSE` 采用 **Elastic License 2.0**（限制最多、覆盖最广），原 context-mode 版权行保留，新增 dsh-re-session 版权行。
- 第三方清单 `THIRD-PARTY-NOTICES.md` 保留：
  - `mksglu/context-mode`（ELv2，commit 固定为 `01a95501fac5550c12f42a9086bb94d3535e25fb`，被搬入 `src/vendor/context-mode/`）
  - `@kenz1117/dsh-engram`（MIT，运行时工具/库读取）
  - DSH 的 peer 包与 `zod`（各自随附许可）
- ELv2 三项限制不得违反：
  1. 不得把本软件大部分功能作为托管/管理服务提供给他人；
  2. 不得移动、更改、关闭或绕过许可密钥功能；
  3. 不得更改、删除或隐藏许可方署名、版权或其他声明。
- 不得把 `src/vendor/context-mode/` 改标为 MIT 或删除其许可声明。

## 4. 发布前测试命令（在干净环境跑一遍）

```powershell
cd C:\Users\lotha\Documents\deepseek-harness\default-workspace\dsh-re-session
node --check index.js; node --check client.js; node --check typert.host.js; node --check typert.remote-client.js
foreach ($f in Get-ChildItem src -Filter *.js) { node --check $f.FullName }
node src/archive-db.selfcheck.mjs
node src/output-archive.selfcheck.mjs
node src/recall.selfcheck.mjs
node src/code-mode.selfcheck.mjs
node src/session-search.selfcheck.mjs
node src/features.selfcheck.mjs
# 在 DSH 运行时/profile 中验证 manifest：
node src/manifest.check.mjs <extracted-dsh-typert-loader index.js> typert.host.js dsh-re-session
```

手动验收（新 profile/干净 profile）：

1. 安装包后启动 DSH 无报错；`re_session_archive`、`re_session_execute` 两个工具出现。
2. 大工具输出变为指针，`re_session_archive get/search` 可取回；小输出保持原样且可搜。
3. 压缩/归档后下一步出现 ≤2KiB 状态块；Handoff 包含第 8/9 节。
4. 面板「归档」页签可列表/搜索/查看/删除/自检；测试日志开关可开可关。
5. Code Mode、Protect（默认关闭）、图片折叠（默认关闭）、历史会话搜索按配置工作。
6. 卸载后 `archive.db`/handoff 文件保留，不静默删数据。

## 5. 打包与上传命令（将来使用时执行）

```powershell
# 1) 预检，不上传
npm pack --dry-run
# 2) 生成 tarball 并检查内容
npm pack
tar -tf .\dsh-re-session-1.1.0.tgz
# 3) 上传 npm（需要登录；本次不执行）
npm publish --access public
```

上架市场：市场目录来自 [`awesome-dsh-plugin`](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)，上传 npm 后去该仓库提 PR 加一条；不要往 dsh-market 仓库提条目。提交前准备好：npm 版本、中文/英文描述、`icon.svg`、`docs/DETAIL.md`（或 README 图片）、许可说明、兼容范围。

## 6. 已知待补（发布前处理）

- `peerDependencies` 当前是 `*`：发布前钉版本范围并补 `engines.dsh`，否则市场兼容性筛选不会明确提示。
- `package.json` 目前无 `repository`/`bugs` 字段：公开发布前补上。
- 目录中包含 `src/*.selfcheck.mjs`（自检脚本）：可保留为测试资产，若不想随包发布则加进 `files` 排除或移到 `tests/`。
- 运行 `npm pack --dry-run` 后核对包大小与文件清单；不要把参考克隆 `_ctxmode-ref` 或探针目录打进包。
- 面板真实点击/截图验收需人工在浏览器完成；本仓库只保存自动化离线/自检结果。

## 7. 大输出字节说明（为什么仍可能看到 8 万字节）

- 8 万字节是**工具产生**的输出（例如 `re_session_execute` 打印 400 行中文、长 shell 日志、大 grep/read 结果），发生在 `tools/post-execute` 之前。
- 归档在 `tools/post-execute` 执行：全文写入 `archive.db`，模型收到的是短指针；因此**进入模型上下文的**被截成指针，完整 80KB 留在本地库。
- 若开关关闭、工具命中跳过列表、结果是报错/含图片、或数据库写入失败，模型仍可能直接看到大输出（写入失败会保留原文并报错）。
