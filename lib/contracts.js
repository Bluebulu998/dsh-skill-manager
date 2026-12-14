/**
 * One executable contract for the inventory response, shared by the host, the
 * page tests and the documentation audit.
 *
 * Field names used to live in three places that could drift independently:
 * `discover()`, `client.js`, and `docs/inventory-response.md`. They now live
 * here. `validateInventory()` is the type constraint: the host route test runs
 * it over a real payload, and the doc audit runs it over the documented
 * example, so a documented field the host does not send (or a type that
 * changed) fails `npm run audit` instead of a user's page.
 *
 * @typedef {{ kind: 'source', key: string, source: string }} SourceGroup
 * @typedef {{ kind: 'project', key: string, path: string, titles: string[] }} ProjectGroup
 * @typedef {SourceGroup | ProjectGroup} Group
 * @typedef {{ path: string, exists: boolean, archive?: boolean }} SkillReference
 * @typedef {{ source?: string, sourceType?: string, sourceUrl?: string,
 *             pluginName?: string, commit?: string, installedAt?: string,
 *             scope: 'global' | 'project' }} RegistryEntry
 * @typedef {{ path: string, displayPath: string, source: string, rank: number,
 *             exists: boolean, isDirectory: boolean, displaySource: string,
 *             displayRank: number, readOnly: boolean, group: Group,
 *             workspaces: { cwd: string, title: string }[],
 *             project?: { path: string, titles: string[] },
 *             skipSystem?: boolean, trustedHost?: boolean }} ScanRoot
 * @typedef {{ name: string, description: string, whenToUse?: string,
 *             wordCount: number, descriptionWordCount: number,
 *             path: string, rootPath: string, rootDisplayPath: string,
 *             source: string, provider: string, displaySource: string,
 *             displayRank: number, readOnly: boolean, group: Group,
 *             modelInvocable: boolean, userInvocable: boolean,
 *             workspaces: string[], workspaceTitles: string[],
 *             project?: { path: string, titles: string[] },
 *             rank: number, shadowed: boolean, references: SkillReference[],
 *             referencedBy: string[], registry?: RegistryEntry }} Skill
 * @typedef {{ ok: true, generatedAt: string, roots: ScanRoot[],
 *             skills: Skill[], warnings: string[] }} Inventory
 */

/** Authenticated routes the page and the host must agree on, path and method. */
export const ROUTES = Object.freeze({
  inventory: Object.freeze({ path: '/api/dsh-skill-manager/inventory', method: 'GET' }),
  invocation: Object.freeze({ path: '/api/dsh-skill-manager/invocation', method: 'POST' }),
  reveal: Object.freeze({ path: '/api/dsh-skill-manager/reveal', method: 'POST' }),
  updatesCheck: Object.freeze({ path: '/api/dsh-skill-manager/updates/check', method: 'POST' }),
  updatesApply: Object.freeze({ path: '/api/dsh-skill-manager/updates/apply', method: 'POST' }),
})

/** The four host-classified fields the page renders without re-deriving them. */
export const DISPLAY_FIELDS = Object.freeze(['displaySource', 'displayRank', 'readOnly', 'group'])

/** The frontmatter keys the page can write, and the parsed booleans they map to. */
export const INVOCATION_FLAGS = Object.freeze(['modelInvocable', 'userInvocable'])

export const GROUP_KINDS = Object.freeze(['source', 'project'])

export const INVENTORY_KEYS = Object.freeze(['ok', 'generatedAt', 'roots', 'skills', 'warnings'])

export const ROOT_KEYS = Object.freeze([
  'path', 'displayPath', 'source', 'rank', 'exists', 'isDirectory',
  'displaySource', 'displayRank', 'readOnly', 'group', 'workspaces',
  'project', 'skipSystem', 'trustedHost',
])

export const SKILL_KEYS = Object.freeze([
  'name', 'description', 'whenToUse', 'wordCount', 'descriptionWordCount',
  'path', 'rootPath', 'rootDisplayPath',
  'source', 'provider', 'displaySource', 'displayRank', 'readOnly', 'group',
  'modelInvocable', 'userInvocable', 'workspaces', 'workspaceTitles',
  'project', 'rank', 'shadowed', 'references', 'referencedBy', 'registry',
])

export const REGISTRY_KEYS = Object.freeze([
  'source', 'sourceType', 'sourceUrl', 'pluginName', 'commit', 'installedAt', 'scope',
])

/** Keys allowed anywhere in a documented inventory example. */
export const INVENTORY_EXAMPLE_KEYS = Object.freeze([
  ...INVENTORY_KEYS, ...ROOT_KEYS, ...SKILL_KEYS, ...REGISTRY_KEYS,
  'kind', 'key', 'titles', 'cwd', 'title', 'exists', 'archive',
])

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const isNonEmptyString = (value) => typeof value === 'string' && value.length > 0
const isStringArray = (value) => Array.isArray(value) && value.every((entry) => typeof entry === 'string')

function checkGroup(value, path, problems) {
  if (!isObject(value)) {
    problems.push(`${path}: must be an object`)
    return
  }
  if (!GROUP_KINDS.includes(value.kind)) problems.push(`${path}.kind: must be one of ${GROUP_KINDS.join(' | ')}`)
  if (!isNonEmptyString(value.key)) problems.push(`${path}.key: must be a non-empty string`)
  if (value.kind === 'source' && !isNonEmptyString(value.source)) problems.push(`${path}.source: must be a non-empty string`)
  if (value.kind === 'project') {
    if (!isNonEmptyString(value.path)) problems.push(`${path}.path: must be a non-empty string`)
    if (!isStringArray(value.titles)) problems.push(`${path}.titles: must be a string array`)
  }
}

function checkDisplay(value, path, problems) {
  if (!isNonEmptyString(value.displaySource)) problems.push(`${path}.displaySource: must be a non-empty string`)
  if (typeof value.displayRank !== 'number' || !Number.isFinite(value.displayRank)) {
    problems.push(`${path}.displayRank: must be a finite number`)
  }
  if (typeof value.readOnly !== 'boolean') problems.push(`${path}.readOnly: must be a boolean`)
  checkGroup(value.group, `${path}.group`, problems)
}

function checkRoot(root, index, problems) {
  const path = `roots[${index}]`
  if (!isObject(root)) {
    problems.push(`${path}: must be an object`)
    return
  }
  for (const key of ['path', 'displayPath', 'source']) {
    if (!isNonEmptyString(root[key])) problems.push(`${path}.${key}: must be a non-empty string`)
  }
  if (typeof root.rank !== 'number') problems.push(`${path}.rank: must be a number`)
  if (typeof root.exists !== 'boolean') problems.push(`${path}.exists: must be a boolean`)
  if (typeof root.isDirectory !== 'boolean') problems.push(`${path}.isDirectory: must be a boolean`)
  if (!Array.isArray(root.workspaces)) problems.push(`${path}.workspaces: must be an array`)
  else root.workspaces.forEach((workspace, at) => {
    if (!isObject(workspace) || !isNonEmptyString(workspace.cwd)) {
      problems.push(`${path}.workspaces[${at}]: must carry a cwd`)
    }
  })
  if (root.project !== undefined) {
    if (!isObject(root.project) || !isNonEmptyString(root.project.path) || !isStringArray(root.project.titles)) {
      problems.push(`${path}.project: must be { path, titles }`)
    }
  }
  if (root.skipSystem !== undefined && typeof root.skipSystem !== 'boolean') {
    problems.push(`${path}.skipSystem: must be a boolean when present`)
  }
  if (root.trustedHost !== undefined && typeof root.trustedHost !== 'boolean') {
    problems.push(`${path}.trustedHost: must be a boolean when present`)
  }
  checkDisplay(root, path, problems)
}

function checkSkill(skill, index, problems) {
  const path = `skills[${index}]`
  if (!isObject(skill)) {
    problems.push(`${path}: must be an object`)
    return
  }
  for (const key of ['name', 'description', 'path', 'rootPath', 'rootDisplayPath', 'source', 'provider']) {
    if (!isNonEmptyString(skill[key])) problems.push(`${path}.${key}: must be a non-empty string`)
  }
  for (const key of INVOCATION_FLAGS) {
    if (typeof skill[key] !== 'boolean') problems.push(`${path}.${key}: must be a boolean`)
  }
  for (const key of ['wordCount', 'descriptionWordCount']) {
    if (!Number.isInteger(skill[key]) || skill[key] < 0) problems.push(`${path}.${key}: must be a non-negative integer`)
  }
  if (!isStringArray(skill.workspaces)) problems.push(`${path}.workspaces: must be a string array`)
  if (!isStringArray(skill.workspaceTitles)) problems.push(`${path}.workspaceTitles: must be a string array`)
  if (typeof skill.rank !== 'number') problems.push(`${path}.rank: must be a number`)
  if (typeof skill.shadowed !== 'boolean') problems.push(`${path}.shadowed: must be a boolean`)
  if (!Array.isArray(skill.references)) problems.push(`${path}.references: must be an array`)
  else skill.references.forEach((ref, at) => {
    if (!isObject(ref) || !isNonEmptyString(ref.path) || typeof ref.exists !== 'boolean') {
      problems.push(`${path}.references[${at}]: must be { path, exists, archive? }`)
    } else if (ref.archive !== undefined && typeof ref.archive !== 'boolean') {
      problems.push(`${path}.references[${at}].archive: must be a boolean when present`)
    }
  })
  if (!isStringArray(skill.referencedBy)) problems.push(`${path}.referencedBy: must be a string array`)
  if (skill.project !== undefined) {
    if (!isObject(skill.project) || !isNonEmptyString(skill.project.path) || !isStringArray(skill.project.titles)) {
      problems.push(`${path}.project: must be { path, titles }`)
    }
  }
  checkDisplay(skill, path, problems)
  if (skill.registry !== undefined) {
    if (!isObject(skill.registry)) {
      problems.push(`${path}.registry: must be an object when present`)
    } else {
      for (const key of ['source', 'sourceType', 'sourceUrl', 'pluginName', 'commit', 'installedAt']) {
        if (skill.registry[key] !== undefined && typeof skill.registry[key] !== 'string') {
          problems.push(`${path}.registry.${key}: must be a string when present`)
        }
      }
      if (skill.registry.scope !== 'global' && skill.registry.scope !== 'project') {
        problems.push(`${path}.registry.scope: must be global or project`)
      }
    }
  }
  // The body is a scan-time carrier; leaking it into the response would put
  // every skill's text in the page payload.
  if ('__text' in skill) problems.push(`${path}.__text: must be dropped before the response`)
}

/**
 * Validate one inventory response against the documented shape.
 * @param value - parsed JSON body of `GET /inventory`.
 * @returns one message per violation; an empty array means the shape holds.
 */
export function validateInventory(value) {
  const problems = []
  if (!isObject(value)) return ['inventory: must be an object']
  if (value.ok !== true) problems.push('inventory.ok: must be true')
  if (!isNonEmptyString(value.generatedAt)) problems.push('inventory.generatedAt: must be an ISO timestamp string')
  if (!Array.isArray(value.roots)) problems.push('inventory.roots: must be an array')
  else value.roots.forEach((root, index) => checkRoot(root, index, problems))
  if (!Array.isArray(value.skills)) problems.push('inventory.skills: must be an array')
  else value.skills.forEach((skill, index) => checkSkill(skill, index, problems))
  if (!isStringArray(value.warnings)) problems.push('inventory.warnings: must be a string array')
  return problems
}