/**
 * Update checks and updates (`lib/skill-updates.js`).
 *
 * Covers: parsing `skills check` output, scope collection from lock files,
 * the CLI runner's argument guard, the backup → update → restore cycle of the
 * two invocation keys, and both upstream transports (git first, the REST API
 * as the fallback) plus the rule that decides which one answers. Nothing is
 * started here: every test injects a fake CLI runner, a fake git or a fake
 * HTTP client, so the suite stays offline and never touches a real skill
 * directory.
 */

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSkillFile } from '../lib/skill-file.js'
import { createGitRunner } from '../lib/git.js'
import { createUpstreamProbe } from '../lib/upstream.js'
import { createApiProbe } from '../lib/upstream-api.js'
import { createGitProbe } from '../lib/upstream-git.js'
import {
  collectRegistry,
  collectScopes,
  createCliRunner,
  createSkillUpdates,
  globalLockPath,
  parseCheckOutput,
  readLock,
  registryEntryOf,
} from '../lib/skill-updates.js'

const root = mkdtempSync(join(tmpdir(), 'dsh-skill-manager-updates-'))

/* -------------------------------------------------------------------------- */
/* parseCheckOutput                                                            */
/* -------------------------------------------------------------------------- */

const sample = [
  '[31;1mnpm notice run something[0m',
  'Checking for skill updates…',
  '',
  'Fetching 2 sources…',
  'Checking skills from source: nagi-studio/skills',
  '  1 new skill available from nagi-studio/skills: grill',
  'Checking skills from source: mattpocock/skills',
  '  25 new skills available from mattpocock/skills: implement-spec, implement, and 23 more',
  '↑ architect has an update',
  '↑ checkup has an update',
  '↑ architect has an update',
  '',
  '2 skill(s) can be updated; run npx skills update to install',
].join('\r\n')

const parsed = parseCheckOutput(sample)
assert.deepEqual(parsed.updates, ['architect', 'checkup'], 'update lines are collected once, in order')
assert.equal(parsed.newSkills.length, 2, 'both new-skill hints are parsed')
assert.equal(parsed.newSkills[0].source, 'nagi-studio/skills')
assert.equal(parsed.newSkills[0].total, 1)
assert.deepEqual(parsed.newSkills[0].names, ['grill'])
assert.equal(parsed.newSkills[1].total, 25)
assert.deepEqual(parseCheckOutput('').updates, [], 'empty output means no updates')
assert.deepEqual(parseCheckOutput('No skills to check').updates, [], 'unrelated output means no updates')
console.log('ok check output parsing')

/* -------------------------------------------------------------------------- */
/* scopes                                                                      */
/* -------------------------------------------------------------------------- */

const home = join(root, 'home')
const agentsHome = join(home, '.agents')
mkdirSync(join(agentsHome, 'skills'), { recursive: true })
writeFileSync(globalLockPath({ env: {}, home }), JSON.stringify({
  skills: { architect: { source: 'nagi-studio/skills' }, checkup: { source: 'nagi-studio/skills' } },
}), 'utf8')

const projectA = join(root, 'project-a')
const projectB = join(root, 'project-b')
mkdirSync(join(projectA, '.agents', 'skills'), { recursive: true })
mkdirSync(projectB, { recursive: true })
writeFileSync(join(projectA, 'skills-lock.json'), JSON.stringify({ version: 1, skills: { 'demo-skill': { source: 'owner/repo' } } }), 'utf8')
// projectB has no lock file, so it must not become a scope.

const scopes = collectScopes({ projects: [projectA, projectB, projectA], agentsHome, env: {}, home })
assert.deepEqual(scopes.map((scope) => scope.kind), ['global', 'project'], 'global first, then locked projects only')
assert.deepEqual(scopes[0].tracked, ['architect', 'checkup'])
assert.equal(scopes[0].skillsDir, join(agentsHome, 'skills'))
assert.equal(scopes[1].label, projectA)
assert.deepEqual(scopes[1].tracked, ['demo-skill'])
assert.equal(scopes[1].skillsDir, join(projectA, '.agents', 'skills'))
assert.equal(readLock(join(root, 'missing.json')).found, false, 'a missing lock is not an error')
assert.deepEqual(collectScopes({ projects: [], agentsHome, env: {}, home: join(root, 'empty-home') }), [],
  'no lock anywhere means no scope')
console.log('ok scope collection reads the global and project lock files')

/* -------------------------------------------------------------------------- */
/* registry (the source a skill was installed from)                          */
/* -------------------------------------------------------------------------- */

const registry = collectRegistry({
  roots: [{ path: join(agentsHome, 'skills') }],
  agentsHomes: [agentsHome],
  projects: [projectA],
  env: {},
  home,
})
const globalHit = registryEntryOf(registry, {
  name: 'architect',
  path: join(agentsHome, 'skills', 'architect', 'SKILL.md'),
  rootPath: join(agentsHome, 'skills'),
})
assert.ok(globalHit, 'a skill in the global lock directory must resolve to its entry')
assert.equal(globalHit.entry.source, 'nagi-studio/skills')
assert.equal(globalHit.scope, 'global')

const projectHit = registryEntryOf(registry, {
  name: 'demo-skill',
  path: join(projectA, '.agents', 'skills', 'demo-skill', 'SKILL.md'),
  rootPath: join(projectA, '.agents', 'skills'),
})
assert.ok(projectHit, 'a skill in a project lock directory must resolve to its entry')
assert.equal(projectHit.entry.source, 'owner/repo')
assert.equal(projectHit.scope, 'project')

// A hand-copied skill shares the directory but has no lock entry.
assert.equal(registryEntryOf(registry, {
  name: 'hand-copied',
  path: join(agentsHome, 'skills', 'hand-copied', 'SKILL.md'),
  rootPath: join(agentsHome, 'skills'),
}), undefined, 'a skill the CLI did not install has no source')

// The lock keys skills by name, but the directory may use another name.
const renamedHit = registryEntryOf(registry, {
  name: 'different-name',
  path: join(agentsHome, 'skills', 'architect', 'SKILL.md'),
  rootPath: join(agentsHome, 'skills'),
})
assert.ok(renamedHit, 'the directory name is used when the skill name does not match')
assert.equal(renamedHit.entry.source, 'nagi-studio/skills')

// A root outside every lock directory never resolves to a foreign entry.
assert.equal(registryEntryOf(registry, {
  name: 'architect',
  path: join(projectB, '.agents', 'skills', 'architect', 'SKILL.md'),
  rootPath: join(projectB, '.agents', 'skills'),
}), undefined, 'a root with no lock file has no source')
console.log('ok the registry resolves a skill to the repository it came from')

/* -------------------------------------------------------------------------- */
/* runner argument guard                                                       */
/* -------------------------------------------------------------------------- */

const runner = createCliRunner({
  spawnFn: () => { throw new Error('must not spawn for a refused argument') },
  tempDir: root,
})
const refused = await runner(['-y', 'skills@latest', 'update', 'a b; rm -rf /'], { timeoutMs: 1000 })
assert.equal(refused.ok, false)
assert.equal(refused.code, 'invalid_argument', 'an unsafe argument never reaches a shell')
console.log('ok the CLI runner refuses unsafe arguments')

/* -------------------------------------------------------------------------- */
/* check                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The real skill-file writer without a host `fs` service, so the restore path
 * exercises the same Node fallback the plugin uses when the service is absent.
 * Only the calls are recorded on top of it.
 */
function recordingEditor() {
  const calls = []
  const editor = createSkillFile({
    get: () => undefined,
    emit: () => {},
    logger: { warn() {} },
  })
  return {
    calls,
    async updateInvocation(path, requested, options) {
      calls.push({ path, requested, options })
      return await editor.updateInvocation(path, requested, options)
    },
  }
}

const versionCalls = []
const checkRunner = async (args) => {
  versionCalls.push(args)
  if (args.includes('--version')) return { ok: true, code: 0, output: 'npm notice\n1.10.1\n' }
  return { ok: true, code: 1, output: sample }
}
const checkService = createSkillUpdates({
  runCli: checkRunner,
  editor: recordingEditor(),
  backupRoot: join(root, 'backups'),
})
const report = await checkService.check(scopes)
assert.equal(report.ok, true)
assert.equal(report.cli.available, true)
assert.equal(report.cli.version, '1.10.1', 'the npm notice line is not part of the version')
assert.equal(report.total, 2, 'only names a scope tracks count towards the total')
assert.deepEqual(report.scopes[0].updates, ['architect', 'checkup'])
assert.deepEqual(report.scopes[1].updates, [], 'a name the lock does not track is dropped')
assert.deepEqual(versionCalls[0], ['-y', 'skills@latest', '--version'])
assert.equal(versionCalls.filter((args) => args.includes('--version')).length, 1,
  'the version is asked for once even though both scopes need it')
const checkCalls = versionCalls.filter((args) => args.includes('check')).map((args) => args.join(' '))
assert.equal(checkCalls.length, 2, 'each scope gets its own check')
assert.ok(checkCalls.some((line) => line.endsWith(' -g')), 'the global scope checks globally')
assert.ok(checkCalls.some((line) => line.endsWith(' -p')), 'the project scope checks in its repository')

const unavailable = createSkillUpdates({
  runCli: async () => ({ ok: false, code: 'cli_unavailable', output: '', message: 'ENOENT' }),
  editor: recordingEditor(),
  backupRoot: join(root, 'backups'),
})
const unavailableReport = await unavailable.check(scopes)
assert.equal(unavailableReport.ok, false)
assert.equal(unavailableReport.code, 'cli_unavailable')
console.log('ok check reports per-scope updates and a missing CLI')

/* -------------------------------------------------------------------------- */
/* apply                                                                       */
/* -------------------------------------------------------------------------- */

const globalSkillDir = join(agentsHome, 'skills', 'architect')
mkdirSync(globalSkillDir, { recursive: true })
const globalSkillFile = join(globalSkillDir, 'SKILL.md')
const originalText = '---\nname: architect\ndescription: Demo\ndisable-model-invocation: true\n---\nBody\n'
writeFileSync(globalSkillFile, originalText, 'utf8')
writeFileSync(join(globalSkillDir, 'reference.md'), 'local note\n', 'utf8')

const projectSkillDir = join(projectA, '.agents', 'skills', 'demo-skill')
mkdirSync(projectSkillDir, { recursive: true })
writeFileSync(join(projectSkillDir, 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo\n---\nBody\n', 'utf8')

const applyRunnerCalls = []
const applyRunner = async (args, options) => {
  applyRunnerCalls.push({ args, options })
  if (args.includes('--version')) return { ok: true, code: 0, output: '1.10.1\n' }
  // Simulate a reinstall: the folder is replaced by the upstream version,
  // which knows nothing about the local invocation keys.
  if (args.includes('architect')) {
    writeFileSync(globalSkillFile, '---\nname: architect\ndescription: Demo upstream\n---\nUpstream body\n', 'utf8')
    rmSync(join(globalSkillDir, 'reference.md'), { force: true })
  }
  return { ok: true, code: 0, output: 'updated' }
}
const editor = recordingEditor()
const applyService = createSkillUpdates({
  runCli: applyRunner,
  editor,
  backupRoot: join(root, 'backups'),
  now: () => new Date('2026-01-02T03:04:05.678Z'),
})
const applied = await applyService.apply(scopes, { names: ['architect', 'demo-skill', 'not-tracked'] })
assert.equal(applied.ok, true, JSON.stringify(applied))
assert.equal(applied.results.length, 2, 'one result per scope that tracks a requested name')

const globalResult = applied.results.find((result) => result.kind === 'global')
assert.deepEqual(globalResult.requested, ['architect'])
assert.deepEqual(globalResult.updated, ['architect'])
assert.deepEqual(globalResult.restored, ['architect'], 'the switched-off key is rewritten after the reinstall')
assert.deepEqual(globalResult.restoreFailures, [])
assert.equal(editor.calls.length, 1, 'only a file whose state changed is rewritten')
assert.deepEqual(editor.calls[0].requested, { modelInvocable: false, userInvocable: true })
assert.equal(editor.calls[0].options.writableRoot, join(agentsHome, 'skills'))

// The backup holds the pre-update folder, including the file the update removed.
const backupDir = join(globalResult.backupRoot, 'global', 'architect')
assert.ok(existsSync(join(backupDir, 'SKILL.md')), 'the skill file is backed up')
assert.equal(readFileSync(join(backupDir, 'SKILL.md'), 'utf8'), originalText, 'the backup is the pre-update content')
assert.ok(existsSync(join(backupDir, 'reference.md')), 'sibling files are backed up too')
assert.match(readFileSync(globalSkillFile, 'utf8'), /disable-model-invocation: true/, 'the restored key is on disk')

// A skill whose state already matches is not rewritten again.
const projectResult = applied.results.find((result) => result.kind === 'project')
assert.deepEqual(projectResult.updated, ['demo-skill'])
assert.deepEqual(projectResult.restored, [], 'an untouched default state needs no rewrite')

const updateCall = applyRunnerCalls.find((call) => call.args.includes('update'))
assert.deepEqual(updateCall.args, ['-y', 'skills@latest', 'update', '-g', '-y', 'architect'])
assert.equal(updateCall.options.cwd, undefined, 'the global scope runs without a project cwd')
const projectCall = applyRunnerCalls.filter((call) => call.args.includes('update'))[1]
assert.equal(projectCall.options.cwd, projectA, 'a project scope runs inside its repository')

const rejected = await applyService.apply(scopes, { names: ['architect; rm -rf /'] })
assert.equal(rejected.ok, false)
assert.equal(rejected.code, 'invalid_request', 'a shell-unsafe name is refused before anything runs')
const empty = await applyService.apply(scopes, { names: [] })
assert.equal(empty.code, 'invalid_request', 'an empty name list is refused')
console.log('ok apply backs up, updates and restores the invocation keys')

/* -------------------------------------------------------------------------- */
/* upstream verification                                                       */
/* -------------------------------------------------------------------------- */

/**
 * A lock entry as the CLI writes it.
 *
 * `skillFolderHash` is the installed fingerprint: a 64-hex content hash for
 * most skills, a 40-hex git tree SHA for the ones the CLI pinned as trees.
 * The CLI compares the upstream folder tree SHA against that value, so only
 * the 40-hex entries can be judged by the CLI's own comparison.
 */
function githubEntry({ hash, commit, skillPath }) {
  return {
    sourceType: 'github',
    source: 'owner/repo',
    skillPath,
    skillFolderHash: hash,
    commit,
  }
}

const verifyHome = join(root, 'verify-home')
const verifyAgentsHome = join(verifyHome, '.agents')
mkdirSync(join(verifyAgentsHome, 'skills'), { recursive: true })
writeFileSync(globalLockPath({ env: {}, home: verifyHome }), JSON.stringify({
  skills: {
    architect: githubEntry({ hash: 'a'.repeat(64), commit: '1'.repeat(40), skillPath: 'skills/architect/SKILL.md' }),
    team: githubEntry({ hash: 'b'.repeat(40), commit: '2'.repeat(40), skillPath: 'skills/team/SKILL.md' }),
  },
}), 'utf8')
const verifyScopes = collectScopes({ projects: [], agentsHome: verifyAgentsHome, env: {}, home: verifyHome })

const flaggedOutput = '\u2191 architect has an update\r\n\u2191 team has an update\r\n'
const verifyRunner = async (args) => {
  if (args.includes('--version')) return { ok: true, code: 0, output: '1.10.1\n' }
  return { ok: true, code: 1, output: flaggedOutput }
}

// The direct path: every tracked skill can be looked up, so the CLI is not
// started at all and the answers come from the sources.
const cliCalls = []
const noCliRunner = async (args) => {
  cliCalls.push(args)
  throw new Error('the CLI must not run when every source answers')
}
const probed = []
const directService = createSkillUpdates({
  runCli: noCliRunner,
  editor: recordingEditor(),
  backupRoot: join(root, 'backups'),
  probeUpstream: async ({ name }) => {
    probed.push(name)
    return { status: name === 'team' ? 'changed' : 'unchanged' }
  },
})
const directReport = await directService.check(verifyScopes)
assert.equal(cliCalls.length, 0, 'a check whose sources answer never starts the CLI')
assert.deepEqual([...probed].sort(), ['architect', 'team'],
  'every tracked skill is compared, not only the ones the CLI would have flagged')
assert.deepEqual(directReport.scopes[0].updates, ['team'],
  'a skill whose upstream did not change is not reported as an update')
assert.equal(directReport.total, 1, 'the total counts the changed skills only')
assert.deepEqual(directReport.scopes[0].unverified, [], 'a decided lookup leaves nothing unverified')
assert.deepEqual(directReport.scopes[0].newSkills, [], 'the direct path asks the CLI for no new-skill hints')
assert.equal(directReport.cli.available, undefined, 'the direct path does not probe the CLI')
console.log('ok the sources answer the check without starting the CLI')

// A scope with a skill whose source cannot be looked up falls back to the CLI.
const mixedHome = join(root, 'mixed-home')
const mixedAgents = join(mixedHome, '.agents')
mkdirSync(join(mixedAgents, 'skills'), { recursive: true })
writeFileSync(globalLockPath({ env: {}, home: mixedHome }), JSON.stringify({
  skills: {
    architect: githubEntry({ hash: 'a'.repeat(64), commit: '1'.repeat(40), skillPath: 'skills/architect/SKILL.md' }),
    // No skillPath, so no folder can be compared upstream: only the CLI can
    // say whether this one moved.
    local: { sourceType: 'github', source: 'owner/repo', commit: '3'.repeat(40) },
  },
}), 'utf8')
const mixedScopes = collectScopes({ projects: [], agentsHome: mixedAgents, env: {}, home: mixedHome })
const mixedProbed = []
const mixedService = createSkillUpdates({
  runCli: async (args) => {
    if (args.includes('--version')) return { ok: true, code: 0, output: '1.10.1\n' }
    return {
      ok: true,
      code: 1,
      output: '\u2191 architect has an update\r\n\u2191 local has an update\r\n',
    }
  },
  editor: recordingEditor(),
  backupRoot: join(root, 'backups'),
  probeUpstream: async ({ name }) => {
    mixedProbed.push(name)
    return { status: 'unchanged' }
  },
})
const mixedReport = await mixedService.check(mixedScopes)
assert.deepEqual(mixedProbed, ['architect'], 'only the skill whose folder is known is looked up')
assert.deepEqual(mixedReport.scopes[0].updates, ['local'],
  'a skill no source can answer for keeps the CLI verdict; a stale content-hash flag is dropped')
assert.equal(mixedReport.cli.available, true, 'the fallback reports the CLI it used')
console.log('ok a skill whose source cannot be looked up is decided by the CLI')

// A lookup that cannot decide hands the scope back to the CLI and marks the
// skill as unverified instead of hiding it.
const unknownService = createSkillUpdates({
  runCli: verifyRunner,
  editor: recordingEditor(),
  backupRoot: join(root, 'backups'),
  probeUpstream: async () => ({ status: 'unknown' }),
})
const unknownReport = await unknownService.check(verifyScopes)
assert.deepEqual(unknownReport.scopes[0].updates, ['architect', 'team'],
  'an undecided lookup keeps the skill on the list')
assert.deepEqual(unknownReport.scopes[0].unverified, ['architect'],
  'the skill that could not be decided is marked as unverified')
console.log('ok a skill that could not be checked stays on the list and is marked')

const changedService = createSkillUpdates({
  runCli: verifyRunner,
  editor: recordingEditor(),
  backupRoot: join(root, 'backups'),
  probeUpstream: async () => ({ status: 'changed' }),
})
const changedReport = await changedService.check(verifyScopes)
assert.deepEqual(changedReport.scopes[0].updates, ['architect', 'team'],
  'a skill whose upstream really moved is still reported')
assert.deepEqual(changedReport.scopes[0].unverified, [], 'a decided lookup leaves nothing unverified')
console.log('ok a flagged skill whose upstream moved is kept')

const failingService = createSkillUpdates({
  runCli: verifyRunner,
  editor: recordingEditor(),
  backupRoot: join(root, 'backups'),
  probeUpstream: async () => { throw new Error('network is down') },
})
const failingReport = await failingService.check(verifyScopes)
assert.deepEqual(failingReport.scopes[0].updates, ['architect', 'team'],
  'a lookup that failed keeps the skill on the list')
assert.deepEqual(failingReport.scopes[0].unverified, ['architect'],
  'a lookup that threw is marked as unverified')
console.log('ok a lookup that throws is treated as undecided')

/* -------------------------------------------------------------------------- */
/* upstream lookup: the REST fallback                                          */
/* -------------------------------------------------------------------------- */

/**
 * A stand-in for the GitHub API.
 *
 * The lookup asks for the commit a ref points at, and for the tree of a ref
 * or a commit when the commit alone does not answer the question. The tree
 * carries the SHA of every folder, which is what a skill folder is compared
 * by.
 */
function fakeGithub({ head, trees = {}, fail = false }) {
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push({ url, options })
    if (fail) return { ok: false, status: 403, json: async () => ({}) }
    if (url.includes('/commits?')) {
      return { ok: true, status: 200, json: async () => [{ sha: head }] }
    }
    const ref = Object.keys(trees).find((candidate) => url.includes(`/trees/${encodeURIComponent(candidate)}?`))
    if (ref === undefined) return { ok: false, status: 404, json: async () => ({}) }
    const tree = trees[ref]
    return {
      ok: true,
      status: 200,
      json: async () => ({
        sha: tree.sha,
        tree: tree.folders.map((folder) => ({ type: 'tree', path: folder.path, sha: folder.sha })),
      }),
    }
  }
  return { calls, fetchImpl }
}

const commitSha = 'c'.repeat(40)
const probeEntry = {
  sourceType: 'github',
  source: 'owner/repo',
  skillPath: 'skills/architect/SKILL.md',
  commit: commitSha,
}

const stillThere = fakeGithub({ head: commitSha })
const stillProbe = createApiProbe({ env: {}, fetchImpl: stillThere.fetchImpl })
const stillResult = await stillProbe({ name: 'architect', entry: probeEntry })
assert.equal(stillResult.status, 'unchanged', 'a repository that still points at the installed commit did not change')
assert.equal(stillThere.calls.filter((call) => call.url.includes('/git/trees/')).length, 0,
  'the cheap question is asked first, the trees are not fetched at all')

const movedUpstream = fakeGithub({
  head: 'd'.repeat(40),
  trees: {
    HEAD: { sha: 'tree-2', folders: [{ path: 'skills/architect', sha: 'folder-2' }] },
    [commitSha]: { sha: 'tree-1', folders: [{ path: 'skills/architect', sha: 'folder-1' }] },
  },
})
const movedProbe = createApiProbe({ env: {}, fetchImpl: movedUpstream.fetchImpl })
const movedResult = await movedProbe({ name: 'architect', entry: probeEntry })
assert.equal(movedResult.status, 'changed', 'a different folder tree upstream means the skill moved')

const folderSame = fakeGithub({
  head: 'd'.repeat(40),
  trees: {
    HEAD: { sha: 'tree-2', folders: [{ path: 'skills/architect', sha: 'folder-1' }] },
    [commitSha]: { sha: 'tree-1', folders: [{ path: 'skills/architect', sha: 'folder-1' }] },
  },
})
const folderSameProbe = createApiProbe({ env: {}, fetchImpl: folderSame.fetchImpl })
const folderSameResult = await folderSameProbe({ name: 'architect', entry: probeEntry })
assert.equal(folderSameResult.status, 'unchanged',
  'a repository that moved without touching the skill folder did not change the skill')

const limitedProbe = createApiProbe({
  env: {},
  fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({}) }),
})
const limitedResult = await limitedProbe({ name: 'architect', entry: probeEntry })
assert.equal(limitedResult.status, 'unknown', 'a repository that cannot be read leaves the skill undecided')
assert.equal(limitedResult.reason, 'rate_limited', 'the API refusing the request for too many calls is told apart')

const tokenProbe = createApiProbe({ env: { GITHUB_TOKEN: 'secret-token' }, fetchImpl: stillThere.fetchImpl })
await tokenProbe({ name: 'architect', entry: probeEntry })
const authorized = stillThere.calls.find((call) => call.options?.headers?.Authorization !== undefined)
assert.ok(authorized, 'a configured token is sent to the API')
assert.equal(authorized.options.headers.Authorization, 'Bearer secret-token')
console.log('ok the REST lookup compares the skill folder at the installed commit and at the ref')

/* -------------------------------------------------------------------------- */
/* upstream lookup: git                                                        */
/* -------------------------------------------------------------------------- */

/**
 * A stand-in for git.
 *
 * `ls-remote` reports the commit a ref points at, `fetch` records the commits
 * it was asked for, and `rev-parse <commit>:<folder>` answers with the tree
 * SHA the `trees` table holds for that folder (an empty folder is the root
 * tree). Nothing touches the disk or the network, so the suite stays offline.
 */
function fakeGit({ head = installedSha, trees = {}, failure } = {}) {
  const calls = []
  const runGit = async (args, options = {}) => {
    calls.push({ args, options })
    if (failure === 'missing') {
      return { ok: false, code: null, stdout: '', stderr: '', spawnError: true, missing: true, message: 'spawn git ENOENT' }
    }
    if (args[0] === 'ls-remote') {
      if (failure === 'unreachable') return { ok: false, code: 128, stdout: '', stderr: 'fatal: unable to access' }
      const ref = args[2]
      const name = ref === 'HEAD' ? 'HEAD' : `refs/heads/${ref}`
      return { ok: true, code: 0, stdout: `${head}\t${name}\n`, stderr: '' }
    }
    if (args[0] === 'init' || args[0] === 'remote') return { ok: true, code: 0, stdout: '', stderr: '' }
    const command = args.slice(2)
    if (command[0] === 'fetch') {
      if (failure === 'fetch') return { ok: false, code: 128, stdout: '', stderr: 'fatal: could not fetch' }
      return { ok: true, code: 0, stdout: '', stderr: '' }
    }
    if (command[0] === 'rev-parse') {
      const expression = command[command.length - 1]
      const match = /^([0-9a-f]{40})(?:\^\{tree}|:(.*))$/.exec(expression)
      const tree = trees[match?.[1]]?.[match?.[2] ?? '']
      if (tree === undefined) return { ok: false, code: 128, stdout: '', stderr: 'fatal: path does not exist' }
      return { ok: true, code: 0, stdout: `${tree}\n`, stderr: '' }
    }
    throw new Error(`unexpected git command: ${args.join(' ')}`)
  }
  return {
    calls,
    runGit,
    count: (predicate) => calls.filter(predicate).length,
  }
}

const gitTemp = join(root, 'git-temp')
const installedSha = '1'.repeat(40)
const movedSha = '2'.repeat(40)
// Tree SHAs, in the shape `rev-parse` answers with: the transport refuses
// anything that is not an object id, so the fake has to speak the real format.
const treeA = 'a'.repeat(40)
const treeB = 'b'.repeat(40)
const treeC = 'c'.repeat(40)
const treeD = 'd'.repeat(40)

function gitEntry(overrides = {}) {
  return {
    sourceType: 'github',
    source: 'owner/repo',
    sourceUrl: 'https://github.com/owner/repo.git',
    skillPath: 'skills/architect/SKILL.md',
    commit: installedSha,
    ...overrides,
  }
}

const stillGit = fakeGit({ head: installedSha })
const gitProbe = createGitProbe({ runGit: stillGit.runGit, tempDir: gitTemp })
const gitSame = await gitProbe({ entry: gitEntry() })
assert.equal(gitSame.status, 'unchanged', 'a source that still points at the installed commit did not change')
assert.equal(gitSame.reason, 'same_commit')
assert.equal(stillGit.count((call) => call.args[0] === 'ls-remote'), 1, 'one ls-remote answers the cheap question')
assert.equal(stillGit.count((call) => call.args.includes('fetch')), 0, 'a source that did not move is never cloned')
assert.equal(stillGit.calls[0].args[1], 'https://github.com/owner/repo.git', 'the lock sourceUrl is the clone URL')
console.log('ok a source at the installed commit costs one ls-remote and no clone')

const movedGit = fakeGit({
  head: movedSha,
  trees: {
    [installedSha]: { 'skills/architect': treeA },
    [movedSha]: { 'skills/architect': treeB },
  },
})
const movedGitProbe = createGitProbe({ runGit: movedGit.runGit, tempDir: gitTemp })
const movedGitResult = await movedGitProbe({ entry: gitEntry() })
assert.equal(movedGitResult.status, 'changed', 'a different folder tree upstream means the skill moved')
assert.equal(movedGitResult.reason, 'folder_moved')
assert.equal(movedGit.count((call) => call.args.includes('fetch')), 1, 'both commits arrive in one fetch')
assert.equal(movedGit.count((call) => call.args.includes('rev-parse')), 2, 'the two folder trees are compared')

const sameFolderGit = fakeGit({
  head: movedSha,
  trees: {
    [installedSha]: { 'skills/architect': treeA },
    [movedSha]: { 'skills/architect': treeA },
  },
})
const sameFolderResult = await createGitProbe({ runGit: sameFolderGit.runGit, tempDir: gitTemp })({ entry: gitEntry() })
assert.equal(sameFolderResult.status, 'unchanged',
  'a source that moved without touching the skill folder did not change the skill')
console.log('ok git compares the folder tree at the installed commit and at the ref')

// A second skill from the same source reuses the head and the working copy:
// the whole point of asking git instead of the metered API.
const sharedGit = fakeGit({
  head: movedSha,
  trees: {
    [installedSha]: { 'skills/architect': treeA, 'skills/author': treeC },
    [movedSha]: { 'skills/architect': treeB, 'skills/author': treeC },
  },
})
const sharedProbe = createGitProbe({ runGit: sharedGit.runGit, tempDir: gitTemp })
await sharedProbe({ entry: gitEntry() })
await sharedProbe({ entry: gitEntry({ skillPath: 'skills/author/SKILL.md' }) })
assert.equal(sharedGit.count((call) => call.args[0] === 'ls-remote'), 1, 'the commit of a source is asked for once')
assert.equal(sharedGit.count((call) => call.args.includes('fetch')), 1, 'the commits of a source are fetched once')
console.log('ok a second skill from the same source reuses the head and the working copy')

// Two skills of one source asked at the same time must still share the work:
// the check asks sources in parallel, and a second fetch into the same working
// copy would collide with git's own locks.
const parallelGit = fakeGit({
  head: movedSha,
  trees: {
    [installedSha]: { 'skills/architect': treeA, 'skills/author': treeC },
    [movedSha]: { 'skills/architect': treeB, 'skills/author': treeC },
  },
})
const parallelProbe = createGitProbe({ runGit: parallelGit.runGit, tempDir: gitTemp })
const [parallelFirst, parallelSecond] = await Promise.all([
  parallelProbe({ entry: gitEntry() }),
  parallelProbe({ entry: gitEntry({ skillPath: 'skills/author/SKILL.md' }) }),
])
assert.equal(parallelFirst.status, 'changed')
assert.equal(parallelSecond.status, 'unchanged')
assert.equal(parallelGit.count((call) => call.args[0] === 'ls-remote'), 1, 'concurrent skills of one source share the head')
assert.equal(parallelGit.count((call) => call.args.includes('fetch')), 1, 'concurrent skills of one source share the fetch')
console.log('ok concurrent skills of one source share the head and the fetch')

const rootFolderGit = fakeGit({
  head: movedSha,
  trees: {
    [installedSha]: { '': treeC },
    [movedSha]: { '': treeD },
  },
})
const rootFolderResult = await createGitProbe({ runGit: rootFolderGit.runGit, tempDir: gitTemp })({
  entry: gitEntry({ skillPath: 'SKILL.md' }),
})
assert.equal(rootFolderResult.status, 'changed', 'a skill at the repository root is compared as the root tree')

const noSourceUrlGit = fakeGit({ head: installedSha })
await createGitProbe({ runGit: noSourceUrlGit.runGit, tempDir: gitTemp })({
  entry: gitEntry({ sourceUrl: undefined }),
})
assert.equal(noSourceUrlGit.calls[0].args[1], 'https://github.com/owner/repo.git',
  'a lock entry without a URL gets the one the CLI would have cloned')

const enterpriseGit = fakeGit({ head: installedSha })
await createGitProbe({ runGit: enterpriseGit.runGit, tempDir: gitTemp, env: { GH_HOST: 'ghe.example.com' } })({
  entry: gitEntry({ sourceUrl: undefined }),
})
assert.equal(enterpriseGit.calls[0].args[1], 'https://ghe.example.com/owner/repo.git',
  'GH_HOST points the clone at the enterprise host')

const missingFolderGit = fakeGit({ head: movedSha, trees: { [installedSha]: { 'skills/architect': treeA } } })
const missingFolderResult = await createGitProbe({ runGit: missingFolderGit.runGit, tempDir: gitTemp })({ entry: gitEntry() })
assert.equal(missingFolderResult.status, 'unknown', 'a folder that is gone upstream leaves the skill undecided')
assert.equal(missingFolderResult.reason, 'folder_missing')

const unreachableGit = fakeGit({ failure: 'unreachable' })
const unreachableResult = await createGitProbe({ runGit: unreachableGit.runGit, tempDir: gitTemp })({ entry: gitEntry() })
assert.equal(unreachableResult.status, 'unknown', 'an unreachable source leaves the skill undecided')
assert.equal(unreachableResult.reason, 'unreachable')
assert.equal(unreachableGit.count((call) => call.args.includes('fetch')), 0, 'nothing is fetched without a head commit')

const fetchFailedGit = fakeGit({ head: movedSha, failure: 'fetch' })
const fetchFailedResult = await createGitProbe({ runGit: fetchFailedGit.runGit, tempDir: gitTemp })({ entry: gitEntry() })
assert.equal(fetchFailedResult.reason, 'fetch_failed', 'a failed fetch is a separate reason')

const noGit = fakeGit({ failure: 'missing' })
const noGitProbe = createGitProbe({ runGit: noGit.runGit, tempDir: gitTemp })
const noGitResult = await noGitProbe({ entry: gitEntry() })
assert.equal(noGitResult.reason, 'git_unavailable', 'a machine without git says so instead of guessing')
await noGitProbe({ entry: gitEntry({ skillPath: 'skills/author/SKILL.md' }) })
assert.equal(noGit.calls.length, 1, 'a missing git is not spawned again for every skill')

// The contract the transport relies on: a runner that cannot start git at all
// says so, instead of reporting an ordinary failed command.
const missingRunner = createGitRunner({
  tempDir: gitTemp,
  spawnFn: () => {
    const error = new Error('spawn git ENOENT')
    error.code = 'ENOENT'
    throw error
  },
})
const missingRun = await missingRunner(['--version'])
assert.equal(missingRun.missing, true, 'a missing git executable is told apart from a failed command')
console.log('ok git failures are told apart and never hide an update')

/* -------------------------------------------------------------------------- */
/* upstream lookup: which transport answers                                    */
/* -------------------------------------------------------------------------- */

/** A probe that records its calls, so a transport that was not needed is obvious. */
function countingProbe(result) {
  const calls = []
  const probe = async (context) => {
    calls.push(context)
    return typeof result === 'function' ? result(context) : result
  }
  return { calls, probe }
}

const gitAnswered = countingProbe({ status: 'unchanged' })
const apiUnused = countingProbe({ status: 'changed' })
const gitFirst = createUpstreamProbe({ env: {}, gitProbe: gitAnswered.probe, apiProbe: apiUnused.probe })
assert.equal((await gitFirst({ entry: gitEntry() })).status, 'unchanged', 'the git answer is used as it is')
assert.equal(apiUnused.calls.length, 0, 'an answer from git never spends the REST quota')
console.log('ok git answers first and the REST quota is not touched')

const gitMissing = countingProbe({ status: 'unknown', reason: 'git_unavailable' })
const apiReady = countingProbe({ status: 'unchanged' })
const fallback = createUpstreamProbe({ env: {}, gitProbe: gitMissing.probe, apiProbe: apiReady.probe })
assert.equal((await fallback({ entry: gitEntry() })).status, 'unchanged', 'a machine without git is served by the API')
assert.equal(apiReady.calls.length, 1)

const gitDown = countingProbe({ status: 'unknown', reason: 'unreachable' })
const apiSpare = countingProbe({ status: 'unchanged' })
const conservative = createUpstreamProbe({ env: {}, gitProbe: gitDown.probe, apiProbe: apiSpare.probe })
const conservativeResult = await conservative({ entry: gitEntry() })
assert.equal(conservativeResult.status, 'unknown')
assert.equal(conservativeResult.reason, 'unreachable', 'a git failure keeps its own reason')
assert.equal(apiSpare.calls.length, 0, 'without a token a git failure does not spend the API quota')

const withToken = countingProbe({ status: 'unchanged' })
const tokenFallback = createUpstreamProbe({ env: { GITHUB_TOKEN: 'secret' }, gitProbe: gitDown.probe, apiProbe: withToken.probe })
assert.equal((await tokenFallback({ entry: gitEntry() })).status, 'unchanged', 'a token makes a second opinion affordable')
assert.equal(withToken.calls.length, 1)

const noSource = countingProbe({ status: 'unknown', reason: 'no_source' })
const apiAfterNoSource = countingProbe({ status: 'changed' })
const strict = createUpstreamProbe({ env: {}, gitProbe: noSource.probe, apiProbe: apiAfterNoSource.probe })
assert.equal((await strict({ entry: {} })).reason, 'no_source', 'an entry without a source is answered without a lookup')
assert.equal(apiAfterNoSource.calls.length, 0)
console.log('ok the API is only asked when git cannot answer and the quota allows it')

const rateLimitedApi = countingProbe({ status: 'unknown', reason: 'rate_limited' })
const cooling = createUpstreamProbe({
  env: {},
  gitProbe: countingProbe({ status: 'unknown', reason: 'git_unavailable' }).probe,
  apiProbe: rateLimitedApi.probe,
})
assert.equal((await cooling({ entry: gitEntry() })).reason, 'rate_limited')
assert.equal((await cooling({ entry: gitEntry({ skillPath: 'skills/author/SKILL.md' }) })).reason, 'rate_limited')
assert.equal(rateLimitedApi.calls.length, 1, 'a rate-limited API is left alone until the quota refills')
console.log('ok a rate-limited API is not asked again right away')

rmSync(root, { recursive: true, force: true })
console.log('all update checks passed')
