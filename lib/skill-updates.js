/**
 * Update checks and updates for skills the `skills` CLI installed.
 *
 * Only skills recorded in a lock file can be checked or updated: the global
 * lock (`~/.agents/.skill-lock.json`) and one `skills-lock.json` per project.
 * A skill copied by hand has no source to compare against, so it is invisible
 * here by design.
 *
 * The sources answer first: comparing the skill folder upstream is a `git`
 * question the plugin asks itself (`lib/upstream-git.js`), one lookup per
 * repository, and it is the same comparison the CLI would make. When every
 * skill in a scope can be answered that way, the CLI is not started at all,
 * which is what keeps a check at seconds instead of tens of seconds.
 *
 * The CLI is the fallback, and the only opinion for a skill whose source
 * cannot be looked up: `skills check` prints one `↑ <name> has an update` line
 * per skill and that output is human text, so it is parsed here; `--json` is
 * not offered for `check`. Its verdict is only trusted for lock entries that
 * store a tree SHA — see `cliVerdictIsComparable()`.
 *
 * Updating reinstalls the whole skill folder from the source, which drops any
 * local edit to `SKILL.md`. The two invocation keys this page writes are
 * therefore captured before the update, the folder is copied to a backup
 * directory, and the keys are rewritten afterwards when the new file no longer
 * matches what the page had set.
 *
 * The CLI runs without pipes: the DSH Windows sandbox denies pipe handles, so
 * a piped spawn fails with EPERM. Output is redirected to a temp file instead.
 */

import { spawn } from 'node:child_process'
import { closeSync, cpSync, mkdirSync, openSync, readFileSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { parseSkill } from './frontmatter.js'

const CHECK_TIMEOUT_MS = 120_000
const UPDATE_TIMEOUT_MS = 300_000
const VERSION_TIMEOUT_MS = 60_000
// How many skills of one source are compared at the same time when the sources
// answer the check themselves. They share the source's working copy, so this
// only bounds the git processes, not the network round trips.
const SOURCE_CONCURRENCY = 4

const ANSI_PATTERN = /\u001b\[[0-9;]*[A-Za-z]/g
const UPDATE_LINE = /^\s*\u2191\s+(\S+)\s+has an update\s*$/
const NEW_SKILLS_LINE = /^\s*(\d+)\s+new skills? available from ([^:]+):\s*(.*)$/
const SOURCE_LINE = /^\s*Checking skills from source:\s*(\S+)\s*$/
// Every CLI argument is validated against this before it reaches a shell.
const SAFE_TOKEN = /^[A-Za-z0-9._@/-]+$/
// A git object id: a commit SHA or a tree SHA.
const GIT_SHA = /^[0-9a-f]{40}$/i

function failure(code, message) {
  return { ok: false, code, message }
}

function stripAnsi(text) {
  return typeof text === 'string' ? text.replace(ANSI_PATTERN, '') : ''
}

function isFile(path) {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** Run tasks with a fixed concurrency; the results keep the input order. */
async function mapLimited(items, limit, task) {
  const results = new Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await task(items[index], index)
    }
  })
  await Promise.all(workers)
  return results
}

/**
 * Parse `skills check` output.
 *
 * `npm notice` lines and the spinner text are ignored; only the update lines
 * and the per-source "new skills available" hints are read. The hints are
 * informational: this page never installs skills that are not installed yet.
 *
 * @param text - raw stdout+stderr of `skills check`.
 * @returns the updatable skill names and the per-source new-skill hints.
 */
export function parseCheckOutput(text) {
  const updates = []
  const newSkills = []
  const seen = new Set()
  let source
  for (const rawLine of stripAnsi(text).split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, '')
    if (line.length === 0) continue
    if (line.includes('npm notice')) continue
    const sourceMatch = SOURCE_LINE.exec(line)
    if (sourceMatch) {
      source = sourceMatch[1]
      continue
    }
    const updateMatch = UPDATE_LINE.exec(line)
    if (updateMatch) {
      const name = updateMatch[1]
      if (!seen.has(name)) {
        seen.add(name)
        updates.push(name)
      }
      continue
    }
    const newMatch = NEW_SKILLS_LINE.exec(line)
    if (newMatch) {
      newSkills.push({
        source: newMatch[2].trim() || source || '',
        total: Number(newMatch[1]),
        names: newMatch[3].split(',').map((entry) => entry.trim()).filter((entry) => entry.length > 0),
      })
    }
  }
  return { updates, newSkills }
}

/**
 * Whether the CLI's own verdict can be trusted for one lock entry.
 *
 * The CLI judges "has an update" by comparing the upstream folder tree SHA
 * (40 hex) with the stored `skillFolderHash`. Only an entry that stores a
 * tree SHA can be judged that way. An entry that stores a content hash
 * (64 hex) compares two different kinds of fingerprint, so the CLI reports
 * it as outdated no matter what upstream did; such an entry has to be
 * checked against upstream separately.
 */
function cliVerdictIsComparable(entry) {
  return typeof entry?.skillFolderHash === 'string' && GIT_SHA.test(entry.skillFolderHash)
}

/**
 * Whether an entry carries enough information to look its source up.
 *
 * The upstream lookup needs the repository, the commit it was installed at
 * and the path of the skill folder inside that repository.
 */
function canProbeUpstream(entry) {
  return entry?.sourceType === 'github'
    && typeof entry.source === 'string' && entry.source.length > 0
    && typeof entry.commit === 'string' && GIT_SHA.test(entry.commit)
    && typeof entry.skillPath === 'string' && entry.skillPath.length > 0
}

/** Where the CLI keeps the user-level lock file. */
export function globalLockPath({ env = process.env, home = homedir() } = {}) {
  const state = typeof env.XDG_STATE_HOME === 'string' && env.XDG_STATE_HOME.length > 0
    ? env.XDG_STATE_HOME
    : undefined
  if (state) return join(state, 'skills', '.skill-lock.json')
  return join(home, '.agents', '.skill-lock.json')
}

/** Read one lock file; a missing or unreadable file is not an error. */
export function readLock(path) {
  if (typeof path !== 'string' || path.length === 0 || !isFile(path)) {
    return { found: false, skills: {} }
  }
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'))
    const skills = value && typeof value.skills === 'object' && value.skills !== null && !Array.isArray(value.skills)
      ? value.skills
      : {}
    return { found: true, skills }
  } catch (error) {
    return { found: false, skills: {}, error: String(error?.message ?? error) }
  }
}

/**
 * The scopes an update can touch: the user-level lock plus one scope per
 * registered project that has its own `skills-lock.json`.
 *
 * Each scope also carries the lock's raw `entries`: the provenance of every
 * skill the CLI installed, keyed by skill name. The page shows that source on
 * the skill card, so the entries travel with the scope that owns them.
 *
 * @param options.projects - repository roots from the inventory snapshot.
 * @param options.agentsHome - the `.agents` home the profile scans.
 */
export function collectScopes({ projects = [], agentsHome, env = process.env, home = homedir() } = {}) {
  const resolvedAgentsHome = typeof agentsHome === 'string' && agentsHome.length > 0
    ? agentsHome
    : join(home, '.agents')
  const scopes = []
  const globalLock = readLock(globalLockPath({ env, home }))
  if (globalLock.found) {
    scopes.push({
      id: 'global',
      kind: 'global',
      label: 'global',
      cwd: undefined,
      lockPath: globalLockPath({ env, home }),
      skillsDir: join(resolvedAgentsHome, 'skills'),
      tracked: Object.keys(globalLock.skills).sort(),
      // The raw lock entries: where each tracked skill came from.
      entries: globalLock.skills,
    })
  }
  const seen = new Set()
  for (const project of projects) {
    if (typeof project !== 'string' || project.length === 0) continue
    const key = project.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const lockPath = join(project, 'skills-lock.json')
    const lock = readLock(lockPath)
    if (!lock.found) continue
    scopes.push({
      id: `project:${project}`,
      kind: 'project',
      label: project,
      cwd: project,
      lockPath,
      skillsDir: join(project, '.agents', 'skills'),
      tracked: Object.keys(lock.skills).sort(),
      entries: lock.skills,
    })
  }
  return scopes
}

/**
 * Path identity for lock-directory lookups.
 *
 * The lock files are matched against the scan roots by directory, so the
 * comparison has to use the same rules as the host's path identity: case
 * insensitive on Windows, case sensitive elsewhere.
 */
function pathKey(value) {
  const resolved = resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/**
 * Where the `skills` CLI installed each scanned skill from.
 *
 * Only skills the CLI registered have a source: the lock file that owns the
 * skill's directory lists its name, and the entry names the repository, the
 * plugin and the commit it was installed at. A skill copied by hand has no
 * entry and therefore no source.
 *
 * @param options.roots - the scan roots the inventory just produced.
 * @param options.agentsHomes - the `.agents` homes the profile scans.
 * @param options.projects - repository roots that own a project lock file.
 * @param options.env - the environment the global lock path is derived from.
 * @param options.home - the home directory the global lock path falls back to.
 * @returns a map from normalized scan-root path to that root's lock entries.
 */
export function collectRegistry({ roots = [], agentsHomes = [], projects = [], env = process.env, home = homedir() } = {}) {
  const registry = new Map()
  const globalLock = readLock(globalLockPath({ env, home }))
  const add = (dir, scope, lock) => {
    if (typeof dir !== 'string' || dir.length === 0) return
    registry.set(pathKey(dir), {
      scope,
      label: scope === 'global' ? 'global' : dir,
      entries: lock.found ? lock.skills : {},
    })
  }
  for (const agentsHome of agentsHomes) {
    if (typeof agentsHome !== 'string' || agentsHome.length === 0) continue
    add(join(agentsHome, 'skills'), 'global', globalLock)
  }
  for (const project of projects) {
    if (typeof project !== 'string' || project.length === 0) continue
    add(join(project, '.agents', 'skills'), 'project', readLock(join(project, 'skills-lock.json')))
  }
  // A scan root the profile knows about but that is not a lock owner still
  // needs an entry, so the lookup below never guesses across directories.
  for (const root of roots) {
    if (typeof root?.path !== 'string' || root.path.length === 0) continue
    const key = pathKey(root.path)
    if (!registry.has(key)) registry.set(key, { scope: 'none', label: root.path, entries: {} })
  }
  return registry
}

/**
 * The lock entry that registered one skill, if the CLI installed it.
 *
 * The lock keys skills by name, but the directory on disk may use another
 * name, so the skill's own name is tried first and its directory second.
 *
 * @param registry - the map returned by `collectRegistry()`.
 * @param skill - one inventory skill.
 * @param scope - the scope the skill's directory belongs to.
 */
export function registryEntryOf(registry, skill) {
  if (!registry || typeof registry.get !== 'function') return undefined
  if (!skill || typeof skill.rootPath !== 'string' || skill.rootPath.length === 0) return undefined
  const owner = registry.get(pathKey(skill.rootPath))
  if (!owner || typeof owner.entries !== 'object') return undefined
  const folder = basename(dirname(skill.path ?? ''))
  for (const key of [skill.name, folder]) {
    if (typeof key !== 'string' || key.length === 0) continue
    const entry = owner.entries[key]
    if (entry && typeof entry === 'object') {
      return { entry, scope: owner.scope, label: owner.label }
    }
  }
  return undefined
}

/**
 * Run the CLI with its output written to a temp file.
 *
 * No pipes are used: the DSH Windows sandbox denies pipe handles, so a piped
 * spawn fails with EPERM. The child inherits a file descriptor instead.
 *
 * `npx` is a `.cmd` shim on Windows, so the child needs `shell: true`; that
 * concatenates arguments without escaping them, which is why every argument
 * must pass `SAFE_TOKEN` before it gets here.
 */
export function createCliRunner({
  spawnFn = spawn,
  tempDir = tmpdir(),
  env = process.env,
} = {}) {
  return async function runCli(args, { cwd, timeoutMs } = {}) {
    for (const arg of args) {
      if (typeof arg !== 'string' || !SAFE_TOKEN.test(arg)) {
        return { ok: false, code: 'invalid_argument', output: `refused argument: ${String(arg)}` }
      }
    }
    const logFile = join(tempDir, `dsh-skill-manager-cli-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.log`)
    const childEnv = { ...env, NO_COLOR: '1', DISABLE_TELEMETRY: '1', DO_NOT_TRACK: '1' }
    let logFd
    try {
      logFd = openSync(logFile, 'w')
    } catch (error) {
      return { ok: false, code: 'cli_unavailable', output: '', message: String(error?.message ?? error) }
    }

    const outcome = await new Promise((done) => {
      let settled = false
      const finish = (value) => {
        if (settled) return
        settled = true
        done(value)
      }
      let child
      try {
        child = spawnFn('npx', args, {
          cwd,
          env: childEnv,
          shell: true,
          stdio: ['ignore', logFd, logFd],
          windowsHide: true,
        })
      } catch (error) {
        finish({ code: null, spawnError: String(error?.message ?? error) })
        return
      }
      const timer = setTimeout(() => {
        try { child.kill() } catch { /* the shell may already be gone */ }
        finish({ code: null, spawnError: 'timeout', timedOut: true })
      }, timeoutMs ?? CHECK_TIMEOUT_MS)
      child.once('error', (error) => {
        clearTimeout(timer)
        finish({ code: null, spawnError: String(error?.message ?? error) })
      })
      child.once('close', (code) => {
        clearTimeout(timer)
        finish({ code: typeof code === 'number' ? code : null })
      })
    })

    try {
      closeSync(logFd)
    } catch {
      // The descriptor is closed on every path that reaches here.
    }

    let output
    try {
      output = readFileSync(logFile, 'utf8')
    } catch {
      output = ''
    }
    try {
      rmSync(logFile, { force: true })
    } catch {
      // A leftover temp log is harmless.
    }

    if (outcome.spawnError !== undefined) {
      return {
        ok: false,
        code: outcome.timedOut ? 'cli_timeout' : 'cli_unavailable',
        output,
        message: outcome.spawnError,
      }
    }
    // `check` exits non-zero when updates exist, so the exit code alone is not
    // a failure signal; the caller decides from the parsed output.
    return { ok: true, code: outcome.code, output }
  }
}

/**
 * Build the update service.
 *
 * @param options.runCli - `runCli(args, { cwd, timeoutMs })`.
 * @param options.editor - `createSkillFile(...)`, used to restore the two
 *   invocation keys after a folder was reinstalled.
 * @param options.backupRoot - directory that receives the pre-update copies.
 */
export function createSkillUpdates({ runCli, editor, backupRoot, probeUpstream, now = () => new Date() } = {}) {
  if (typeof runCli !== 'function') throw new TypeError('skill-manager: createSkillUpdates requires runCli(args, options)')
  if (typeof editor !== 'object' || editor === null) {
    throw new TypeError('skill-manager: createSkillUpdates requires editor')
  }

  let cliVersion
  /** The version probe runs once even when several scopes ask at the same time. */
  let cliPending

  /**
   * Drop the skills whose upstream did not actually change.
   *
   * The CLI reports an update for every entry whose stored fingerprint is a
   * content hash, because it compares that hash against a tree SHA. Such a
   * verdict is a constant, so it is checked against upstream here: only a
   * skill whose source really moved is reported. A lookup that cannot
   * decide keeps the skill on the list and marks it as unverified, so a
   * real update is never hidden.
   *
   * @param flagged - the names the CLI reported, already filtered to the
   *   names the lock tracks.
   * @param entries - the raw lock entries of the scope.
   * @returns the names to report and the names that could not be decided.
   */
  async function verifyUpstream(flagged, entries) {
    const updates = []
    const unverified = []
    for (const name of flagged) {
      const entry = entries?.[name]
      if (typeof probeUpstream !== 'function' || cliVerdictIsComparable(entry) || !canProbeUpstream(entry)) {
        updates.push(name)
        continue
      }
      let status = 'unknown'
      try {
        const result = await probeUpstream({ name, entry })
        status = result?.status === 'changed' || result?.status === 'unchanged' ? result.status : 'unknown'
      } catch {
        status = 'unknown'
      }
      if (status === 'unchanged') continue
      if (status === 'unknown') unverified.push(name)
      updates.push(name)
    }
    return { updates, unverified }
  }

  /**
   * Ask every source directly, without starting the CLI.
   *
   * The CLI decides "has an update" by comparing the upstream folder tree with
   * the fingerprint it stored, and for most skills that fingerprint is a
   * content hash: the comparison is then a constant "yes" and the answer has to
   * be checked upstream anyway. Asking the source up front answers the same
   * question for every skill in one pass — one `ls-remote` per repository and
   * one shallow fetch only for a source that moved — so a check does not pay
   * for the CLI's own per-source clones (tens of seconds on a real profile).
   *
   * The sources are asked in parallel across repositories and with bounded
   * concurrency inside one repository, because a scope usually tracks several
   * skills from the same source.
   *
   * @returns the names whose skill folder moved, or `null` when the CLI still
   *   has to answer (a skill whose source cannot be looked up, or a lookup
   *   that could not decide).
   */
  async function directVerdicts(scope) {
    if (typeof probeUpstream !== 'function') return null
    const tracked = Array.isArray(scope.tracked) ? scope.tracked : []
    const entries = scope.entries ?? {}
    if (tracked.some((name) => !canProbeUpstream(entries[name]))) return null

    const groups = new Map()
    for (const name of tracked) {
      const entry = entries[name]
      const key = `${entry.source}\n${entry.sourceUrl ?? ''}`
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(name)
    }

    const status = new Map()
    await Promise.all([...groups.values()].map((names) => mapLimited(names, SOURCE_CONCURRENCY, async (name) => {
      let verdict = 'unknown'
      try {
        const result = await probeUpstream({ name, entry: entries[name] })
        if (result?.status === 'changed' || result?.status === 'unchanged') verdict = result.status
      } catch {
        verdict = 'unknown'
      }
      status.set(name, verdict)
    })))

    // A source that could not be read leaves the question open: the CLI is the
    // only other opinion, and it must not be silently skipped.
    for (const name of tracked) {
      if (status.get(name) === 'unknown') return null
    }
    return tracked.filter((name) => status.get(name) === 'changed')
  }

  async function probeCli() {
    if (cliVersion !== undefined) return cliVersion
    if (cliPending === undefined) {
      cliPending = (async () => {
        const result = await runCli(['-y', 'skills@latest', '--version'], { timeoutMs: VERSION_TIMEOUT_MS })
        cliVersion = result.ok && typeof result.code === 'number' && result.code === 0
          ? { available: true, version: stripAnsi(result.output).trim().split(/\r?\n/).pop() }
          : { available: false, version: undefined }
        return cliVersion
      })()
    }
    return await cliPending
  }

  /** One scope, answered by the sources when they can answer it. */
  async function checkScope(scope) {
    const updates = await directVerdicts(scope)
    if (updates !== null) {
      return {
        result: {
          id: scope.id,
          kind: scope.kind,
          label: scope.label,
          lockPath: scope.lockPath,
          tracked: scope.tracked.length,
          updates,
          unverified: [],
          newSkills: [],
        },
      }
    }

    const cli = await probeCli()
    if (!cli.available) return { cli }

    const args = ['-y', 'skills@latest', 'check', scope.kind === 'global' ? '-g' : '-p']
    const run = await runCli(args, { cwd: scope.cwd, timeoutMs: CHECK_TIMEOUT_MS })
    if (!run.ok) {
      return {
        cli,
        result: {
          id: scope.id,
          kind: scope.kind,
          label: scope.label,
          lockPath: scope.lockPath,
          tracked: scope.tracked.length,
          updates: [],
          newSkills: [],
          error: run.code,
        },
      }
    }
    const parsed = parseCheckOutput(run.output)
    // A name the lock does not know cannot be updated safely; drop it.
    const known = new Set(scope.tracked)
    const flagged = parsed.updates.filter((name) => known.has(name))
    const verified = await verifyUpstream(flagged, scope.entries)
    return {
      cli,
      result: {
        id: scope.id,
        kind: scope.kind,
        label: scope.label,
        lockPath: scope.lockPath,
        tracked: scope.tracked.length,
        updates: verified.updates,
        unverified: verified.unverified,
        newSkills: parsed.newSkills,
      },
    }
  }

  return {
    probeCli,

    /** Ask the CLI which tracked skills have an update, per scope. */
    async check(scopes) {
      const settled = await Promise.all(scopes.map((scope) => checkScope(scope)))
      const unavailable = settled.find((entry) => entry.result === undefined)
      if (unavailable !== undefined) {
        return { ok: false, code: 'cli_unavailable', cli: unavailable.cli, scopes: [], total: 0 }
      }
      const results = settled.map((entry) => entry.result)
      const total = results.reduce((sum, result) => sum + result.updates.length, 0)
      const cli = settled.find((entry) => entry.cli !== undefined)?.cli ?? { available: undefined, version: undefined }
      return { ok: true, cli, scopes: results, total }
    },

    /**
     * Update the named skills in every scope that tracks them.
     *
     * Each skill folder is copied to the backup directory first, then the CLI
     * reinstalls it, then the two invocation keys are rewritten when the new
     * file no longer matches the state the page had set.
     */
    async apply(scopes, { names } = {}) {
      if (!Array.isArray(names) || names.length === 0) {
        return failure('invalid_request', 'At least one skill name is required.')
      }
      for (const name of names) {
        if (typeof name !== 'string' || !SAFE_TOKEN.test(name)) {
          return failure('invalid_request', `Refused skill name: ${String(name)}`)
        }
      }
      const cli = await probeCli()
      if (!cli.available) return failure('cli_unavailable', 'The skills CLI could not be started.')

      const stamp = now().toISOString().replace(/[:.]/g, '-')
      const results = []
      for (const scope of scopes) {
        const tracked = new Set(scope.tracked)
        const wanted = names.filter((name) => tracked.has(name))
        if (wanted.length === 0) continue

        const prepared = []
        for (const name of wanted) {
          const dir = join(scope.skillsDir, name)
          const file = join(dir, 'SKILL.md')
          if (!isFile(file)) {
            prepared.push({ name, dir, file, skipped: 'skill_missing' })
            continue
          }
          let state
          try {
            const parsed = parseSkill(readFileSync(file, 'utf8'))
            if (parsed.ok) {
              state = {
                modelInvocable: parsed.skill.modelInvocable,
                userInvocable: parsed.skill.userInvocable,
              }
            }
          } catch {
            state = undefined
          }
          const backup = join(backupRoot, stamp, scope.id.replace(/[^A-Za-z0-9._-]+/g, '_'), name)
          let backupError
          try {
            mkdirSync(dirname(backup), { recursive: true })
            cpSync(dir, backup, { recursive: true })
          } catch (error) {
            backupError = String(error?.message ?? error)
          }
          if (backupError !== undefined) {
            prepared.push({ name, dir, file, skipped: 'backup_failed', message: backupError })
            continue
          }
          prepared.push({ name, dir, file, state, backup })
        }

        const updatable = prepared.filter((entry) => entry.skipped === undefined)
        let run = { ok: true, code: 0, output: '' }
        if (updatable.length > 0) {
          const args = [
            '-y', 'skills@latest', 'update',
            scope.kind === 'global' ? '-g' : '-p',
            '-y',
            ...updatable.map((entry) => entry.name),
          ]
          run = await runCli(args, { cwd: scope.cwd, timeoutMs: UPDATE_TIMEOUT_MS })
        }

        const restored = []
        const restoreFailures = []
        for (const entry of updatable) {
          if (!run.ok) break
          if (entry.state === undefined) continue
          if (!isFile(entry.file)) {
            restoreFailures.push({ name: entry.name, code: 'skill_missing_after_update', message: 'The skill file is gone after the update.' })
            continue
          }
          let after
          try {
            const parsed = parseSkill(readFileSync(entry.file, 'utf8'))
            after = parsed.ok ? parsed.skill : undefined
          } catch {
            after = undefined
          }
          if (after !== undefined
            && after.modelInvocable === entry.state.modelInvocable
            && after.userInvocable === entry.state.userInvocable) {
            continue
          }
          const written = await editor.updateInvocation(entry.file, entry.state, { writableRoot: scope.skillsDir })
          if (written.ok) restored.push(entry.name)
          else restoreFailures.push({ name: entry.name, code: written.code, message: written.message })
        }

        results.push({
          id: scope.id,
          kind: scope.kind,
          label: scope.label,
          requested: wanted,
          updated: run.ok ? updatable.map((entry) => entry.name) : [],
          skipped: prepared.filter((entry) => entry.skipped !== undefined).map((entry) => ({
            name: entry.name,
            reason: entry.skipped,
            ...(entry.message === undefined ? {} : { message: entry.message }),
          })),
          restored,
          restoreFailures,
          backupRoot: join(backupRoot, stamp),
          ...(run.ok ? {} : { error: run.code, message: run.message ?? '' }),
        })
      }

      return { ok: true, results }
    },
  }
}

export const UPDATE_TIMEOUTS = {
  check: CHECK_TIMEOUT_MS,
  update: UPDATE_TIMEOUT_MS,
  version: VERSION_TIMEOUT_MS,
}
