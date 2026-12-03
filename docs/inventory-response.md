# Inventory 响应形状

`GET /api/dsh-skill-manager/inventory` 返回下面这个结构。页面直接读这些字段名，改名前先改客户端。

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

字段说明（数据怎么算出来的见 `docs/data-flow.md`）：

- `roots`：服务端 `reveal` 校验和测试依赖它，页面不渲染扫描根表格。
- `roots[].skipSystem` / `trustedHost`：扫描规则元数据，客户端不读。
- `skills[].path`：非归档路径是 realpath，归档路径保留 `.asar` 段。
- `skills[].rootPath`：写入沙箱和「打开文件夹」按钮用；`rootDisplayPath` 只用于显示。
- `skills[].references` / `referencedBy`：引用图的两侧；`archive: true` 的引用不算断链。
- `skills[].shadowed`：同名覆盖标记，只进 `warnings`，页面不渲染。
- `warnings`：解析失败、断链等汇总；页面只显示一条通用横幅。
- 这份响应由 `createInventoryIndex().read()` 全量扫描产生，并替换服务端快照；后续开关 / 打开文件夹只查快照，不会重新生成整份 inventory。