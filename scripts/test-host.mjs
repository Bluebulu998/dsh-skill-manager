import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, countWords } from '../index.js'
import { ROUTES, validateInventory } from '../lib/contracts.js'

const root = mkdtempSync(join(tmpdir(), 'dsh-skill-manager-'))
const workspace = join(root, 'workspace')
const userHome = join(root, 'home')
// The host derives its two user-level roots from DSH_HOME and DSH_AGENTS_HOME,
// each falling back to the real home directory. Both are pinned to the fixture
// below so a machine that has ~/.agents/skills (or exports DSH_AGENTS_HOME)
// cannot change the inventory this test asserts on.
const agentsHome = join(root, 'agents')
const projectSkillDir = join(workspace, '.dsh', 'skills', 'demo')
const userSkillDir = join(userHome, 'skills', 'flat-demo')
const agentsSkillDir = join(agentsHome, 'skills', 'agent-demo')
// A real directory whose name ends in `.asar` stands in for the packaged scan
// root; the host only reasons about the path, so the write guard is testable
// without an Electron archive to read from.
const archiveRoot = join(root, 'resources', 'app.asar', 'dsh', 'skills')
const archiveSkillDir = join(archiveRoot, 'packaged-demo')
mkdirSync(projectSkillDir, { recursive: true })
mkdirSync(userSkillDir, { recursive: true })
mkdirSync(agentsSkillDir, { recursive: true })
mkdirSync(archiveSkillDir, { recursive: true })
mkdirSync(join(workspace, '.git'), { recursive: true })

const projectFile = join(projectSkillDir, 'SKILL.md')
writeFileSync(projectFile, '---\nname: demo-skill\ndescription: Demo project skill\n---\nBody\n', 'utf8')
const userFile = join(userSkillDir, 'SKILL.md')
writeFileSync(userFile, '---\nname: flat-demo\ndescription: Demo user skill\n---\nBody\n', 'utf8')
const agentsFile = join(agentsSkillDir, 'SKILL.md')
writeFileSync(agentsFile, '---\nname: agent-demo\ndescription: Demo agents skill\n---\nBody\n', 'utf8')
// Same name in a higher-priority root (user-dsh 400 < user-agents 500): the
// agents copy is shadowed and the warning must name it and the effective file.
const shadowUserDir = join(userHome, 'skills', 'agent-demo-shadow')
mkdirSync(shadowUserDir, { recursive: true })
const shadowUserFile = join(shadowUserDir, 'SKILL.md')
writeFileSync(shadowUserFile, '---\nname: agent-demo\ndescription: Shadowing user skill\n---\nBody\n', 'utf8')
const archiveFile = join(archiveSkillDir, 'SKILL.md')
writeFileSync(archiveFile, '---\nname: packaged-demo\ndescription: Demo packaged skill\n---\nBody\n', 'utf8')

// The page scans the roots itself, so no registry mock exists here: these files
// are the only source of inventory entries.
const brokenFile = join(userHome, 'skills', 'broken.md')
writeFileSync(brokenFile, 'no frontmatter here\n', 'utf8')

// Hidden entries are part of the provider's scan except `.system` under
// user-dsh. The other `.system` root (user-agents) and the dot-named flat file
// must be included.
const hiddenDotDir = join(userHome, 'skills', '.hidden-dot')
mkdirSync(hiddenDotDir, { recursive: true })
writeFileSync(join(hiddenDotDir, 'SKILL.md'), '---\nname: hidden-dot\ndescription: Dot directory\n---\nBody\n', 'utf8')

const systemUserDir = join(userHome, 'skills', '.system')
mkdirSync(systemUserDir, { recursive: true })
writeFileSync(join(systemUserDir, 'SKILL.md'), '---\nname: system-user\ndescription: Hidden from user-dsh\n---\nBody\n', 'utf8')

const systemAgentsDir = join(agentsHome, 'skills', '.system')
mkdirSync(systemAgentsDir, { recursive: true })
writeFileSync(join(systemAgentsDir, 'SKILL.md'), '---\nname: system-agent\ndescription: Included on user-agents\n---\nBody\n', 'utf8')

const dotFile = join(userHome, 'skills', '.flat-dot.md')
writeFileSync(dotFile, '---\nname: dot-file\ndescription: Dot flat file\n---\nBody\n', 'utf8')

// The old 1 MiB cap hid this from the page while the provider still loaded it.
const bigFile = join(userHome, 'skills', 'big-skill.md')
writeFileSync(bigFile, `---\nname: big-skill\ndescription: Large skill\n---\n${'x'.repeat(1024 * 1024 + 16)}`, 'utf8')

// A NUL byte marks a binary file; invalid UTF-8 is rejected by the fs adapter.
const binaryFile = join(userHome, 'skills', 'binary.md')
writeFileSync(binaryFile, Buffer.from('---\nname: binary-skill\ndescription: Binary\n---\nBody\n\u0000', 'utf8'))

const invalidFile = join(userHome, 'skills', 'invalid.md')
writeFileSync(invalidFile, Buffer.concat([
  Buffer.from('---\nname: invalid-skill\ndescription: Invalid\n---\nBody\n', 'utf8'),
  Buffer.from([0xff, 0xfe]),
]))

// A junction to the same directory must not duplicate the skill: the scan uses
// the realpath as the identity. Symlink creation can be denied on Windows, so
// the assertion is skipped rather than failing the whole suite.
let linked = false
try {
  symlinkSync(userSkillDir, join(userHome, 'skills', 'linked-flat'), 'junction')
  linked = true
} catch (error) {
  console.warn('skip symlink fixture:', error.message)
}

const real = (file) => realpathSync.native(file)

// Pin every environment variable the host reads while resolving scan roots, and
// put the real values back afterwards. DSH_BUNDLED_SKILL_DIR is dropped rather
// than pointed at the fixture: `bundled` is covered by the archive root below.
const MANAGED_ENV = ['DSH_HOME', 'DSH_AGENTS_HOME', 'DSH_BUNDLED_SKILL_DIR', 'XDG_STATE_HOME']
const previousEnv = new Map(MANAGED_ENV.map((name) => [name, process.env[name]]))
process.env.DSH_HOME = userHome
process.env.DSH_AGENTS_HOME = agentsHome
delete process.env.DSH_BUNDLED_SKILL_DIR

// The skills CLI keeps its global lock under the state home, so the fixture
// pins XDG_STATE_HOME and writes its own lock there: the test must not read
// the real machine's lock file.
const stateHome = join(root, 'state')
mkdirSync(join(stateHome, 'skills'), { recursive: true })
writeFileSync(join(stateHome, 'skills', '.skill-lock.json'), JSON.stringify({
  version: 3,
  skills: {
    'agent-demo': {
      source: 'mattpocock/skills',
      sourceType: 'github',
      sourceUrl: 'https://github.com/mattpocock/skills.git',
      pluginName: 'mattpocock-skills',
      commit: '9169c92c5e536f285f006f878095963b4afc675e',
      installedAt: '2026-12-02T21:56:00.213Z',
    },
  },
}), 'utf8')
process.env.XDG_STATE_HOME = stateHome

const routes = new Map()
const events = []
const listeners = new Map()
const versions = new Map()
const fakeFs = {
  async resolve(path) { return { displayPath: path, targetKey: path } },
  async stat(target) {
    if (!existsSync(target.displayPath)) return undefined
    return { version: `v${versions.get(target.displayPath) ?? 0}`, type: 'file' }
  },
  async readText(target) { return readFileSync(target.displayPath, 'utf8') },
  async writeText(target, text, options) {
    if (options === null || typeof options !== 'object' || !Number.isInteger(options.createMode)) {
      throw Object.assign(new Error('invalid write options'), { code: 'FS_INVALID_ARGUMENT' })
    }
    const expected = options.expected
    const current = `v${versions.get(target.displayPath) ?? 0}`
    if (expected && expected.kind === 'replaceIfVersion' && expected.version !== current) {
      throw Object.assign(new Error('stale'), { code: 'FS_STALE_VERSION' })
    }
    versions.set(target.displayPath, (versions.get(target.displayPath) ?? 0) + 1)
    writeFileSync(target.displayPath, text, 'utf8')
    return { operation: 'update', version: `v${versions.get(target.displayPath)}`, before: '', after: text }
  },
}
const scope = {
  get(name) {
    if (name === 'connection') {
      return {
        fetch: {
          register(route) {
            routes.set(route.path, route)
            return async () => routes.delete(route.path)
          },
        },
      }
    }
    if (name === 'workspaceRegistry') {
      return {
        list: () => [{ id: 'w', defaultEnvironmentId: 'env-w', title: 'Workspace' }],
        environments: { mainDirectory: (id) => (id === 'env-w' ? workspace : undefined) },
      }
    }
    if (name === 'configEditor') {
      return {
        configuration: () => [{
          entry: { options: { name: '@deepseek-ai/dsh-skill-filesystem', config: {} } },
          inherited: { includeDefaultRoots: true, customSkillDirs: [archiveRoot] },
          override: {},
        }],
      }
    }
    if (name === 'fs') return fakeFs
    return undefined
  },
  effect(fn) { return fn() },
  on(event, listener) {
    const list = listeners.get(event) ?? []
    list.push(listener)
    listeners.set(event, list)
    return () => listeners.set(event, (listeners.get(event) ?? []).filter((entry) => entry !== listener))
  },
  emit(...args) {
    events.push(args)
    for (const listener of listeners.get(args[0]) ?? []) listener(...args.slice(1))
  },
  logger: { warn: (...args) => console.warn('warn:', ...args) },
}
const ctx = { ...scope, inject(_deps, callback) { callback(scope) } }

apply(ctx)

function call(path, init) {
  const route = routes.get(path)
  if (!route) throw new Error(`route missing: ${path}`)
  return route.fetch(new Request(`http://127.0.0.1:1${path}`, init))
}

const inventoryResponse = await call('/api/dsh-skill-manager/inventory')
const inventory = await inventoryResponse.json()
if (inventoryResponse.status !== 200 || inventory.ok !== true) throw new Error(`inventory failed: ${JSON.stringify(inventory)}`)

// The response shape is a contract, not a convention: the same validator runs
// over the documented example in `npm run audit`.
const contractProblems = validateInventory(inventory)
if (contractProblems.length > 0) {
  throw new Error(`inventory violates lib/contracts.js:\n${contractProblems.join('\n')}`)
}
const registeredRoutes = [...routes.values()]
if (registeredRoutes.length !== Object.keys(ROUTES).length) {
  throw new Error(`expected ${Object.keys(ROUTES).length} registered routes, got ${registeredRoutes.length}`)
}
for (const route of Object.values(ROUTES)) {
  const hit = registeredRoutes.find((entry) => entry.path === route.path)
  if (!hit) throw new Error(`route not registered: ${route.path}`)
  if (!hit.methods.includes(route.method)) throw new Error(`route ${route.path} must accept ${route.method}, got ${hit.methods.join(',')}`)
}
console.log('ok the inventory response and route table satisfy lib/contracts.js')
if (inventory.skills.length !== 9) throw new Error(`expected 9 skills, got ${inventory.skills.length}`)
if (!inventory.roots.some((entry) => entry.source === 'project-dsh' && entry.exists)) throw new Error('missing project root')
if (!inventory.roots.some((entry) => entry.source === 'user-dsh')) throw new Error('missing user root')
if (!inventory.roots.some((entry) => entry.source === 'user-agents' && entry.exists)) throw new Error('missing user-agents root')
if (!inventory.skills.some((skill) => skill.path === real(agentsFile))) throw new Error('missing agents-home skill')
if (!inventory.roots.some((entry) => entry.source === 'custom' && entry.path === archiveRoot)) throw new Error('missing archive root')
if (!inventory.skills.some((skill) => skill.path === archiveFile)) throw new Error('missing packaged skill')
if (!inventory.warnings.some((warning) => warning.includes('broken.md'))) throw new Error('missing warning for a malformed skill')

const skillNames = new Set(inventory.skills.map((skill) => skill.name))
if (skillNames.has('system-user')) throw new Error('user-dsh must skip .system')
if (!skillNames.has('system-agent')) throw new Error('user-agents must include .system')
if (!skillNames.has('hidden-dot')) throw new Error('dot directories must be scanned')
if (!skillNames.has('dot-file')) throw new Error('dot flat files must be scanned')
if (!inventory.skills.some((skill) => skill.path === real(bigFile))) throw new Error('files above the old 1 MiB cap must be scanned')
if (skillNames.has('binary-skill')) throw new Error('binary files must be skipped')
if (skillNames.has('invalid-skill')) throw new Error('invalid UTF-8 files must be skipped')
if (!inventory.warnings.some((warning) => warning.includes('binary.md'))) throw new Error('missing binary-file warning')
if (!inventory.warnings.some((warning) => warning.includes('invalid.md'))) throw new Error('missing invalid-UTF-8 warning')
const shadowedAgent = inventory.skills.find((skill) => skill.path === real(agentsFile))
const shadowingUser = inventory.skills.find((skill) => skill.path === real(shadowUserFile))
if (!shadowedAgent || shadowedAgent.shadowed !== true) throw new Error('the lower-priority agent-demo copy must be marked shadowed')
if (!shadowingUser || shadowingUser.shadowed !== false) throw new Error('the higher-priority agent-demo copy must stay effective')
const shadowWarning = inventory.warnings.find((warning) => warning.includes('agent-demo'))
if (!shadowWarning) throw new Error('missing warning naming the shadowed skill')
if (!shadowWarning.includes(real(agentsFile)) || !shadowWarning.includes(real(shadowUserFile))) {
  throw new Error(`the shadow warning must name both the effective and the shadowed file: ${shadowWarning}`)
}
console.log('ok the shadow warning names the shadowed skill and the effective file')
if (linked && inventory.skills.filter((skill) => skill.name === 'flat-demo').length !== 1) {
  throw new Error('a symlinked skill alias must be deduplicated by realpath')
}
if (!inventory.skills.every((skill) => typeof skill.path === 'string' && skill.path.length > 0)) throw new Error('skills must carry their file paths')
const projectSkill = inventory.skills.find((skill) => skill.path === real(projectFile))
if (!projectSkill || !projectSkill.project || projectSkill.project.path !== workspace) throw new Error('project skills must carry their project root')
if (projectSkill.rootPath !== join(workspace, '.dsh', 'skills')) throw new Error('project skills must carry their scan root')
if (typeof projectSkill.rootDisplayPath !== 'string' || projectSkill.rootDisplayPath.length === 0) throw new Error('skills must carry their display root')
if (projectSkill.descriptionWordCount !== 3 || projectSkill.wordCount !== 8) {
  throw new Error(`word counts must split the description and whole SKILL.md: ${JSON.stringify({
    descriptionWordCount: projectSkill.descriptionWordCount,
    wordCount: projectSkill.wordCount,
  })}`)
}
if (countWords('用playwright在浏览器里打开页面') <= 1) {
  throw new Error('Chinese text without spaces must still be segmented into words')
}
if (countWords('--- ... ---') !== 0) throw new Error('punctuation and symbols must not count as words')
console.log('ok word counts use Chinese-aware segmentation')
const userSkill = inventory.skills.find((skill) => skill.path === real(userFile))
if (!userSkill || userSkill.project !== undefined) throw new Error('user-level skills must not carry a project root')

// Classification is the host's job: every root and skill arrives with the page
// fields, and the archive root is bundled/read-only even though its provider
// source is custom.
if (!inventory.roots.every((root) => typeof root.displaySource === 'string'
  && typeof root.displayRank === 'number'
  && typeof root.readOnly === 'boolean'
  && root.group && typeof root.group.key === 'string')) {
  throw new Error('every root must carry displaySource/displayRank/readOnly/group')
}
if (!inventory.skills.every((skill) => typeof skill.displaySource === 'string'
  && typeof skill.displayRank === 'number'
  && typeof skill.readOnly === 'boolean'
  && skill.group && typeof skill.group.key === 'string')) {
  throw new Error('every skill must carry displaySource/displayRank/readOnly/group')
}
const projectRootEntry = inventory.roots.find((root) => root.source === 'project-dsh')
if (!projectRootEntry || projectRootEntry.displayRank !== 100 || projectRootEntry.rank !== 100) {
  throw new Error('a project root must keep provider rank separate from display rank')
}
const userRootEntry = inventory.roots.find((root) => root.source === 'user-dsh')
if (!userRootEntry || userRootEntry.displayRank !== 10 || userRootEntry.rank !== 400) {
  throw new Error('a user root must display first while keeping its provider rank')
}
const archiveRootEntry = inventory.roots.find((root) => root.source === 'custom')
if (!archiveRootEntry || archiveRootEntry.displaySource !== 'bundled' || archiveRootEntry.readOnly !== true) {
  throw new Error('an archive root must be classified as bundled and read-only')
}
if (archiveRootEntry.group.key !== 'source:bundled' || archiveRootEntry.group.kind !== 'source') {
  throw new Error('an archive root must join the bundled source group')
}
if (projectSkill.displaySource !== 'project-dsh' || projectSkill.displayRank !== 100 || projectSkill.readOnly !== false) {
  throw new Error('a project skill must carry its classified display fields')
}
if (projectSkill.group.kind !== 'project' || projectSkill.group.path !== workspace) {
  throw new Error('a project skill must carry its project group')
}
if (userSkill.displayRank !== 10 || userSkill.group.key !== 'source:user-dsh') {
  throw new Error('a user skill must carry its source group')
}
const packagedSkill = inventory.skills.find((skill) => skill.path === archiveFile)
if (!packagedSkill || packagedSkill.displaySource !== 'bundled' || packagedSkill.readOnly !== true) {
  throw new Error('a packaged skill must be bundled and read-only')
}
if (packagedSkill.group.key !== 'source:bundled') throw new Error('a packaged skill must join the bundled group')
console.log('ok roots and skills arrive with host classification')

// A skill the skills CLI installed carries the repository it came from; a
// hand-copied one does not.
const registeredSkill = inventory.skills.find((skill) => skill.path === real(agentsFile))
if (!registeredSkill || !registeredSkill.registry) throw new Error('a registered skill must carry its source')
if (registeredSkill.registry.source !== 'mattpocock/skills') throw new Error(`wrong registry source: ${JSON.stringify(registeredSkill.registry)}`)
if (registeredSkill.registry.sourceUrl !== 'https://github.com/mattpocock/skills.git') throw new Error('the registry source url is missing')
if (registeredSkill.registry.pluginName !== 'mattpocock-skills') throw new Error('the registry plugin name is missing')
if (registeredSkill.registry.scope !== 'global') throw new Error('a global skill must be scoped to the global lock')
if (inventory.skills.some((skill) => skill.name === 'flat-demo' && skill.registry !== undefined)) {
  throw new Error('a hand-copied skill must not carry a registry source')
}
console.log('ok registered skills carry the repository they were installed from')
console.log('ok inventory lists all roots, hidden entries, large files, and realpath identities')

// The page lists what the last scan returned, but a skill may appear while the
// page is open. A missed index lookup rebuilds once instead of answering 404.
const lateFile = join(userHome, 'skills', 'late-skill.md')
writeFileSync(lateFile, '---\nname: late-skill\ndescription: Added after the scan\n---\nBody\n', 'utf8')
const lateToggleResponse = await call('/api/dsh-skill-manager/invocation', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ path: real(lateFile), userInvocable: false }),
})
const lateToggle = await lateToggleResponse.json()
if (lateToggleResponse.status !== 200 || lateToggle.ok !== true) {
  throw new Error(`a skill created after the scan must still be toggleable: ${JSON.stringify(lateToggle)}`)
}
if (!readFileSync(lateFile, 'utf8').includes('user-invocable: false')) throw new Error('late skill was not written')
console.log('ok a skill created after the scan is found without a refresh')

const toggleResponse = await call('/api/dsh-skill-manager/invocation', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ path: projectSkill.path, modelInvocable: false }),
})
const toggle = await toggleResponse.json()
if (toggleResponse.status !== 200 || toggle.ok !== true) throw new Error(`toggle failed: ${JSON.stringify(toggle)}`)
if (toggle.invocation.modelInvocable !== false || toggle.invocation.userInvocable !== true) throw new Error('wrong invocation result')
const written = readFileSync(projectFile, 'utf8')
if (!written.includes('disable-model-invocation: true')) throw new Error('frontmatter not written')
if (!written.endsWith('---\nBody\n')) throw new Error('body changed')
if (events.length === 0) throw new Error('no fs/observed invalidation emitted')
console.log('ok invocation rewrite writes only the key and emits invalidation')

const restoreResponse = await call('/api/dsh-skill-manager/invocation', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ path: projectSkill.path, modelInvocable: true }),
})
const restore = await restoreResponse.json()
if (!restore.ok || restore.invocation.modelInvocable !== true) throw new Error('restore failed')
if (readFileSync(projectFile, 'utf8').includes('disable-model-invocation')) throw new Error('restore left the key')
console.log('ok restoring removes the key')

const archiveOriginal = readFileSync(archiveFile, 'utf8')
const archiveResponse = await call('/api/dsh-skill-manager/invocation', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ path: archiveFile, modelInvocable: false }),
})
const archiveResult = await archiveResponse.json()
if (archiveResponse.status !== 403 || archiveResult.code !== 'read_only_source') {
  throw new Error(`archive skill write should be rejected, got ${archiveResponse.status} ${JSON.stringify(archiveResult)}`)
}
if (readFileSync(archiveFile, 'utf8') !== archiveOriginal) throw new Error('archive skill file was modified')
console.log('ok skills inside an .asar path are rejected as read-only')

const unknownResponse = await call('/api/dsh-skill-manager/invocation', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ path: join(root, 'not-a-skill.md'), modelInvocable: false }),
})
const unknown = await unknownResponse.json()
if (unknownResponse.status !== 404 || unknown.code !== 'skill_not_found') throw new Error(`expected skill_not_found, got ${JSON.stringify(unknown)}`)
console.log('ok unknown paths are rejected')

// A JSON array is well-formed but not a request body; it must not be reported
// as invalid JSON, or the two 400 causes stay indistinguishable.
const arrayBodyResponse = await call('/api/dsh-skill-manager/invocation', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: '[]',
})
const arrayBody = await arrayBodyResponse.json()
if (arrayBodyResponse.status !== 400 || arrayBody.code !== 'invalid_body' || !arrayBody.message.includes('JSON object')) {
  throw new Error(`a JSON array body must be rejected as a non-object: ${JSON.stringify(arrayBody)}`)
}
const brokenJsonResponse = await call('/api/dsh-skill-manager/invocation', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: '{"path":',
})
const brokenJson = await brokenJsonResponse.json()
if (brokenJsonResponse.status !== 400 || brokenJson.code !== 'invalid_body' || !brokenJson.message.includes('not valid JSON')) {
  throw new Error(`malformed JSON must stay distinguishable from a non-object body: ${JSON.stringify(brokenJson)}`)
}
console.log('ok non-object and malformed bodies report separate reasons')

const revealUnknown = await call('/api/dsh-skill-manager/reveal', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ path: join(root, 'elsewhere') }),
})
if (revealUnknown.status !== 403) throw new Error(`expected 403 for a non-root folder, got ${revealUnknown.status}`)
console.log('ok reveal rejects non-root folders')

// An archive root is a real scan root but has no folder to open: the route
// must answer 422 before spawning the file manager (which would open Explorer
// on this machine).
const revealArchive = await call('/api/dsh-skill-manager/reveal', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ path: archiveRoot }),
})
const revealArchiveBody = await revealArchive.json()
if (revealArchive.status !== 422 || revealArchiveBody.code !== 'unsupported_root') {
  throw new Error(`an archive root must be rejected as unsupported, got ${revealArchive.status} ${JSON.stringify(revealArchiveBody)}`)
}
console.log('ok reveal refuses a directory inside the installation archive')

for (const [name, value] of previousEnv) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}
rmSync(root, { recursive: true, force: true })
console.log('all host route checks passed')
