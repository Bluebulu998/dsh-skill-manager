/**
 * Upstream lookups through git.
 *
 * The `skills` CLI decides "has an update" by comparing the tree SHA of the
 * skill folder upstream with the fingerprint it stored in the lock file. For
 * most skills that fingerprint is a content hash, so the two can never be
 * equal and the CLI reports every one of them as outdated. This module asks
 * the source what actually changed, the same way the CLI's own clone branch
 * does: `rev-parse <commit>:<folder>` on the installed commit and on the ref.
 *
 * Git is the preferred transport because the GitHub REST API allows only sixty
 * requests an hour without a token, and one check run asks about every source.
 * The git protocol is not metered that way, and it is what the CLI itself
 * falls back to when the API is exhausted.
 *
 * The cheap question is asked first: when the ref still points at the commit
 * the skill was installed at, the repository did not move at all and the skill
 * cannot have changed — that costs one `ls-remote` per source, no clone.
 *
 * Every lookup can fail: a private repository, an unreachable host, a commit
 * that was force-pushed away. A failure never hides an update; it leaves the
 * skill undecided, and the caller keeps it on the list.
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createGitRunner } from './git.js'
import { GIT_SHA, upstreamTargetOf } from './upstream-entry.js'

const LS_TIMEOUT_MS = 60_000
const FETCH_TIMEOUT_MS = 120_000
const REV_PARSE_TIMEOUT_MS = 20_000
// Reading a tree does not write to the working copy, so the trees of one
// source can be resolved together. Spawning git is what costs here (~150 ms a
// process on Windows), so the lookups are allowed to overlap, but not without
// bound: a scope can track dozens of skills from one repository.
const TREE_CONCURRENCY = 8
// How long the commit a ref points at is reused. The tree of a commit never
// changes, so only the moving end of the comparison needs a lifetime.
const HEAD_TTL_MS = 300_000
// A fetch that failed is retried on the next run, not on the next skill of the
// same repository: one broken source must not stall the whole check.
const RETRY_AFTER_FAILURE_MS = 60_000
// Working copies live in the temp directory; one is kept per source and per
// process so repeated checks reuse the objects they already have.
const REPO_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const REPO_ROOT = 'dsh-skill-manager-git'
const REPO_MARKER = '.dsh-skill-manager-used'
const TREE_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i

function messageOf(error) {
  return String(error?.message ?? error)
}

/**
 * The first ref the output names, preferring the ref that was asked for.
 *
 * `git ls-remote <url> <ref>` prints `<sha>\t<refname>` lines; a tag is also
 * printed peeled, which is skipped. A server that ignores the refspec is
 * still answered from the first line.
 */
function matchRef(stdout, ref) {
  const wanted = new Set([ref, `refs/heads/${ref}`, `refs/tags/${ref}`, `refs/remotes/${ref}`])
  let first
  for (const rawLine of String(stdout).split(/\r?\n/)) {
    const [sha, name] = rawLine.trim().split(/\s+/)
    if (!sha || !name || name.endsWith('^{}') || !TREE_SHA.test(sha)) continue
    if (wanted.has(name)) return sha.toLowerCase()
    if (first === undefined) first = sha.toLowerCase()
  }
  return first
}

function digest(value) {
  return createHash('sha1').update(String(value)).digest('hex').slice(0, 12)
}

/** A small semaphore: at most `limit` tasks in flight, the rest wait. */
function createLimiter(limit) {
  let active = 0
  const waiting = []
  // A finished task hands its slot to the next waiter instead of releasing it,
  // so a new caller can never slip in while the slot is being transferred.
  const release = () => {
    const resume = waiting.shift()
    if (resume !== undefined) resume()
    else active -= 1
  }
  return async function run(task) {
    if (active < limit) active += 1
    else await new Promise((resolve) => waiting.push(resolve))
    try {
      return await task()
    } finally {
      release()
    }
  }
}

/**
 * Remove the working copies of earlier runs.
 *
 * They are only caches; a stale one is re-fetched on demand. The marker file
 * records the last use, because git writing inside a directory does not always
 * update the directory's own timestamp.
 */
function pruneStaleRepos(rootDir, maxAgeMs) {
  let entries
  try {
    entries = readdirSync(rootDir, { withFileTypes: true })
  } catch {
    return
  }
  const now = Date.now()
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[0-9a-f]{12}-\d+$/.test(entry.name)) continue
    const path = join(rootDir, entry.name)
    try {
      const used = join(path, REPO_MARKER)
      const stamp = statSync(used).mtimeMs
      if (now - stamp <= maxAgeMs) continue
    } catch {
      // No marker (a run that died early): fall back to the directory itself.
      try {
        if (now - statSync(path).mtimeMs <= maxAgeMs) continue
      } catch {
        continue
      }
    }
    try {
      rmSync(path, { recursive: true, force: true })
    } catch {
      // A working copy that cannot be removed is harmless.
    }
  }
}

/**
 * Build the git transport for the update check.
 *
 * The returned function takes the lock entry of a skill and answers whether
 * the skill changed upstream: `unchanged`, `changed`, or `unknown` together
 * with a reason the facade can act on (`git_unavailable` means git could not
 * be started at all).
 *
 * @param options.runGit - `runGit(args, { cwd, timeoutMs })`, injectable for tests.
 * @param options.tempDir - where the working copies are kept.
 * @param options.env - the environment the repository URLs are derived from.
 * @param options.lsTimeoutMs - how long one `ls-remote` may take.
 * @param options.fetchTimeoutMs - how long one `fetch` may take.
 * @param options.headTtlMs - how long the commit of a ref is reused.
 */
export function createGitProbe({
  runGit = createGitRunner(),
  tempDir = tmpdir(),
  env = process.env,
  lsTimeoutMs = LS_TIMEOUT_MS,
  fetchTimeoutMs = FETCH_TIMEOUT_MS,
  headTtlMs = HEAD_TTL_MS,
  retryAfterFailureMs = RETRY_AFTER_FAILURE_MS,
  repoMaxAgeMs = REPO_MAX_AGE_MS,
  treeConcurrency = TREE_CONCURRENCY,
  logger,
} = {}) {
  // One check run asks about the same repository more than once: the commit of
  // a ref and the tree of a commit are kept for the life of the process.
  const heads = new Map()
  const repos = new Map()
  const limitTree = createLimiter(treeConcurrency)
  let gitUnavailable = false
  let pruned = false

  function warn(text) {
    if (typeof logger?.warn === 'function') logger.warn(text)
  }

  async function readRemoteHead(url, ref) {
    const result = await runGit(['ls-remote', url, ref], { timeoutMs: lsTimeoutMs })
    if (result.spawnError) {
      // A missing executable disables the transport for the rest of the
      // process; the facade then has to fall back to the API.
      if (result.missing === true) gitUnavailable = true
      return { failed: true, reason: gitUnavailable ? 'git_unavailable' : 'unreachable' }
    }
    if (!result.ok) {
      warn(`skill-manager: git ls-remote failed for ${url}: ${String(result.stderr ?? '').trim().split(/\r?\n/)[0] ?? ''}`)
      return { failed: true, reason: 'unreachable' }
    }
    const sha = matchRef(result.stdout, ref)
    if (sha === undefined) return { failed: true, reason: 'unreachable' }
    return { sha }
  }

  /**
   * The commit a ref points at, reused for a while.
   *
   * A stale answer is still used while a fresh one is on its way: a source
   * that moved a few minutes ago does not need a second look to be honest.
   */
  async function headCommit(target) {
    // A ref that is itself a commit needs no network round trip.
    if (GIT_SHA.test(target.ref)) return { sha: target.ref.toLowerCase() }
    const key = `${target.url}\n${target.ref}`
    const cached = heads.get(key)
    if (!cached) {
      const pending = readRemoteHead(target.url, target.ref)
      heads.set(key, { at: Date.now(), value: pending })
      return await pending
    }
    if (Date.now() - cached.at < headTtlMs) return await cached.value
    heads.set(key, { at: Date.now(), value: readRemoteHead(target.url, target.ref) })
    return await cached.value
  }

  /** A working copy of one source, shared by every skill it contains. */
  async function repoFor(url) {
    if (!repos.has(url)) repos.set(url, openRepo(url))
    return await repos.get(url)
  }

  async function openRepo(url) {
    if (gitUnavailable) return null
    const rootDir = join(tempDir, REPO_ROOT)
    if (!pruned) {
      pruned = true
      pruneStaleRepos(rootDir, repoMaxAgeMs)
    }
    const dir = join(rootDir, `${digest(url)}-${process.pid}`)
    try {
      mkdirSync(dir, { recursive: true })
    } catch (error) {
      warn(`skill-manager: cannot create the git working copy ${dir}: ${messageOf(error)}`)
      gitUnavailable = true
      return null
    }
    const init = await runGit(['init', '-q'], { cwd: dir, timeoutMs: REV_PARSE_TIMEOUT_MS })
    if (init.spawnError) {
      gitUnavailable = true
      return null
    }
    if (!init.ok) {
      warn(`skill-manager: git init failed in ${dir}: ${String(init.stderr ?? '').trim()}`)
      gitUnavailable = true
      return null
    }
    // The remote is added once per working copy; a second `add` failing
    // because it already exists is expected and ignored.
    await runGit(['remote', 'add', 'origin', url], { cwd: dir, timeoutMs: REV_PARSE_TIMEOUT_MS })
    const now = new Date()
    try {
      writeFileSync(join(dir, REPO_MARKER), String(now.getTime()))
      utimesSync(dir, now, now)
    } catch {
      // The marker only feeds the cleanup; losing it is harmless.
    }
    return { url, dir, commits: new Map(), trees: new Map(), fetching: Promise.resolve() }
  }

  /**
   * Fetch the commits a comparison needs.
   *
   * The commits are asked for by SHA, which GitHub serves, and the blobs are
   * filtered out: only trees are needed to compare tree SHAs.
   *
   * Fetches into the same working copy are chained: git locks its own refs and
   * a second fetch would collide with the first. Different sources still fetch
   * side by side, because every source has its own working copy.
   */
  async function ensureCommits(repo, shas) {
    const run = repo.fetching.then(() => ensureCommitsOnce(repo, shas))
    repo.fetching = run.then(() => {}, () => {})
    return await run
  }

  async function ensureCommitsOnce(repo, shas) {
    const wanted = [...new Set(shas)]
    const now = Date.now()
    const missing = wanted.filter((sha) => {
      const known = repo.commits.get(sha)
      if (known === undefined) return true
      return known.ok === false && now - known.at > retryAfterFailureMs
    })
    if (missing.length > 0) {
      const result = await runGit(
        ['-C', repo.dir, 'fetch', '-q', '--depth=1', '--filter=blob:none', '--no-tags', 'origin', ...missing],
        { timeoutMs: fetchTimeoutMs },
      )
      if (!result.ok) {
        warn(`skill-manager: git fetch failed for ${repo.url}: ${String(result.stderr ?? '').trim().split(/\r?\n/)[0] ?? ''}`)
      }
      const at = Date.now()
      for (const sha of missing) repo.commits.set(sha, { ok: result.ok === true, at })
    }
    return wanted.every((sha) => repo.commits.get(sha)?.ok === true)
  }

  /** The tree SHA of one folder at one commit. */
  async function treeOf(repo, sha, folder) {
    const key = `${sha}:${folder}`
    if (!repo.trees.has(key)) {
      // The promise is cached, so two lookups of the same folder share one
      // `rev-parse` instead of racing each other.
      repo.trees.set(key, limitTree(async () => {
        const expression = folder.length === 0 ? `${sha}^{tree}` : `${sha}:${folder}`
        const result = await runGit(['-C', repo.dir, 'rev-parse', '--verify', expression], { timeoutMs: REV_PARSE_TIMEOUT_MS })
        const value = result.ok ? String(result.stdout).trim().split(/\r?\n/).pop() : ''
        return TREE_SHA.test(value ?? '') ? value.toLowerCase() : null
      }))
    }
    return await repo.trees.get(key)
  }

  return async function probeUpstream({ entry } = {}) {
    const target = upstreamTargetOf(entry, env)
    if (!target.ok) return { status: 'unknown', reason: target.reason }
    if (gitUnavailable) return { status: 'unknown', reason: 'git_unavailable' }

    const head = await headCommit(target)
    if (head.failed) return { status: 'unknown', reason: head.reason }
    // The ref still points at the installed commit, so nothing upstream of it
    // moved and the skill cannot have changed.
    if (head.sha === target.commit) return { status: 'unchanged', reason: 'same_commit' }

    const repo = await repoFor(target.url)
    if (repo === null) return { status: 'unknown', reason: 'git_unavailable' }
    if (!(await ensureCommits(repo, [target.commit, head.sha]))) {
      return { status: 'unknown', reason: 'fetch_failed' }
    }
    const installed = await treeOf(repo, target.commit, target.folder)
    const latest = await treeOf(repo, head.sha, target.folder)
    if (installed === null || latest === null) return { status: 'unknown', reason: 'folder_missing' }
    if (installed === latest) return { status: 'unchanged', reason: 'same_folder' }
    return { status: 'changed', reason: 'folder_moved' }
  }
}