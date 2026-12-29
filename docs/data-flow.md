# 数据流（inventory → 页面 → 写入）

`AGENTS.md` §4 的展开版。改扫描、解析、写入或打开目录之前读对应那一节。

1. **根**：`providerConfigs()` 读 `ctx.configEditor.configuration()`。每行是一个 Loader Entry：行名在 `entry.options.name`，该行的 config 在 `entry.options.config`（与 `inherited` / `override` 合并后读取）。
   - 直接挂载的 `dsh-skill-filesystem` 行：用合并后的 config。
   - 预设行（`dsh-agent-preset`）：技能提供器在其 `config.plugins` 子列表里，逐个子行读 `config`。
   - 预设里的 `customSkillDirs` 可能是 `!!js` 表达式，读不成字符串；`skippedCustom` 计数后回退到 `packagedPresetSkillsDir()`（由 `DSH_INSTALL_DIR` 推到的 `dsh-agent-preset/skills`）。
   - 根收集完后由 `lib/classification.js` 的 `classifyRoot()` 附上 `displaySource` / `displayRank` / `readOnly` / `group`；技能继承同一组字段。归档根显示为 `bundled`（provider 的 `source` 仍是 `custom`），`displayRank` 是页面顺序（全局在前），与 `rank`（同名遮蔽优先级）无关。页面只渲染这些字段，不再自己判断来源顺序、归档或扫描根。
2. **扫描**：`discover()` 按根逐个 `scanRoot()`，规则与本地提供器一致：
   - 目录 → `<dir>/SKILL.md`（目录名不参与身份判定）；文件 → 以 `.md` 结尾（大小写敏感）；
   - 条目按名字排序后再解析，与 provider 的发现顺序一致；
   - `.system` 只在 `user-dsh` 根跳过（provider 只对这一根设 `skipSystem: true`）；其它根扫描点开头条目，包括 `.foo` 目录和 `.flat.md`；
   - 没有单文件大小上限；全量扫描是同步的，只发生在页面加载 / 手动刷新和索引未命中后的一次重建，超大文件仍会占用主线程（后续方向是异步 `readdir`）；
   - 非 `trustedHost` 根按 fs 适配器读取：前 8 KiB 含 NUL 视为二进制，非法 UTF-8 整条拒绝；`bundled` 根是 `trustedHost`，按 Node 的宽松解码；
   - 技能 `path` 用 realpath 作为身份，符号链接别名会合并成一条；归档路径保留扫描路径，让 `.asar` 只读判断继续成立。
3. **解析**：`readSkillFile()` 调 `lib/frontmatter.js` 的 `parseSkill()`，底层是 `yaml@2.9.1`，与当前 provider 同版本。
   - `name` 必须非空字符串且 kebab-case；`description` 必须非空字符串；
   - 不接受 BOM（provider 的首行判断不会剥掉它）；
   - 旧键 `disableModelInvocation` / `modelInvocable` / `userInvocable` 直接让整条技能失效；
   - `disable-model-invocation` / `user-invocable` 接受布尔、数字 `1/0`、字符串 `true/yes/on/false/no/off/1/0`（大小写不敏感），其它值整条丢弃（不是"默认允许"）；
   - 失败的条目不会静默消失，会进 `warnings`（页面把每条 warning 原样逐条列在警告横幅里，标题文案是 `warningsTitle`；不要退回一条固定的「扫描未完成」提示，同名覆盖警告并不代表列表缺失）。
4. **合并**：按 `normalizePath(path)` 去重并合并 workspaces；同名冲突按根 rank 标 `shadowed`（字段没进 UI，只以 warning 原文显示；warning 逐条点名被覆盖的技能、获胜来源和生效文件）。项目根由 `collectRoots()` 附上 `project: { path, titles }`（`nearestProjectRoot()` 解析出的仓库根，标题来自注册工作区；工作区的主目录经 `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)` 读取），技能继承同一个对象。`readSkillFile()` 在解析后立刻算出 `wordCount`，正文随即丢弃；`discover()` 再算出 `descriptionWordCount`（用 `Intl.Segmenter('zh', { granularity: 'word' })` 的 `isWordLike` 片段计数，前者含 frontmatter，标点不计），页面只读这两个数。

   改分组相关代码时只需要记住这几条约束（显示规则本身见 README）：
   - 客户端按 `skill.group.key` 分组：同一仓库的 `project-dsh` / `project-agents` 共用一个 `project:<realpath>` key，不同仓库不混；来源组用 `source:<displaySource>`，归档根因此进 `bundled` 组；
   - 组头整行可点击折叠，但组内的「打开文件夹」按钮不能触发折叠：`onClick` 里用 `target.closest('button')` 拦掉；
   - 折叠状态按 `group.key` 存在 `collapsedGroups` 里，只隐藏该组技能列表；
   - 行内路径用 `displaySkillPath()`（项目组相对仓库根，其余相对主目录并缩成 `~`，由 `shortenHome()` / `rootDisplayPath` 算），完整路径挂在 `title` 上。
   - **登记来源**：`collectRegistry()` 按扫描根目录把 skills CLI 的锁文件读成一张表（全局锁给 `agentsHome/skills`，项目锁给 `<project>/.agents/skills`），`registryEntryOf()` 按技能名、其次按目录名查表，命中就给技能加 `registry` 字段（`source` / `sourceType` / `sourceUrl` / `pluginName` / `commit` / `installedAt` / `scope`）。没登记过的技能没有这个字段，页面因此不显示来源徽标。目录不在任何锁的管辖范围内时不会跨目录误命中。
5. **写**：`POST /invocation` 交给 `lib/skill-file.js` 的 `createSkillFile({ get, emit, logger })` → `updateInvocation(path, requested, { writableRoot })`。
   - `get`/`emit` 是必需参数，缺失时构造即抛 `TypeError`——不静默降级到 Node 回退写，也不静默跳过失效通知；`logger` 可选，只记录失效通知失败。
   - 路径落在 `.asar` 内时 handler 直接 403 `read_only_source`（按路径判断，不按 source）。
   - 读内容前同时抓两个版本令牌：provider 的 `fs.stat().version` 和 Node 的 `mtimeNs:size`（bigint stat）。
   - 有 `fs.writeText` 时用 `replaceIfVersion` + `workspace-write` 沙箱，`writableRoot` 取 inventory 的 `skill.rootPath`；围栏按 **realpath 之后**的目标判范围，扫描根若只是目录联接（`~/.agents/skills/<name>` 指向别的盘）就不算包含，`skill.rootPath` 不含真实目标时改用该文件所在目录（`dirname`，已 canonical）。provider version 拿不到（`stat` 抛错、返回 `undefined` 或没有 `version`）一律返回 `409 stale_unverifiable`，**绝不无守卫覆盖**。没有 `fs` 服务（或服务不能写）时走 Node 原子写：同目录 `.SKILL.md.dsh-skill-manager-<pid>-<ts>.tmp`，`renameSync` 前再比一次 `mtimeNs:size`，失败无条件删临时文件。
   - 改写由 `lib/frontmatter.js` 负责：先按行原位改，保留注释（含被改键行尾的注释）/CRLF/正文；用 `parseSkill` 校验；不一致（flow 映射、锚点等）再对原始文本做 YAML Document 重写。改写后回读并用 `parseSkill` 确认，`refreshed` 反映真实结果。
   - 成功后**无条件**发 `fs/observed`（`{kind:'present', version?}`，name `edit`）：writer 没回 version 时会再 `stat` 一次，仍拿不到就只发 `{kind:'present'}`——保存后立即生效不能依赖 writer 的返回值。没有 `fs` 服务时用 `{displayPath, targetKey}` 路径替身，因为监听方只读 `displayPath`。
6. **打开目录**：`POST /reveal` 只接受两种目标——当前扫描根本身，或某个项目根（`roots[].project.path`，即项目分组按钮打开的位置）；路径先 `normalizePath()` 比对，再 `statDirectory()` 判存在，`.asar` 路径直接 422 → `openFolder()`。

## inventory 索引（查询接缝）

`lib/inventory-index.js` 把「全量扫描」和「按路径查一个条目」分开：

- `read()` 全量扫描并替换快照；只有 `GET /inventory`（页面加载 / 刷新）调用。
- `findSkill(path)` 查技能快照，`findFolder(path)` 查扫描根或项目根；两者都按 `normalizePath()` 建 key，命中就是一次 map 查询。
- 快照未命中时重建一次，所以页面打开期间新建的技能仍可切换；真正的未知路径不会无限重扫。
- `POST /invocation` / `POST /reveal` 不再调用 `discover()`。写入成功后也不需要重建：条目的路径和 `rootPath` 没变，文件内容由 `lib/skill-file.js` 重新读取并用版本守卫校验。
- `apply()` 订阅 `fs/observed`：其它 surface 的变更调用 `invalidate()`，下一次查询重建。本插件 writer 发出的 `{ name: 'edit' }` 事件会跳过，否则每次开关后的下一次点击都会重扫。

## 7. 检查更新（源优先，CLI 兜底）

`POST /updates/check` 与 `POST /updates/apply` 由 `lib/skill-updates.js` 承担：

- **范围** `collectScopes()`：全局锁 `~/.agents/.skill-lock.json`（`XDG_STATE_HOME` 存在时改用 `$XDG_STATE_HOME/skills/.skill-lock.json`）加每个已注册项目根的 `skills-lock.json`；项目根取自 inventory 快照里 `roots[].project.path`。没有锁文件的范围不产生 scope，页面收到 `noLock: true`。
- **快路径（默认）** `directVerdicts()`：只要这个 scope 里每个受管技能都能读出源（`canProbeUpstream()`：`sourceType: 'github'`、`commit`、`skillPath` 齐全），就不启动 CLI，直接让源回答。每个源先 `ls-remote <url> <ref>` 拿当前 commit，和锁里的 `commit` 相同即 `unchanged`；不同才浅 fetch 两个 commit 比技能目录的 tree SHA。同源的技能共用工作副本（fetch 串行、读操作并发），不同源并行，一个源内最多 `SOURCE_CONCURRENCY = 4` 条同时探测。实测（47 条 / 8 个源）冷启动约 7 s，同一个进程里的第二次检查命中缓存约 20 ms；CLI 那条路一轮要 28 s，因为它给每个源各 clone 一遍。快路径不启动 CLI，所以响应里的 `cli.available` 是 `undefined`、`newSkills` 是空数组（页面本来就不渲染这两个字段）。
- **兜底** 只要有一个受管技能读不出源、或某个探测返回 `unknown`，这个 scope 就交回 CLI，走下面这条老路：
  - **探测** `probeCli()` 跑一次 `npx -y skills@latest --version` 并缓存（多个 scope 并发时也只跑一次）；拿不到就整体返回 `cli_unavailable`（503）。
  - **检查** 每个 scope 跑 `npx -y skills@latest check -g|-p`，`cwd` 是项目根；`parseCheckOutput()` 去掉 ANSI 与 `npm notice` 行，取 `↑ <name> has an update`，再用该 scope 锁文件的键过滤（不在锁里的名字丢弃），并顺带解析 `N new skills available from <source>` 作为提示（页面不安装新技能）。`check` 有更新时退出码非 0，不当作失败。
  - **复核** `verifyUpstream()`：CLI 的结论只对锁文件里存了 tree SHA（40 hex）的条目有效。存内容哈希（64 hex）的条目，CLI 是拿上游 tree SHA 比内容哈希，永远不相等（上游 bug），所以插件自己复核——先比该 ref 现在的 commit 与锁条目里的 `commit`，相同即仓库没动；不同才比技能目录在两处的 tree SHA。复核为「未变」的条目从 `updates` 里去掉；复核不出来的仍留在 `updates` 并进 `unverified`，页面会提示，不会藏掉真更新。
- **传输** 快路径与兜底的复核共用同一套源查询：
  - 顺序由 `lib/upstream.js` 决定：先 `createGitProbe()`（`lib/upstream-git.js`），git 回答不了才在允许时问 `createApiProbe()`（`lib/upstream-api.js`）。
  - git 通道：`ls-remote <url> <ref>` 拿当前 commit（每个源每 5 分钟一次），相同即 `unchanged`；不同才在 `%TEMP%\dsh-skill-manager-git\<url-hash>-<pid>` 的浅工作副本里一次 fetch 两个 commit（`--depth=1 --filter=blob:none`，只要 tree），再 `rev-parse <sha>:<技能目录>` 比两处 tree SHA。工作副本按源复用、跨请求保留，7 天未用的会被清掉；fetch 失败的源 60 秒内不重试。同源的 fetch 排队执行（git 会锁自己的 refs），`rev-parse` 只读所以允许并发，缓存的是 Promise，重复问同一个目录只花一次进程。
  - REST 通道：`/repos/{repo}/commits` 拿 commit，必要时 `/repos/{repo}/git/trees/{ref}?recursive=1` 比目录 tree SHA；`GH_HOST` 指向自建 host，`GITHUB_TOKEN`/`GH_TOKEN` 认证。**只有 git 根本跑不起来（ENOENT）时才无条件用**；git 报 unreachable / 失败时只在本机配了 token 才用，否则保持 `unknown`，避免把 60 次/小时的额度打光。API 返回 403/429 后冷却 5 分钟内不再请求。
  - 需求量的差别就是这条设计的意义：git 一轮全量（47 条 / 8 个源）REST 调用 0 次；全走 REST 时一轮就要几十次，一小时只能跑一到两轮。
- **更新** `apply(scopes, { names })`：`names` 必须是非空数组且每个都过 `SAFE_TOKEN`；对每个 scope 取 `names ∩ 锁文件键`，逐个 `cpSync` 备份技能目录到 `<dshHome>/skill-manager-backups/<时间戳>/<scope>/<name>`，用 `parseSkill()` 记录两个调用开关，然后跑 `npx -y skills@latest update -g|-p -y <names...>`，最后对新文件重新解析：状态与记录不同才调 `createSkillFile().updateInvocation()` 写回（`writableRoot` 是该 scope 的 skills 目录）。备份失败或文件不存在会进 `skipped`，写回失败进 `restoreFailures`。CLI 跑完后 handler 无条件 `index.invalidate()`。
- **执行方式** 不用管道（沙箱拒绝管道句柄）：`createCliRunner()` 用 `openSync` 打开临时日志当 `stdio`，子进程 `shell: true`（Windows 的 `npx` 是 `.cmd`），结束后读文件再删；超时分别是 check 120s、update 300s、version 60s。
