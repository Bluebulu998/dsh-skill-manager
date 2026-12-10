# 写给 AI 的文本审计（2026-12-11）

> 一次性的审计记录。文中的数量（不变量、变异样本、token 估算）会随代码演进变化，
> 当前值以 `npm run verify` 的输出和 `npm run audit -- --stats` 为准。

对象：仓库里所有会被 AI 读取的非结构化文本——`AGENTS.md`、`.agents/skills/*/SKILL.md`、
`GLOSSARY.md`、`docs/*.md`（`README.md` 面向用户，只做事实核对，不计入 AI 上下文预算）。

目标不是"把文档删短"，而是回答一个问题：**这句话凭什么占上下文？**
能由机器判定的，交给检查；能由测试表达的行为，交给测试；只有"为什么这样设计"和
"仓库外的世界是什么样"才配留下。

## 1. 判据

一条文字留下，必须至少满足一项：

1. 它描述的是**判断**而不是事实：为什么选 A 不选 B，改错方向会付出什么代价；
2. 它描述的是**仓库外的事实**：GitHub 配额、DSH 宿主 API、Explorer 的命令行解析、
   `skills` CLI 的上游 bug——本仓库无法自证，但能验证的部分已经写成测试或静态检查；
3. 它是**操作顺序**：重载、重启、安装关系，顺序错了会得到看似无关的失败。

否则删除，或改成检查。事实性文字（路径、符号、路由、错误码、常量、字段名、测试数量）
一律不接受"靠读者记住"。

## 2. 前后体积

估算方式：CJK 字符约 1.5 字/token，拉丁词约 1.3 token/词（`scripts/audit-docs.mjs --stats`）。
这是近似值，用于比较同一份文本的前后，不是精确 tokenizer。

| 文档 | 角色 | 审计前 | 审计后 | 结论 |
| --- | --- | ---: | ---: | --- |
| `AGENTS.md` | 每次会话自动加载 | 113 行 / 11664 字符 / ~3308 tok | 53 行 / 2169 字符 / ~691 tok | 压缩 79%，事实移入检查，保留 9 条判断 |
| `docs/data-flow.md` | 按需架构参考 | 67 行 / ~2080 tok | 67 行 / ~2080 tok | 保留；其中常量与顺序已被审计钉住 |
| `GLOSSARY.md` | 按需术语表 | 79 行 / ~687 tok | 79 行 / ~687 tok | 保留；术语误用无法由代码表达 |
| `docs/inventory-response.md` | 按需接口文档 | 40 行 / ~522 tok | 40 行 / ~545 tok | 示例改由 `validateInventory()` 校验 |
| `docs/packaging.md` | 按需 | 27 行 / ~334 tok | 27 行 / ~334 tok | 保留；打包清单已由 `code.pack-guards` 覆盖 |
| `docs/install-relations.md` | 按需 | 20 行 / ~255 tok | 20 行 / ~255 tok | 保留；仓库外安装状态 |
| `SKILL.md` | 技能触发时加载 | 145 行 / ~1758 tok | 144 行 / ~1743 tok | 删掉过时脚本名与别的插件残留 |

自动加载的那一份（`AGENTS.md`）才是真正的固定成本：**3308 → 691 token**。
其余文档只在 agent 主动打开时付费，因此保留解释性内容比压缩更重要；它们的一致性由审计保证。

## 3. 审计先抓到的腐烂

把"可核对的事实"写成检查后，第一次运行就失败了 6 类，全部是文案已经与代码脱节：

| 位置 | 腐烂 |
| --- | --- |
| `AGENTS.md` §2 / §7 | 同一个仓库的测试数一处写 8、一处写 9（实际 9） |
| `SKILL.md` | 引用不存在的 `scripts/probe.mjs`、`scripts/smoke-route.mjs` |
| `SKILL.md` | 末尾残留另一个插件的说明（`node:sqlite`、"real DB 0.5s / route caches"） |
| `docs/data-flow.md` | 引用 provider 内部的 `discoverRoot`，本仓库无法核对 |
| `README.md` | 占位符 `.agents/skills/...` 被路径检查当成真实路径 |
| 全局 | 没有任何检查保证 `client.js` 的 ZH/EN 词典键一致、路由字面量一致 |

这些都不是假想问题：9 个测试文件、全部通过的仓库，仍然会积累这类腐烂。文字不会因为
"上次是对的"而保持正确。

## 4. 转成了什么

### 4.1 共享契约（类型约束）

新增 `lib/contracts.js`：

- `ROUTES`：5 条路由的路径与方法；`index.js` 从它取路径，页面仍写同名字面量，审计比对两者。
- `DISPLAY_FIELDS`、`INVOCATION_FLAGS`、`INVENTORY_KEYS`、`ROOT_KEYS`、`SKILL_KEYS`、`REGISTRY_KEYS`。
- `validateInventory(value)`：inventory 响应的运行时校验器；附 JSDoc typedef（`Inventory` /
  `Skill` / `ScanRoot` / `Group` / `RegistryEntry`）作为编辑器可读的类型约束。
- 同一个校验器跑三处：`GET /inventory` 的真实响应（`scripts/test-host.mjs`）、
  `docs/inventory-response.md` 的示例（审计）、以及变异样本（自测）。

这不是"文档提到字段"，而是**字段清单只有一份，三种消费者都必须通过它**。

### 4.2 文档审计（17 条不变量）

`scripts/audit-docs.mjs` 把文档里的事实逐条对回代码：

| id | 检查什么 | 替换掉的文字 |
| --- | --- | --- |
| `doc.paths` | 反引号里的仓库路径都存在；通配符至少命中一个文件 | 所有 `lib/*.js`、脚本名、文档名 |
| `doc.symbols` | AI 文档里点名的标识符在源码中存在 | 函数/常量名清单 |
| `doc.routes` | 文档里的路由与方法等于 `ROUTES`；页面字面量齐全 | 路由表 |
| `doc.error-codes` | 文中 snake_case 错误码在代码里存在 | 403/409/422 等错误码说明 |
| `doc.constants` | yaml 版本、DSH 引擎版本、API 冷却、CLI 超时、锁文件名、环境变量 | 版本与常量段落 |
| `doc.inventory-example` | 示例 JSON 能被 `validateInventory()` 通过，且只用已知字段 | 字段清单 |
| `doc.test-count` | 文中写死的测试数量等于 `scripts/test-*.mjs` 数量 | "N 个测试" |
| `doc.budget` | `AGENTS.md` ≤ 900 token | 自动加载文档的膨胀 |
| `doc.links` | 相对 Markdown 链接能解析 | 文档互链 |
| `code.no-registry` | 宿主不读 `ctx.skills.snapshot()` / `skills` 服务 | "不要用快照"的禁令 |
| `code.client-policy` | 页面不含 `DISPLAY_RANKS`/`.asar`/`scanRootOf`；读四个分类字段；ZH/EN 键一致；字面量路由一致 | "页面不要再推导" |
| `code.host-guards` | 写入走索引且拒归档；reveal 走索引、422 先于 spawn、URI 编码、窗口可见；跳过自己的 `fs/observed`；apply 后失效快照 | 安全边界段落的大部分 |
| `code.cli-guards` | CLI 无管道、`shell: true`、参数过 `SAFE_TOKEN`、临时日志删除 | 执行方式段落 |
| `code.upstream-policy` | git 先于 API；无 token 的 fallback 条件；5 分钟冷却；unverified 保留 | 上游复核策略 |
| `code.pack-guards` | 打包器拒绝 `.git`/`node_modules`/`dist`/`AGENTS.md`/嵌套 tgz，校验 files/imports/版本 | 出包校验清单 |
| `glossary.sources` | 词表的 6 个 source 标签等于 `PROVIDER_RANKS` 的键 | 来源标签列表 |
| `skill.frontmatter` | 每个 `SKILL.md` 能被 provider 同规则解析，name 是 kebab-case 且等于目录名 | 技能文件规则 |

### 4.3 新增/加强的测试

| 测试 | 覆盖的原本文案 |
| --- | --- |
| `scripts/test-roots.mjs` | `providerConfigs` 的两种挂载形态（直接行、预设 `config.plugins` 子行）、`!!js` 目录计数、`dshHome` 优先级、坏 configEditor 降级 |
| `scripts/test-reveal.mjs` | Explorer 需要文件 URI：逗号/等号编码、非 ASCII 还原（原来只有"踩过的坑"一段文字） |
| `scripts/test-host.mjs` | 新增 `validateInventory()` 与路由方法断言；新增归档根 reveal 必须 422（原来只在文档里说"按钮禁用"） |
| `scripts/audit-selftest.mjs` | 20 个变异样本，证明 17 条检查真的会失败 |

### 4.4 变异证明（检查不是空转）

`scripts/audit-selftest.mjs` 对真实语料做 20 种典型腐烂，每种都要求对应检查报错：

```
ok the real corpus passes every invariant
ok 20 mutations are caught by the audit
all audit self-checks passed
```

变异覆盖：改错脚本路径、删除标识符、伪造路由/方法、伪造错误码、改 yaml 版本、改超时、
示例多字段/错类型、假测试数、撑爆 AGENTS 预算、断链、页面重新引入 `DISPLAY_RANKS`、
reveal 改回隐藏窗口、CLI 改回管道、去掉 API token 条件、宿主改读注册表快照、
词表少一个 source、SKILL 改名、打包器少一项泄漏检查。

这条自测本身也是防回归：新增检查而不加变异样本，等于给自己发一张"已验证"的空头支票。

## 5. 剩下的文字凭什么留下

### `AGENTS.md`：9 条判断

| # | 内容 | 为什么代码表达不了 | 已有的部分保障 |
| --- | --- | --- | --- |
| 1 | 扫盘而不是读 `ctx.skills` | 注册表的分层是宿主行为，代码只能禁止快照，不能说明"为什么快照是空的" | `code.no-registry` |
| 2 | `rank` ≠ `displayRank` | 两个数都合法，错用不会报错，只会在遮蔽/排序上出错 | `test-classification` |
| 3 | 归档只读按路径不按 `source` | 需要知道预设把随包技能挂成 `custom` 这一外部事实 | `test-host`（403）、`test-classification` |
| 4 | 上游先 git 后 API | 配额是仓库外的成本模型 | `code.upstream-policy`、`test-updates` |
| 5 | CLI 的更新结论对内容哈希不可信 | 上游 CLI 的格式错配，无法在本仓库复现 | `test-updates` 的 fake 上游 |
| 6 | 更新是整目录重装 | 备份是产品语义，不是实现细节 | `test-updates` 的备份/恢复循环 |
| 7 | 打开目录要可见窗口 + URI 编码 | Explorer 的命令行行为是外部事实 | `test-reveal`、`code.host-guards` |
| 8 | 前端只渲染宿主分类 | "不要再加第二张表"是维护方向，检查只能禁止已知符号 | `code.client-policy`、`test-page` |
| 9 | CLI 只认锁文件 | 产品边界，手册与测试都只能描述结果 | `test-updates`、`test-host` |

每条都压缩成 1–2 行；解释性长文留在按需文档里。

### 其余文档

- `GLOSSARY.md`（~687 tok）：定义 `source` 与 `registry`、`rank` 与 `displayRank` 的区别。
  这是命名纪律，代码无法表达"不要把它叫权限"。它的 source 列表已由检查钉住。
- `docs/data-flow.md`（~2080 tok）：按需阅读的架构顺序（根→扫描→解析→合并→写→引用图→打开目录）。
  其中的常量、路径、错误码、锁文件位置都已被审计核对；剩下的价值是**顺序与理由**。
- `docs/inventory-response.md`（~545 tok）：示例本身就是契约测试的输入，字段说明只在示例之外补充语义。
- `docs/packaging.md` / `docs/install-relations.md`：前者对应 `pack.mjs` 的检查，
  后者是仓库外的链接安装状态（五处安装关系、ESM realpath 缓存），无法由仓库内代码证明。
- `.agents/skills/*/SKILL.md`（~1743 tok）：只在技能触发时加载；是外部工具（playwright-cli、
  DSH web profile）的操作序列。本次删掉了失效脚本名和别的插件残留，并用 frontmatter 检查防止名字与目录脱节。
- `README.md`：面向用户，不作为 AI 固定上下文；其中的版本、路径、锁文件名同样被审计核对。

## 6. 维护规则

1. **能检查的事实不要写进散文。** 新增路由、字段、常量、错误码，先改 `lib/contracts.js` 或常量，
   再改文档；`npm run audit` 会告诉你哪边没跟上。
2. **新增检查必须同时新增变异样本。** 否则 `audit-selftest.mjs` 不能证明它有效。
3. **`AGENTS.md` 有硬预算（900 token）。** 想加内容，先删等价内容或挪进按需文档。
4. **文档里的示例是测试输入。** `docs/inventory-response.md` 的 JSON 必须通过
   `validateInventory()`；不要贴一个"大概长这样"的伪结构。
5. `npm test` 是出包时跑的那一组（可随包分发）；`npm run verify` 是仓库内的完整门禁
   （测试 + 文档审计 + 变异自测）。两者分开，避免 tarball 里的 `npm test` 依赖未打包的文档。

## 7. 结果

- `npm run verify`：通过。102 条 `ok` 断言；17 条文档不变量；20 个变异全部被捕获。
- `npm run pack -- --force`：通过，34 个文件 / 96.9 kB；`lib/contracts.js` 在包内，
  `AGENTS.md`、`docs/`、审计脚本不在包内（与 `docs/packaging.md` 的规则一致）。
- 自动加载的 `AGENTS.md`：113 行 / ~3308 token → 53 行 / ~691 token。
- 未改版本号；发版前按 `docs/packaging.md` 先 bump。
