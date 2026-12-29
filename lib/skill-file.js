/**
 * One skill-file edit path: read the current text, merge the requested
 * invocation flags, rewrite only those keys, write through the best available
 * adapter, and verify the result through the same adapter.
 *
 * Two write adapters are real:
 * - the host `fs` service, which publishes a replace-if-version guard and a
 *   sandbox scope;
 * - the Node fallback, used when the service is missing or cannot publish, with
 *   a sibling temp file and an atomic rename guarded by `mtimeNs:size`.
 *
 * A provider version is required when the fs service is the writer. Writing
 * without a guard is the failure this module exists to prevent.
 */

import { readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'
import { parseSkill, rewriteInvocation } from './frontmatter.js'

function failure(code, message) {
  return { ok: false, code, message }
}

function nodeFileVersion(path) {
  const info = statSync(path, { bigint: true })
  return `${info.mtimeNs}:${info.size}`
}

function nodeFileVersionSafe(path) {
  try {
    return nodeFileVersion(path)
  } catch {
    return undefined
  }
}

function staleVersionError(path) {
  return Object.assign(
    new Error(`cannot write "${path}": the file changed since it was read`),
    { code: 'FS_STALE_VERSION' },
  )
}

/**
 * The guard cannot be computed: the service is present but its stat failed or
 * reported nothing. This is the same condition as a stat without `version`, so
 * it must end as `stale_unverifiable` rather than as a generic read failure.
 */
function versionUnavailableError(path) {
  return Object.assign(
    new Error(`cannot verify the version of "${path}"`),
    { code: 'FS_VERSION_UNAVAILABLE' },
  )
}

/**
 * Write one file through a sibling temp file and an atomic rename. `expected`
 * is the stat token captured before the content was read; a difference means
 * another surface edited the file in between, so the rename is refused instead
 * of silently overwriting that edit. The temp file never outlives a failed
 * attempt.
 */
function atomicNodeWrite(path, text, expected) {
  const temp = join(dirname(path), `.${basename(path)}.dsh-skill-manager-${process.pid}-${Date.now()}.tmp`)
  try {
    writeFileSync(temp, text, 'utf8')
    if (typeof expected === 'string' && nodeFileVersionSafe(path) !== expected) {
      throw staleVersionError(path)
    }
    renameSync(temp, path)
  } catch (error) {
    try {
      unlinkSync(temp)
    } catch {
      // Nothing to remove: the rename succeeded, or the temp file was never created.
    }
    throw error
  }
}

async function resolveAdapter(get, path) {
  const fs = get('fs')
  if (fs && typeof fs.resolve === 'function') {
    return { fs, target: await fs.resolve(path) }
  }
  return { fs: undefined, target: undefined }
}

async function readVersions(adapter, path) {
  let provider
  if (adapter.fs && typeof adapter.fs.stat === 'function') {
    let info
    try {
      info = await adapter.fs.stat(adapter.target)
    } catch {
      throw versionUnavailableError(path)
    }
    if (info === undefined) throw versionUnavailableError(path)
    provider = typeof info?.version === 'string' ? info.version : undefined
  }
  return { provider, native: nodeFileVersionSafe(path) }
}

async function readText(adapter, path) {
  if (adapter.fs && typeof adapter.fs.readText === 'function') return await adapter.fs.readText(adapter.target)
  return readFileSync(path, 'utf8')
}

/**
 * The fs service canonicalizes a write target and refuses it outside the
 * policy's workspace root (`FS_SANDBOX_DENIED`). A scan root only *looks* like
 * an ancestor of its skills: `~/.agents/skills/<name>` is often a directory
 * junction to another volume, and the inventory identity — hence the target —
 * is the realpath. Handing such an alias to the fence puts the canonical target
 * outside the workspace and the write is denied. So the root must really
 * contain the target: the caller's root when it does, otherwise the file's own
 * directory, which is the tightest scope a single-file edit needs.
 */
function sandboxPolicy(writableRoot, targetPath) {
  // No root means no opinion: keep the host's deployment policy instead of
  // stamping a wider mode than the deployment allow (a read-only install must
  // stay read-only).
  if (typeof writableRoot !== 'string' || writableRoot.length === 0) return undefined
  return {
    mode: 'workspace-write',
    workspaceRoot: containsTarget(writableRoot, targetPath) ? writableRoot : dirname(targetPath),
  }
}

function canonicalPath(path) {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

/** Compare canonical spellings the way the fence does: case-insensitive on Windows. */
function containsTarget(root, target) {
  if (typeof root !== 'string' || root.length === 0) return false
  const sensitive = process.platform !== 'win32'
  const comparable = (value) => {
    const resolved = canonicalPath(value)
    return sensitive ? resolved : resolved.toLowerCase()
  }
  const folder = comparable(root)
  const file = comparable(target)
  if (file === folder) return true
  return file.startsWith(folder.endsWith(sep) ? folder : folder + sep)
}

async function writeText(adapter, path, text, versions, writableRoot) {
  const fs = adapter.fs
  if (fs && typeof fs.writeText === 'function') {
    if (typeof versions.provider !== 'string') {
      return failure('stale_unverifiable', 'Cannot verify the provider version before writing; refresh and try again.')
    }
    // `targetKey` is the adapter's canonical identity; `path` is the inventory
    // realpath. Both are already canonical, so the fallback never widens the
    // fence beyond the directory that holds this one file.
    const targetPath = adapter.target?.targetKey ?? adapter.target?.displayPath ?? path
    const outcome = await fs.writeText(
      adapter.target,
      text,
      { createMode: 0o644, expected: { kind: 'replaceIfVersion', version: versions.provider } },
      undefined,
      sandboxPolicy(writableRoot, targetPath),
    )
    return {
      ok: true,
      version: typeof outcome?.version === 'string' ? outcome.version : undefined,
    }
  }

  if (typeof versions.native !== 'string') {
    return failure('stale_unverifiable', 'Cannot verify the file version before writing; refresh and try again.')
  }
  atomicNodeWrite(path, text, versions.native)
  return { ok: true, version: nodeFileVersionSafe(path) }
}

async function verifyState(adapter, path, expected) {
  try {
    const text = await readText(adapter, path)
    const state = parseSkill(text)
    return state.ok
      && state.skill.modelInvocable === expected.modelInvocable
      && state.skill.userInvocable === expected.userInvocable
  } catch {
    return false
  }
}

/**
 * The invalidation hint needs a version, but a writer that does not hand one
 * back still performed the write. Re-stat through the same adapter before
 * giving up on the version; the emit itself is unconditional.
 */
async function observedVersion(adapter, writtenVersion) {
  if (typeof writtenVersion === 'string') return writtenVersion
  if (!adapter.fs || typeof adapter.fs.stat !== 'function') return undefined
  try {
    const info = await adapter.fs.stat(adapter.target)
    return typeof info?.version === 'string' ? info.version : undefined
  } catch {
    return undefined
  }
}

/**
 * Build the edit operation against one host port. Both `get` and `emit` are
 * required: a missing `get` would silently downgrade every write to the Node
 * fallback, and a missing `emit` would leave the provider stale after a
 * successful write. `logger` is optional and only records best-effort
 * invalidation failures.
 */
export function createSkillFile({ get, emit, logger } = {}) {
  if (typeof get !== 'function') throw new TypeError('skill-manager: createSkillFile requires get(serviceName)')
  if (typeof emit !== 'function') throw new TypeError('skill-manager: createSkillFile requires emit(event, ...args)')
  const warn = typeof logger?.warn === 'function' ? logger.warn.bind(logger) : undefined

  return {
    async updateInvocation(path, requested, options = {}) {
      let adapter
      let versions
      let text
      try {
        adapter = await resolveAdapter(get, path)
        versions = await readVersions(adapter, path)
        text = await readText(adapter, path)
      } catch (error) {
        if (error?.code === 'FS_VERSION_UNAVAILABLE') {
          return failure('stale_unverifiable', 'Cannot verify the provider version before writing; refresh and try again.')
        }
        return failure('read_failed', `Cannot read the skill file: ${String(error?.message ?? error)}`)
      }

      const current = parseSkill(text)
      if (!current.ok) return current

      const next = {
        modelInvocable: requested?.modelInvocable ?? current.skill.modelInvocable,
        userInvocable: requested?.userInvocable ?? current.skill.userInvocable,
      }
      const rewritten = rewriteInvocation(text, next)
      if (!rewritten.ok) return rewritten

      let written
      try {
        written = await writeText(adapter, path, rewritten.text, versions, options.writableRoot)
      } catch (error) {
        const stale = error?.code === 'FS_STALE_VERSION'
        return failure(
          stale ? 'stale_file' : 'write_failed',
          stale
            ? 'The file changed after it was read; refresh and try again.'
            : `Cannot write the skill file: ${String(error?.message ?? error)}`,
        )
      }
      if (!written.ok) return written

      const refreshed = await verifyState(adapter, path, next)
      const version = await observedVersion(adapter, written.version)
      try {
        const observed = adapter.target ?? { targetKey: path, displayPath: path }
        emit('fs/observed', observed, { kind: 'present', ...(version === undefined ? {} : { version }) }, { name: 'edit' })
      } catch (error) {
        warn?.(`skill-manager: invalidation hint failed: ${String(error?.message ?? error)}`)
      }

      return {
        ok: true,
        invocation: { modelInvocable: next.modelInvocable, userInvocable: next.userInvocable },
        refreshed,
        ...(version === undefined ? {} : { version }),
      }
    },
  }
}