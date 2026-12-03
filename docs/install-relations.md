# 安装关系与改名

本包是 profile 里的链接安装，不是复制安装。以下五处（A–E）缺一处，宿主会 ENOENT 或插件行消失。

- A. profile 的 `package.json` 里有依赖 `"@bluebulu998/dsh-skill-manager": "link:C:/Users/.../created-plugins/dsh-skill-manager"`；
- B. `node_modules/@bluebulu998/dsh-skill-manager` 是指向 `..\..\created-plugins\dsh-skill-manager` 的符号链接；
- C. `pnpm-lock.yaml` 里包名键一处，specifier 与 version 各记录一处路径；
- D. profile 的 `dsh.profile.bundles` 末尾列了本包；
- E. 本包 `cordis.patch.yml` 只插入一行宿主插件：`id: "@bluebulu998/dsh-skill-manager:host"`。

## 改名 / 移动目录

在 A–E 之外，还要处理两处代码里的名字：

1. 目录本身；
2. 本包 `package.json` 的 `name` 与 `cordis.patch.yml` 的插入 id/name（`scripts/build.mjs` 只校验「id 以包名为前缀」；`client.js` 顶部的 loader `id` 与 `index.js` 的 `@module` 注释也要同步）。

运行中的进程有 ESM realpath 缓存：改完链接后必须完整重启一次，重启前保留旧路径；之后再删旧链接。删前确认它是 SymbolicLink/Junction，不是真目录；删 Junction 用 `cmd /c rmdir`，不要用 `Remove-Item -Recurse`。旧 scope `@dsh-local` 的链接是历史残留，确认当前包正常加载后可以直接删。

不要随手移动目录，也不要只改包名。