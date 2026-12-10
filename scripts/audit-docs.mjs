/**
 * Documentation audit: turn every mechanically checkable claim that AI-facing
 * prose makes about this repo into an executable check.
 *
 * The rule of the audit is simple: a sentence that a script can verify must
 * not rely on a reader's memory. If a path, a symbol, a route, an error code,
 * a constant, a response field, or a test count is written in prose, it is
 * checked here against the code it describes. What remains in the docs after
 * the audit is judgement (why a design is shaped this way) that no script can
 * express.
 *
 * `scripts/test-audit.mjs` proves each check is not vacuous: it feeds the
 * audit mutated copies of the real corpus and expects the matching finding.
 *
 * Usage:
 *   node scripts/audit-docs.mjs            check the repo, exit 1 on findings
 *   node scripts/audit-docs.mjs --stats    also print per-document size
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DISPLAY_FIELDS, INVENTORY_EXAMPLE_KEYS, ROUTES, validateInventory } from '../lib/contracts.js'
import { PROVIDER_SOURCES } from '../lib/classification.js'
import { parseSkill } from '../lib/frontmatter.js'

const PROJECT_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

const PROSE_DOCS = [
  'AGENTS.md',
  'README.md',
  'GLOSSARY.md',
  'docs/data-flow.md',
  'docs/install-relations.md',
  'docs/inventory-response.md',
  'docs/packaging.md',
]

/** Every document that is not a skill instruction file. */
export function skillDocFiles(root) {
  const base = join(root, '.agents', 'skills')
  if (!existsSync(base)) return []
  const files = []
  for (const entry of readdirSync(base)) {
    const file = join(base, entry, 'SKILL.md')
    if (existsSync(file)) files.push(relative(root, file).replaceAll('\\', '/'))
  }
  return files.sort()
}

/**
 * Read everything the checks look at. Pure I/O: no assertions live here, which
 * is what lets the self-test reuse it with mutated strings.
 */
export function loadCorpus(root = PROJECT_ROOT) {
  const docs = []
  for (const file of PROSE_DOCS) {
    const path = join(root, file)
    if (!existsSync(path)) continue
    docs.push({ file, text: readFileSync(path, 'utf8'), kind: file === 'README.md' ? 'user' : 'ai' })
  }
  const skillFiles = skillDocFiles(root)
  for (const file of skillFiles) {
    docs.push({ file, text: readFileSync(join(root, file), 'utf8'), kind: 'skill' })
  }

  const sources = new Map()
  const addSource = (rel) => {
    const path = join(root, rel)
    if (existsSync(path)) sources.set(rel, readFileSync(path, 'utf8'))
  }
  addSource('index.js')
  addSource('client.js')
  if (existsSync(join(root, 'lib'))) {
    for (const name of readdirSync(join(root, 'lib'))) {
      if (name.endsWith('.js')) addSource(`lib/${name}`)
    }
  }
  if (existsSync(join(root, 'scripts'))) {
    for (const name of readdirSync(join(root, 'scripts'))) {
      if (name.endsWith('.mjs')) addSource(`scripts/${name}`)
    }
  }

  const testFiles = existsSync(join(root, 'scripts'))
    ? readdirSync(join(root, 'scripts')).filter((name) => /^test-.*\.mjs$/.test(name)).sort()
    : []

  return {
    root,
    docs,
    sources,
    testFiles,
    skillFiles,
    manifest: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')),
  }
}

/* -------------------------------------------------------------------------- */
/* Text helpers                                                               */
/* -------------------------------------------------------------------------- */

const doc = (ctx, file) => ctx.docs.find((entry) => entry.file === file)
const source = (ctx, file) => ctx.sources.get(file) ?? ''
// Prose is checked against the product sources, not against the checkers:
// otherwise a token used by this audit's own test would look "existing".
const allSource = (ctx) => [...ctx.sources.entries()]
  .filter(([file]) => !file.startsWith('scripts/'))
  .map(([, text]) => text)
  .join('\n')

function backticks(text) {
  return [...text.matchAll(/`([^`\n]+)`/g)].map((match) => match[1].trim()).filter(Boolean)
}

function slice(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker)
  if (start === -1) return ''
  const end = text.indexOf(endMarker, start + startMarker.length)
  return text.slice(start, end === -1 ? undefined : end)
}

function walkKeys(value, visit) {
  if (Array.isArray(value)) {
    value.forEach((entry) => walkKeys(entry, visit))
    return
  }
  if (typeof value !== 'object' || value === null) return
  for (const [key, entry] of Object.entries(value)) {
    visit(key)
    walkKeys(entry, visit)
  }
}

/** CJK characters plus Latin words: a stable, dependency-free size estimate. */
export function sizeOf(text) {
  const cjk = (text.match(/[\u3400-\u9fff\uf900-\ufaff]/g) ?? []).length
  const latinWords = (text.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9_$'-]+/g) ?? []).length
  // Rough token estimate: CJK runs about 1.5 characters per token, Latin about
  // 1.3 tokens per word. Only used for the budget check and stats.
  return { chars: text.length, cjk, latinWords, words: cjk + latinWords, tokens: Math.ceil(cjk / 1.5 + latinWords * 1.3) }
}

const ERROR_CODE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/
const PATH_PREFIX = /^(?:lib|scripts|docs|locale|\.agents)\//
const ROOT_FILES = new Set([
  'index.js', 'client.js', 'package.json', 'cordis.patch.yml', 'icon.svg',
  'README.md', 'GLOSSARY.md', 'AGENTS.md', 'LICENSE', '.gitignore',
])
const SYMBOL_STOP = new Set([
  'GET', 'POST', 'JSON', 'YAML', 'BOM', 'NUL', 'CRLF', 'UTF', 'API', 'CLI',
  'DSH', 'OS', 'UI', 'ID', 'OK', 'TODO', 'ASCII', 'HTML', 'URI', 'URL', 'ESM',
])
// Host-side names quoted by the reload instructions; they are not this repo's
// code, so there is nothing here to look them up in.
const EXTERNAL_TOKENS = new Set(['plugin_manager', 'list_plugins', 'set_plugin', 'lockedSkills'])

function finding(file, message) {
  return { file, message }
}

/* -------------------------------------------------------------------------- */
/* Invariants                                                                 */
/* -------------------------------------------------------------------------- */

export const INVARIANTS = [
  {
    id: 'doc.paths',
    summary: 'every repo path named in prose exists (globs must match at least one file)',
    check(ctx) {
      const findings = []
      for (const entry of ctx.docs) {
        for (const token of backticks(entry.text)) {
          const candidate = token.replace(/^\.\//, '')
          if (candidate.includes('<') || candidate.includes('…') || candidate.includes('...') || candidate.includes('{')) continue
          if (!PATH_PREFIX.test(candidate) && !ROOT_FILES.has(candidate)) continue
          if (candidate.includes('*')) {
            const at = candidate.lastIndexOf('/')
            const dir = candidate.slice(0, at)
            const pattern = candidate.slice(at + 1)
            const fullDir = join(ctx.root, dir)
            const regex = new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`)
            const hit = existsSync(fullDir) && readdirSync(fullDir).some((name) => regex.test(name))
            if (!hit) findings.push(finding(entry.file, `glob path matches nothing: ${candidate}`))
          } else if (!existsSync(join(ctx.root, candidate))) {
            findings.push(finding(entry.file, `path does not exist: ${candidate}`))
          }
        }
      }
      return findings
    },
  },
  {
    id: 'doc.symbols',
    summary: 'every code identifier named in AI prose exists in the sources',
    check(ctx) {
      const findings = []
      const corpus = allSource(ctx)
      for (const entry of ctx.docs) {
        if (entry.kind !== 'ai') continue
        for (const token of backticks(entry.text)) {
          if (token.includes('...') || /^E[A-Z]{2,}$/.test(token)) continue
          let candidate
          if (/^[A-Z][A-Z0-9_]{2,}$/.test(token) && !SYMBOL_STOP.has(token)) candidate = token
          else if (/^[a-z][A-Za-z0-9]*$/.test(token) && /[A-Z]/.test(token) && token.length >= 5) candidate = token
          else {
            const call = /(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*\(/.exec(token)
            if (call) candidate = call[1]
          }
          if (candidate === undefined || SYMBOL_STOP.has(candidate) || EXTERNAL_TOKENS.has(candidate)) continue
          const present = new RegExp(`\\b${candidate.replace(/[$]/g, '\\$&')}\\b`).test(corpus)
          if (!present) findings.push(finding(entry.file, `identifier named in prose does not exist: ${candidate}`))
        }
      }
      return findings
    },
  },
  {
    id: 'doc.routes',
    summary: 'documented route paths and methods match lib/contracts.js and client.js',
    check(ctx) {
      const findings = []
      const routes = Object.values(ROUTES)
      const byPath = new Map(routes.map((route) => [route.path, route]))
      const client = source(ctx, 'client.js')
      for (const route of routes) {
        if (!client.includes(route.path)) findings.push(finding('client.js', `route literal missing: ${route.path}`))
      }
      for (const entry of ctx.docs) {
        for (const token of backticks(entry.text)) {
          const match = /^(GET|POST)\s+(\/api\/dsh-skill-manager\/[\w/]+)$/.exec(token)
          if (!match) continue
          const route = byPath.get(match[2])
          if (!route) findings.push(finding(entry.file, `documented route does not exist: ${match[1]} ${match[2]}`))
          else if (route.method !== match[1]) findings.push(finding(entry.file, `documented method ${match[1]} should be ${route.method} for ${match[2]}`))
        }
      }
      return findings
    },
  },
  {
    id: 'doc.error-codes',
    summary: 'every snake_case error code named in prose exists in the code',
    check(ctx) {
      const findings = []
      const corpus = allSource(ctx)
      for (const entry of ctx.docs) {
        for (const token of backticks(entry.text)) {
          if (!ERROR_CODE.test(token) || token.length < 6 || EXTERNAL_TOKENS.has(token)) continue
          if (!new RegExp(`\\b${token}\\b`).test(corpus)) {
            findings.push(finding(entry.file, `error code named in prose does not exist: ${token}`))
          }
        }
      }
      return findings
    },
  },
  {
    id: 'doc.constants',
    summary: 'version, timeout, cooldown, lock and environment facts quoted in prose match the code',
    check(ctx) {
      const findings = []
      const corpus = allSource(ctx)
      const codeValue = (regex) => {
        const match = regex.exec(corpus)
        return match === null ? undefined : match[1]
      }
      const yamlVersion = ctx.manifest?.dependencies?.yaml
      const engines = String(ctx.manifest?.engines?.dsh ?? '')
      const cooldownMs = Number(codeValue(/API_COOLDOWN_MS = ([\d_]+)/)?.replaceAll('_', ''))
      const checkMs = Number(codeValue(/CHECK_TIMEOUT_MS = ([\d_]+)/)?.replaceAll('_', ''))
      const updateMs = Number(codeValue(/UPDATE_TIMEOUT_MS = ([\d_]+)/)?.replaceAll('_', ''))
      const versionMs = Number(codeValue(/VERSION_TIMEOUT_MS = ([\d_]+)/)?.replaceAll('_', ''))

      for (const entry of ctx.docs) {
        for (const match of entry.text.matchAll(/yaml@(\d+\.\d+\.\d+)/g)) {
          if (match[1] !== yamlVersion) findings.push(finding(entry.file, `prose says yaml@${match[1]}, manifest pins ${yamlVersion}`))
        }
        for (const match of entry.text.matchAll(/\b(\d+\.\d+\.\d+-rc\.\d+)\b/g)) {
          if (!engines.includes(match[1])) findings.push(finding(entry.file, `prose quotes DSH ${match[1]}, engines says ${engines}`))
        }
        for (const match of entry.text.matchAll(/冷却\s*(\d+)\s*分钟/g)) {
          if (Number(match[1]) * 60_000 !== cooldownMs) {
            findings.push(finding(entry.file, `prose says the API cooldown is ${match[1]} min, code uses ${cooldownMs} ms`))
          }
        }
        for (const match of entry.text.matchAll(/check\s+(\d+)s、update\s+(\d+)s、version\s+(\d+)s/g)) {
          const claimed = [Number(match[1]) * 1000, Number(match[2]) * 1000, Number(match[3]) * 1000]
          const actual = [checkMs, updateMs, versionMs]
          if (claimed.some((value, index) => value !== actual[index])) {
            findings.push(finding(entry.file, `prose timeouts ${claimed.join('/')} ms, code uses ${actual.join('/')} ms`))
          }
        }
        for (const token of ['skill-manager-backups', '.skill-lock.json', 'skills-lock.json']) {
          if (entry.text.includes(token) && !corpus.includes(token)) {
            findings.push(finding(entry.file, `prose names ${token}, code does not use it`))
          }
        }
        for (const name of ['DSH_INSTALL_DIR', 'DSH_HOME', 'DSH_AGENTS_HOME', 'DSH_BUNDLED_SKILL_DIR',
          'XDG_STATE_HOME', 'GITHUB_TOKEN', 'GH_TOKEN', 'GH_HOST']) {
          if (entry.text.includes(name) && !corpus.includes(name)) {
            findings.push(finding(entry.file, `prose names env var ${name}, code does not read it`))
          }
        }
      }
      return findings
    },
  },
  {
    id: 'doc.inventory-example',
    summary: 'the documented inventory JSON validates against lib/contracts.js and uses known keys',
    check(ctx) {
      const entry = doc(ctx, 'docs/inventory-response.md')
      if (!entry) return [finding('docs/inventory-response.md', 'document is missing')]
      const fences = [...entry.text.matchAll(/```json\r?\n([\s\S]*?)```/g)]
      if (fences.length !== 1) return [finding(entry.file, `expected exactly one json fence, found ${fences.length}`)]
      let example
      try {
        example = JSON.parse(fences[0][1])
      } catch (error) {
        return [finding(entry.file, `inventory example is not valid JSON: ${error.message}`)]
      }
      const findings = []
      walkKeys(example, (key) => {
        if (!INVENTORY_EXAMPLE_KEYS.includes(key)) findings.push(finding(entry.file, `inventory example uses an undocumented field: ${key}`))
      })
      for (const problem of validateInventory(example)) findings.push(finding(entry.file, problem))
      return findings
    },
  },
  {
    id: 'doc.test-count',
    summary: 'a hard-coded test count in prose equals the number of scripts/test-*.mjs',
    check(ctx) {
      const findings = []
      for (const entry of ctx.docs) {
        for (const match of entry.text.matchAll(/(\d+)\s*个\s*`scripts\/test-\*\.mjs`/g)) {
          if (Number(match[1]) !== ctx.testFiles.length) {
            findings.push(finding(entry.file, `prose says ${match[1]} test files, repo has ${ctx.testFiles.length}`))
          }
        }
        for (const match of entry.text.matchAll(/(\d+)\s*个测试/g)) {
          if (Number(match[1]) !== ctx.testFiles.length) {
            findings.push(finding(entry.file, `prose says ${match[1]} tests, repo has ${ctx.testFiles.length} test files`))
          }
        }
      }
      return findings
    },
  },
  {
    id: 'doc.budget',
    summary: 'AGENTS.md stays within the context budget for an always-loaded file',
    check(ctx) {
      const entry = doc(ctx, 'AGENTS.md')
      if (!entry) return [finding('AGENTS.md', 'document is missing')]
      const { tokens } = sizeOf(entry.text)
      const budget = 900
      return tokens <= budget ? [] : [finding('AGENTS.md', `uses ~${tokens} tokens, budget is ${budget}; move detail into a checked test or an on-demand doc`)]
    },
  },
  {
    id: 'doc.links',
    summary: 'relative markdown links resolve',
    check(ctx) {
      const findings = []
      for (const entry of ctx.docs) {
        for (const match of entry.text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
          const target = match[1].trim()
          if (/^(?:https?:|mailto:|#)/.test(target)) continue
          const path = join(ctx.root, dirname(entry.file), target.split('#')[0])
          if (!existsSync(path)) findings.push(finding(entry.file, `markdown link does not resolve: ${target}`))
        }
      }
      return findings
    },
  },
  {
    id: 'code.no-registry',
    summary: 'the host scans the disk and never reads the skill registry snapshot',
    check(ctx) {
      const findings = []
      for (const [file, text] of ctx.sources) {
        if (!file.endsWith('.js')) continue
        if (/skills\.snapshot\s*\(/.test(text)) findings.push(finding(file, 'reads ctx.skills.snapshot(); the page must scan the disk'))
        if (/scope\.get\(['"]skills['"]\)/.test(text)) findings.push(finding(file, 'reads the skills service; the page must scan the disk'))
      }
      return findings
    },
  },
  {
    id: 'code.client-policy',
    summary: 'the page renders host classification and owns no display policy or route list of its own',
    check(ctx) {
      const findings = []
      const client = source(ctx, 'client.js')
      for (const token of ['DISPLAY_RANKS', 'PROVIDER_RANKS', 'providerRankOf', 'scanRootOf', 'isArchivePath']) {
        if (client.includes(token)) findings.push(finding('client.js', `page re-derives display policy via ${token}`))
      }
      if (/\.asar\b/.test(client)) findings.push(finding('client.js', 'page matches .asar paths instead of reading readOnly'))
      for (const field of DISPLAY_FIELDS) {
        if (!new RegExp(`\\b${field}\\b`).test(client)) findings.push(finding('client.js', `page never reads host field ${field}`))
      }
      for (const route of Object.values(ROUTES)) {
        if (!client.includes(route.path)) findings.push(finding('client.js', `route literal missing: ${route.path}`))
      }

      const dictionaries = {
        ZH: dictionaryKeys(client, 'ZH'),
        EN: dictionaryKeys(client, 'EN'),
      }
      if (dictionaries.ZH.size < 10 || dictionaries.EN.size < 10) {
        findings.push(finding('client.js', 'could not parse the ZH/EN dictionaries'))
      }
      for (const key of dictionaries.ZH) {
        if (!dictionaries.EN.has(key)) findings.push(finding('client.js', `translation key only in ZH: ${key}`))
      }
      for (const key of dictionaries.EN) {
        if (!dictionaries.ZH.has(key)) findings.push(finding('client.js', `translation key only in EN: ${key}`))
      }
      for (const match of client.matchAll(/\bt\('([A-Za-z0-9_.]+)'\)/g)) {
        if (!dictionaries.ZH.has(match[1])) findings.push(finding('client.js', `literal translation key is missing: ${match[1]}`))
      }
      return findings
    },
  },
  {
    id: 'code.host-guards',
    summary: 'write, reveal, rescan and invalidation guards stay in place',
    check(ctx) {
      const findings = []
      const index = source(ctx, 'index.js')
      const invocation = slice(index, 'async function handleInvocation', 'async function handleReveal')
      const reveal = slice(index, 'async function handleReveal', 'async function handleUpdatesCheck')
      const openFolder = slice(index, 'async function openFolder', 'async function handleReveal')
      const explorer = slice(index, 'function explorerTarget', 'async function openFolder')
      const updatesApply = slice(index, 'async function handleUpdatesApply', '/* ---')

      if (!/index\.findSkill\(/.test(invocation)) findings.push(finding('index.js', 'invocation must resolve the skill through the inventory index'))
      if (/discover\s*\(/.test(invocation)) findings.push(finding('index.js', 'invocation must not rescan the disk'))
      if (!/isArchivePath\(skill\.path\)/.test(invocation)) findings.push(finding('index.js', 'invocation must reject archive paths before writing'))
      if (!/index\.findFolder\(/.test(reveal)) findings.push(finding('index.js', 'reveal must resolve the folder through the inventory index'))
      if (/discover\s*\(/.test(reveal)) findings.push(finding('index.js', 'reveal must not rescan the disk'))
      if (!/failure\(422, 'unsupported_root'/.test(reveal)) findings.push(finding('index.js', 'reveal must answer 422 for archive paths'))
      if (reveal.indexOf('unsupported_root') > reveal.indexOf('openFolder(')) {
        findings.push(finding('index.js', 'reveal must reject an archive path before opening it'))
      }
      if (!/pathToFileURL\(windowsPath, \{ windows: true \}\)/.test(explorer)) findings.push(finding('index.js', 'reveal must encode a Windows path with pathToFileURL'))
      if (!explorer.includes('%2C') || !explorer.includes('%3D')) findings.push(finding('index.js', 'reveal must encode Explorer separators (comma and equals)'))
      if (!/windowsHide: false/.test(openFolder)) findings.push(finding('index.js', 'reveal must keep the Explorer window visible'))
      if (/windowsHide: true/.test(openFolder)) findings.push(finding('index.js', 'reveal must not hide the folder window'))
      if (!/actor\?\.name === 'edit'/.test(index)) findings.push(finding('index.js', 'fs/observed listener must skip this writer\'s own edit event'))
      if (!/index\.invalidate\(\)/.test(updatesApply)) findings.push(finding('index.js', 'updates apply must invalidate the snapshot after the CLI rewrites files'))
      const routeUses = (index.match(/ROUTES\./g) ?? []).length
      if (routeUses < Object.keys(ROUTES).length) findings.push(finding('index.js', 'routes must come from lib/contracts.js'))
      return findings
    },
  },
  {
    id: 'code.cli-guards',
    summary: 'the skills CLI never gets a pipe, a shell-unsafe argument, or a leftover log',
    check(ctx) {
      const findings = []
      const updates = source(ctx, 'lib/skill-updates.js')
      if (!/stdio: \['ignore', logFd, logFd\]/.test(updates)) findings.push(finding('lib/skill-updates.js', 'CLI output must go to a log file descriptor, not a pipe'))
      if (/'pipe'|"pipe"/.test(updates)) findings.push(finding('lib/skill-updates.js', 'CLI must not use a pipe (the sandbox denies pipe handles)'))
      if (!/shell: true/.test(updates)) findings.push(finding('lib/skill-updates.js', 'npx is a .cmd shim on Windows and needs shell: true'))
      if ((updates.match(/SAFE_TOKEN\.test\(/g) ?? []).length < 2) findings.push(finding('lib/skill-updates.js', 'every CLI argument path must pass SAFE_TOKEN'))
      if (!/rmSync\(logFile/.test(updates)) findings.push(finding('lib/skill-updates.js', 'the temp CLI log must be removed'))
      return findings
    },
  },
  {
    id: 'code.upstream-policy',
    summary: 'git answers first; the metered API is only a token-gated fallback',
    check(ctx) {
      const findings = []
      const upstream = source(ctx, 'lib/upstream.js')
      if (!/reason !== 'git_unavailable' && !token/.test(upstream)) findings.push(finding('lib/upstream.js', 'the no-token fallback guard is missing'))
      if (!/API_COOLDOWN_MS = 300_000/.test(upstream)) findings.push(finding('lib/upstream.js', 'the API cooldown constant changed'))
      const gitAt = upstream.indexOf('gitAnswer()')
      const apiAt = upstream.indexOf('apiAnswer()')
      if (gitAt === -1 || apiAt === -1 || gitAt > apiAt) findings.push(finding('lib/upstream.js', 'git must be asked before the API'))
      if (!source(ctx, 'lib/skill-updates.js').includes('unverified')) findings.push(finding('lib/skill-updates.js', 'unverifiable entries must stay on the list as unverified'))
      return findings
    },
  },
  {
    id: 'code.pack-guards',
    summary: 'the packer derives its checks from the manifest and refuses a half-working archive',
    check(ctx) {
      const findings = []
      const pack = source(ctx, 'scripts/pack.mjs')
      const required = [
        [/\\.git\(/, 'does not reject .git entries'],
        [/node_modules/, 'does not reject node_modules entries'],
        [/\\.tgz\$/, 'does not reject nested tarballs'],
        [/AGENTS\\.md/, 'does not reject the internal handoff document'],
        [/files pattern matches nothing/, 'does not verify the files whitelist'],
        [/neither a builtin nor a declared dependency/, 'does not verify bare imports'],
        [/packedManifest\.version !== manifest\.version/, 'does not verify the packed version'],
        [/manifest\.scripts\?\.test/, 'does not derive its checks from the test script'],
      ]
      for (const [pattern, message] of required) {
        if (!pattern.test(pack)) findings.push(finding('scripts/pack.mjs', message))
      }
      return findings
    },
  },
  {
    id: 'glossary.sources',
    summary: 'the provider-source vocabulary in GLOSSARY.md equals the classification table',
    check(ctx) {
      const entry = doc(ctx, 'GLOSSARY.md')
      if (!entry) return [finding('GLOSSARY.md', 'document is missing')]
      const line = entry.text.split(/\r?\n/).find((candidate) => candidate.includes('provider 给扫描根的标签'))
      if (!line) return [finding('GLOSSARY.md', 'the provider-source vocabulary line is missing')]
      const named = new Set(backticks(line))
      const expected = new Set(PROVIDER_SOURCES)
      const findings = []
      for (const name of expected) {
        if (!named.has(name)) findings.push(finding('GLOSSARY.md', `source label missing from glossary: ${name}`))
      }
      for (const name of named) {
        if (!expected.has(name)) findings.push(finding('GLOSSARY.md', `glossary names an unknown source label: ${name}`))
      }
      return findings
    },
  },
  {
    id: 'skill.frontmatter',
    summary: 'every shipped SKILL.md parses under the same rules the provider uses',
    check(ctx) {
      const findings = []
      for (const file of ctx.skillFiles) {
        const entry = ctx.docs.find((candidate) => candidate.file === file)
        if (!entry) {
          findings.push(finding(file, 'SKILL.md was not loaded into the corpus'))
          continue
        }
        const parsed = parseSkill(entry.text)
        if (!parsed.ok) {
          findings.push(finding(file, `SKILL.md does not parse: ${parsed.code}`))
          continue
        }
        const folder = file.split('/').at(-2)
        if (parsed.skill.name !== folder) findings.push(finding(file, `frontmatter name ${parsed.skill.name} differs from folder ${folder}`))
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(parsed.skill.name)) findings.push(finding(file, 'skill name is not kebab-case'))
      }
      return findings
    },
  },
]

/** Keys of one `const ZH = { ... }` / `const EN = { ... }` block in client.js. */
function dictionaryKeys(client, name) {
  const start = client.indexOf(`const ${name} = {`)
  if (start === -1) return new Set()
  const end = client.indexOf('\n    }', start)
  const block = client.slice(start, end === -1 ? undefined : end)
  return new Set([...block.matchAll(/^\s{6}'?([A-Za-z0-9_.]+)'?:/gm)].map((match) => match[1]))
}

/**
 * Run every invariant against one corpus.
 * @returns findings grouped by invariant, each `{ file, message }`.
 */
export function runAudit(ctx) {
  const results = []
  for (const invariant of INVARIANTS) {
    let findings
    try {
      findings = invariant.check(ctx)
    } catch (error) {
      findings = [finding('(audit)', `check crashed: ${error?.message ?? error}`)]
    }
    findings = [...new Map(findings.map((item) => [`${item.file}|${item.message}`, item])).values()]
    if (findings.length > 0) results.push({ id: invariant.id, summary: invariant.summary, findings })
  }
  return results
}

function main() {
  const ctx = loadCorpus()
  const results = runAudit(ctx)

  if (process.argv.includes('--stats')) {
    for (const entry of [...ctx.docs].sort((left, right) => sizeOf(right.text).tokens - sizeOf(left.text).tokens)) {
      const { chars, words, tokens } = sizeOf(entry.text)
      console.log(`stats: ${entry.file.padEnd(40)} ${String(entry.text.split(/\r?\n/).length).padStart(4)} lines ${String(words).padStart(5)} words ~${String(tokens).padStart(5)} tokens ${String(chars).padStart(6)} chars`)
    }
    console.log(`stats: ${ctx.testFiles.length} test files, ${ctx.skillFiles.length} skill docs`)
  }

  if (results.length === 0) {
    console.log(`audit: ${INVARIANTS.length} invariants hold across ${ctx.docs.length} documents`)
    return
  }
  for (const result of results) {
    console.error(`audit: [${result.id}] ${result.summary}`)
    for (const item of result.findings) console.error(`  ${item.file}: ${item.message}`)
  }
  process.exitCode = 1
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main()