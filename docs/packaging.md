# 出包与归档校验

`npm run pack` 依次跑测试、`scripts/build.mjs`、`npm pack`，最后校验归档内容；任何一项不过就不出包。

```powershell
npm run pack              # 测试 + build + npm pack + 校验归档
npm run pack -- --force   # 同版本覆盖，只在包还没发出去时用
```

- 产物是 `dist/<包名>-<version>.tgz`，`dist/` 与 `*.tgz` 已在 `.gitignore` 里。
- 同版本 tgz 已存在时脚本直接失败：先 `npm version patch --no-git-tag-version`（工作区不干净时 `npm version` 会拒绝，先 commit），或手改 `package.json` 的 `version`。
- 工作区有未提交改动时只警告不失败；看到那条警告就说明这个 tgz 对应不了任何 commit。

## 校验清单

- 归档里没有 `.git`、`AGENTS.md`、`node_modules`、`dist`、其它 `.tgz`。
- `exports` 的每个目标与 `dsh.bundle.patch` 都真的在包里。
- `index.js` / `client.js` / `lib/*.js` 的相对 import 都能在包内解析（按导入文件所在目录解析）。
- bare import 必须是 Node builtin（`node:fs` 与 `fs` 都算）、`react` 或 `package.json` 里声明的依赖。
- `files` 的每个模式都必须命中归档里的文件。
- 包内 `package.json` 的 name/version 与工作区一致。

## 两个容易忘的点

- `files` 是白名单：新增运行时文件忘了加进去，校验会以 `declared but missing from the archive` 或 `files pattern matches nothing` 失败，而不是发一个到对方机器上才坏的包。
- `yaml` 是运行时依赖，不会进 tgz；消费者安装 tgz 时由 npm 拉取。`pack.mjs` 会拒绝未声明的 bare import。
- `docs/` 不在 `files` 白名单里，不会进包；它只给仓库里的 agent 看。