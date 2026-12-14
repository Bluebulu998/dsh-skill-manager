/**
 * Host half of the cross-session skill manager.
 *
 * It serves three authenticated `/api` routes for the browser page:
 * - GET  inventory: the filesystem-scanned skills (with their invocation flags)
 *   grouped by scan source, plus the scan roots themselves;
 * - POST invocation: rewrite one skill's `SKILL.md` frontmatter so the
 *   filesystem skill provider rescans it immediately;
 * - POST reveal: open a scan root or a project root in the OS file manager.
 *
 * The page edits only what the local filesystem provider already scans. It
 * never registers skills, changes configuration, or writes outside a root the
 * current scan reports.
 *
 * @module @bluebulu998/dsh-skill-manager
 */

import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { TextDecoder } from 'node:util'
import { classifyRoot, isArchivePath, providerRankOf } from './lib/classification.js'
import { INVOCATION_FLAGS, ROUTES } from './lib/contracts.js'
import { parseSkill } from './lib/frontmatter.js'
import { createInventoryIndex } from './lib/inventory-index.js'
import { createSkillFile } from './lib/skill-file.js'
import {
  collectRegistry,
  collectScopes,
  createCliRunner,
  createSkillUpdates,
  registryEntryOf,
} from './lib/skill-updates.js'
import { createUpstreamProbe } from './lib/upstream.js'

/** Stable plugin name used by Cordis diagnostics. */
export const name = 'skill-manager'

/** No hard service dependency: every service is optional and checked. */
export const inject = []

// Route paths come from `lib/contracts.js`; the browser half repeats the same
// literals (it cannot import this module), and `npm run audit` keeps them equal.
const INVENTORY_PATH = ROUTES.inventory.path
const INVOCATION_PATH = ROUTES.invocation.path
const REVEAL_PATH = ROUTES.reveal.path
const UPDATES_CHECK_PATH = ROUTES.updatesCheck.path
const UPDATES_APPLY_PATH = ROUTES.updatesApply.path

const MAX_BODY_BYTES = 64 * 1024
const REVEAL_SPAWN_TIMEOUT_MS = 1500

const BINARY_SAMPLE_BYTES = 8192
const WORD_SEGMENTER = new Intl.Segmenter('zh', { granularity: 'word' })

/* -------------------------------------------------------------------------- */
/* Small utilities                                                             */
/* -------------------------------------------------------------------------- */

function jsonResponse(status, value) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function failure(status, code, message) {
  return jsonResponse(status, { ok: false, code, message })
}

function normalizePath(value) {
  const resolved = resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function expandHome(value) {
  if (typeof value !== 'string' || value.length === 0) return value
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2))
  return value
}

/**
 * Display-only shortening for roots under the user's home: the page shows
 * `~/.dsh/skills` instead of the full profile path, while tooltips keep the
 * absolute path and every filesystem operation still uses the real one.
 */
function shortenHome(value) {
  const home = resolve(homedir())
  const normalizedHome = normalizePath(home)
  const normalizedValue = normalizePath(value)
  if (normalizedValue === normalizedHome) return '~'
  if (!normalizedValue.startsWith(`${normalizedHome}${sep}`)) return value
  return `~${value.slice(home.length)}`
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Count word-like segments with the built-in Chinese-aware segmenter, so a
 * Chinese sentence contributes real words instead of one whitespace token.
 * Punctuation and symbols are skipped; empty text is zero words.
 * @internal
 */
export function countWords(text) {
  if (typeof text !== 'string' || text.length === 0) return 0
  let words = 0
  for (const segment of WORD_SEGMENTER.segment(text)) {
    if (segment.isWordLike) words += 1
  }
  return words
}

function statDirectory(path) {
  try {
    const info = statSync(path)
    return { exists: true, isDirectory: info.isDirectory() }
  } catch {
    return { exists: false, isDirectory: false }
  }
}

function nearestProjectRoot(start) {
  let current = resolve(start)
  while (true) {
    if (existsSync(join(current, '.git'))) return current
    const parent = dirname(current)
    if (parent === current) return resolve(start)
    current = parent
  }
}

/* -------------------------------------------------------------------------- */
/* Scan-root derivation                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Read the skill-provider rows the active profile actually composes. A direct
 * host row registers globally, while every shipped preset declares its local
 * provider as a child of the `dsh-agent-preset` row, so both shapes are read
 * here. Configuration stays read-only: the page never edits it.
 *
 * Exported for `scripts/test-roots.mjs` only: both row shapes are easy to break
 * in a refactor and cannot be reached through the public `apply()` without a
 * full host fixture.
 * @internal
 */
export function providerConfigs(scope) {
  const configs = []
  const push = (config) => {
    if (config && typeof config === 'object' && !Array.isArray(config)) configs.push(config)
  }
  const editor = scope.get('configEditor')
  try {
    if (editor && typeof editor.configuration === 'function') {
      for (const row of editor.configuration()) {
        const rowName = typeof row?.entry?.name === 'string' ? row.entry.name : ''
        const merged = { ...(row?.inherited ?? {}), ...(row?.override ?? {}) }
        if (rowName.includes('dsh-skill-filesystem')) {
          push(merged)
          continue
        }
        const children = Array.isArray(merged.plugins)
          ? merged.plugins
          : Array.isArray(row?.entry?.config?.plugins) ? row.entry.config.plugins : undefined
        if (!children) continue
        for (const child of children) {
          const childName = typeof child?.name === 'string' ? child.name : ''
          if (childName.includes('dsh-skill-filesystem')) push(child.config)
        }
      }
    }
  } catch (error) {
    scope.logger?.warn?.(`skill-manager: cannot read skill provider config: ${errorMessage(error)}`)
  }
  if (configs.length === 0) configs.push({})

  return configs.map((config) => {
    const includeDefaultRoots = config.includeDefaultRoots !== false
    const dshHome = resolve(expandHome(
      typeof config.dshHome === 'string' && config.dshHome.length > 0
        ? config.dshHome
        : process.env.DSH_HOME || join(homedir(), '.dsh'),
    ))
    const agentsHome = resolve(expandHome(
      typeof config.agentsHome === 'string' && config.agentsHome.length > 0
        ? config.agentsHome
        : process.env.DSH_AGENTS_HOME || join(homedir(), '.agents'),
    ))
    const custom = []
    let skippedCustom = 0
    if (Array.isArray(config.customSkillDirs)) {
      for (const entry of config.customSkillDirs) {
        if (typeof entry === 'string' && entry.length > 0) custom.push(resolve(expandHome(entry)))
        // A preset may compute a root with a `!!js` expression; it cannot be
        // read as a path here, so the packaged preset root below covers it.
        else skippedCustom += 1
      }
    }
    const configuredBundled = typeof config.bundledSkillDir === 'string' && config.bundledSkillDir.length > 0
      ? resolve(expandHome(config.bundledSkillDir))
      : undefined
    const environmentBundled = includeDefaultRoots && typeof process.env.DSH_BUNDLED_SKILL_DIR === 'string' && process.env.DSH_BUNDLED_SKILL_DIR.length > 0
      ? resolve(expandHome(process.env.DSH_BUNDLED_SKILL_DIR))
      : undefined
    return {
      includeDefaultRoots,
      dshHome,
      agentsHome,
      customSkillDirs: custom,
      skippedCustom,
      bundledSkillDir: configuredBundled ?? environmentBundled,
    }
  })
}

/**
 * The installed preset points at the skill directory that ships beside its own
 * manifest; this is the concrete root behind a computed `customSkillDirs` entry.
 * Resolution goes through the package graph first, so the fallback keeps working
 * if the install layout stops being `<install>/dsh/node_modules/...`.
 */
function packagedPresetSkillsDir() {
  const anchor = process.env.DSH_INSTALL_DIR
  if (typeof anchor !== 'string' || anchor.length === 0) return undefined
  const candidates = []
  try {
    const anchorRequire = createRequire(join(anchor, 'package.json'))
    candidates.push(join(dirname(anchorRequire.resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills'))
  } catch {
    // The package graph may be unavailable (a stripped install); fall back below.
  }
  candidates.push(join(anchor, '..', '..', '..', 'node_modules', '@deepseek-ai', 'dsh-agent-preset', 'skills'))
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isDirectory()) return resolve(candidate)
    } catch {
      // Try the next candidate.
    }
  }
  return undefined
}

function listWorkspaces(scope) {
  const registry = scope.get('workspaceRegistry')
  if (!registry || typeof registry.list !== 'function') return []
  try {
    return registry.list().map((workspace) => ({
      id: String(workspace.id ?? ''),
      path: typeof workspace.path === 'string' ? workspace.path : '',
      title: typeof workspace.title === 'string' ? workspace.title : '',
    })).filter((workspace) => workspace.path.length > 0)
  } catch (error) {
    scope.logger?.warn?.(`skill-manager: cannot list workspaces: ${errorMessage(error)}`)
    return []
  }
}

/**
 * Compute the roots the local filesystem provider scans for this profile.
 * Project roots are resolved per registered workspace, because a global panel
 * has no single session cwd.
 */
function collectRoots(scope) {
  const configs = providerConfigs(scope)
  const workspaces = listWorkspaces(scope)
  const roots = []
  const index = new Map()

  // `project` is set only on roots that belong to a registered workspace: the
  // page groups those skills by repository instead of lumping every project's
  // `.agents/skills` into one source-wide section.
  const add = (path, source, workspace, project, flags = {}) => {
    if (typeof path !== 'string' || path.length === 0) return
    const key = normalizePath(path)
    const existing = index.get(key)
    if (existing) {
      if (workspace && !existing.workspaces.some((entry) => entry.cwd === workspace.cwd)) {
        existing.workspaces.push(workspace)
      }
      if (project) {
        if (!existing.project) existing.project = { path: project.path, titles: [] }
        if (project.title && !existing.project.titles.includes(project.title)) {
          existing.project.titles.push(project.title)
        }
      }
      if (flags.skipSystem) existing.skipSystem = true
      if (flags.trustedHost) existing.trustedHost = true
      return existing
    }
    const info = statDirectory(path)
    const root = {
      path,
      displayPath: shortenHome(path),
      source,
      rank: providerRankOf(source),
      exists: info.exists,
      isDirectory: info.isDirectory,
      workspaces: workspace ? [workspace] : [],
      ...(flags.skipSystem ? { skipSystem: true } : {}),
      ...(flags.trustedHost ? { trustedHost: true } : {}),
    }
    if (project) {
      root.project = {
        path: project.path,
        titles: project.title ? [project.title] : [],
      }
    }
    roots.push(root)
    index.set(key, root)
    return root
  }

  for (const config of configs) {
    if (config.includeDefaultRoots) {
      for (const workspace of workspaces) {
        const projectRoot = nearestProjectRoot(workspace.path)
        const entry = { cwd: workspace.path, title: workspace.title }
        const project = { path: projectRoot, title: workspace.title }
        add(join(projectRoot, '.dsh', 'skills'), 'project-dsh', entry, project)
        add(join(projectRoot, '.agents', 'skills'), 'project-agents', entry, project)
      }
    }
    for (const custom of config.customSkillDirs) add(custom, 'custom')
    if (config.skippedCustom > 0) {
      const packaged = packagedPresetSkillsDir()
      if (packaged) add(packaged, 'custom')
    }
  }

  for (const config of configs) {
    if (config.includeDefaultRoots) {
      // The provider skips only the `.system` directory, and only on this root.
      add(join(config.dshHome, 'skills'), 'user-dsh', undefined, undefined, { skipSystem: true })
      add(join(config.agentsHome, 'skills'), 'user-agents')
    }
    if (typeof config.bundledSkillDir === 'string') {
      add(config.bundledSkillDir, 'bundled', undefined, undefined, { trustedHost: true })
    }
  }

  roots.sort((left, right) => left.rank - right.rank || left.path.localeCompare(right.path))
  // Classify after every root exists: a path can be added once and have a
  // project attached by a later provider config, and both the root and its
  // skills must agree on the group.
  for (const root of roots) Object.assign(root, classifyRoot(root, normalizePath))
  return { roots, workspaces, configs }
}

/* -------------------------------------------------------------------------- */
/* Inventory read                                                             */
/* -------------------------------------------------------------------------- */

const FRONTMATTER_PROBLEMS = {
  frontmatter_missing: '缺少以 --- 包围的 YAML frontmatter',
  frontmatter_invalid: 'YAML frontmatter 无法解析',
  frontmatter_missing_name: '缺少非空的字符串 name',
  frontmatter_invalid_name: 'name 不是 kebab-case',
  frontmatter_missing_description: '缺少非空的字符串 description',
  frontmatter_invalid_invocation: 'disable-model-invocation / user-invocable 不是布尔值',
  frontmatter_legacy_key: '使用了不支持的旧键名（应使用 disable-model-invocation / user-invocable）',
}

function canonicalPath(path) {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

/**
 * Read one skill file with the provider's rules: no 1 MiB cap, hidden entries
 * are allowed, and a non-trusted root rejects binary or non-UTF-8 content the
 * way the fs adapter does. Bundled roots are read through Node, which decodes
 * leniently.
 */
function readSkillFile(file, root) {
  let text
  try {
    const info = statSync(file)
    if (!info.isFile()) return { problem: '不是普通文件' }
    if (root.trustedHost === true) {
      text = readFileSync(file, 'utf8')
    } else {
      const buffer = readFileSync(file)
      if (buffer.subarray(0, BINARY_SAMPLE_BYTES).includes(0)) return { problem: '二进制文件' }
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
      } catch {
        return { problem: '不是合法的 UTF-8 文本' }
      }
    }
  } catch (error) {
    return { problem: `无法读取：${errorMessage(error)}` }
  }
  const parsed = parseSkill(text)
  if (!parsed.ok) return { problem: FRONTMATTER_PROBLEMS[parsed.code] ?? parsed.message }
  return {
    ...parsed.skill,
    // Archive paths keep their `.asar` segment so the read-only guard still
    // recognizes them; everything else uses the realpath identity.
    file: isArchivePath(file) ? file : canonicalPath(file),
    // Kept for the reference scan in `discover()` and dropped there: the body is
    // never part of the inventory response.
    text,
  }
}

/**
 * Skill-file references written inside a router body. Routers point at their
 * leaves with hand-written paths (`~/.dsh/skills/<name>/SKILL.md`), so a rename
 * or a move silently degrades into a failed `read` at task time. Only paths
 * that name a `.md` under a `.dsh`/`.agents` `skills` root count; the page uses
 * this list to mark each row as a router, a leaf, or a broken link.
 */
const SKILL_REF_PATTERN = /(?:~|[A-Za-z]:)[\\/](?:(?:[^\s`'"|<>()[\]{}]+[\\/])*(?:\.dsh|\.agents)[\\/]skills|(?:[^\s`'"|<>()[\]{}]+[\\/])*app\.asar[\\/]dsh[\\/]skills)[\\/][\w.-]+[\\/][\w.-]+\.md/gi

/**
 * Extract the distinct skill files one body references.
 * @param text - full skill file text.
 * @returns one entry per target: the path as written, plus whether it resolves.
 */
function scanRouteReferences(text) {
  if (typeof text !== 'string' || text.length === 0) return []
  const seen = new Map()
  SKILL_REF_PATTERN.lastIndex = 0
  let match
  while ((match = SKILL_REF_PATTERN.exec(text)) !== null) {
    const raw = match[0]
    const expanded = expandHome(raw)
    const archive = isArchivePath(raw)
    // Skill identities are realpaths, so the edge key has to be canonical too;
    // otherwise a router that names a symlink alias would never line up with
    // the leaf it points at.
    const key = normalizePath(archive ? expanded : canonicalPath(expanded))
    if (seen.has(key)) continue
    // A path inside app.asar cannot be probed from Node: the archive is a
    // single file, so `existsSync` reports false for every entry inside it.
    seen.set(key, archive ? { path: raw, exists: false, archive: true } : { path: raw, exists: existsSync(expanded) })
  }
  return [...seen.values()]
}

/** List the direct `<name>/SKILL.md` bundles and `*.md` files of one root. */
function scanRoot(root, warnings) {
  const found = []
  let entries
  try {
    entries = readdirSync(root.path, { withFileTypes: true })
  } catch (error) {
    warnings.push(`无法读取扫描根 ${root.path}：${errorMessage(error)}`)
    return found
  }
  // The provider sorts entries before parsing; keep the same stable order.
  entries = entries.slice().sort((left, right) => String(left.name).localeCompare(String(right.name)))
  for (const dirent of entries) {
    if (typeof dirent?.name !== 'string') continue
    // Only the user-dsh root hides `.system`; every other root scans dot entries.
    if (root.skipSystem === true && dirent.name === '.system') continue
    const fullPath = join(root.path, dirent.name)
    let directory
    try {
      const info = statSync(fullPath)
      if (!info.isDirectory() && !info.isFile()) continue
      directory = info.isDirectory()
    } catch {
      continue
    }
    let file
    if (directory) {
      // The provider resolves `<directory>/SKILL.md` and ignores a directory
      // without one; the directory's own name carries no skill identity.
      file = join(fullPath, 'SKILL.md')
      try {
        if (!statSync(file).isFile()) continue
      } catch {
        continue
      }
    } else {
      // A flat file is a candidate only when it ends in `.md`; its frontmatter
      // supplies the skill name.
      if (!dirent.name.endsWith('.md')) continue
      file = fullPath
    }
    const parsed = readSkillFile(file, root)
    if (parsed.problem) {
      warnings.push(`${file}：${parsed.problem}`)
      continue
    }
    found.push(parsed)
  }
  return found
}

/**
 * The lock entry a skill was installed from, as the page shows it.
 *
 * Only skills the `skills` CLI registered have one: the lock file that owns
 * their directory names the repository, the plugin and the commit. A skill
 * copied by hand has no entry, so it gets no field at all.
 *
 * @param registry - the map returned by `collectRegistry()`.
 * @param skill - the skill's identity and directory.
 */
function registryFieldOf(registry, skill) {
  const hit = registryEntryOf(registry, skill)
  if (!hit) return {}
  const entry = hit.entry
  const source = typeof entry.source === 'string' && entry.source.length > 0 ? entry.source : undefined
  const sourceType = typeof entry.sourceType === 'string' && entry.sourceType.length > 0 ? entry.sourceType : undefined
  const sourceUrl = typeof entry.sourceUrl === 'string' && entry.sourceUrl.length > 0 ? entry.sourceUrl : undefined
  const pluginName = typeof entry.pluginName === 'string' && entry.pluginName.length > 0 ? entry.pluginName : undefined
  const commit = typeof entry.commit === 'string' && entry.commit.length > 0 ? entry.commit : undefined
  const installedAt = typeof entry.installedAt === 'string' && entry.installedAt.length > 0 ? entry.installedAt : undefined
  if (source === undefined && sourceUrl === undefined && pluginName === undefined) return {}
  return {
    registry: {
      ...(source === undefined ? {} : { source }),
      ...(sourceType === undefined ? {} : { sourceType }),
      ...(sourceUrl === undefined ? {} : { sourceUrl }),
      ...(pluginName === undefined ? {} : { pluginName }),
      ...(commit === undefined ? {} : { commit }),
      ...(installedAt === undefined ? {} : { installedAt }),
      scope: hit.scope,
    },
  }
}

/**
 * Discover the skills on disk instead of asking `ctx.skills`. The registry is
 * layered: the profile root mounts only the registry, while every preset mounts
 * the local provider inside its own scope, so a host-level snapshot always sees
 * zero providers. Scanning the same roots with the provider's rules gives the
 * page both the inventory and the file paths it needs to edit.
 */
function discover(scope) {
  const { roots, workspaces, configs } = collectRoots(scope)
  const warnings = []
  const byPath = new Map()

  // Skills the `skills` CLI installed carry a source: the lock file that
  // owns their directory says which repository they came from. A skill copied
  // by hand has no lock entry and therefore no source.
  const projects = []
  for (const root of roots) {
    const path = root?.project?.path
    if (typeof path === 'string' && path.length > 0 && !projects.includes(path)) projects.push(path)
  }
  const registry = collectRegistry({
    roots,
    agentsHomes: configs.map((config) => config.agentsHome),
    projects,
  })

  for (const root of roots) {
    if (!root.exists || !root.isDirectory) continue
    for (const skill of scanRoot(root, warnings)) {
      const key = normalizePath(skill.file)
      const existing = byPath.get(key)
      if (existing) {
        for (const workspace of root.workspaces) {
          if (!existing.workspaces.includes(workspace.cwd)) existing.workspaces.push(workspace.cwd)
        }
        continue
      }
      byPath.set(key, {
        name: skill.name,
        description: skill.description,
        wordCount: countWords(skill.text),
        descriptionWordCount: countWords(skill.description),
        ...(skill.whenToUse ? { whenToUse: skill.whenToUse } : {}),
        path: skill.file,
        rootPath: root.path,
        rootDisplayPath: root.displayPath,
        source: root.source,
        provider: 'filesystem',
        // The host is the only place a provider source becomes a page
        // category; spreading the root's classification keeps every skill in a
        // source group on the same display rank and read-only decision.
        displaySource: root.displaySource,
        displayRank: root.displayRank,
        readOnly: root.readOnly,
        group: root.group,
        modelInvocable: skill.modelInvocable,
        userInvocable: skill.userInvocable,
        workspaces: root.workspaces.map((workspace) => workspace.cwd),
        workspaceTitles: root.workspaces
          .map((workspace) => workspace.title)
          .filter((title) => typeof title === 'string' && title.length > 0),
        ...(root.project ? { project: { path: root.project.path, titles: [...root.project.titles] } } : {}),
        rank: root.rank,
        ...registryFieldOf(registry, {
          name: skill.name,
          path: skill.file,
          rootPath: root.path,
        }),
        __text: skill.text,
      })
    }
  }

  const skills = [...byPath.values()]

  // Router skills name their leaves with hand-written paths. Resolve that graph
  // now so a renamed or moved leaf surfaces as a broken link instead of a failed
  // `read` at task time. Only model-visible bodies count as evidence: a skill the
  // model cannot discover cannot route anything on its own, and its body only
  // reaches a context when the user names it explicitly.
  const referencedBy = new Map()
  for (const skill of skills) {
    const text = skill.__text
    delete skill.__text
    skill.references = []
    if (skill.modelInvocable === false) continue
    const refs = scanRouteReferences(text)
    skill.references = refs
    for (const ref of refs) {
      if (!ref.exists) continue
      const key = normalizePath(canonicalPath(expandHome(ref.path)))
      const names = referencedBy.get(key)
      if (names) names.add(skill.name)
      else referencedBy.set(key, new Set([skill.name]))
    }
  }
  for (const skill of skills) {
    const names = referencedBy.get(normalizePath(skill.path))
    skill.referencedBy = names ? [...names].sort() : []
  }
  const brokenLinks = skills.reduce((total, skill) => total
    + skill.references.filter((ref) => !ref.exists && !ref.archive).length, 0)
  if (brokenLinks > 0) {
    warnings.push(`${brokenLinks} 处路由引用指向不存在的技能文件，读过去会失败。`)
  }
  const appliesEverywhere = (skill) => skill.workspaces.length === 0
  const overlaps = (left, right) => appliesEverywhere(left)
    || appliesEverywhere(right)
    || left.workspaces.some((cwd) => right.workspaces.includes(cwd))
  let shadowed = 0
  for (const skill of skills) {
    skill.shadowed = skills.some((other) => other !== skill
      && other.name === skill.name
      && other.rank < skill.rank
      && overlaps(other, skill))
    if (skill.shadowed) shadowed += 1
  }
  if (shadowed > 0) {
    warnings.push(`${shadowed} 个技能被更高优先级扫描根里的同名技能覆盖，改动它们不会影响模型看到的目录。`)
  }
  if (workspaces.length === 0) {
    warnings.push('还没有注册任何工作区，项目级扫描根未列出。')
  }

  skills.sort((left, right) => left.rank - right.rank
    || left.name.localeCompare(right.name)
    || left.path.localeCompare(right.path))

  return { roots, skills, warnings }
}

/* -------------------------------------------------------------------------- */
/* Request handlers                                                            */
/* -------------------------------------------------------------------------- */

/** The page's load and refresh are the only full scans; see the index module. */
async function handleInventory(index) {
  const { roots, skills, warnings } = index.read()
  return jsonResponse(200, {
    ok: true,
    generatedAt: new Date().toISOString(),
    roots,
    skills,
    warnings,
  })
}

async function readBody(request) {
  const length = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
    return { error: failure(413, 'body_too_large', 'Request body is too large.') }
  }
  const type = request.headers.get('content-type') ?? ''
  if (!type.includes('application/json')) {
    return { error: failure(415, 'unsupported_media_type', 'Expected an application/json request body.') }
  }
  const text = await request.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    return { error: failure(413, 'body_too_large', 'Request body is too large.') }
  }
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return { error: failure(400, 'invalid_body', 'Request body is not valid JSON.') }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { error: failure(400, 'invalid_body', 'Request body must be a JSON object.') }
  }
  return { value }
}

function assertFlags(value) {
  const next = {}
  for (const key of INVOCATION_FLAGS) {
    if (value[key] === undefined) continue
    if (typeof value[key] !== 'boolean') return undefined
    next[key] = value[key]
  }
  return Object.keys(next).length > 0 ? next : undefined
}

async function handleInvocation(scope, index, request) {
  const body = await readBody(request)
  if (body.error) return body.error
  if (typeof body.value.path !== 'string' || body.value.path.length === 0) {
    return failure(400, 'invalid_body', 'A skill path is required.')
  }
  const requested = assertFlags(body.value)
  if (!requested) return failure(400, 'invalid_body', 'At least one boolean invocation flag is required.')

  // The index answers with the entry the page already rendered; the writer
  // re-reads and version-guards the file itself, so this cannot edit stale text.
  const skill = index.findSkill(body.value.path)
  if (!skill) {
    return failure(404, 'skill_not_found', 'That file is not a skill the current scan roots expose.')
  }
  // Anything inside the installation archive is read-only for the app, no
  // matter which scan source reported it: the preset's packaged skills arrive
  // as `custom`, so a source-name check alone would let the write through and
  // fail deeper with a filesystem error.
  if (isArchivePath(skill.path)) {
    return failure(403, 'read_only_source', 'This skill lives inside the installation archive and cannot be edited.')
  }

  const editor = createSkillFile({
    get: typeof scope.get === 'function' ? scope.get.bind(scope) : undefined,
    emit: typeof scope.emit === 'function' ? scope.emit.bind(scope) : undefined,
    logger: scope.logger,
  })
  const result = await editor.updateInvocation(skill.path, requested, { writableRoot: skill.rootPath })
  if (!result.ok) {
    const status = result.code === 'stale_file' || result.code === 'stale_unverifiable' ? 409
      : result.code === 'invalid_request' ? 400
      : result.code.startsWith('frontmatter_') ? 422
      : 500
    return failure(status, result.code, result.message)
  }

  return jsonResponse(200, {
    ok: true,
    invocation: result.invocation,
    refreshed: result.refreshed,
  })
}

/**
 * Encode one Windows path as the target Explorer can receive intact. Explorer
 * splits its own command line at commas and equals signs, and it rejects
 * percent-encoded non-ASCII by opening the Documents folder instead, so a raw
 * path can silently open the wrong folder.
 *
 * Exported for `scripts/test-reveal.mjs`: the encoding is the part that used to
 * open the wrong folder silently, and it deserves an executable example.
 * @internal
 */
export function explorerTarget(windowsPath) {
  return pathToFileURL(windowsPath, { windows: true }).href
    .replace(/(?:%[89A-F][0-9A-F])+/gi, (escaped) => decodeURIComponent(escaped))
    .replaceAll(',', '%2C')
    .replaceAll('=', '%3D')
}

/**
 * Open one directory in the OS file manager. On Windows the launch must stay
 * visible: a hidden launch sets SW_HIDE on the shell, which hides the Explorer
 * folder window together with the console window.
 */
async function openFolder(scope, path) {
  return await new Promise((done) => {
    const platform = process.platform
    const command = platform === 'win32' ? 'explorer.exe' : platform === 'darwin' ? 'open' : 'xdg-open'
    const args = platform === 'win32' ? [explorerTarget(path)] : [path]
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      done(value)
    }
    let child
    try {
      child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: false })
    } catch (error) {
      finish({ ok: false, code: 'reveal_failed', message: errorMessage(error) })
      return
    }
    const timer = setTimeout(() => finish({ ok: true }), REVEAL_SPAWN_TIMEOUT_MS)
    child.once('error', (error) => {
      clearTimeout(timer)
      scope.logger?.warn?.(`skill-manager: cannot open folder: ${errorMessage(error)}`)
      finish({ ok: false, code: 'reveal_failed', message: errorMessage(error) })
    })
    child.once('spawn', () => {
      clearTimeout(timer)
      child.unref()
      finish({ ok: true })
    })
  })
}

async function handleReveal(scope, index, request) {
  const body = await readBody(request)
  if (body.error) return body.error
  if (typeof body.value.path !== 'string' || body.value.path.length === 0) {
    return failure(400, 'invalid_body', 'A folder path is required.')
  }
  // A project group opens the repository root, which is the parent of its two
  // skill roots and is not itself listed as a scan root.
  const hit = index.findFolder(body.value.path)
  if (!hit) {
    return failure(403, 'unknown_root', 'That folder is not a current skill scan root or project folder.')
  }
  const target = hit.kind === 'scan-root' ? hit.root.path : hit.project.path
  const info = hit.kind === 'scan-root' ? { isDirectory: hit.root.isDirectory } : statDirectory(target)
  if (!info.isDirectory) return failure(404, 'missing_root', 'That folder does not exist on this machine.')
  if (isArchivePath(target)) {
    return failure(422, 'unsupported_root', 'A directory inside the installation archive cannot be opened in the file manager.')
  }
  const result = await openFolder(scope, target)
  return result.ok ? jsonResponse(200, { ok: true }) : failure(500, result.code, result.message)
}

/* -------------------------------------------------------------------------- */
/* Update checks                                                               */
/* -------------------------------------------------------------------------- */

/**
 * The scopes an update may touch, derived from the same snapshot the page
 * renders: the user-level lock plus every registered project root.
 */
function updateContext(scope, index) {
  const snapshot = index.read()
  const projects = []
  for (const root of snapshot.roots ?? []) {
    const path = root?.project?.path
    if (typeof path === 'string' && path.length > 0 && !projects.includes(path)) projects.push(path)
  }
  const config = providerConfigs(scope)[0] ?? {}
  return {
    projects,
    agentsHome: config.agentsHome,
    backupRoot: join(config.dshHome ?? join(homedir(), '.dsh'), 'skill-manager-backups'),
  }
}

/**
 * The upstream lookup, shared by every check.
 *
 * Its caches are what keep repeated checks cheap: the tree of a commit never
 * changes, and the commit a ref points at is only asked for once in a while.
 */
let upstreamLookup
function upstreamProbe(scope) {
  if (upstreamLookup === undefined) {
    upstreamLookup = createUpstreamProbe({ logger: scope?.logger })
  }
  return upstreamLookup
}

function updatesService(scope, context) {
  return createSkillUpdates({
    runCli: createCliRunner(),
    editor: createSkillFile({
      get: typeof scope.get === 'function' ? scope.get.bind(scope) : undefined,
      emit: typeof scope.emit === 'function' ? scope.emit.bind(scope) : undefined,
      logger: scope.logger,
    }),
    backupRoot: context.backupRoot,
    // The CLI judges an update by a comparison its own lock file cannot
    // answer for, so the source is asked what really changed.
    probeUpstream: upstreamProbe(scope),
  })
}

async function handleUpdatesCheck(scope, index) {
  const context = updateContext(scope, index)
  const scopes = collectScopes({ projects: context.projects, agentsHome: context.agentsHome })
  if (scopes.length === 0) {
    return jsonResponse(200, { ok: true, cli: { available: undefined }, scopes: [], total: 0, noLock: true })
  }
  const report = await updatesService(scope, context).check(scopes)
  if (!report.ok) {
    return failure(report.code === 'cli_unavailable' ? 503 : 500, report.code, 'The skills CLI could not be started.')
  }
  return jsonResponse(200, report)
}

async function handleUpdatesApply(scope, index, request) {
  const body = await readBody(request)
  if (body.error) return body.error
  const names = body.value.names
  if (!Array.isArray(names) || names.length === 0) {
    return failure(400, 'invalid_body', 'An array of skill names is required.')
  }
  const context = updateContext(scope, index)
  const scopes = collectScopes({ projects: context.projects, agentsHome: context.agentsHome })
  const result = await updatesService(scope, context).apply(scopes, { names })
  // The CLI rewrote skill folders on disk; the page's snapshot is stale.
  index.invalidate()
  if (!result.ok) {
    const status = result.code === 'invalid_request' ? 400
      : result.code === 'cli_unavailable' ? 503
      : 500
    return failure(status, result.code, result.message)
  }
  return jsonResponse(200, result)
}

/* -------------------------------------------------------------------------- */
/* Plugin entry                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Register the authenticated skill-manager routes for the browser page.
 * @param ctx - host plugin context.
 */
export function apply(ctx) {
  ctx.inject(['connection'], (scope) => {
    const connection = scope.get('connection')
    const fetchRoutes = connection?.fetch
    if (!fetchRoutes || typeof fetchRoutes.register !== 'function') {
      scope.logger?.warn?.('skill-manager: the connection fetch channel is unavailable; the page cannot load.')
      return
    }
    const register = fetchRoutes.register.bind(fetchRoutes)
    const route = (handler) => async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        scope.logger?.warn?.(`skill-manager: route failed: ${errorMessage(error)}`)
        return failure(500, 'internal_error', errorMessage(error))
      }
    }
    const index = createInventoryIndex({
      scan: () => discover(scope),
      normalizePath,
    })
    // Another surface changed a file: drop the snapshot and rebuild lazily.
    // Our own writer already re-read and verified the file it edited, and it
    // emits `fs/observed` with the `edit` actor; that event must not throw the
    // snapshot away, or every toggle after the first would rescan the disk.
    if (typeof scope.on === 'function') {
      // `ctx.on` is owned by the plugin fiber, so it is removed on reload.
      scope.on('fs/observed', (_target, _observation, actor) => {
        if (actor?.name === 'edit') return
        index.invalidate()
      })
    }

    scope.effect(() => register({
      path: INVENTORY_PATH,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: route(async () => await handleInventory(index)),
    }), 'skill-manager: inventory route')

    scope.effect(() => register({
      path: INVOCATION_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: route(async (request) => await handleInvocation(scope, index, request)),
    }), 'skill-manager: invocation route')

    scope.effect(() => register({
      path: REVEAL_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: route(async (request) => await handleReveal(scope, index, request)),
    }), 'skill-manager: reveal route')

    scope.effect(() => register({
      path: UPDATES_CHECK_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: route(async () => await handleUpdatesCheck(scope, index)),
    }), 'skill-manager: updates check route')

    scope.effect(() => register({
      path: UPDATES_APPLY_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: route(async (request) => await handleUpdatesApply(scope, index, request)),
    }), 'skill-manager: updates apply route')
  })
}
