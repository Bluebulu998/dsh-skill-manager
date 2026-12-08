# GLOSSARY

本文件定义这个插件里会出现在接口、测试和页面文案中的领域词。架构词（module、interface、depth、seam、adapter、leverage、locality）按 `codebase-design` 的用法使用，这里不重复。

## 技能（skill）

一个可被模型或用户调用的能力单元。身份由 frontmatter 的 `name` 决定，不是目录名。

_不要_把目录名当作技能名。

## 技能文件（skill file）

承载一个技能的 `SKILL.md`，或扫描根下的扁平 `*.md`。解析规则以 `@deepseek-ai/dsh-skill-filesystem` 为准。

「技能文件模块」指 `lib/frontmatter.js`（解析与改写）和 `lib/skill-file.js`（单文件写入、版本守卫、失效通知）这一组模块，不是某一个物理文件。扫描期的读文件（stat、NUL 嗅探、UTF-8 解码）仍在 `index.js` 的 `readSkillFile()`，不属于这组模块。

## 调用状态（invocation state）

由 frontmatter 的两个键解析出的 `{ modelInvocable, userInvocable }`。它是页面开关和筛选的唯一依据，不等同于原始键名。

不要把「调用状态」说成「权限」：这里只控制模型或用户是否可调用。

## 扫描根（scan root）

provider 会列一层的目录：目录条目找 `<dir>/SKILL.md`，扁平条目接受 `*.md`；不递归。

项目级扫描根来自注册工作区解析出的仓库根。

## 来源（source）

provider 给扫描根的标签：`user-dsh`、`user-agents`、`custom`、`bundled`、`project-dsh`、`project-agents`。

页面可以为了显示把归档路径标成 `bundled`，但 inventory 返回的 `source` 保持 provider 的值。

## 登记来源（registry）

`skills` CLI 装技能时会把来源写进锁文件（全局 `~/.agents/.skill-lock.json`，项目 `skills-lock.json`）。宿主把这条来源挂到技能上，字段名 `registry`：来源仓库、仓库类型与地址、插件名、提交、安装时间，以及锁的归属（`global` / `project`）。

只有锁文件登记过的技能才有 `registry`；手动复制安装的技能没有锁条目，因此没有这个字段。页面上它表现为技能名旁的来源徽标。

不要把它和「来源（source）」混为一谈：`source` 是 provider 给扫描根的标签（`user-dsh`、`custom` 等），`registry` 是这个技能从哪个仓库装来的。

## 项目组（project group）

页面按 `project.path` 合并 `project-dsh` 和 `project-agents` 得到的分组。不同仓库不合并。

## 归档路径（archive path）

位于 `app.asar` 内的路径。只读；不能打开文件夹；Node 在归档外看不见它。

宿主把它分类为 `displaySource: 'bundled'` 且 `readOnly: true`，页面只读这两个字段，不再自己匹配 `.asar`。

## 引用图（reference graph）

从模型可调用技能正文里的技能文件路径，指向目标的边。目标不存在且不在归档内时记为断链。

禁用模型调用的技能正文不构成引用证据。

## inventory 索引（inventory index）

服务端最近一次全量扫描的快照，按规范化路径索引技能、扫描根和项目根。页面加载 / 刷新时重建；切换开关与打开文件夹只查它，不重扫。

不要把它和「技能注册表」混为一谈：索引来自扫盘，不是 `ctx.skills`。

## 页面分类（page classification）

宿主为每个根和技能附上的 `displaySource` / `displayRank` / `readOnly` / `group`。页面只渲染这组字段，不再自己维护来源顺序、归档正则或扫描根推导。

分类只有一个所有者：`lib/classification.js`。

## 提供器优先级（provider rank）

provider 用于同名遮蔽的 rank；数值越小优先级越高。

不要把它和页面的显示顺序混用。

## 显示顺序（display order）

页面的分组排序：全局根在前，项目组在后。由宿主 `lib/classification.js` 计算成 `displayRank` / `group`，页面只渲染。它属于展示策略，不是 provider 优先级。