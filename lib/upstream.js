/**
 * Upstream lookups for the update check.
 *
 * The `skills` CLI decides "has an update" by comparing the tree SHA of the
 * skill folder upstream with the fingerprint it stored in the lock file. For
 * most skills that fingerprint is a content hash, so the two can never be
 * equal and the CLI reports every one of them as outdated. This module asks
 * the source what actually changed: the tree SHA of the skill folder at the
 * commit the skill was installed at, and the tree SHA of the same folder at
 * the ref it was installed from. Equal tree SHAs mean the folder did not
 * change, whatever the CLI said.
 *
 * The lookups go through the GitHub API, the same source the CLI itself
 * uses, so a skill that was installed from a branch or a fork is compared
 * against the same ref it came from.
 *
 * The API allows only a few dozen requests an hour without a token, so the
 * cheap question is asked first: when the ref still points at the commit the
 * skill was installed at, the repository did not move at all and the skill
 * cannot have changed. Only a repository that did move needs the two tree
 * lookups.
 *
 * Every lookup can fail: a private repository, a missing token, a rate
 * limit, a host that cannot be reached. A failure never hides an update; it
 * leaves the skill undecided, and the caller keeps it on the list.
 */

const DEFAULT_GITHUB_HOST = 'github.com'
const VALID_HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i
const GIT_SHA = /^[0-9a-f]{40}$/i
const REQUEST_TIMEOUT_MS = 20_000
// How long the commit a ref points at is reused. The tree of a commit never
// changes, so only the moving end of the comparison needs a lifetime.
const HEAD_TTL_MS = 300_000

/**
 * The GitHub host the CLI talks to.
 *
 * `GH_HOST` points the CLI at a GitHub Enterprise host; anything that is
 * not a plain host name falls back to github.com, the same way the CLI
 * treats it.
 */
export function githubHost(env = process.env) {
  const configured = typeof env?.GH_HOST === 'string' ? env.GH_HOST.trim() : ''
  if (!configured) return DEFAULT_GITHUB_HOST
  try {
    const parsed = new URL(`https://${configured}`)
    if (parsed.username || parsed.password || parsed.port || parsed.pathname !== '/' || parsed.search || parsed.hash) {
      return DEFAULT_GITHUB_HOST
    }
    const hostname = parsed.hostname.endsWith('.') ? parsed.hostname.slice(0, -1) : parsed.hostname
    return VALID_HOSTNAME.test(hostname) ? hostname : DEFAULT_GITHUB_HOST
  } catch {
    return DEFAULT_GITHUB_HOST
  }
}

/** The API root of that host. */
export function githubApiBase(env = process.env) {
  const host = githubHost(env)
  return host === DEFAULT_GITHUB_HOST ? 'https://api.github.com' : `https://${host}/api/v3`
}

/**
 * The folder a skill lives in inside its repository.
 *
 * The lock stores the path of the skill file; the tree stores folders.
 */
function folderOf(skillPath) {
  let folder = String(skillPath).replace(/\\/g, '/')
  if (folder.toLowerCase().endsWith('/skill.md')) folder = folder.slice(0, -9)
  else if (folder.toLowerCase().endsWith('skill.md')) folder = folder.slice(0, -8)
  if (folder.endsWith('/')) folder = folder.slice(0, -1)
  return folder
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
 * Build the lookup the update check uses.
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
export function createUpstreamProbe({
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
   * The API allows only a few dozen requests an hour without a token, so
   * the commit is asked for once per repository and then kept. A stale
   * answer is still used while a fresh one is on its way: a repository that
   * moved a few minutes ago does not need a second look to be honest.
   */
  async function headCommit(repo, ref) {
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
    const repo = typeof entry?.source === 'string' ? entry.source.trim() : ''
    const commit = typeof entry?.commit === 'string' ? entry.commit.trim().toLowerCase() : ''
    if (!repo.includes('/')) return { status: 'unknown', reason: 'no_source' }
    if (!GIT_SHA.test(commit)) return { status: 'unknown', reason: 'no_commit' }
    const ref = typeof entry?.ref === 'string' && entry.ref.length > 0 ? entry.ref : 'HEAD'

    const head = await headCommit(repo, ref)
    if (head?.failed) {
      return { status: 'unknown', reason: isRateLimited(head.status) ? 'rate_limited' : 'unreachable' }
    }
    // The ref still points at the installed commit, so nothing upstream of
    // it moved and the skill cannot have changed.
    if (typeof head?.sha === 'string' && head.sha.toLowerCase() === commit) {
      return { status: 'unchanged', reason: 'same_commit' }
    }

    const [latest, installed] = await Promise.all([treeAt(repo, ref), treeAt(repo, commit)])
    if (!latest || !installed) return { status: 'unknown', reason: 'unreachable' }
    // The same tree at the same place means the whole repository did not move.
    if (latest.sha === installed.sha) return { status: 'unchanged', reason: 'same_tree' }
    const folder = folderOf(entry?.skillPath ?? '')
    const latestFolder = folderSha(latest, folder)
    const installedFolder = folderSha(installed, folder)
    if (!latestFolder || !installedFolder) return { status: 'unknown', reason: 'folder_missing' }
    if (latestFolder === installedFolder) return { status: 'unchanged', reason: 'same_folder' }
    return { status: 'changed', reason: 'folder_moved' }
  }
}
