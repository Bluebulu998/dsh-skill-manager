# AGENTS.md

DSH Desktop 的本地 Bundle：左侧栏「技能管理」页，列出本地技能提供器会扫到的技能，并改写两个调用开关。宿主半是 `index.js` + `lib/`，页面半是手写的 `client.js`（无构建步骤）。用户可见规则见 `README.md`，领域词见 `GLOSSARY.md`，数据流展开见 `docs/data-flow.md`。

## 命令

| 目的 | 命令 |
| --- | --- |
| 全部自检（测试 + 文档审计 + 变异证明） | `npm run verify` |
| 只跑测试（出包时跑的就是这一组） | `npm test` |
| 只跑文档审计（含每份文档的体积） | `npm run audit -- --stats` |
| 出包并校验归档 | `npm run pack` |
| 对本机真实目录跑一次扫描 | `npm run probe -- "<workspace>"` |

`npm run audit` 把文档里可机械核对的事实（路径、符号、路由、错误码、常量、响应字段、测试数、AGENTS 体积）对齐到代码；`scripts/audit-selftest.mjs` 用变异样本证明每条检查真的会失败。新文档不要复述这些已被检查的事实，改完代码先跑它。审计方法与前后对比见 `docs/ai-context-audit.md`。

## 改完如何生效

- 只改文档或 `package.json` 的 scripts：不用重载。
- 改 `index.js`、`lib/*.js`：用 `plugin_manager` 的 `set_plugin` 把 `include:@bluebulu998/dsh-skill-manager:host` 关掉再打开，两次都应为 `applied`。
- 改 `client.js`：宿主重载后再让用户按一次 Ctrl+R。

## 代码表达不了的判断

1. **扫盘，不读 `ctx.skills`。** profile 根只挂注册表，provider 在预设作用域里，宿主级快照看到零个 provider；改回注册表页面会空。
2. **`rank` 与 `displayRank` 是两件事。** 前者是同名遮蔽优先级，后者是页面顺序（全局在前、项目在后）。新增来源时两者都要给。
3. **归档只读按路径判断，不按 `source`。** 预设把随包技能挂成 `custom`；只查 `source === 'bundled'` 会把写入送进 `app.asar`。
4. **上游复核必须先 git 后 API。** 无 token 时 REST 每小时 60 次，一轮全量就打光；`lib/upstream.js` 的 token 条件是刻意收窄的，别放宽。
5. **CLI 的「有更新」对内容哈希条目不可信。** 64-hex 与上游 tree SHA 永不相等；复核不出来的保留并标 `unverified`，不能藏。检查默认也不问 CLI：`directVerdicts()` 先让源回答（每个源一次 `ls-remote`，必要时浅 fetch 比目录 tree SHA），只有读不出源或探测 `unknown` 时才退回 CLI。别把 `npx skills check` 放回主路径：它给每个源各 clone 一遍，实测 28 s 对 7 s；按源并发跑更慢（8 个进程互相抢网络）。
6. **更新是整目录重装。** 除两个调用开关外，本地改动只存在于备份目录；备份不是可选步骤。
7. **打开目录要可见窗口加文件 URI 编码。** Explorer 按逗号/等号拆参数；`windowsHide: true` 属于 CLI 子进程，不要抄到 reveal。
8. **前端只渲染宿主分类。** `displaySource` / `displayRank` / `readOnly` / `group` 由宿主算一次；页面不要再推导来源、归档或扫描根。
9. **`skills` CLI 只认锁文件。** 手动安装的技能没有来源、也查不到更新；这是 CLI 语义，不是本页缺陷。
10. **写沙箱的根要真的包含目标。** 技能目录常是目录联接（`~/.agents/skills/<name>` → 别的盘），`skill.rootPath` 只是别名，而 `fs` 围栏按 realpath 判定，会给 `FS_SANDBOX_DENIED`（页面只显示「无法写入」）。`lib/skill-file.js` 在根不包含目标时收窄到该文件所在目录，别改回只传扫描根。

## 改哪里先读哪里

| 改动 | 先读 |
| --- | --- |
| 扫描根 / 工作区 | `index.js` 的 `providerConfigs`、`collectRoots` |
| 解析与改写 frontmatter | `lib/frontmatter.js` |
| 单文件写入、版本守卫 | `lib/skill-file.js` |
| inventory 索引 | `lib/inventory-index.js` |
| 页面分类 | `lib/classification.js` |
| 更新检查 / 上游复核 | `lib/skill-updates.js`、`lib/upstream.js` |
| 响应字段 | `lib/contracts.js`、`docs/inventory-response.md` |

## 安装关系

本包是 profile 的链接安装；改名或移动目录要同时改五处安装关系和两处代码里的名字，见 `docs/install-relations.md`。ESM realpath 有缓存，改完必须完整重启。

## 已知限制

只显示文件系统中的技能；运行时注册的内置技能没有扫描根，按设计不出现。全量扫描同步，超大技能会占主线程。打开目录只在 Windows 验证过。