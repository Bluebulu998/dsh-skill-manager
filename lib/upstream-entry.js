/**
 * What an upstream lookup needs, read out of one lock entry.
 *
 * The `skills` CLI stores, per installed skill, the repository it came from
 * (`source`, `sourceUrl`), the commit it was installed at, the ref it followed
 * and the path of the skill file inside the repository. Both transports — git
 * and the REST API — start from the same normalized target, so a skill is
 * compared against the same place no matter which one answers.
 */

const DEFAULT_GITHUB_HOST = 'github.com'
const VALID_HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i
// A clone URL. Only the shape is checked here: the value reaches git as a
// single argument and never through a shell, so it cannot become a command.
const CLONE_URL = /^(?:https?:\/\/|ssh:\/\/|git@)[^\s]+$/

/** A git object id: a commit SHA or a tree SHA. */
export const GIT_SHA = /^[0-9a-f]{40}$/i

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

/**
 * The folder a skill lives in inside its repository.
 *
 * The lock stores the path of the skill file; the tree stores folders.
 */
export function folderOf(skillPath) {
  let folder = String(skillPath ?? '').replace(/\\/g, '/')
  if (folder.toLowerCase().endsWith('/skill.md')) folder = folder.slice(0, -9)
  else if (folder.toLowerCase().endsWith('skill.md')) folder = folder.slice(0, -8)
  if (folder.endsWith('/')) folder = folder.slice(0, -1)
  return folder
}

/** The URL to clone for one entry. */
export function remoteUrlOf(entry, env = process.env) {
  const configured = typeof entry?.sourceUrl === 'string' ? entry.sourceUrl.trim() : ''
  if (CLONE_URL.test(configured)) return configured
  // The lock does not always carry `sourceUrl`; the repository name is enough
  // to build the URL the CLI itself would have cloned from.
  const repo = typeof entry?.source === 'string' ? entry.source.trim() : ''
  return `https://${githubHost(env)}/${repo}.git`
}

/**
 * Normalize one lock entry.
 *
 * @returns `{ ok: true, repo, url, commit, ref, folder }`, or `{ ok: false, reason }`
 *   with `no_source` (nothing to look up) or `no_commit` (no commit to compare
 *   against).
 */
export function upstreamTargetOf(entry, env = process.env) {
  const repo = typeof entry?.source === 'string' ? entry.source.trim() : ''
  if (!repo.includes('/')) return { ok: false, reason: 'no_source' }
  const commit = typeof entry?.commit === 'string' ? entry.commit.trim().toLowerCase() : ''
  if (!GIT_SHA.test(commit)) return { ok: false, reason: 'no_commit' }
  const ref = typeof entry?.ref === 'string' && entry.ref.length > 0 ? entry.ref : 'HEAD'
  return {
    ok: true,
    repo,
    url: remoteUrlOf(entry, env),
    commit,
    ref,
    folder: folderOf(entry?.skillPath),
  }
}