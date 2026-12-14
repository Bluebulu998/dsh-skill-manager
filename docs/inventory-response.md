# Inventory 响应形状

`GET /api/dsh-skill-manager/inventory` 返回下面这个结构。页面直接读这些字段名，改名前先改客户端。下面的示例由 `lib/contracts.js` 的 `validateInventory()` 校验，`npm run audit` 会用同一个校验器跑一遍。

```json
{ "ok": true, "generatedAt": "...",
  "roots": [{ "path": "...", "displayPath": "~/.dsh/skills", "source": "user-dsh", "rank": 400, "exists": true, "isDirectory": true,
              "displaySource": "user-dsh", "displayRank": 10, "readOnly": false,
              "group": { "kind": "source", "key": "source:user-dsh", "source": "user-dsh" },
              "workspaces": [{ "cwd": "...", "title": "..." }],
              "project": { "path": "D:\\repo", "titles": ["..."] } }],
  "skills": [{ "name": "...", "description": "...", "wordCount": 1240, "descriptionWordCount": 18,
               "path": "...", "rootPath": "...", "rootDisplayPath": "~/.dsh/skills", "source": "...", "provider": "filesystem",
               "displaySource": "user-dsh", "displayRank": 10, "readOnly": false,
               "group": { "kind": "source", "key": "source:user-dsh", "source": "user-dsh" },
               "modelInvocable": true, "userInvocable": true, "workspaces": [], "workspaceTitles": [],
               "project": { "path": "D:\\repo", "titles": ["..."] },
               "rank": 400, "shadowed": false,
               "registry": { "source": "mattpocock/skills", "sourceType": "github", "sourceUrl": "https://github.com/mattpocock/skills.git",
                             "pluginName": "mattpocock-skills", "commit": "9169c92...", "installedAt": "2026-12-02T21:56:00.213Z", "scope": "global" },
               "references": [{ "path": "~/.dsh/skills/leaf/SKILL.md", "exists": true }],
               "referencedBy": ["router-skill"] }],
  "warnings": ["..."] }
```

字段说明（数据怎么算出来的见 `docs/data-flow.md`）：

- `roots`：服务端 `reveal` 校验和测试依赖它，页面不渲染扫描根表格。
- `roots[].skipSystem` / `trustedHost`：扫描规则元数据，客户端不读。
- `displaySource` / `displayRank` / `readOnly` / `group`：宿主的页面分类，根和技能都有。页面只渲染这组字段，不再自己维护来源顺序、归档正则或扫描根推导。
  - `displaySource`：归档路径显示为 `bundled`，provider 的 `source` 保持不变。
  - `displayRank`：页面顺序（全局根在前、项目组在后），与 `rank`（provider 同名遮蔽优先级）含义不同。
  - `readOnly`：路径在 `app.asar` 内时为 `true`；行开关和组头「打开文件夹」都以它为准。
  - `group`：`{ kind: 'source', key, source }` 或 `{ kind: 'project', key, path, titles }`；同一仓库的 `project-dsh` / `project-agents` 共用一个 `key`。
- `skills[].path`：非归档路径是 realpath，归档路径保留 `.asar` 段。
- `skills[].wordCount` / `descriptionWordCount`：整个 `SKILL.md`（含 frontmatter）和去掉首尾空白后的 `description` 的词数，用 `Intl.Segmenter('zh', { granularity: 'word' })` 的 `isWordLike` 片段计数（中英文统一按词、标点不计）；页面用它渲染词数徽标并按阈值变色。
- `skills[].rootPath`：写入沙箱和「打开文件夹」按钮用；`rootDisplayPath` 只用于显示。
- `skills[].references` / `referencedBy`：引用图的两侧；`archive: true` 的引用不算断链。
- `skills[].shadowed`：同名覆盖标记，只进 `warnings`，页面不渲染。
- `skills[].registry`：**只有 `skills` CLI 装过的技能才有这个字段**，内容取自锁文件：该技能的来源仓库（`source`）、仓库类型与地址（`sourceType` / `sourceUrl`）、所属插件（`pluginName`）、提交（`commit`）、安装时间（`installedAt`），以及锁的归属（`scope`：`global` / `project`）。手动复制安装的技能没有锁条目，因此没有这个字段，页面也不会显示来源徽标。
- `warnings`：解析失败、断链等汇总；页面只显示一条通用横幅。
- 这份响应由 `createInventoryIndex().read()` 全量扫描产生，并替换服务端快照；后续开关 / 打开文件夹只查快照，不会重新生成整份 inventory。