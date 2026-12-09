# 交接文档：技能管理页（skill manager plugin）

给接手这个项目的 agent。先读完本文再动代码。用户手册在 `README.md`（用户能看到的规则以它为准，本文不复述），领域术语以 `GLOSSARY.md` 为准。

## 1. 它是什么、装在哪

- 一个 DSH Desktop 的本地 Bundle，提供左侧栏「技能管理」页：列出当前会被本地技能提供器扫描到的技能、两个 invocation 开关，并可直接改写对应 `SKILL.md` 的 frontmatter。
- 包名：`@bluebulu998/dsh-skill-manager`。bundle 列表、插件行 id、`plugin_manager` 的 entryId 都绑定它；改包名/目录必须连 profile 安装关系一起动（见下）。
- 项目目录就是本目录（文件夹名与包名的末段一致，都是 `dsh-skill-manager`），也是 profile 的安装目标：
  `%USERPROFILE%\.dsh\profiles\desktop\created-plugins\dsh-skill-manager`
- 运行环境：DSH Desktop（最低 0.2.2-rc.5，见 `package.json` 的 `engines.dsh`），profile `desktop`。`DSH_INSTALL_DIR` 指向安装目录里的 `@deepseek-ai/dsh`（当前在 `app.asar` 内）；Web GUI 端口每次启动都可能不同，用 `$env:DSH_WEB_URL`，别硬编码 URL。

### 安装关系与改名

改包名或移动目录要同时改五处 profile 安装关系（A–E）和两处代码里的名字，缺一处宿主会 ENOENT 或插件行消失；完整清单与 ESM realpath 缓存的清理步骤见 [`docs/install-relations.md`](docs/install-relations.md)。

## 2. 目录结构

```
package.json          包清单：exports、dsh.bundle.patch、dsh.client、测试脚本
cordis.patch.yml       宿主插件行（唯一一行 insert）
index.js              宿主半：3 条 /api 路由 + 扫描 + 打开目录
lib/frontmatter.js    frontmatter 解析与改写（yaml 2.9.1，与 provider 同源）
lib/skill-file.js     技能文件读写（fs 服务 / Node 回退、版本守卫、失效通知）
lib/inventory-index.js inventory 快照与按规范化路径查询（技能 / 扫描根 / 项目根）
lib/skill-updates.js  skills CLI 更新：锁文件范围、跑 CLI、解析输出、备份与调用开关重写；也负责读锁文件里的登记来源（collectRegistry / registryEntryOf）
lib/upstream.js       上游复核入口：先走 git（`upstream-git.js`），git 跑不了或配了 token 才退回 REST（`upstream-api.js`）
lib/upstream-git.js   git 通道：`ls-remote` 比 ref 的 commit，必要时 depth-1 fetch 两个 commit 再比目录 tree SHA
lib/upstream-api.js   REST 通道（兜底）：`/commits` 比 commit，必要时 `/git/trees` 比目录 tree SHA
lib/upstream-entry.js 锁条目规范化：repo / clone URL（`GH_HOST`）/ commit / ref / 技能目录
lib/git.js            跑 git：用文件描述符接 stdio（沙箱拒绝管道），禁止交互式凭据
lib/classification.js  页面分类唯一所有者：displaySource / displayRank / readOnly / group
client.js             浏览器半：侧栏入口 + 主页面（React.createElement，无 JSX/无构建）
locale/{zh,en}.json   包级 locale 元数据
icon.svg / README.md  图标、用户文档
GLOSSARY.md           领域词：技能文件、调用状态、扫描根、来源、项目组、归档路径、引用图
docs/                 低频参考：安装关系、数据流细节、inventory 响应形状、出包校验（不进 tgz）
scripts/build.mjs     静态检查（清单、exports、依赖钉版本、语法、locale、patch id）
scripts/pack.mjs      出包：跑测试 + `npm pack` + 校验归档内容（见 §6）
scripts/test-*.mjs    8 个测试，见 §7
scripts/probe-local.mjs 对本机真实目录跑一次发现，不开窗口、不写文件
```

`client.js` 是手写可读源码，不是打包产物；仓库没有编译步骤，`scripts/build.mjs` 只做静态校验。

## 3. 运行时结构

宿主半（`index.js` + `lib/`）：

- `index.js` 负责路由、扫描根推导、扫描和打开目录；`lib/frontmatter.js` 只做纯文本解析/改写；`lib/skill-file.js` 只做一次技能文件编辑（读、版本、写、回读、失效通知）；`lib/inventory-index.js` 保存一份扫描快照，按规范化路径回答「哪个技能 / 哪个根」。
- `apply(ctx)` 在 `ctx.inject(['connection'], ...)` 回调里用 `connection.fetch.register({ path, methods, requestBody:'buffered', fetch })` 注册三条路由：
  - `GET  /api/dsh-skill-manager/inventory`
  - `POST /api/dsh-skill-manager/invocation`
  - `POST /api/dsh-skill-manager/reveal`
  - `POST /api/dsh-skill-manager/updates/check`
  - `POST /api/dsh-skill-manager/updates/apply`
- 三道路由都走连接鉴权；未带凭据直接请求会返回 401（已验证），这是预期行为。
- `createInventoryIndex({ scan, normalizePath })` 是三条路由共用的查询接缝：`read()` 全量扫描并替换快照（只有 inventory 路由调用），`findSkill(path)` / `findFolder(path)` 只查 map；快照未命中时重建一次。写入成功后不重建，因为条目身份（路径、rootPath）没变，文件内容由 writer 重新读取校验。
- `lib/classification.js` 是页面分类的唯一所有者：`classifyRoot(root, normalizePath)` 返回 `displaySource` / `displayRank` / `readOnly` / `group`，技能直接继承根的这组字段。客户端只渲染这组字段，不再保留来源顺序表、归档正则或 `scanRootOf()`。

浏览器半（`client.js`）：

- `sidebar.panellist` 注册 id `view-f14b8d9a-skill-manager`、order 20；
- `main` 用同一个 key 注册页面；
- 组件卸载时若本面板处于选中状态，调用 `layout.selectPanel(null)` 离开。
- 页面只渲染宿主给的 `displaySource` / `displayRank` / `readOnly` / `group`；不再保留来源顺序表、`.asar` 正则或 `scanRootOf()` 兜底。

响应形状见 [`docs/inventory-response.md`](docs/inventory-response.md)。页面依赖这些字段名，不要擅自改名；`roots` 仍随 inventory 返回，供服务端 `reveal` 校验和测试使用（页面不渲染扫描根表格，见 §5.7）。

## 4. 数据流

七个阶段，细节（字段、错误码、正则、版本守卫）见 [`docs/data-flow.md`](docs/data-flow.md)：

1. **根** `providerConfigs()` → 2. **扫描** `discover()` / `scanRoot()` → 3. **解析** `parseSkill()` → 4. **合并与分组** → 5. **写** `createSkillFile()` → 6. **引用图** `scanRouteReferences()` → 7. **打开目录** `reveal`。

查询侧由 `createInventoryIndex()` 收口：`GET /inventory` 的 `read()` 全量扫描并替换快照；`POST /invocation` 与 `POST /reveal` 只用 `findSkill()` / `findFolder()` 查快照，未命中才重建一次。

分类由 `lib/classification.js` 唯一决定：根在 `collectRoots()` 末尾拿到 `displaySource` / `displayRank` / `readOnly` / `group`，技能在 `discover()` 里继承同一组字段。页面不得再从 `source`、路径或项目对象推导这些值。

改哪一段就先读 [`docs/data-flow.md`](docs/data-flow.md) 里对应那一节；页面显示规则以 README 为准。

## 5. 必须知道的坑（都是踩过的）

1. **不要用 `ctx.skills.snapshot()` 取数据。** 当前 profile 里注册表挂在 profile 根，`dsh-skill-filesystem` 挂在每个 Agent 预设的作用域里；宿主级快照看不到这些 provider。页面因此自己扫盘。
2. **`configEditor` 只直接暴露顶层行。** 预设的技能配置在 `config.plugins` 里，之前的 bug 就是只匹配了顶层 `entry.name`。
3. **`windowsHide: true` 会连 Explorer 文件夹窗口一起隐藏**（`SW_HIDE`），表现就是"点了没反应"。打开目录必须保持可见窗口。
4. **Explorer 按逗号/等号拆命令行**，直接传原始路径可能打开别的东西且不报错；必须用 `pathToFileURL(..., { windows:true })` 编码，把非 ASCII 转义还原、`,`/`=` 转义。
5. **`.asar` 里的目录打不开**：宿主返回 `422 unsupported_root`，客户端按钮直接禁用。
6. **显示顺序只由宿主决定。** `lib/classification.js` 的 `DISPLAY_RANKS` 把全局根排在项目组之前；客户端只读 `displayRank` / `group`，没有第二张来源表。`rank` 只表示 provider 同名遮蔽优先级（数值越小越优先），不要拿它排序页面，也不要在客户端重新判断来源、归档或扫描根。
7. **扫描根表格已删除。** inventory 仍返回 `roots`（`reveal` 校验和测试依赖它），但页面不渲染；缺失根因此没有专用视图——分组只来自确实有技能的根，空根/不存在根点不到。技能行依赖服务端 `rootPath` 字段（别删）；客户端已不再从技能路径推导扫描根，宿主和页面必须一起重载。
8. **frontmatter 由 `yaml@2.9.1` 解析，和 provider 同版本。** 不要再手写 YAML 子集；引号键、锚点、块标量都交给库。BOM 和旧 camelCase invocation 键会被拒绝，这是 provider 的行为，不是 bug。遇到"页面不显示但模型能看到"的技能，先看 `warnings` 里的具体原因（`parseSkill` 的 code 映射成中文）。
9. **`yaml` 是插件第一个运行时依赖。** `package.json` 精确钉在 `2.9.1`；本地开发要在插件目录 `npm install`，打包后的消费者由 npm 安装依赖。`pack.mjs` 会拒绝未声明的 bare import。
10. **页面文案在两处**：`client.js` 的 `ZH`/`EN` 字典，以及 `locale/*.json` 的包元数据。改文案改前者。
11. **别根据 GUI 端口/历史 URL 做判断**；每次启动都变。
12. **`app.asar` 只读按路径判断，不按 `source`。** 预设把随包技能挂在 `customSkillDirs` 上，所以它们进 inventory 时 `source` 是 `custom`；只查 `source === 'bundled'` 会让点击写入落到 Electron 的只读 asar 里，最后只报 `write_failed`。`isArchivePath()` 现在归 `lib/classification.js` 所有：宿主用它决定 `displaySource: 'bundled'` / `readOnly`，写保护和 `reveal` 也用它；客户端只读 `readOnly`。
13. **内置技能不等于文件系统技能。** 会话里看到的 office、visualize、official-plugins、personalized-pages 等是插件通过 `ctx.skills.registerProvider()` 注册的，没有扫描根；按设计这一页看不到它们（README「限制」里写明了）。asar 里能被扫到的只有预设 `dsh-agent-preset/skills`（当前 `dsh-doc`）。
14. **搜索是客户端过滤，不是服务端查询。** 只命中 `name` 和 `description`（空格分词、全部命中），高亮由 `highlightText()` 拆 `<mark>`；进入搜索时 `collapsedBeforeSearch` 保存折叠状态并全部展开，搜索中可再收起，清空后恢复。别加 `/api` 搜索路由、别搜路径/正文，也不要让每次按键都重新展开分组。
15. **invocation / reveal 不要再调 `discover()`。** 两条动作路由都走 `createInventoryIndex()`；全量扫描只属于 `GET /inventory`（页面加载/刷新）和索引未命中后的一次重建。`fs/observed` 订阅会 `invalidate()`，但跳过本插件 writer 发出的 `{ name: 'edit' }` 事件——否则每次开关之后的下一次点击都会重扫。

16. **卡片上的来源徽标来自 skills CLI 的锁文件，不是扫描来源。** `lib/skill-updates.js` 的 `collectRegistry()` 按**扫描根目录**把锁文件读成一张表：全局锁管 `agentsHome/skills`，项目锁管 `<project>/.agents/skills`。`registryEntryOf()` 先按技能 `name` 查、其次按目录名查，命中才给技能加 `registry` 字段（`source` / `sourceType` / `sourceUrl` / `pluginName` / `commit` / `installedAt` / `scope`）。客户端只渲染 `registry.source`（缺了退回 `sourceUrl`），tooltip 放其余字段；**没有 `registry` 字段的技能不显示徽标**——手动装的技能查不到来源是 CLI 的语义，不是 bug。注意别和 `displaySource`（provider 的扫描来源标签）混为一谈，两者含义不同。
17. **更新检查只用 `skills` CLI 的锁文件范围。** `lib/skill-updates.js` 的 `collectScopes()` 只认全局锁 `~/.agents/.skill-lock.json`（设了 `XDG_STATE_HOME` 时是 `$XDG_STATE_HOME/skills/.skill-lock.json`）和各项目根的 `skills-lock.json`；手动装的技能查不到，这是 CLI 的语义不是缺陷。`check` 只有文本输出（`--json` 不支持），所以 `parseCheckOutput()` 解析 `↑ <name> has an update` 行，并按锁文件的键过滤——不在锁里的名字一律丢弃。**跑 CLI 不能用管道**：DSH Windows 沙箱拒绝管道句柄（和 `scripts/build.mjs` 里 `stdio: 'inherit'` 同一条限制），所以 `createCliRunner()` 打开一个临时日志文件当 `stdio` 描述符，并给子进程 `shell: true`（Windows 上 `npx` 是 `.cmd`）；`shell: true` 不转义参数，因此每个参数先过 `SAFE_TOKEN`。更新是整目录重装：先 `cpSync` 备份到 `<dshHome>/skill-manager-backups/<时间戳>/`，记录 `parseSkill()` 的两个开关，CLI 跑完再按需用 `createSkillFile()` 写回；apply 之后必须 `index.invalidate()`。真实 `skills update` 至今只在夹具里跑过，没有对真技能执行过。
18. **CLI 的「有更新」结论对内容哈希条目不可信。** `skills` CLI 1.10.1 的全局检查拿上游目录的 git tree SHA（40 hex）去比锁文件里的 `skillFolderHash`；多数条目存的是内容哈希（64 hex），两者永不相等 → 上游根本没动也报「有更新」（本机 37 个里报 34 个）。CLI 自己的 TTY 提示只认 40 hex 条目（`lockedSkills()` 用 `TREE_SHA.test()` 过滤），说明这是上游的格式错配，别改 CLI。插件侧用 `lib/upstream.js` 复核：先比该 ref 现在的 commit 与锁条目里的 `commit`（相同即仓库没动），不同才比技能目录在两处的 tree SHA；复核为「未变」的条目从 `updates` 里去掉，复核不出来的保留并记进 `unverified`（不会藏掉真更新）。

    复核走哪条通道是有讲究的，别改回「直接打 REST」：

    - 首选 `lib/upstream-git.js`：`ls-remote <url> <ref>` 拿当前 commit，不同才在 `%TEMP%\dsh-skill-manager-git\<url-hash>-<pid>` 的工作副本里 `fetch --depth=1 --filter=blob:none <commit> <head>`，再 `rev-parse <sha>:<技能目录>` 比 tree SHA。**不占 REST 额度**：本机 37 条 / 7 个源实测整轮 16–18 s、REST 调用 0 次。每个源一个工作副本，跨请求复用（`index.js` 里 `upstreamLookup` 是模块级缓存）；超过 `REPO_MAX_AGE_MS`（7 天）的由 `pruneStaleRepos()` 按 `.dsh-skill-manager-used` 标记清掉。
    - `lib/upstream-api.js` 只是兜底，触发条件写死在 `lib/upstream.js`：git 报 `git_unavailable`（`lib/git.js` 的 `missing: true`，即 ENOENT）时无条件用；git 报 `unreachable` / `fetch_failed` 时**只有配了 `GITHUB_TOKEN` / `GH_TOKEN` 才用**（此时额度 5000/h）。无 token 时一轮全量检查就能把 60 次/小时打光，那正是上一轮「全部退化成 unknown、误报继续存在」的原因——别放松这个条件。
    - API 返回 403/429 后 facade 冷却 5 分钟（`API_COOLDOWN_MS`），期间不再发请求，条目直接报 `unknown`；git 侧 ref 的 commit 缓存 5 分钟、失败的 fetch 60 秒内不重试。
    - 两处都不产生「有更新」的假结论：git 的 commit 相同即 `unchanged`，tree SHA 相同即 `unchanged`，复核不出来才是 `unknown`（保留 + unverified）。

## 6. 改完如何生效

- **只改文档 / package.json scripts**：不需要重载。
- **改了 `index.js`、`lib/*.js` 或 `client.js`**：插件行 off/on 一次即可让宿主半重新导入：
  1. `plugin_manager` `list_plugins` 确认 entryId 是 `include:@bluebulu998/dsh-skill-manager:host`；
  2. `set_plugin` `{ target: "include:@bluebulu998/dsh-skill-manager:host", enabled: false }`；
  3. 同样参数 `enabled: true`。
  - 两次调用都应为 `application: "applied"`；profile 的 `cordis.patch.yml` 不会留下开关残留（已确认）。
  - 浏览器半可能仍缓存旧的 `client.js`，让用户按一次 Ctrl+R 刷新窗口；宿主侧改动不需要刷新。

### 出包（分享用）

```powershell
npm run pack              # 测试 + build + npm pack + 校验归档
npm run pack -- --force   # 同版本覆盖，只在包还没发出去时用
```

- 产物是 `dist/<包名>-<version>.tgz`，`dist/` 与 `*.tgz` 已在 `.gitignore` 里。同版本 tgz 已存在时脚本直接失败：先 `npm version patch --no-git-tag-version`（工作区不干净时 `npm version` 会拒绝，先 commit）或手改 `package.json` 的 `version`。
- 归档校验清单、`files` 白名单语义和 `yaml` 依赖的处理见 [`docs/packaging.md`](docs/packaging.md)。
- 工作区有未提交改动时只警告不失败；看到那条警告就说明这个 tgz 对应不了任何 commit。

## 7. 测试与自检

本机 PATH 有 `node` 时直接 `npm test`（9 个 `scripts/test-*.mjs`，最后跑 `scripts/build.mjs`）。没有 `node` 时用运行时自带的 Electron 当 Node：先设 `$env:ELECTRON_RUN_AS_NODE = '1'` 和 `$env:ELECTRON_NO_ASAR = '1'`（asar 的 fs 包装层会把 test-host 里含 `.asar` 的 `mkdir` 拦成 `ENOTDIR`），再把 `npm test` 里的每条命令换成 `& $env:DSH_NODE_EXECUTABLE "<脚本路径>"`。

每个测试覆盖什么，看文件顶部的 `/** */` 注释，这里不复述。只想看扫描结果、不开窗口也不写文件：`npm run probe -- "<工作区路径>"`。

测试依赖插件的 `node_modules`（`yaml`），先 `npm install`；`pack` 也复用这份依赖。`test-host` 里的 junction fixture 在权限不足时只打印 skip，不算失败。

## 8. 已知限制与下一步

- 只显示文件系统里的技能；用 `ctx.skills.register()` 注册的运行时技能不出现，随包分发但由插件注册的内置技能（office、visualize 等）同样看不到。
- 同名覆盖只标记不隐藏；`shadowed` 字段没进 UI。
- 扫描根只读；增删改根要改预设，页面不提供（打开文件夹按钮以分组为单位，没有根级别的视图）。
- 不解析 `metadata`；`name`/`description` 必须是非空字符串，写成嵌套结构或非标量会整条丢弃。
- 全量扫描仍是同步 `readdirSync`/`readFileSync`，打开页面或手动刷新会占用主线程；切换开关与打开文件夹已走 inventory 索引，不再重复扫描。去掉 1 MiB 上限后超大文件的风险更明显，后续方向是把首次扫描异步化。
- 打开目录只支持 Windows（代码里有 darwin/linux 分支但没有在真机验证）。
- 有 git 仓库（2026-11-28 初始化，分支 `main`）；改前 commit，`git diff` 就是 review。仓库只收本目录，不要把 `node_modules`、`dist` 或 profile 文件提交进来。
- 下一步：`shadowed` 做成可见徽标并按工作区过滤；分组级批量收起/展开与按项目过滤；Windows 之外验证 `open`/`xdg-open`；若 DSH 提供 scope-aware 的 skills 读取入口，就替换自研扫描。
