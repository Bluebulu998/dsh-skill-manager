/**
 * Update checks and updates (`lib/skill-updates.js`).
 *
 * Covers: parsing `skills check` output, scope collection from lock files,
 * the CLI runner's argument guard, and the backup → update → restore cycle of
 * the two invocation keys. The CLI itself is never started here: every test
 * injects a fake runner, so the suite stays offline and never touches a real
 * skill directory.
 */

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSkillFile } from '../lib/skill-file.js'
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
assert.ok(versionCalls[1].includes('-g') && versionCalls[2].includes('-p'), 'each scope gets its own flag')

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

rmSync(root, { recursive: true, force: true })
console.log('all update checks passed')
