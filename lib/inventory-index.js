/**
 * Query index over one inventory snapshot.
 *
 * A full scan is the page's load (and its explicit refresh): it parses every
 * `SKILL.md`, builds the reference graph and is intentionally expensive. The
 * two action routes only need one entry by path, so they must not pay that cost
 * again: toggling a switch or opening a folder looks up a normalized path in
 * maps built once per snapshot.
 *
 * Staleness rules:
 * - `invalidate()` clears the snapshot; the next lookup rebuilds. The route
 *   layer calls it for `fs/observed` events from other surfaces.
 * - a lookup that misses rebuilds exactly once, so a skill created while the
 *   page is open becomes reachable without a manual refresh.
 * - a hit is a pure map read. The snapshot is never trusted for file contents:
 *   the skill-file writer re-reads, re-parses and version-guards the one file
 *   it edits, so an entry that moved on disk fails there instead of writing
 *   stale text.
 */

export function createInventoryIndex({ scan, normalizePath } = {}) {
  if (typeof scan !== 'function') {
    throw new TypeError('skill-manager: createInventoryIndex requires scan()')
  }
  if (typeof normalizePath !== 'function') {
    throw new TypeError('skill-manager: createInventoryIndex requires normalizePath(path)')
  }

  let snapshot = null

  function build() {
    const value = scan()
    const skills = new Map()
    for (const skill of value.skills ?? []) skills.set(normalizePath(skill.path), skill)
    const roots = new Map()
    const projects = new Map()
    for (const root of value.roots ?? []) {
      roots.set(normalizePath(root.path), root)
      // Several roots of the same repository share one project object; the
      // first one wins and the page groups by its path anyway.
      if (root.project && typeof root.project.path === 'string') {
        const key = normalizePath(root.project.path)
        if (!projects.has(key)) projects.set(key, root.project)
      }
    }
    snapshot = { value, skills, roots, projects }
    return snapshot
  }

  /** Look up one key; a miss against an existing snapshot rebuilds once. */
  function lookup(mapName, path) {
    const key = normalizePath(path)
    if (snapshot === null) return build()[mapName].get(key)
    const hit = snapshot[mapName].get(key)
    if (hit !== undefined) return hit
    return build()[mapName].get(key)
  }

  return {
    /** Full scan for the inventory response; also replaces the snapshot. */
    read() {
      return build().value
    },

    /** The skill entry for one file path, or undefined. */
    findSkill(path) {
      return lookup('skills', path)
    },

    /**
     * The reveal target for one folder path: a `scan-root` (it may be missing;
     * the caller checks `root.isDirectory`) or a `project` repository root.
     */
    findFolder(path) {
      const key = normalizePath(path)
      if (snapshot === null) build()
      let root = snapshot.roots.get(key)
      if (root) return { kind: 'scan-root', root }
      let project = snapshot.projects.get(key)
      if (project) return { kind: 'project', project }
      // One rebuild covers a root or project created since the snapshot; a
      // genuine miss must not rescan again.
      build()
      root = snapshot.roots.get(key)
      if (root) return { kind: 'scan-root', root }
      project = snapshot.projects.get(key)
      return project ? { kind: 'project', project } : undefined
    },

    /** Drop the snapshot; the next lookup or `read()` rescans. */
    invalidate() {
      snapshot = null
    },
  }
}