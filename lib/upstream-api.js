/**
 * Upstream lookups through the GitHub REST API.
 *
 * This is the fallback for machines where git cannot be used: it asks the API
 * which commit a ref points at and which tree a skill folder has there. It
 * works, but the API allows only sixty requests an hour without a token while
 * one check run asks about every source, so the quota runs out and every entry
 * turns undecided. `lib/upstream-git.js` therefore answers first; this module
 * only speaks when git is missing, or when a token makes the API cheap.
 *
 * The lookups use the same values the CLI itself uses, so a skill that was
 * installed from a branch or a fork is compared against the same ref it came
 * from.
 *
 * Every lookup can fail: a private repository, a missing token, a rate limit,
 * a host that cannot be reached. A failure never hides an update; it leaves
 * the skill undecided, and the caller keeps it on the list.
 */

import { GIT_SHA, githubHost, upstreamTargetOf } from './upstream-entry.js'

const DEFAULT_GITHUB_HOST = 'github.com'
const REQUEST_TIMEOUT_MS = 20_000
// How long the commit a ref points at is reused. The tree of a commit never
// changes, so only the moving end of the comparison needs a lifetime.
const HEAD_TTL_MS = 300_000

/** The API root of the GitHub host the CLI talks to. */
export function githubApiBase(env = process.env) {
  const host = githubHost(env)
  return host === DEFAULT_GITHUB_HOST ? 'https://api.github.com' : `https://${host}/api/v3`
}

/** The tree SHA of one folder inside a repository tree. */
function folderSha(tree, folder) {
  if (!folder) return tree.sha
  const found = tree.folders.find((entry) => entry.path === folder)
  return typeof found?.sha === 'string' ? found.sha : null
}

/** Whether the API refused because too many requests were made. */
function isRateLimited(status) {
  return status === 403 || status === 429
}

/**
 * Build the REST transport for the update check.
 *
 * The returned function takes the lock entry of a skill and answers whether
 * the skill changed upstream:
 *
 * - `unchanged` - the skill folder upstream is the same as it was at the
 *   commit the skill was installed at;
 * - `changed` - the skill folder upstream differs from that commit;
 * - `unknown` - the source could not be read, so nothing was decided.
 *
 * @param options.env - the environment the host and the token come from.
 * @param options.fetchImpl - the HTTP client, injectable for tests.
 * @param options.timeoutMs - how long one request may take.
 */
export function createApiProbe({
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
  headTtlMs = HEAD_TTL_MS,
  logger,
} = {}) {
  const apiBase = githubApiBase(env)
  const token = typeof env?.GITHUB_TOKEN === 'string' && env.GITHUB_TOKEN.length > 0
    ? env.GITHUB_TOKEN
    : (typeof env?.GH_TOKEN === 'string' && env.GH_TOKEN.length > 0 ? env.GH_TOKEN : undefined)
  // One check run asks about the same repository more than once; the commit
  // and the tree of a ref do not change while it runs.
  const heads = new Map()
  const trees = new Map()

  async function fetchJson(path) {
    if (typeof fetchImpl !== 'function') {
      if (typeof logger?.warn === 'function') {
        logger.warn('skill-manager: no HTTP client is available, upstream skills cannot be checked')
      }
      return { ok: false, status: 0, data: undefined }
    }
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'dsh-skill-manager' }
    if (token !== undefined) headers.Authorization = `Bearer ${token}`
    try {
      const response = await fetchImpl(`${apiBase}${path}`, { headers, signal: AbortSignal.timeout(timeoutMs) })
      if (!response?.ok) return { ok: false, status: response?.status ?? 0, data: undefined }
      return { ok: true, status: response.status, data: await response.json() }
    } catch {
      return { ok: false, status: 0, data: undefined }
    }
  }

  /** The commit a ref points at right now. */
  async function fetchHead(repo, ref) {
    const query = ref === 'HEAD' ? '?per_page=1' : `?per_page=1&sha=${encodeURIComponent(ref)}`
    const result = await fetchJson(`/repos/${repo}/commits${query}`)
    if (!result.ok) return { failed: true, status: result.status }
    const list = Array.isArray(result.data) ? result.data : []
    const sha = list[0]?.sha
    return typeof sha === 'string' ? { sha } : { failed: true, status: result.status }
  }

  /**
   * The commit a ref points at, reused for a while.
   *
   * A stale answer is still used while a fresh one is on its way: a repository
   * that moved a few minutes ago does not need a second look to be honest.
   */
  async function headCommit(repo, ref) {
    if (GIT_SHA.test(ref)) return { sha: ref.toLowerCase() }
    const key = `${repo}\n${ref}`
    const cached = heads.get(key)
    if (!cached) {
      const pending = fetchHead(repo, ref)
      heads.set(key, { at: Date.now(), value: pending })
      return await pending
    }
    if (Date.now() - cached.at < headTtlMs) return await cached.value
    const pending = fetchHead(repo, ref)
    heads.set(key, { at: Date.now(), value: pending })
    return await cached.value
  }

  /** The tree of a ref or a commit, with the SHA of every folder in it. */
  async function treeAt(repo, ref) {
    const key = `${repo}\n${ref}`
    if (!trees.has(key)) {
      trees.set(key, (async () => {
        const result = await fetchJson(`/repos/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`)
        if (!result.ok) return null
        const sha = result.data?.sha
        if (typeof sha !== 'string' || !Array.isArray(result.data?.tree)) return null
        const folders = result.data.tree
          .filter((entry) => entry?.type === 'tree' && typeof entry?.path === 'string' && typeof entry?.sha === 'string')
          .map((entry) => ({ path: entry.path, sha: entry.sha }))
        return { sha, folders }
      })())
    }
    return await trees.get(key)
  }

  return async function probeUpstream({ entry } = {}) {
    const target = upstreamTargetOf(entry, env)
    if (!target.ok) return { status: 'unknown', reason: target.reason }

    const head = await headCommit(target.repo, target.ref)
    if (head?.failed) {
      return { status: 'unknown', reason: isRateLimited(head.status) ? 'rate_limited' : 'unreachable' }
    }
    // The ref still points at the installed commit, so nothing upstream of
    // it moved and the skill cannot have changed.
    if (typeof head?.sha === 'string' && head.sha.toLowerCase() === target.commit) {
      return { status: 'unchanged', reason: 'same_commit' }
    }

    const [latest, installed] = await Promise.all([
      treeAt(target.repo, target.ref),
      treeAt(target.repo, target.commit),
    ])
    if (!latest || !installed) return { status: 'unknown', reason: 'unreachable' }
    // The same tree at the same place means the whole repository did not move.
    if (latest.sha === installed.sha) return { status: 'unchanged', reason: 'same_tree' }
    const latestFolder = folderSha(latest, target.folder)
    const installedFolder = folderSha(installed, target.folder)
    if (!latestFolder || !installedFolder) return { status: 'unknown', reason: 'folder_missing' }
    if (latestFolder === installedFolder) return { status: 'unchanged', reason: 'same_folder' }
    return { status: 'changed', reason: 'folder_moved' }
  }
}