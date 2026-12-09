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
 * Two transports answer that question, and the order matters:
 *
 * 1. git (`lib/upstream-git.js`) — not metered, so a check run can ask about
 *    every source without spending anything;
 * 2. the GitHub REST API (`lib/upstream-api.js`) — sixty requests an hour
 *    without a token, which one full check run exceeds.
 *
 * The API is therefore only asked when it cannot make things worse: when git
 * cannot run on this machine at all, or when a token raises the quota enough
 * that a second opinion is cheap. Without a token, a git failure stays a
 * failure — the quota is left for the next run instead of being spent on a
 * source git just failed to reach.
 *
 * Every lookup can fail: a private repository, a missing token, a rate limit,
 * a host that cannot be reached. A failure never hides an update; it leaves
 * the skill undecided, and the caller keeps it on the list.
 */

import { createApiProbe } from './upstream-api.js'
import { createGitProbe } from './upstream-git.js'

// After the API refuses for rate limiting, every further question would be
// refused the same way; the quota refills over the hour, so the transport is
// given a break instead of burning the remaining calls.
const API_COOLDOWN_MS = 300_000

function hasGithubToken(env) {
  return (typeof env?.GITHUB_TOKEN === 'string' && env.GITHUB_TOKEN.length > 0)
    || (typeof env?.GH_TOKEN === 'string' && env.GH_TOKEN.length > 0)
}

/** A target that carries no source or no commit cannot be looked up at all. */
function isUnlookupable(reason) {
  return reason === 'no_source' || reason === 'no_commit'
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
 * @param options.env - the environment the transports are configured from.
 * @param options.fetchImpl - the HTTP client of the API fallback.
 * @param options.gitProbe - the git transport, injectable for tests.
 * @param options.apiProbe - the API transport, injectable for tests.
 * @param options.logger - used to report a degraded transport once.
 */
export function createUpstreamProbe({
  env = process.env,
  fetchImpl = globalThis.fetch,
  gitProbe,
  apiProbe,
  logger,
} = {}) {
  const token = hasGithubToken(env)
  let git = gitProbe
  let api = apiProbe
  let apiCoolDownUntil = 0
  let warnedFallback = false

  function gitAnswer() {
    if (git === undefined) git = createGitProbe({ env, logger })
    return git
  }

  function apiAnswer() {
    if (api === undefined) api = createApiProbe({ env, fetchImpl, logger })
    return api
  }

  return async function probeUpstream(context = {}) {
    const viaGit = await gitAnswer()(context)
    if (viaGit?.status !== 'unknown') return viaGit
    const reason = viaGit?.reason
    if (isUnlookupable(reason)) return viaGit
    // Without a token the API is the scarce resource; only a machine where git
    // cannot run at all has no cheaper option left.
    if (reason !== 'git_unavailable' && !token) return viaGit
    if (Date.now() < apiCoolDownUntil) return { status: 'unknown', reason: 'rate_limited' }

    if (reason === 'git_unavailable' && !warnedFallback) {
      warnedFallback = true
      if (typeof logger?.warn === 'function') {
        logger.warn('skill-manager: git is not available, upstream checks fall back to the GitHub API')
      }
    }

    let viaApi
    try {
      viaApi = await apiAnswer()(context)
    } catch {
      return viaGit
    }
    if (viaApi?.status !== 'unknown') return viaApi
    if (viaApi?.reason === 'rate_limited') apiCoolDownUntil = Date.now() + API_COOLDOWN_MS
    // The API's own reason is the more useful one when it answered at all.
    return { status: 'unknown', reason: viaApi?.reason ?? reason }
  }
}