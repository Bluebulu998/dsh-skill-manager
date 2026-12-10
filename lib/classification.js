/**
 * One owner for the page's classification of roots and skills.
 *
 * The host turns provider facts into page categories once. The page renders
 * `displaySource`, `displayRank`, `readOnly` and `group` as received and keeps
 * no source table, archive regex, or scan-root derivation of its own.
 *
 * `rank` and `displayRank` mean different things on purpose:
 * - `rank` / `providerRankOf()`: the provider's priority, lower wins when two
 *   roots expose a skill with the same name;
 * - `displayRank`: the page's reading order, global roots first, projects
 *   after them.
 */

const PROVIDER_RANKS = {
  'project-dsh': 100,
  'project-agents': 200,
  custom: 300,
  'user-dsh': 400,
  'user-agents': 500,
  bundled: 600,
}

const DISPLAY_RANKS = {
  'user-dsh': 10,
  'user-agents': 20,
  custom: 30,
  bundled: 40,
  'project-dsh': 100,
  'project-agents': 110,
}

/** The provider source labels this package knows, in the order it ranks them. */
export const PROVIDER_SOURCES = Object.freeze(Object.keys(PROVIDER_RANKS))

const FALLBACK_PROVIDER_RANK = 999
const FALLBACK_DISPLAY_RANK = 900
// Both project sources share one page group, so the group takes the rank of
// the pair's first member instead of letting project-agents sort separately.
const PROJECT_DISPLAY_RANK = DISPLAY_RANKS['project-dsh']

/** Provider priority for same-name shadowing. */
export function providerRankOf(source) {
  return PROVIDER_RANKS[source] ?? FALLBACK_PROVIDER_RANK
}

/** True for a path that points inside an Electron `app.asar` archive. */
export function isArchivePath(value) {
  return typeof value === 'string' && /\.asar([\\/]|$)/i.test(value)
}

function projectTitles(project) {
  return Array.isArray(project.titles)
    ? project.titles.filter((title) => typeof title === 'string' && title.length > 0)
    : []
}

/**
 * Classify one scan root.
 *
 * A packaged skill's provider source is `custom` because the preset mounts it
 * as a custom directory, but it ships with the app: the display source becomes
 * `bundled`, and `readOnly` tells the page to disable editing and opening.
 *
 * @param root - `{ path, source, project? }` as built by `collectRoots()`.
 * @param normalizePath - the host's path identity function.
 */
export function classifyRoot(root, normalizePath) {
  if (typeof normalizePath !== 'function') {
    throw new TypeError('skill-manager: classifyRoot requires normalizePath(path)')
  }
  const readOnly = isArchivePath(root.path)
  const displaySource = readOnly ? 'bundled' : root.source
  const project = root.project && typeof root.project.path === 'string' ? root.project : undefined

  if (project) {
    return {
      displaySource,
      // A project group opens the repository root. It is not inside an archive
      // in any supported install, but `readOnly` stays a host decision.
      displayRank: PROJECT_DISPLAY_RANK,
      readOnly,
      group: {
        kind: 'project',
        key: `project:${normalizePath(project.path)}`,
        path: project.path,
        titles: projectTitles(project),
      },
    }
  }

  return {
    displaySource,
    displayRank: DISPLAY_RANKS[displaySource] ?? FALLBACK_DISPLAY_RANK,
    readOnly,
    group: { kind: 'source', key: `source:${displaySource}`, source: displaySource },
  }
}