window.__ModuleLoader__.load({
  id: '@bluebulu998/dsh-skill-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'skill-manager'
    const PANEL_ID = 'view-f14b8d9a-skill-manager'
    const INVENTORY_PATH = '/api/dsh-skill-manager/inventory'
    const INVOCATION_PATH = '/api/dsh-skill-manager/invocation'
    const REVEAL_PATH = '/api/dsh-skill-manager/reveal'
    const UPDATES_CHECK_PATH = '/api/dsh-skill-manager/updates/check'
    const UPDATES_APPLY_PATH = '/api/dsh-skill-manager/updates/apply'

    // The page no longer owns display policy: the host sends `displaySource`,
    // `displayRank`, `readOnly` and `group` for every skill, and this file only
    // turns those into labels and layout.

    function projectTitleOf(project) {
      const titles = Array.isArray(project.titles)
        ? project.titles.filter((title) => typeof title === 'string' && title.length > 0)
        : []
      if (titles.length > 0) return titles.join(' · ')
      const normalized = project.path.replace(/\\/g, '/').replace(/\/+$/, '')
      const leaf = normalized.slice(normalized.lastIndexOf('/') + 1)
      return leaf.length > 0 ? leaf : project.path
    }

    // The group header names the base (a project or a global root), so rows only
    // show what follows it. Global roots under the home directory arrive as
    // `~/.dsh/skills`; the absolute path stays in the element's tooltip.
    function relativePathOf(full, base) {
      const normalizedFull = full.replace(/\\/g, '/')
      const normalizedBase = base.replace(/\\/g, '/').replace(/\/+$/, '')
      const prefix = `${normalizedBase.toLowerCase()}/`
      if (!normalizedFull.toLowerCase().startsWith(prefix)) return undefined
      return normalizedFull.slice(prefix.length)
    }

    function stripSkillFile(relative, separator) {
      let value = relative.replace(/\//g, separator)
      if (value.toLowerCase().endsWith(`${separator}skill.md`)) {
        value = value.slice(0, -(separator.length + 'SKILL.md'.length))
      }
      return value
    }

    function displaySkillPath(skill, project) {
      const full = skill.path
      const separator = full.includes('\\') ? '\\' : '/'
      if (project && typeof project.path === 'string' && project.path.length > 0) {
        const relative = relativePathOf(full, project.path)
        return relative === undefined ? full : stripSkillFile(relative, separator)
      }
      if (typeof skill.rootPath === 'string' && skill.rootPath.length > 0) {
        const relative = relativePathOf(full, skill.rootPath)
        if (relative !== undefined) {
          const prefix = typeof skill.rootDisplayPath === 'string' && skill.rootDisplayPath.length > 0
            ? skill.rootDisplayPath
            : skill.rootPath
          const prefixSeparator = prefix.includes('\\') ? '\\' : '/'
          return stripSkillFile(`${prefix.replace(/[\\/]+$/, '')}${prefixSeparator}${relative}`, prefixSeparator)
        }
      }
      return full
    }

    // The provider keeps a block scalar's trailing newline, so a raw
    // description can end in whitespace. Trim it for display only; the parsed
    // contract stays exactly what the provider reports.
    function descriptionTextOf(skill) {
      return typeof skill.description === 'string' ? skill.description.trim() : ''
    }

    // Word counts arrive from the host: `wordCount` covers the whole SKILL.md
    // (frontmatter included), `descriptionWordCount` the trimmed description.
    // Thresholds only choose the chip colour; a skill the model cannot see
    // always greys its description count regardless of length.
    const WORD_THRESHOLDS = Object.freeze({
      description: Object.freeze({ orange: 70, red: 100 }),
      file: Object.freeze({ orange: 1000, red: 2000 }),
    })

    function formatCount(value) {
      return value.toLocaleString('en-US')
    }

    function countTextOf(value) {
      return typeof value === 'number' && Number.isFinite(value) ? formatCount(value) : undefined
    }

    function countToneOf(count, thresholds) {
      if (typeof count !== 'number' || !Number.isFinite(count)) return ''
      if (count > thresholds.red) return 'is-red'
      if (count > thresholds.orange) return 'is-orange'
      return ''
    }

    function descriptionToneOf(skill) {
      if (skill.modelInvocable === false) return 'is-muted'
      return countToneOf(skill.descriptionWordCount, WORD_THRESHOLDS.description)
    }

    function thresholdText(template, thresholds) {
      return template
        .replace('{orange}', formatCount(thresholds.orange))
        .replace('{red}', formatCount(thresholds.red))
    }

    function countChips(t, skill) {
      const descriptionCount = countTextOf(skill.descriptionWordCount)
      const fileCount = countTextOf(skill.wordCount)
      if (descriptionCount === undefined || fileCount === undefined) return null
      const descriptionTone = descriptionToneOf(skill)
      const fileTone = countToneOf(skill.wordCount, WORD_THRESHOLDS.file)
      const descriptionHidden = skill.modelInvocable === false
      const descriptionTitle = thresholdText(t('descriptionWordCountTip'), WORD_THRESHOLDS.description)
        + (descriptionHidden ? ` · ${t('descriptionWordCountHiddenTip')}` : '')
      return h('span', { className: 'dsc-skill-counts' },
        h('span', {
          className: `dsc-count-chip${descriptionTone ? ` ${descriptionTone}` : ''}`,
          title: descriptionTitle,
        }, `${t('descriptionWordsLabel')} ${descriptionCount} ${t('wordsUnit')}`),
        h('span', { className: 'dsc-count-sep' }, '·'),
        h('span', {
          className: `dsc-count-chip${fileTone ? ` ${fileTone}` : ''}`,
          title: thresholdText(t('fileWordCountTip'), WORD_THRESHOLDS.file),
        }, `${t('skillWordsLabel')} `, h('b', null, fileCount), ` ${t('wordsUnit')}`),
      )
    }

    // A skill the `skills` CLI installed carries the repository it came from.
    // Only registered skills have one: a hand-copied skill has no lock entry.
    function registryOf(skill) {
      const registry = skill && skill.registry
      if (!registry || typeof registry !== 'object') return undefined
      const source = typeof registry.source === 'string' ? registry.source.trim() : ''
      const sourceUrl = typeof registry.sourceUrl === 'string' ? registry.sourceUrl.trim() : ''
      if (source.length === 0 && sourceUrl.length === 0) return undefined
      return { ...registry, source, sourceUrl }
    }

    // The badge shows the repository; the tooltip carries the rest of the
    // registration facts, one per line.
    function registryLabelOf(registry) {
      if (registry.source.length > 0) return registry.source
      return registry.sourceUrl
    }

    function registryTitleOf(t, registry) {
      const lines = []
      if (registry.source.length > 0) lines.push(`${t('registrySource')}: ${registry.source}`)
      if (registry.sourceUrl.length > 0) lines.push(registry.sourceUrl)
      if (typeof registry.pluginName === 'string' && registry.pluginName.length > 0) {
        lines.push(`${t('registryPlugin')}: ${registry.pluginName}`)
      }
      if (typeof registry.commit === 'string' && registry.commit.length > 0) {
        lines.push(`${t('registryCommit')}: ${registry.commit.slice(0, 7)}`)
      }
      if (typeof registry.installedAt === 'string' && registry.installedAt.length > 0) {
        lines.push(`${t('registryInstalled')}: ${registry.installedAt.slice(0, 10)}`)
      }
      if (registry.scope === 'global') lines.push(t('registryScopeGlobal'))
      else if (registry.scope === 'project') lines.push(t('registryScopeProject'))
      return lines.join('\n')
    }

    // Search only reads what the row shows: name and description. Paths and
    // bodies would make a result depend on where the skill happens to live.
    // Whitespace separates terms; every term has to appear in either field.
    function queryTokensOf(query) {
      return query.trim().toLowerCase().split(/\s+/).filter((token) => token.length > 0)
    }

    function matchesQuery(skill, tokens) {
      if (tokens.length === 0) return true
      const text = `${skill.name}\n${descriptionTextOf(skill)}`.toLowerCase()
      return tokens.every((token) => text.includes(token))
    }

    // Split a string into plain and highlighted pieces. Tokens are already
    // lower-cased for matching, but the rendered text keeps its original case.
    function highlightText(text, tokens) {
      if (tokens.length === 0 || text.length === 0) return text
      const lower = text.toLowerCase()
      const ranges = []
      for (const token of tokens) {
        let from = 0
        while (from <= lower.length - token.length) {
          const index = lower.indexOf(token, from)
          if (index === -1) break
          ranges.push([index, index + token.length])
          from = index + token.length
        }
      }
      if (ranges.length === 0) return text
      ranges.sort((left, right) => left[0] - right[0] || right[1] - left[1])
      const merged = []
      for (const [start, end] of ranges) {
        const last = merged[merged.length - 1]
        if (last !== undefined && start <= last[1]) {
          if (end > last[1]) last[1] = end
        } else {
          merged.push([start, end])
        }
      }
      const pieces = []
      let cursor = 0
      merged.forEach(([start, end], index) => {
        if (start > cursor) pieces.push(text.slice(cursor, start))
        pieces.push(h('mark', { key: `hit-${index}`, className: 'dsc-hit' }, text.slice(start, end)))
        cursor = end
      })
      if (cursor < text.length) pieces.push(text.slice(cursor))
      return pieces
    }

    // The two invocation keys are the whole policy surface, so they also define
    // the three states a row can be in. Kept as one function: the badge and the
    // filter must never disagree about what "disabled" means.
    function policyStateOf(skill) {
      if (skill.modelInvocable === false) return skill.userInvocable === false ? 'off' : 'user'
      return 'model'
    }

    function matchesVisibility(skill, visibility) {
      if (visibility === 'all') return true
      return policyStateOf(skill) === visibility
    }

    const ZH = {
      panel: '技能管理',
      title: '技能管理',
      subtitle: '按来源查看当前会被扫描到的技能。勾选会直接改写对应 SKILL.md 的 frontmatter，保存后立即生效；只列出有磁盘 SKILL.md 的本地技能。',
      refresh: '重新扫描',
      refreshing: '扫描中…',
      checkUpdates: '检查更新',
      checkingUpdates: '检查中…',
      updatesFailed: '检查更新失败',
      updatesNone: '已登记的技能都是最新版本。',
      updatesFound: '个技能有更新',
      updatesUnverified: '个技能没能核对上游状态，仍按 CLI 的结论保留。',
      updatesScopeGlobal: '全局',
      updatesApply: '更新全部',
      updatesApplying: '更新中…',
      updatesApplyHint: '更新会用上游版本整目录重装。更新前会备份技能目录，更新后把本页写入的两个调用开关改回原状态。',
      updatesUpdated: '已更新',
      updatesRestored: '已恢复调用开关',
      updatesRestoreFailed: '调用开关恢复失败',
      updatesBackup: '备份位置',
      updatesDone: '更新完成，列表已重新扫描。',
      updatesNoLock: '没有找到 skills CLI 的锁文件：只有用 npx skills 安装的技能才能检查更新。',
      rootArchive: '位于安装包内，无法在文件管理器中打开',
      openFolder: '打开文件夹',
      opening: '打开中…',
      editHint: '勾选即改写文件；取消勾选会移除对应的限制字段。',
      archiveHint: '位于安装包内，只读',
      refRouter: '路由',
      refLeaf: '被引用',
      refBroken: '断链',
      visibilityAll: '全部',
      visibilityModel: '模型可见',
      visibilityUser: '仅用户',
      visibilityOff: '已关闭',
      searchPlaceholder: '搜索技能名或描述',
      clearSearch: '清空搜索',
      searchMatches: '找到',
      descriptionWordsLabel: '描述',
      skillWordsLabel: 'SKILL.md',
      wordsUnit: '词',
      descriptionWordCountTip: 'description 词数（>{orange} 橙，>{red} 红）',
      fileWordCountTip: 'SKILL.md 全文词数（含 frontmatter 与正文，>{orange} 橙，>{red} 红）',
      descriptionWordCountHiddenTip: '模型不可见，描述词数置灰',
      noMatch: '没有匹配的技能',
      noMatchHint: '换个关键词，或清空搜索查看全部技能。',
      stateModel: '模型可见',
      stateUser: '仅用户可调',
      stateOff: '已关闭',
      runtimeNote: '由插件在运行时注册的内置技能没有磁盘扫描根，不会出现在这里（例如 office、visualize 等）。',
      columnSkill: '技能',
      modelColumn: '对模型可见',
      userColumn: '用户可调用',
      toggleModel: '对模型可见',
      toggleUser: '用户可调用',
      empty: '当前扫描根目录下没有技能',
      emptyHint: '在某个扫描根的顶层放置 <name>/SKILL.md 或 <name>.md 后刷新。',
      loading: '正在读取技能列表…',
      retry: '重试',
      loadFailed: '读取技能列表失败',
      refreshPending: '已保存。技能列表的刷新稍有延迟，模型将在下一次扫描后看到新状态。',
      skillCount: '个技能',
      sourceLabel: '来源',
      registrySource: '来源仓库',
      registryPlugin: '插件',
      registryCommit: '提交',
      registryInstalled: '安装于',
      registryScopeGlobal: '全局',
      registryScopeProject: '项目',
      groupProject: '项目',
      collapseGroup: '收起',
      expandGroup: '展开',
      warnRefresh: '扫描未完成，列表可能不完整。',
      'source.project-dsh': '项目 · DSH',
      'source.project-agents': '项目 · Agents',
      'source.custom': '自定义目录',
      'source.user-dsh': '用户 · DSH',
      'source.user-agents': '用户 · Agents',
      'source.bundled': '内置',
      'error.generic': '操作失败，请重试。',
      'error.network': '无法连接到 Harness 主机。',
      'error.skills_unavailable': '当前配置没有挂载技能注册表。',
      'error.skill_not_found': '该文件不再是当前扫描到的技能，请重新扫描。',
      'error.read_failed': '无法读取 SKILL.md。',
      'error.write_failed': '无法写入 SKILL.md。',
      'error.stale_file': '文件在读取后被其他程序修改，请重新扫描后再试。',
      'error.stale_unverifiable': '宿主无法校验文件版本，已拒绝写入；请重新扫描后再试。',
      'error.frontmatter_missing': '该技能文件没有 YAML frontmatter。',
      'error.frontmatter_invalid': 'YAML frontmatter 无法解析。',
      'error.frontmatter_missing_name': '该技能文件缺少 name。',
      'error.frontmatter_invalid_name': '技能 name 不是 kebab-case。',
      'error.frontmatter_missing_description': '该技能文件缺少 description。',
      'error.frontmatter_invalid_invocation': '调用开关不是布尔值。',
      'error.frontmatter_legacy_key': '使用了不支持的旧键名，请改用 disable-model-invocation / user-invocable。',
      'error.frontmatter_rewrite_failed': '无法安全改写该文件的 frontmatter。',
      'error.read_only_source': '该内置技能位于只读安装目录，不能改写。',
      'error.unknown_root': '该目录不是当前的技能扫描根或项目目录。',
      'error.missing_root': '该目录不存在。',
      'error.unsupported_root': '该目录在安装包内，无法用文件管理器打开。',
      'error.reveal_failed': '无法打开文件夹。',
      'error.cli_unavailable': '无法启动 skills CLI（需要 Node 22.20 以上和 npx）。',
      'error.cli_timeout': 'skills CLI 超时未返回。',
      'error.invalid_request': '请求参数不合法。',
      'error.invalid_body': '请求参数不合法。',
    }

    const EN = {
      panel: 'Skill manager',
      title: 'Skill manager',
      subtitle: 'Browse the skills the local scan currently exposes, grouped by source. Ticking a box rewrites that skill’s SKILL.md frontmatter and takes effect immediately; only local skills with an on-disk SKILL.md are listed.',
      refresh: 'Rescan',
      refreshing: 'Scanning…',
      checkUpdates: 'Check updates',
      checkingUpdates: 'Checking…',
      updatesFailed: 'Update check failed',
      updatesNone: 'Every tracked skill is up to date.',
      updatesFound: 'skills have updates',
      updatesUnverified: 'skills could not be checked against upstream and keep the CLI result.',
      updatesScopeGlobal: 'Global',
      updatesApply: 'Update all',
      updatesApplying: 'Updating…',
      updatesApplyHint: 'An update reinstalls the whole folder from upstream. The skill directory is backed up first, and the two invocation switches this page writes are restored afterwards.',
      updatesUpdated: 'Updated',
      updatesRestored: 'Invocation switches restored',
      updatesRestoreFailed: 'Could not restore the invocation switches',
      updatesBackup: 'Backup',
      updatesDone: 'Update finished and the list was rescanned.',
      updatesNoLock: 'No skills CLI lock file was found: only skills installed with npx skills can be checked.',
      rootArchive: 'Inside the install archive; cannot open in the file manager',
      openFolder: 'Open folder',
      opening: 'Opening…',
      editHint: 'Ticking rewrites the file; clearing removes the corresponding restriction key.',
      archiveHint: 'Inside the install archive; read-only',
      refRouter: 'Router',
      refLeaf: 'Referenced',
      refBroken: 'Broken',
      visibilityAll: 'All',
      visibilityModel: 'Model-visible',
      visibilityUser: 'User only',
      visibilityOff: 'Disabled',
      searchPlaceholder: 'Search name or description',
      clearSearch: 'Clear search',
      searchMatches: 'Showing',
      descriptionWordsLabel: 'Description',
      skillWordsLabel: 'SKILL.md',
      wordsUnit: 'words',
      descriptionWordCountTip: 'Description word count (>{orange} orange, >{red} red)',
      fileWordCountTip: 'SKILL.md word count including frontmatter (>{orange} orange, >{red} red)',
      descriptionWordCountHiddenTip: 'Model cannot see this skill; description count is greyed out',
      noMatch: 'No matching skills',
      noMatchHint: 'Try another keyword, or clear the search to see every skill.',
      stateModel: 'Model-visible',
      stateUser: 'User only',
      stateOff: 'Disabled',
      runtimeNote: 'Bundled skills that plugins register at runtime have no on-disk scan root, so they are not listed here (for example office or visualize).',
      columnSkill: 'Skill',
      modelColumn: 'Model-visible',
      userColumn: 'User-invocable',
      toggleModel: 'Model-visible',
      toggleUser: 'User-invocable',
      empty: 'No skills in the current scan roots',
      emptyHint: 'Add <name>/SKILL.md or <name>.md at the top level of a scan root, then rescan.',
      loading: 'Reading the skill list…',
      retry: 'Retry',
      loadFailed: 'Could not read the skill list',
      refreshPending: 'Saved. The list refresh is slightly delayed; the model will see the new state after the next scan.',
      skillCount: 'skills',
      sourceLabel: 'Source',
      registrySource: 'Source repo',
      registryPlugin: 'Plugin',
      registryCommit: 'Commit',
      registryInstalled: 'Installed',
      registryScopeGlobal: 'Global',
      registryScopeProject: 'Project',
      groupProject: 'Project',
      collapseGroup: 'Collapse',
      expandGroup: 'Expand',
      warnRefresh: 'The scan was incomplete, so this list may be missing skills.',
      'source.project-dsh': 'Project · DSH',
      'source.project-agents': 'Project · Agents',
      'source.custom': 'Custom directory',
      'source.user-dsh': 'User · DSH',
      'source.user-agents': 'User · Agents',
      'source.bundled': 'Bundled',
      'error.generic': 'The action failed. Try again.',
      'error.network': 'Cannot reach the Harness host.',
      'error.skills_unavailable': 'The skill registry is not mounted in this profile.',
      'error.skill_not_found': 'That file is no longer a scanned skill. Rescan first.',
      'error.read_failed': 'Could not read the SKILL.md file.',
      'error.write_failed': 'Could not write the SKILL.md file.',
      'error.stale_file': 'The file changed after it was read. Rescan and try again.',
      'error.stale_unverifiable': 'The host cannot verify the file version, so the write was refused. Rescan and try again.',
      'error.frontmatter_missing': 'This skill file has no YAML frontmatter.',
      'error.frontmatter_invalid': 'The YAML frontmatter could not be parsed.',
      'error.frontmatter_missing_name': 'This skill file has no name in its frontmatter.',
      'error.frontmatter_invalid_name': 'The skill name is not kebab-case.',
      'error.frontmatter_missing_description': 'This skill file has no description in its frontmatter.',
      'error.frontmatter_invalid_invocation': 'An invocation field is not a boolean.',
      'error.frontmatter_legacy_key': 'This file uses a legacy invocation key; use disable-model-invocation / user-invocable.',
      'error.frontmatter_rewrite_failed': 'The frontmatter could not be rewritten safely.',
      'error.read_only_source': 'This bundled skill lives in a read-only install and cannot be rewritten.',
      'error.unknown_root': 'That directory is not a current skill scan root or project folder.',
      'error.missing_root': 'That directory does not exist.',
      'error.unsupported_root': 'That directory is inside the install archive and cannot be opened in the file manager.',
      'error.reveal_failed': 'Could not open the folder.',
      'error.cli_unavailable': 'The skills CLI could not be started (it needs Node 22.20 or newer and npx).',
      'error.cli_timeout': 'The skills CLI timed out.',
      'error.invalid_request': 'The request was not valid.',
      'error.invalid_body': 'The request was not valid.',
    }

    const CSS = `
.dsc-page {
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  font-size: 14px;
  line-height: 1.6;
}
.dsc-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  scrollbar-gutter: stable;
}
.dsc-content {
  max-width: 1120px;
  margin: 0 auto;
  padding: 0 clamp(24px, 4vw, 48px) 48px;
}
.dsc-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-top: 28px;
  margin-bottom: 20px;
}
.dsc-heading-text { min-width: 0; max-width: 640px; }
.dsc-heading h1 {
  margin: 0;
  font-size: 20px;
  line-height: 28px;
  font-weight: 500;
}
.dsc-subtitle {
  margin: 8px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
}
.dsc-actions {
  display: flex;
  flex: 1 1 100%;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.dsc-actions-main,
.dsc-actions-end {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.dsc-actions-end { margin-left: auto; }
.dsc-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: 16px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.dsc-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dsc-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
}
.dsc-btn:disabled { color: var(--dsw-alias-label-caption); cursor: default; opacity: 0.65; }
.dsc-btn-quiet {
  height: 26px;
  padding: 0 10px;
  border-radius: 13px;
  font-size: 12px;
  background: transparent;
}
.dsc-error {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 0 16px;
  padding: 10px 14px;
  border: 0.5px solid var(--dsw-alias-state-error-primary);
  border-radius: var(--dsw-radius-sm);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent);
  color: var(--dsw-alias-state-error-primary);
  font-size: 13px;
}
.dsc-error .dsc-btn { margin-left: auto; }
.dsc-hint {
  display: block;
  margin-top: 2px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.dsc-source-group { margin-bottom: 24px; }
.dsc-group-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 0 4px 8px;
  cursor: pointer;
}
.dsc-group-head h2 {
  margin: 0;
  font-size: 14px;
  line-height: 22px;
  font-weight: 500;
}
.dsc-group-count { color: var(--dsw-alias-label-tertiary); font-size: 12px; }
.dsc-list {
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
  overflow: hidden;
}
.dsc-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 88px 88px;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2);
}
.dsc-row:last-child { border-bottom: 0; }
.dsc-row-head {
  padding-top: 9px;
  padding-bottom: 9px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 18px;
  text-transform: none;
}
.dsc-row-head span:nth-child(2),
.dsc-row-head span:nth-child(3) { text-align: center; }
.dsc-skill { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.dsc-skill-title { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dsc-readonly {
  flex: none;
  padding: 0 6px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  color: var(--dsw-alias-label-caption);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
}
.dsc-tag {
  flex: none;
  padding: 0 6px;
  border-radius: 999px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
}
.dsc-tag-bad {
  color: var(--dsw-alias-state-error-primary);
  border: 0.5px solid currentColor;
}
.dsc-tag-state {
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
}
.dsc-tag-state.is-off { opacity: 0.55; }
.dsc-tag-registry {
  padding: 0;
  color: var(--dsw-alias-label-tertiary);
}
.dsc-filters {
  display: inline-flex;
  flex: none;
  flex-wrap: nowrap;
  gap: 2px;
  margin-right: 4px;
  padding: 2px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: 16px;
  background: var(--dsw-alias-bg-module-platform);
}
.dsc-seg-btn {
  height: 26px;
  padding: 0 12px;
  border: 0;
  border-radius: 13px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.dsc-seg-btn:hover:not(.is-active) { color: var(--dsw-alias-label-secondary); }
.dsc-seg-btn.is-active {
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
}
.dsc-seg-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}
.dsc-search { position: relative; display: flex; flex: none; align-items: center; }
.dsc-search-input {
  box-sizing: border-box;
  width: 200px;
  height: 32px;
  padding: 0 30px 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: 16px;
  background: var(--dsw-alias-bg-layer-1);
  color: inherit;
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  -webkit-appearance: none;
  appearance: none;
}
.dsc-search-input::placeholder { color: var(--dsw-alias-label-caption); }
.dsc-search-input::-webkit-search-cancel-button { display: none; }
.dsc-search-input:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
}
.dsc-search-clear {
  position: absolute;
  right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}
.dsc-search-clear:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsc-search-clear:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}
.dsc-search-status { margin: 0 4px 12px; }
.dsc-hit {
  padding: 0 1px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 20%, transparent);
  color: inherit;
}
.dsc-empty .dsc-btn { margin-top: 12px; }
.dsc-skill-name {
  font-weight: 500;
  font-size: 13px;
  line-height: 20px;
  overflow-wrap: anywhere;
}
.dsc-skill-desc {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.dsc-skill-meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
  margin-top: 1px;
}
.dsc-skill-meta .dsc-skill-path { flex: 1; min-width: 0; }
.dsc-skill-counts {
  flex: none;
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  white-space: nowrap;
}
.dsc-count-sep { color: var(--dsw-alias-label-caption); }
.dsc-count-chip {
  --dsc-count-tone: var(--dsw-alias-label-tertiary);
  --dsc-count-strong: var(--dsw-alias-label-primary);
  --dsc-count-bg: var(--dsw-alias-bg-module-platform);
  --dsc-count-border: transparent;
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  padding: 1px 7px;
  border: 0.5px solid var(--dsc-count-border);
  border-radius: 999px;
  background: var(--dsc-count-bg);
  color: var(--dsc-count-tone);
  font-size: 11px;
  line-height: 17px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.dsc-count-chip b { font-weight: 600; color: var(--dsc-count-strong); }
.dsc-count-chip.is-orange {
  --dsc-count-tone: var(--dsw-alias-state-warn-primary);
  --dsc-count-strong: var(--dsw-alias-state-warn-primary);
  --dsc-count-bg: var(--dsw-alias-state-warn-tertiary);
  --dsc-count-border: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, transparent);
}
.dsc-count-chip.is-red {
  --dsc-count-tone: var(--dsw-alias-state-error-primary);
  --dsc-count-strong: var(--dsw-alias-state-error-primary);
  --dsc-count-bg: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent);
  --dsc-count-border: color-mix(in srgb, var(--dsw-alias-state-error-primary) 32%, transparent);
}
.dsc-count-chip.is-muted {
  --dsc-count-tone: var(--dsw-alias-label-caption);
  --dsc-count-strong: var(--dsw-alias-label-tertiary);
  --dsc-count-bg: color-mix(in srgb, var(--dsw-alias-bg-module-platform) 55%, transparent);
  --dsc-count-border: transparent;
  opacity: 0.65;
}
.dsc-skill-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-caption);
  font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Consolas, monospace);
  font-size: 11px;
  line-height: 16px;
  opacity: 0.6;
  transition: opacity 120ms ease;
}
.dsc-row:hover .dsc-skill-path,
.dsc-row:focus-within .dsc-skill-path { opacity: 1; }
@media (hover: none) {
  .dsc-skill-path { opacity: 1; }
}
.dsc-toggle { display: flex; align-items: center; justify-content: center; }
.dsc-toggle label {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: var(--dsw-radius-sm);
  cursor: pointer;
}
.dsc-toggle label:has(input:disabled) { cursor: default; opacity: 0.6; }
.dsc-toggle input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--dsw-alias-state-business-primary);
  cursor: inherit;
}
.dsc-toggle input:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }
.dsc-row-detail {
  grid-column: 1 / -1;
  margin: 4px 0 0;
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
  line-height: 18px;
}
.dsc-empty {
  padding: 40px 20px;
  text-align: center;
  color: var(--dsw-alias-label-secondary);
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
}
.dsc-empty strong { display: block; color: var(--dsw-alias-label-primary); font-weight: 500; margin-bottom: 4px; }
.dsc-updates {
  margin: 0 0 16px;
  padding: 12px 14px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
  font-size: 13px;
}
.dsc-updates strong { display: block; font-weight: 500; margin-bottom: 6px; }
.dsc-updates-scope {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  margin-top: 4px;
}
.dsc-updates-scope .dsc-chip { margin-right: 0; }
.dsc-updates .dsc-btn { margin-top: 10px; }
.dsc-updates-result { margin-top: 10px; }
.dsc-updates-result p { margin: 0 0 4px; }
.dsc-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 240px;
  color: var(--dsw-alias-label-secondary);
}
.dsc-footer-hint {
  margin: 4px 4px 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.dsc-chip {
  display: inline-block;
  margin-right: 6px;
  padding: 0 6px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 17px;
}
.dsc-group-path {
  max-width: 40ch;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: middle;
}
.dsc-group-toggle {
  flex: none;
  align-self: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
.dsc-group-head:hover .dsc-group-toggle {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
}
.dsc-group-toggle:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
}
.dsc-group-arrow { transition: transform 120ms ease; }
.dsc-group-arrow.is-open { transform: rotate(90deg); }
.dsc-group-open { flex: none; margin-left: auto; }
.dsc-group-error {
  margin: 0 4px 8px;
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
  line-height: 18px;
}
@media (max-width: 640px) {
  .dsc-content { padding-inline: 16px; }
  .dsc-row { grid-template-columns: minmax(0, 1fr) 72px 72px; }
  .dsc-skill-meta { flex-wrap: wrap; row-gap: 2px; }
  .dsc-skill-meta .dsc-skill-path { flex: 1 1 100%; }
  .dsc-skill-counts { flex-wrap: wrap; white-space: normal; }
  .dsc-actions { width: 100%; }
  .dsc-search { flex: 1 1 100%; }
  .dsc-search-input { width: 100%; }
}
`

    class ApiFailure extends Error {
      constructor(code, message) {
        super(message || code)
        this.code = code
      }
    }

    /**
     * Call one of this package's authenticated `/api` routes.
     * @param {string} path - route path including the leading `/api` segment.
     * @param {object} [init] - fetch options.
     * @returns {Promise<object>} the parsed JSON payload.
     */
    async function apiCall(path, init) {
      const url = new URL(path.slice(1), document.baseURI).href
      const headers = { accept: 'application/json' }
      if (init && init.body !== undefined) headers['content-type'] = 'application/json'
      let response
      try {
        response = await fetch(url, {
          credentials: 'same-origin',
          ...init,
          headers: { ...headers, ...(init && init.headers) },
        })
      } catch {
        throw new ApiFailure('network', '')
      }
      let payload
      try {
        payload = await response.json()
      } catch {
        payload = undefined
      }
      if (!response.ok || payload === undefined || payload.ok === false) {
        throw new ApiFailure(
          payload && typeof payload.code === 'string' ? payload.code : `http_${response.status}`,
          payload && typeof payload.message === 'string' ? payload.message : '',
        )
      }
      return payload
    }

    function fallbackTranslate(key) {
      return ZH[key] !== undefined ? ZH[key] : key
    }

    function errorText(t, code) {
      const key = `error.${code}`
      const value = t(key)
      return value === key ? t('error.generic') : value
    }

    function sourceLabel(t, source) {
      const key = `source.${source}`
      const value = t(key)
      return value === key ? source : value
    }

    function countText(t, count, unitKey) {
      return `${count} ${t(unitKey)}`
    }

    function PanelIcon(props) {
      activeRef.current = props.active === true
      const size = typeof props.size === 'number' && props.size > 0 ? props.size : 18
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 36 36',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2.16,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block' },
      },
        h('rect', { x: 4.8, y: 4.8, width: 9.6, height: 9.6, rx: 2.64 }),
        h('rect', { x: 4.8, y: 21.6, width: 9.6, height: 9.6, rx: 2.64 }),
        h('path', { d: 'M21.6 6h9.6' }),
        h('path', { d: 'M21.6 22.8h9.6' }),
        h('path', { d: 'M21.6 13.2h6.6' }),
        h('path', { d: 'M21.6 30h6.6' }),
      )
    }

    function Toggle(props) {
      const { checked, disabled, label, onChange, name } = props
      // The column header already names this switch, so the row only repeats it
      // for screen readers and on hover instead of printing it under every box.
      return h('label', { className: 'dsc-toggle-label', title: `${label} ${name}` },
        h('input', {
          type: 'checkbox',
          checked,
          disabled,
          'aria-label': `${label} ${name}`,
          onChange: (event) => onChange(event.target.checked),
        }),
      )
    }

    function ManagerPage(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackTranslate
      const [status, setStatus] = React.useState('loading')
      const [data, setData] = React.useState(null)
      const [loadError, setLoadError] = React.useState(null)
      const [refreshing, setRefreshing] = React.useState(false)
      const [pending, setPending] = React.useState({})
      const [rowErrors, setRowErrors] = React.useState({})
      const [revealPending, setRevealPending] = React.useState({})
      const [revealErrors, setRevealErrors] = React.useState({})
      // Update check state: the button only asks when the user clicks it, so
      // opening the page never contacts a skill source.
      const [updateStatus, setUpdateStatus] = React.useState('idle')
      const [updateReport, setUpdateReport] = React.useState(null)
      const [updateError, setUpdateError] = React.useState(null)
      const [visibility, setVisibility] = React.useState('all')
      const [query, setQuery] = React.useState('')
      const [collapsedGroups, setCollapsedGroups] = React.useState({})
      const alive = React.useRef(true)
      const requestId = React.useRef(0)
      // Search temporarily expands every group so matches cannot hide behind a
      // collapsed section. The map from before the search is restored on clear.
      const collapsedBeforeSearch = React.useRef(null)
      const searchInputRef = React.useRef(null)

      React.useEffect(() => {
        alive.current = true
        return () => { alive.current = false }
      }, [])

      const load = React.useCallback(async (manual) => {
        const id = requestId.current + 1
        requestId.current = id
        if (manual) setRefreshing(true)
        else setStatus('loading')
        try {
          const payload = await apiCall(INVENTORY_PATH)
          if (!alive.current || requestId.current !== id) return
          setData(payload)
          setLoadError(null)
          setStatus('ready')
        } catch (error) {
          if (!alive.current || requestId.current !== id) return
          setLoadError(error && error.code ? error.code : 'generic')
          setStatus(data === null ? 'error' : 'ready')
        } finally {
          if (alive.current && requestId.current === id) setRefreshing(false)
        }
      }, [data])

      React.useEffect(() => { void load(false) }, [])

      const setFlag = React.useCallback(async (skill, field, checked) => {
        const previous = {
          modelInvocable: skill.modelInvocable,
          userInvocable: skill.userInvocable,
        }
        setPending((current) => ({ ...current, [skill.path]: true }))
        setRowErrors((current) => {
          if (current[skill.path] === undefined) return current
          const next = { ...current }
          delete next[skill.path]
          return next
        })
        setData((current) => current === null ? current : {
          ...current,
          skills: current.skills.map((entry) => entry.path === skill.path ? { ...entry, [field]: checked } : entry),
        })
        try {
          const result = await apiCall(INVOCATION_PATH, {
            method: 'POST',
            body: JSON.stringify({ path: skill.path, [field]: checked }),
          })
          const invocation = result.invocation || {}
          if (!alive.current) return
          setData((current) => current === null ? current : {
            ...current,
            skills: current.skills.map((entry) => entry.path === skill.path ? {
              ...entry,
              modelInvocable: typeof invocation.modelInvocable === 'boolean' ? invocation.modelInvocable : entry.modelInvocable,
              userInvocable: typeof invocation.userInvocable === 'boolean' ? invocation.userInvocable : entry.userInvocable,
            } : entry),
          })
          if (result.refreshed === false) {
            setRowErrors((current) => ({ ...current, [skill.path]: t('refreshPending') }))
          }
        } catch (error) {
          if (!alive.current) return
          setData((current) => current === null ? current : {
            ...current,
            skills: current.skills.map((entry) => entry.path === skill.path ? { ...entry, ...previous } : entry),
          })
          setRowErrors((current) => ({ ...current, [skill.path]: errorText(t, error && error.code ? error.code : 'generic') }))
        } finally {
          if (alive.current) {
            setPending((current) => {
              const next = { ...current }
              delete next[skill.path]
              return next
            })
          }
        }
      }, [t])

      const reveal = React.useCallback(async (path) => {
        setRevealPending((current) => ({ ...current, [path]: true }))
        setRevealErrors((current) => {
          if (current[path] === undefined) return current
          const next = { ...current }
          delete next[path]
          return next
        })
        try {
          await apiCall(REVEAL_PATH, { method: 'POST', body: JSON.stringify({ path }) })
        } catch (error) {
          if (!alive.current) return
          setRevealErrors((current) => ({ ...current, [path]: errorText(t, error && error.code ? error.code : 'generic') }))
        } finally {
          if (alive.current) {
            setRevealPending((current) => {
              const next = { ...current }
              delete next[path]
              return next
            })
          }
        }
      }, [t])

      const checkUpdates = React.useCallback(async () => {
        setUpdateStatus('checking')
        setUpdateError(null)
        try {
          const report = await apiCall(UPDATES_CHECK_PATH, { method: 'POST', body: '{}' })
          if (!alive.current) return
          setUpdateReport(report)
          setUpdateStatus('checked')
        } catch (error) {
          if (!alive.current) return
          setUpdateError(error && error.code ? error.code : 'generic')
          setUpdateStatus('idle')
        }
      }, [])

      const applyUpdates = React.useCallback(async () => {
        if (updateReport === null) return
        const names = new Set()
        for (const scope of updateReport.scopes ?? []) {
          for (const name of scope.updates ?? []) names.add(name)
        }
        if (names.size === 0) return
        setUpdateStatus('applying')
        setUpdateError(null)
        try {
          const result = await apiCall(UPDATES_APPLY_PATH, {
            method: 'POST',
            body: JSON.stringify({ names: [...names].sort() }),
          })
          if (!alive.current) return
          setUpdateReport((current) => current === null ? current : { ...current, applied: result })
          setUpdateStatus('done')
          // The CLI rewrote folders on disk; the list must come from a new scan.
          await load(true)
        } catch (error) {
          if (!alive.current) return
          setUpdateError(error && error.code ? error.code : 'generic')
          setUpdateStatus('checked')
        }
      }, [updateReport, load])

      const tokens = React.useMemo(() => queryTokensOf(query), [query])
      const searching = tokens.length > 0

      // Expanding on the transition into search (not on every keystroke) lets
      // the user collapse result groups again without the next character
      // reopening them. Clearing restores exactly what was collapsed before.
      const changeQuery = React.useCallback((next) => {
        const wasSearching = query.trim().length > 0
        const willSearch = next.trim().length > 0
        if (!wasSearching && willSearch) {
          collapsedBeforeSearch.current = collapsedGroups
          setCollapsedGroups({})
        } else if (wasSearching && !willSearch) {
          setCollapsedGroups(collapsedBeforeSearch.current || {})
          collapsedBeforeSearch.current = null
        }
        setQuery(next)
      }, [query, collapsedGroups])

      const clearQuery = React.useCallback(() => {
        changeQuery('')
        const input = searchInputRef.current
        if (input && typeof input.focus === 'function') input.focus()
      }, [changeQuery])

      const groups = React.useMemo(() => {
        if (data === null) return []
        const map = new Map()
        for (const skill of data.skills) {
          if (!matchesVisibility(skill, visibility)) continue
          if (!matchesQuery(skill, tokens)) continue
          // Everything here comes from the host's classification; the page
          // never re-reads `source` or the path to decide a group or read-only
          // state.
          const classification = skill.group
          const key = classification.key
          if (!map.has(key)) {
            const project = classification.kind === 'project'
            map.set(key, {
              key,
              kind: classification.kind,
              source: skill.displaySource,
              project: project ? classification : undefined,
              projectPath: project ? classification.path : undefined,
              openPath: project ? classification.path : undefined,
              openReadOnly: project ? skill.readOnly === true : false,
              roots: new Map(),
              label: project
                ? `${t('groupProject')} · ${projectTitleOf(classification)}`
                : sourceLabel(t, skill.displaySource),
              rank: skill.displayRank,
              skills: [],
            })
          }
          const group = map.get(key)
          group.skills.push(skill)
          // A project group opens the repository itself; a source group opens
          // its scan root, which the host already attached to every skill.
          if (group.kind !== 'project') {
            const rootPath = skill.rootPath
            if (typeof rootPath === 'string' && rootPath.length > 0) {
              if (!group.roots.has(rootPath)) group.roots.set(rootPath, { path: rootPath })
              if (group.openPath === undefined) {
                group.openPath = rootPath
                group.openReadOnly = skill.readOnly === true
              }
            }
          }
        }
        return [...map.values()]
          .map((group) => {
            const roots = [...group.roots.values()]
            // The chip is the concrete directory: the repository for project
            // groups and the scan root for everything else.
            const headerPath = group.projectPath || (roots.length === 0
              ? undefined
              : roots.length === 1 ? roots[0].path : `${roots[0].path} +${roots.length - 1}`)
            const headerTitle = group.projectPath || roots.map((root) => root.path).join('\n')
            return {
              key: group.key,
              kind: group.kind,
              source: group.source,
              project: group.project,
              openPath: group.openPath,
              openReadOnly: group.openReadOnly === true,
              label: group.label,
              rank: group.rank,
              headerPath,
              headerTitle: headerTitle || headerPath,
              skills: group.skills.slice().sort((left, right) => left.name.localeCompare(right.name)),
            }
          })
          .sort((left, right) => left.rank - right.rank
            || left.label.localeCompare(right.label)
            || left.key.localeCompare(right.key))
      }, [data, t, visibility, tokens])

      const matchCount = groups.reduce((total, group) => total + group.skills.length, 0)

      const updateScopes = React.useMemo(() => {
        if (updateReport === null) return []
        return (updateReport.scopes ?? []).filter((scope) => (scope.updates ?? []).length > 0 || scope.error !== undefined)
      }, [updateReport])

      const updateTotal = React.useMemo(() => {
        if (updateReport === null) return 0
        return (updateReport.scopes ?? []).reduce((total, scope) => total + (scope.updates ?? []).length, 0)
      }, [updateReport])

      const updateUnverified = React.useMemo(() => {
        if (updateReport === null) return 0
        return (updateReport.scopes ?? []).reduce((total, scope) => total + (scope.unverified ?? []).length, 0)
      }, [updateReport])

      const warningText = data && Array.isArray(data.warnings) && data.warnings.length > 0
        ? t('warnRefresh')
        : null

      if (status === 'loading') {
        return h('div', { className: 'dsc-page' },
          h('style', null, CSS),
          h('div', { className: 'dsc-scroll' },
            h('div', { className: 'dsc-content' },
              h('div', { className: 'dsc-heading' },
                h('div', { className: 'dsc-heading-text' },
                  h('h1', null, t('title')),
                  h('p', { className: 'dsc-subtitle' }, t('subtitle')),
                ),
              ),
              h('div', { className: 'dsc-loading' }, t('loading')),
            ),
          ),
        )
      }

      return h('div', { className: 'dsc-page' },
        h('style', null, CSS),
        h('div', { className: 'dsc-scroll' },
          h('div', { className: 'dsc-content' },
            h('div', { className: 'dsc-heading' },
              h('div', { className: 'dsc-heading-text' },
                h('h1', null, t('title')),
                h('p', { className: 'dsc-subtitle' }, t('subtitle')),
              ),
              h('div', { className: 'dsc-actions' },
                h('div', { className: 'dsc-actions-main' },
                  h('div', { className: 'dsc-search' },
                    h('input', {
                      type: 'search',
                      className: 'dsc-search-input',
                      ref: searchInputRef,
                      placeholder: t('searchPlaceholder'),
                      'aria-label': t('searchPlaceholder'),
                      value: query,
                      onChange: (event) => changeQuery(event.target.value),
                      onKeyDown: (event) => {
                        // Escape during IME composition belongs to the candidate
                        // window, not to the search box.
                        if (event.isComposing === true || event.keyCode === 229) return
                        if (event.key !== 'Escape' || query.length === 0) return
                        if (typeof event.preventDefault === 'function') event.preventDefault()
                        if (typeof event.stopPropagation === 'function') event.stopPropagation()
                        clearQuery()
                      },
                    }),
                    query.length > 0
                      ? h('button', {
                        type: 'button',
                        className: 'dsc-search-clear',
                        'aria-label': t('clearSearch'),
                        title: t('clearSearch'),
                        onClick: clearQuery,
                      }, '×')
                      : null,
                  ),
                  h('div', { className: 'dsc-filters', role: 'group' },
                    [['all', 'visibilityAll'], ['model', 'visibilityModel'], ['user', 'visibilityUser'], ['off', 'visibilityOff']]
                      .map(([value, key]) => h('button', {
                        key: value,
                        type: 'button',
                        className: `dsc-seg-btn${visibility === value ? ' is-active' : ''}`,
                        'aria-pressed': visibility === value,
                        onClick: () => setVisibility(value),
                      }, t(key))),
                  ),
                ),
                h('div', { className: 'dsc-actions-end' },
                  h('button', {
                    type: 'button',
                    className: 'dsc-btn',
                    disabled: refreshing,
                    onClick: () => { void load(true) },
                  }, refreshing ? t('refreshing') : t('refresh')),
                  h('button', {
                    type: 'button',
                    className: 'dsc-btn',
                    disabled: updateStatus === 'checking' || updateStatus === 'applying' || refreshing,
                    onClick: () => { void checkUpdates() },
                  }, updateStatus === 'checking' ? t('checkingUpdates') : t('checkUpdates')),
                ),
              ),
            ),

            loadError !== null
              ? h('div', { className: 'dsc-error', role: 'alert' },
                h('span', null, `${t('loadFailed')}: ${errorText(t, loadError)}`),
                h('button', {
                  type: 'button',
                  className: 'dsc-btn dsc-btn-quiet',
                  onClick: () => { void load(true) },
                }, t('retry')),
              )
              : null,

            warningText !== null
              ? h('p', { className: 'dsc-hint', role: 'status' }, warningText)
              : null,

            updateError !== null
              ? h('div', { className: 'dsc-error', role: 'alert' },
                h('span', null, `${t('updatesFailed')}: ${errorText(t, updateError)}`),
              )
              : null,

            updateStatus === 'applying'
              ? h('p', { className: 'dsc-hint', role: 'status' }, t('updatesApplying'))
              : null,

            updateReport !== null && updateStatus !== 'checking'
              ? h('section', { className: 'dsc-updates', role: 'status' },
                updateReport.noLock === true
                  ? h('p', null, t('updatesNoLock'))
                  : h('div', null,
                    h('strong', null, updateTotal > 0
                      ? `${updateTotal} ${t('updatesFound')}`
                      : t('updatesNone')),
                    updateScopes.map((scope) => h('div', {
                      key: scope.id,
                      className: 'dsc-updates-scope',
                    },
                      h('span', { className: 'dsc-chip' }, scope.kind === 'global' ? t('updatesScopeGlobal') : scope.label),
                      scope.error !== undefined
                        ? h('span', { className: 'dsc-group-error' }, errorText(t, scope.error))
                        : h('span', null, scope.updates.join('、')),
                    )),
                    updateUnverified > 0
                      ? h('p', { className: 'dsc-hint' }, `${updateUnverified} ${t('updatesUnverified')}`)
                      : null,
                    updateTotal > 0 && updateStatus !== 'done'
                      ? h('div', null,
                        h('p', { className: 'dsc-hint' }, t('updatesApplyHint')),
                        h('button', {
                          type: 'button',
                          className: 'dsc-btn',
                          disabled: updateStatus === 'applying',
                          onClick: () => { void applyUpdates() },
                        }, updateStatus === 'applying' ? t('updatesApplying') : `${t('updatesApply')}（${updateTotal}）`),
                      )
                      : null,
                    updateReport.applied
                      ? h('div', { className: 'dsc-updates-result' },
                        h('p', null, t('updatesDone')),
                        (updateReport.applied.results ?? []).map((result) => h('div', {
                          key: result.id,
                          className: 'dsc-updates-scope',
                        },
                          h('span', { className: 'dsc-chip' }, result.kind === 'global' ? t('updatesScopeGlobal') : result.label),
                          h('span', null, `${t('updatesUpdated')}: ${result.updated.join('、') || '—'}`),
                          result.restored.length > 0
                            ? h('span', null, `${t('updatesRestored')}: ${result.restored.join('、')}`)
                            : null,
                          result.restoreFailures.length > 0
                            ? h('span', { className: 'dsc-group-error' },
                              `${t('updatesRestoreFailed')}: ${result.restoreFailures.map((entry) => `${entry.name} (${entry.code})`).join('、')}`)
                            : null,
                          h('code', { className: 'dsc-skill-path', title: result.backupRoot },
                            `${t('updatesBackup')}: ${result.backupRoot}`),
                        )),
                      )
                      : null,
                  ),
              )
              : null,

            searching && groups.length > 0
              ? h('p', { className: 'dsc-hint dsc-search-status', role: 'status' },
                `${t('searchMatches')} ${matchCount} / ${data.skills.length} ${t('skillCount')}`)
              : null,

            data !== null && groups.length === 0
              ? searching
                ? h('div', { className: 'dsc-empty', role: 'status' },
                  h('strong', null, t('noMatch')),
                  h('span', null, t('noMatchHint')),
                  h('button', {
                    type: 'button',
                    className: 'dsc-btn dsc-btn-quiet',
                    onClick: clearQuery,
                  }, t('clearSearch')),
                )
                : h('div', { className: 'dsc-empty' },
                  h('strong', null, t('empty')),
                  h('span', null, t('emptyHint')),
                )
              : null,

            groups.map((group) => {
              const isCollapsed = collapsedGroups[group.key] === true
              const archivedGroup = group.openReadOnly === true
              return h('section', { key: group.key, className: 'dsc-source-group' },
                h('div', {
                  className: 'dsc-group-head',
                  // The whole header row is the hit area, not just the arrow:
                  // clicking the title, count or directory chip collapses the
                  // group. Buttons inside the row (arrow, open folder) keep
                  // their own behaviour — their clicks are ignored here.
                  onClick: (event) => {
                    const target = event && event.target
                    if (target && typeof target.closest === 'function' && target.closest('button')) return
                    setCollapsedGroups((current) => ({ ...current, [group.key]: !isCollapsed }))
                  },
                },
                  h('button', {
                    type: 'button',
                    className: 'dsc-group-toggle',
                    'aria-expanded': !isCollapsed,
                    'aria-label': isCollapsed ? t('expandGroup') : t('collapseGroup'),
                    title: isCollapsed ? t('expandGroup') : t('collapseGroup'),
                    onClick: () => setCollapsedGroups((current) => ({ ...current, [group.key]: !isCollapsed })),
                  }, h('svg', {
                    className: `dsc-group-arrow${isCollapsed ? '' : ' is-open'}`,
                    width: 14,
                    height: 14,
                    viewBox: '0 0 16 16',
                    fill: 'none',
                    stroke: 'currentColor',
                    strokeWidth: 1.5,
                    strokeLinecap: 'round',
                    strokeLinejoin: 'round',
                    'aria-hidden': true,
                  }, h('path', { d: 'M6 3l5 5-5 5' }))),
                  h('h2', null, group.label),
                  h('span', { className: 'dsc-group-count' }, countText(t, group.skills.length, 'skillCount')),
                  group.headerPath
                    ? h('span', { className: 'dsc-chip dsc-group-path', title: group.headerTitle || group.headerPath }, group.headerPath)
                    : h('span', { className: 'dsc-chip' }, group.source),
                  group.openPath
                    ? h('button', {
                      type: 'button',
                      className: 'dsc-btn dsc-btn-quiet dsc-group-open',
                      disabled: archivedGroup || revealPending[group.openPath] === true,
                      title: archivedGroup ? t('rootArchive') : group.openPath,
                      onClick: () => { void reveal(group.openPath) },
                    }, revealPending[group.openPath] === true ? t('opening') : t('openFolder'))
                    : null,
                ),
                revealErrors[group.openPath]
                  ? h('p', { className: 'dsc-group-error', role: 'alert' }, revealErrors[group.openPath])
                  : null,
                isCollapsed ? null : h('div', { className: 'dsc-list' },
                h('div', { className: 'dsc-row dsc-row-head', role: 'row' },
                  h('span', { role: 'columnheader' }, t('columnSkill')),
                  h('span', { role: 'columnheader' }, t('modelColumn')),
                  h('span', { role: 'columnheader' }, t('userColumn')),
                ),
                group.skills.map((skill) => {
                  const archived = skill.readOnly === true
                  // The reference graph, computed by the host: how many leaves this
                  // body points at, how many of those are gone, and who points here.
                  const references = Array.isArray(skill.references) ? skill.references : []
                  const brokenLinks = references.filter((ref) => ref.exists === false && ref.archive !== true).length
                  const referencedBy = Array.isArray(skill.referencedBy) ? skill.referencedBy : []
                  const description = descriptionTextOf(skill)
                  const registry = registryOf(skill)
                  return h('div', { key: skill.path, className: 'dsc-row', role: 'row' },
                    h('div', { className: 'dsc-skill' },
                      h('div', { className: 'dsc-skill-title' },
                        h('span', { className: 'dsc-skill-name' }, highlightText(skill.name, tokens)),
                        registry
                          ? h('span', {
                            className: 'dsc-tag dsc-tag-registry',
                            title: registryTitleOf(t, registry),
                          }, registryLabelOf(registry))
                          : null,
                        h('span', {
                          className: `dsc-tag dsc-tag-state is-${policyStateOf(skill)}`,
                        }, t(`state${policyStateOf(skill) === 'model' ? 'Model' : policyStateOf(skill) === 'user' ? 'User' : 'Off'}`)),
                        references.length > 0
                          ? h('span', { className: 'dsc-tag', title: references.map((ref) => ref.path).join('\n') }, `${t('refRouter')} · ${references.length}`)
                          : null,
                        brokenLinks > 0
                          ? h('span', { className: 'dsc-tag dsc-tag-bad' }, `${t('refBroken')} · ${brokenLinks}`)
                          : null,
                        referencedBy.length > 0
                          ? h('span', { className: 'dsc-tag', title: referencedBy.join('\n') }, `${t('refLeaf')} · ${referencedBy.length}`)
                          : null,
                        archived
                          ? h('span', { className: 'dsc-readonly' }, t('archiveHint'))
                          : null,
                      ),
                      description
                        ? h('p', { className: 'dsc-skill-desc', title: description }, highlightText(description, tokens))
                        : null,
                      h('div', { className: 'dsc-skill-meta' },
                        h('code', { className: 'dsc-skill-path', title: skill.path }, displaySkillPath(skill, group.project)),
                        countChips(t, skill),
                      ),
                    ),
                    h('div', { className: 'dsc-toggle' }, h(Toggle, {
                      checked: skill.modelInvocable !== false,
                      disabled: archived || pending[skill.path] === true,
                      label: t('toggleModel'),
                      name: skill.name,
                      onChange: (checked) => { void setFlag(skill, 'modelInvocable', checked) },
                    })),
                    h('div', { className: 'dsc-toggle' }, h(Toggle, {
                      checked: skill.userInvocable !== false,
                      disabled: archived || pending[skill.path] === true,
                      label: t('toggleUser'),
                      name: skill.name,
                      onChange: (checked) => { void setFlag(skill, 'userInvocable', checked) },
                    })),
                    rowErrors[skill.path]
                      ? h('p', { className: 'dsc-row-detail', role: 'alert' }, rowErrors[skill.path])
                      : null,
                  )
                })
              ),
            )}),

            h('p', { className: 'dsc-footer-hint' }, t('editHint')),
            h('p', { className: 'dsc-footer-hint' }, t('runtimeNote')),
          ),
        ),
      )
    }

    const activeRef = { current: false }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const slots = ctx.get('slots')
        if (slots === undefined) return

        const locale = ctx.get('locale')
        if (locale && typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, { zh: ZH, en: EN }), 'skill-manager: dictionaries')
        }
        const t = locale && typeof locale.bind === 'function' ? locale.bind(NS) : fallbackTranslate

        slots.inject('sidebar.panellist', () => slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 20,
          locale: NS,
          label: () => t('panel'),
        }, PanelIcon))

        slots.inject('main', () => slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
        }, ManagerPage))

        // Leave the page only when this plugin's panel is the selected one.
        // The sidebar gives each row its own selected state, so the icon's last
        // render is the authoritative reading at teardown time.
        ctx.effect(() => () => {
          const layout = ctx.get('layout')
          if (!layout || typeof layout.selectPanel !== 'function') return
          if (activeRef.current !== true) return
          try { layout.selectPanel(null) } catch {}
        }, 'skill-manager: leave panel on unload')
      },
    }
  },
})