# 交接文档：技能管理页（skill manager plugin）

给接手这个项目的 agent。先读完本文再动代码。用户手册在 `README.md`（用户能看到的规则以它为准，本文不复述），领域术语以 `GLOSSARY.md` 为准。

## 1. 它是什么、装在哪

- 一个 DSH Desktop 的本地 Bundle，提供左侧栏「技能管理」页：列出当前会被本地技能提供器扫描到的技能、两个 invocation 开关，并可直接改写对应 `SKILL.md` 的 frontmatter。
- 包名：`@bluebulu998/dsh-skill-manager`。bundle 列表、插件行 id、`plugin_manager` 的 entryId 都绑定它；改包名/目录必须连 profile 安装关系一起动（见下）。
- 项目目录就是本目录（文件夹名与包名的末段一致，都是 `dsh-skill-manager`），也是 profile 的安装目标：
  `%USERPROFILE%\.dsh\profiles\desktop\created-plugins\dsh-skill-manager`
- 安装关系（A–E，不要随手移动目录，也不要只改包名）：
  - A. profile 的 `package.json` 里有依赖 `"@bluebulu998/dsh-skill-manager": "link:C:/Users/.../created-plugins/dsh-skill-manager"`；
  - B. `node_modules/@bluebulu998/dsh-skill-manager` 是指向 `..\..\created-plugins\dsh-skill-manager` 的符号链接；
  - C. `pnpm-lock.yaml` 里包名键一处，specifier 与 version 各记录一处路径；
  - D. profile 的 `dsh.profile.bundles` 末尾列了本包；
  - E. 本包 `cordis.patch.yml` 只插入一行宿主插件：`id: "@bluebulu998/dsh-skill-manager:host"`。
- 运行环境：DSH Desktop（最低 0.2.2-rc.5，见 `package.json` 的 `engines.dsh`），profile `desktop`。`DSH_INSTALL_DIR` 指向安装目录里的 `@deepseek-ai/dsh`（当前在 `app.asar` 内）；Web GUI 端口每次启动都可能不同，用 `$env:DSH_WEB_URL`，别硬编码 URL。

### 改名 / 移动目录

在上面的 A–E 之外，还要处理两处代码里的名字，缺一处宿主会 ENOENT 或插件行消失：

1. 目录本身；
2. 本包 `package.json` 的 `name` 与 `cordis.patch.yml` 的插入 id/name（`scripts/build.mjs` 只校验“id 以包名为前缀”；`client.js` 顶部的 loader `id` 与 `index.js` 的 `@module` 注释也要同步）。

运行中的进程有 ESM realpath 缓存：改完链接后必须完整重启一次，重启前保留旧路径；之后再删旧链接。删前确认它是 SymbolicLink/Junction，不是真目录；删 Junction 用 `cmd /c rmdir`，不要用 `Remove-Item -Recurse`。旧 scope `@dsh-local` 的链接是历史残留，确认当前包正常加载后可以直接删。

## 2. 目录结构

```
package.json          包清单：exports、dsh.bundle.patch、dsh.client、测试脚本
cordis.patch.yml       宿主插件行（唯一一行 insert）
index.js              宿主半：3 条 /api 路由 + 扫描 + 打开目录
lib/frontmatter.js    frontmatter 解析与改写（yaml 2.9.1，与 provider 同源）
lib/skill-file.js     技能文件读写（fs 服务 / Node 回退、版本守卫、失效通知）
client.js             浏览器半：侧栏入口 + 主页面（React.createElement，无 JSX/无构建）
locale/{zh,en}.json   包级 locale 元数据
icon.svg / README.md  图标、用户文档
GLOSSARY.md           领域词：技能文件、调用状态、扫描根、来源、项目组、归档路径、引用图
scripts/build.mjs     静态检查（清单、exports、依赖钉版本、语法、locale、patch id）
scripts/pack.mjs      出包：跑测试 + `npm pack` + 校验归档内容（见 §6）
scripts/test-*.mjs    6 个测试，见 §7
scripts/probe-local.mjs 对本机真实目录跑一次发现，不开窗口、不写文件
```

`client.js` 是手写可读源码，不是打包产物；仓库没有编译步骤，`scripts/build.mjs` 只做静态校验。

## 3. 运行时结构

宿主半（`index.js` + `lib/`）：

- `index.js` 负责路由、扫描根推导、扫描和打开目录；`lib/frontmatter.js` 只做纯文本解析/改写；`lib/skill-file.js` 只做一次技能文件编辑（读、版本、写、回读、失效通知）。
- `apply(ctx)` 在 `ctx.inject(['connection'], ...)` 回调里用 `connection.fetch.register({ path, methods, requestBody:'buffered', fetch })` 注册三条路由：
  - `GET  /api/dsh-skill-manager/inventory`
  - `POST /api/dsh-skill-manager/invocation`
  - `POST /api/dsh-skill-manager/reveal`
- 三道路由都走连接鉴权；未带凭据直接请求会返回 401（已验证），这是预期行为。

浏览器半（`client.js`）：

- `sidebar.panellist` 注册 id `view-f14b8d9a-skill-manager`、order 20；
- `main` 用同一个 key 注册页面；
- 组件卸载时若本面板处于选中状态，调用 `layout.selectPanel(null)` 离开。

响应形状（页面依赖，不要擅自改名）：

```json
{ "ok": true, "generatedAt": "...",
  "roots": [{ "path": "...", "displayPath": "~/.dsh/skills", "source": "user-dsh", "rank": 400, "exists": true, "isDirectory": true,
              "workspaces": [{ "cwd": "...", "title": "..." }],
              "project": { "path": "D:\\repo", "titles": ["..."] } }],
  "skills": [{ "name": "...", "description": "...", "path": "...", "rootPath": "...", "rootDisplayPath": "~/.dsh/skills", "source": "...", "provider": "filesystem",
               "modelInvocable": true, "userInvocable": true, "workspaces": [], "workspaceTitles": [],
               "project": { "path": "D:\\repo", "titles": ["..."] },
               "rank": 400, "shadowed": false,
               "references": [{ "path": "~/.dsh/skills/leaf/SKILL.md", "exists": true }],
               "referencedBy": ["router-skill"] }],
  "warnings": ["..."] }
```

`roots` 仍随 inventory 返回，供服务端 `reveal` 校验和测试使用；页面不渲染扫描根表格（见 §5.7）。`roots` 还可能带 `skipSystem` / `trustedHost`，这是扫描规则元数据，客户端不读。

## 4. 数据流

1. **根**：`providerConfigs()` 读 `ctx.configEditor.configuration()`。
   - 直接挂载的 `dsh-skill-filesystem` 行：用合并后的 config。
   - 预设行（`dsh-agent-preset`）：技能提供器在其 `config.plugins` 子列表里，逐个子行读 `config`。
   - 预设里的 `customSkillDirs` 可能是 `!!js` 表达式，读不成字符串；`skippedCustom` 计数后回退到 `packagedPresetSkillsDir()`（由 `DSH_INSTALL_DIR` 推到的 `dsh-agent-preset/skills`）。
2. **扫描**：`discover()` 按根逐个 `scanRoot()`，规则与本地提供器一致：
   - 目录 → `<dir>/SKILL.md`（目录名不参与身份判定）；文件 → 以 `.md` 结尾（大小写敏感）；
   - 条目按名字排序后再解析，与 provider 的 `discoverRoot` 顺序一致；
   - `.system` 只在 `user-dsh` 根跳过（provider 只对这一根设 `skipSystem: true`）；其它根扫描点开头条目，包括 `.foo` 目录和 `.flat.md`；
   - 没有单文件大小上限；扫描仍是同步的，超大文件会占用主线程（后续方向是 inventory 缓存 + 异步 `readdir`）；
   - 非 `trustedHost` 根按 fs 适配器读取：前 8 KiB 含 NUL 视为二进制，非法 UTF-8 整条拒绝；`bundled` 根是 `trustedHost`，按 Node 的宽松解码；
   - 技能 `path` 用 realpath 作为身份，符号链接别名会合并成一条；归档路径保留扫描路径，让 `.asar` 只读判断继续成立。
3. **解析**：`readSkillFile()` 调 `lib/frontmatter.js` 的 `parseSkill()`，底层是 `yaml@2.9.1`，与当前 provider 同版本。
   - `name` 必须非空字符串且 kebab-case；`description` 必须非空字符串；
   - 不接受 BOM（provider 的首行判断不会剥掉它）；
   - 旧键 `disableModelInvocation` / `modelInvocable` / `userInvocable` 直接让整条技能失效；
   - `disable-model-invocation` / `user-invocable` 接受布尔、数字 `1/0`、字符串 `true/yes/on/false/no/off/1/0`（大小写不敏感），其它值整条丢弃（不是"默认允许"）；
   - 失败的条目不会静默消失，会进 `warnings`（页面上只显示一条通用横幅，文案是 `warnRefresh`）。
4. **合并**：按 `normalizePath(path)` 去重并合并 workspaces；同名冲突按根 rank 标 `shadowed`（字段没进 UI，只有 warning）。项目根由 `collectRoots()` 附上 `project: { path, titles }`（`nearestProjectRoot()` 解析出的仓库根，标题来自注册工作区），技能继承同一个对象。

   改分组相关代码时只需要记住这几条约束（显示规则本身见 README）：
   - 客户端按 `project.path` 把 `project-dsh` / `project-agents` 合成一个「项目 · 标题」组，不同仓库不混；
   - 组头整行可点击折叠，但组内的「打开文件夹」按钮不能触发折叠：`onClick` 里用 `target.closest('button')` 拦掉；
   - 折叠状态按 `group.key` 存在 `collapsedGroups` 里，只隐藏该组技能列表；
   - 行内路径用 `displaySkillPath()`（项目组相对仓库根，其余相对主目录并缩成 `~`，由 `shortenHome()` / `rootDisplayPath` 算），完整路径挂在 `title` 上。
5. **写**：`POST /invocation` 交给 `lib/skill-file.js` 的 `createSkillFile({ get, emit, logger })` → `updateInvocation(path, requested, { writableRoot })`。
   - `get`/`emit` 是必需参数，缺失时构造即抛 `TypeError`——不静默降级到 Node 回退写，也不静默跳过失效通知；`logger` 可选，只记录失效通知失败。
   - 路径落在 `.asar` 内时 handler 直接 403 `read_only_source`（按路径判断，不按 source）。
   - 读内容前同时抓两个版本令牌：provider 的 `fs.stat().version` 和 Node 的 `mtimeNs:size`（bigint stat）。
   - 有 `fs.writeText` 时用 `replaceIfVersion` + `workspace-write` 沙箱，`writableRoot` 取 inventory 的 `skill.rootPath`；provider version 拿不到（`stat` 抛错、返回 `undefined` 或没有 `version`）一律返回 `409 stale_unverifiable`，**绝不无守卫覆盖**。没有 `fs` 服务（或服务不能写）时走 Node 原子写：同目录 `.SKILL.md.dsh-skill-manager-<pid>-<ts>.tmp`，`renameSync` 前再比一次 `mtimeNs:size`，失败无条件删临时文件。
   - 改写由 `lib/frontmatter.js` 负责：先按行原位改，保留注释（含被改键行尾的注释）/CRLF/正文；用 `parseSkill` 校验；不一致（flow 映射、锚点等）再对原始文本做 YAML Document 重写。改写后回读并用 `parseSkill` 确认，`refreshed` 反映真实结果。
   - 成功后**无条件**发 `fs/observed`（`{kind:'present', version?}`，name `edit`）：writer 没回 version 时会再 `stat` 一次，仍拿不到就只发 `{kind:'present'}`——保存后立即生效不能依赖 writer 的返回值。没有 `fs` 服务时用 `{displayPath, targetKey}` 路径替身，因为监听方只读 `displayPath`。
6. **引用图**：`scanRouteReferences()` 从每个 `modelInvocable !== false` 的正文里抽技能文件路径——只认 `.dsh`/`.agents` 下的 `skills` 根，以及安装包内的 `app.asar/dsh/skills`（两种根形态对应正则里的两条交替）。`existsSync` 判存续，`app.asar` 内的路径只标 `archive: true` 不算断链（Node 看不见归档内部）。反向索引给每个技能填 `referencedBy`，断链汇总成一条 warning。
   - 正文是**临时载体**：`discover()` 用 `__text` 收一次，扫完立即 `delete`，响应里不能出现正文。
   - **disabled 技能的正文不算证据**（`modelInvocable === false` 直接跳过）：模型发现不了的路由不构成路由；用户点名调用属于例外场景，不值得为它建图。
   - 引用图只覆盖技能正文里的路径，`design-library/INDEX.md` 这类**库外索引文件的路径不算**——那需要另一个 lint。
7. **打开目录**：`POST /reveal` 只接受两种目标——当前扫描根本身，或某个项目根（`roots[].project.path`，即项目分组按钮打开的位置）；路径先 `normalizePath()` 比对，再 `statDirectory()` 判存在，`.asar` 路径直接 422 → `openFolder()`。

## 5. 必须知道的坑（都是踩过的）

1. **不要用 `ctx.skills.snapshot()` 取数据。** 当前 profile 里注册表挂在 profile 根，`dsh-skill-filesystem` 挂在每个 Agent 预设的作用域里；宿主级快照看不到这些 provider。页面因此自己扫盘。
2. **`configEditor` 只直接暴露顶层行。** 预设的技能配置在 `config.plugins` 里，之前的 bug 就是只匹配了顶层 `entry.name`。
3. **`windowsHide: true` 会连 Explorer 文件夹窗口一起隐藏**（`SW_HIDE`），表现就是"点了没反应"。打开目录必须保持可见窗口。
4. **Explorer 按逗号/等号拆命令行**，直接传原始路径可能打开别的东西且不报错；必须用 `pathToFileURL(..., { windows:true })` 编码，把非 ASCII 转义还原、`,`/`=` 转义。
5. **`.asar` 里的目录打不开**：宿主返回 `422 unsupported_root`，客户端按钮直接禁用。
6. **页面排序 ≠ 提供器优先级。** 客户端用 `SOURCE_DISPLAY`（全局在前：user-dsh、user-agents、custom、bundled，然后 project-*），服务端用 `SOURCE_RANKS` 按提供器 rank 返回；改顺序要同时改这两处，否则分组顺序会不一致。
7. **扫描根表格已删除。** inventory 仍返回 `roots`（`reveal` 校验和测试依赖它），但页面不渲染；缺失根因此没有专用视图——分组只来自确实有技能的根，空根/不存在根点不到。技能行依赖服务端新增的 `rootPath` 字段（别删）；旧宿主没有 `rootPath` 时客户端用 `scanRootOf()` 从技能文件路径兜底。
8. **frontmatter 由 `yaml@2.9.1` 解析，和 provider 同版本。** 不要再手写 YAML 子集；引号键、锚点、块标量都交给库。BOM 和旧 camelCase invocation 键会被拒绝，这是 provider 的行为，不是 bug。遇到"页面不显示但模型能看到"的技能，先看 `warnings` 里的具体原因（`parseSkill` 的 code 映射成中文）。
9. **`yaml` 是插件第一个运行时依赖。** `package.json` 精确钉在 `2.9.1`；本地开发要在插件目录 `npm install`，打包后的消费者由 npm 安装依赖。`pack.mjs` 会拒绝未声明的 bare import。
10. **页面文案在两处**：`client.js` 的 `ZH`/`EN` 字典，以及 `locale/*.json` 的包元数据。改文案改前者。
11. **别根据 GUI 端口/历史 URL 做判断**；每次启动都变。
12. **`app.asar` 只读按路径判断，不按 `source`。** 预设把随包技能挂在 `customSkillDirs` 上，所以它们进 inventory 时 `source` 是 `custom`；只查 `source === 'bundled'` 会让点击写入落到 Electron 的只读 asar 里，最后只报 `write_failed`。`isArchivePath()` 同时用于写保护、`reveal` 和客户端显示。
13. **内置技能不等于文件系统技能。** 会话里看到的 office、visualize、official-plugins、personalized-pages 等是插件通过 `ctx.skills.registerProvider()` 注册的，没有扫描根；按设计这一页看不到它们（README「限制」里写明了）。asar 里能被扫到的只有预设 `dsh-agent-preset/skills`（当前 `dsh-doc`）。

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
- 校验内容：归档里没有 `.git`、`AGENTS.md`、`node_modules`、`dist`；`exports` 的每个目标与 `dsh.bundle.patch` 都真的在包里；`index.js`/`client.js`/`lib/*.js` 的相对 import 都在包里；bare import 必须是 Node builtin、`react` 或 `package.json` 里声明的依赖；`files` 的每个模式都必须匹配到归档里的文件；包内 `package.json` 的 name/version 与工作区一致。
- `files` 是白名单：新增运行时文件忘了加进去，校验会以 `declared but missing from the archive` 或 `files pattern matches nothing` 失败，而不是发一个到对方机器上才坏的包。
- `yaml` 是运行时依赖，不会进 tgz；消费者安装 tgz 时由 npm 拉取。`pack.mjs` 会拒绝未声明的 bare import。
- 工作区有未提交改动时只警告不失败；看到那条警告就说明这个 tgz 对应不了任何 commit。

## 7. 测试与自检

本机 PATH 有 `node` 时直接 `npm test`（依次跑 6 个 `scripts/test-*.mjs`，最后跑 `scripts/build.mjs`）。PATH 上没有 `node` 时，用运行时自带的 Electron 当 Node，把 `npm test` 里的每个命令换成同样的调用：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
$env:ELECTRON_NO_ASAR = '1'   # 必须：asar 的 fs 包装层会把 test-host 里含 .asar 的 mkdir 拦成 ENOTDIR
& $env:DSH_NODE_EXECUTABLE "<插件目录>\scripts\<脚本>.mjs"
```

每个测试覆盖什么，看文件顶部的 `/** */` 注释，这里不复述。只想看扫描结果、不开窗口也不写文件：`npm run probe -- "<工作区路径>"`。

测试依赖插件的 `node_modules`（`yaml`），先 `npm install`；`pack` 也复用这份依赖。`test-host` 里的 junction fixture 在权限不足时只打印 skip，不算失败。

## 8. 已知限制与未做的事

- 只显示文件系统里的技能；用 `ctx.skills.register()` 注册的运行时技能不出现，随包分发但由插件注册的内置技能（office、visualize 等）同样看不到。
- 同名覆盖只标记不隐藏；`shadowed` 字段没进 UI。
- 扫描根只读；增删改根要改预设，页面不提供（打开文件夹按钮以分组为单位，没有根级别的视图）。
- 不解析 `metadata`；`name`/`description` 必须是非空字符串，写成嵌套结构或非标量会整条丢弃。
- 扫描仍是同步 `readdirSync`/`readFileSync`，遇到超大 `SKILL.md` 会占用主线程；去掉 1 MiB 上限后这个风险更明显，后续方向是 inventory 缓存 + 异步化。
- 打开目录只支持 Windows（代码里有 darwin/linux 分支但没有在真机验证）。
- 有 git 仓库（2026-11-28 初始化，分支 `main`）；改前 commit，`git diff` 就是 review。仓库只收本目录，不要把 `node_modules`、`dist` 或 profile 文件提交进来。

## 9. 下一步可能的方向

1. 把 `shadowed` 做成可见徽标并支持按工作区过滤（现在多工作区时同名技能只是被提示）。
2. 增加分组级的批量收起 / 展开，以及可选的按项目过滤。
3. Windows 之外验证 `open` / `xdg-open` 分支。
4. 若 DSH 提供 scope-aware 的 skills 读取入口，可替换自研扫描，去掉解析差异。
5. inventory 缓存 + 异步扫描，消掉超大 `SKILL.md` 阻塞主线程的问题。