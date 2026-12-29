/**
 * Host checks for the Node fallback writer, used when the host has no `fs`
 * service to publish through:
 * - a concurrent edit between the version snapshot and the write is refused with
 *   `stale_file` instead of silently overwriting the other surface (P1-1);
 * - the write still emits `fs/observed`, so the provider refreshes without
 *   waiting for the watcher (P1-2), including when the writer returns no version;
 * - a stat that throws or reports nothing is `stale_unverifiable`, never a
 *   generic read failure;
 * - a failed write never leaves its `.tmp` sibling in the skill directory (P1-3);
 * - a skill reached through a directory junction gets a fence root that really
 *   contains it, instead of the alias the scan reports.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { apply } from '../index.js'
import { createSkillFile } from '../lib/skill-file.js'

// The factory must refuse a port that would silently downgrade writes or skip
// the provider refresh, instead of accepting a partially wired contract.
for (const [label, port] of [['get', { emit() {} }], ['emit', { get() {} }]]) {
  let refused = false
  try {
    createSkillFile(port)
  } catch (error) {
    refused = error instanceof TypeError
  }
  if (!refused) throw new Error(`createSkillFile accepted a port without ${label}`)
}
console.log('ok createSkillFile refuses a port without get/emit')

const root = mkdtempSync(join(tmpdir(), 'dsh-skill-manager-fallback-'))
const userHome = join(root, 'home')
const skillDir = join(userHome, 'skills', 'fallback-demo')
const skillFile = join(skillDir, 'SKILL.md')
mkdirSync(skillDir, { recursive: true })
writeFileSync(skillFile, '---\nname: fallback-demo\ndescription: Demo fallback skill\n---\nBody\n', 'utf8')
const skillPath = realpathSync.native(skillFile)

// Pin the scan-root environment so the run does not depend on the machine.
const MANAGED_ENV = ['DSH_HOME', 'DSH_AGENTS_HOME', 'DSH_BUNDLED_SKILL_DIR']
const previousEnv = new Map(MANAGED_ENV.map((envName) => [envName, process.env[envName]]))
process.env.DSH_HOME = userHome
process.env.DSH_AGENTS_HOME = join(root, 'agents')
delete process.env.DSH_BUNDLED_SKILL_DIR

// A junction-aliased skill: `~/.agents/skills/<name>` is a link to a directory
// outside the scan root, so the inventory identity (the realpath) is not under
// the root the scan reports. That is the shape that made writes fail with
// `FS_SANDBOX_DENIED` on a real desktop.
const aliasedSkillDir = join(root, 'linked-elsewhere', 'linked-demo')
mkdirSync(aliasedSkillDir, { recursive: true })
const aliasedFile = join(aliasedSkillDir, 'SKILL.md')
writeFileSync(aliasedFile, '---\nname: linked-demo\ndescription: Junction-aliased skill\n---\nBody\n', 'utf8')
mkdirSync(join(root, 'agents', 'skills'), { recursive: true })
const linkPath = join(root, 'agents', 'skills', 'linked-demo')
symlinkSync(aliasedSkillDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
const aliasedPath = realpathSync.native(aliasedFile)

function tempFiles() {
  return readdirSync(skillDir).filter((entry) => entry.includes('.dsh-skill-manager-') && entry.endsWith('.tmp'))
}

/** One host context whose routes are collected into a fresh map. */
function makeHost(services) {
  const routes = new Map()
  const events = []
  const scope = {
    get(serviceName) {
      if (serviceName === 'connection') {
        return {
          fetch: {
            register(route) {
              routes.set(route.path, route)
              return async () => routes.delete(route.path)
            },
          },
        }
      }
      return services[serviceName]
    },
    effect(fn) { return fn() },
    emit(...args) { events.push(args) },
    logger: { warn: (...args) => console.warn('warn:', ...args) },
  }
  apply({ ...scope, inject(_deps, callback) { callback(scope) } })
  return {
    events,
    async call(path, init) {
      const route = routes.get(path)
      if (!route) throw new Error(`route missing: ${path}`)
      const response = await route.fetch(new Request(`http://127.0.0.1:1${path}`, init))
      return { status: response.status, body: await response.json() }
    },
  }
}

function toggle(path, flags) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, ...flags }),
  }
}

/* -------------------------------------------------------------------------- */
/* No fs service: the Node writer publishes and invalidates                    */
/* -------------------------------------------------------------------------- */

const plain = makeHost({})
const inventory = await plain.call('/api/dsh-skill-manager/inventory')
if (inventory.status !== 200 || inventory.body.ok !== true) throw new Error(`inventory failed: ${JSON.stringify(inventory.body)}`)
if (!inventory.body.skills.some((skill) => skill.path === skillPath)) throw new Error('fallback host does not list the fixture skill')
console.log('ok a host without the fs service still serves inventory')

const written = await plain.call('/api/dsh-skill-manager/invocation', toggle(skillPath, { modelInvocable: false }))
if (written.status !== 200 || written.body.ok !== true) throw new Error(`fallback write failed: ${written.status} ${JSON.stringify(written.body)}`)
if (written.body.invocation.modelInvocable !== false) throw new Error('fallback write did not apply the flag')
if (written.body.refreshed !== true) throw new Error('fallback write was not verified against the file')
if (!readFileSync(skillFile, 'utf8').includes('disable-model-invocation: true')) throw new Error('fallback write did not reach the file')

const observed = plain.events.filter(([eventName]) => eventName === 'fs/observed')
if (observed.length !== 1) throw new Error(`expected one fs/observed event, got ${observed.length}`)
const [, target, observation, actor] = observed[0]
if (target?.displayPath !== skillPath) throw new Error('invalidation does not carry the skill path')
if (observation?.kind !== 'present' || typeof observation.version !== 'string') throw new Error('invalidation does not carry a present version')
if (actor?.name !== 'edit') throw new Error('invalidation actor is not the edit surface')
if (tempFiles().length !== 0) throw new Error(`fallback write left temp files: ${tempFiles().join(', ')}`)
console.log('ok the fallback write emits fs/observed with the skill path and leaves no temp file')

const restored = await plain.call('/api/dsh-skill-manager/invocation', toggle(skillPath, { modelInvocable: true }))
if (restored.status !== 200 || restored.body.invocation.modelInvocable !== true) throw new Error('fallback restore failed')
if (readFileSync(skillFile, 'utf8').includes('disable-model-invocation')) throw new Error('fallback restore left the key')
console.log('ok the fallback restore removes the key')

/* -------------------------------------------------------------------------- */
/* Concurrent edit: refused, and the refused write leaves nothing behind      */
/* -------------------------------------------------------------------------- */

// A provider that can observe and read but cannot publish a write (a read-only
// backend) forces the Node writer while giving the test a deterministic place to
// stage the other window's save: the edit lands right after this read returns.
const readOnlyFs = {
  async resolve(path) { return { displayPath: path, targetKey: path } },
  async stat() { return { version: 'provider-1', type: 'file' } },
  async readText(observedTarget) {
    const text = readFileSync(observedTarget.displayPath, 'utf8')
    writeFileSync(observedTarget.displayPath, `${text}\n<!-- concurrent edit -->\n`, 'utf8')
    return text
  },
}
const racing = makeHost({ fs: readOnlyFs })
const stale = await racing.call('/api/dsh-skill-manager/invocation', toggle(skillPath, { userInvocable: false }))
if (stale.status !== 409 || stale.body.code !== 'stale_file') {
  throw new Error(`a concurrent edit must be refused, got ${stale.status} ${JSON.stringify(stale.body)}`)
}
const afterStale = readFileSync(skillFile, 'utf8')
if (!afterStale.includes('<!-- concurrent edit -->')) throw new Error('the refused write overwrote the concurrent edit')
if (afterStale.includes('user-invocable: false')) throw new Error('the refused write still applied the flag')
if (tempFiles().length !== 0) throw new Error(`a refused write left temp files: ${tempFiles().join(', ')}`)
if (racing.events.some(([eventName]) => eventName === 'fs/observed')) throw new Error('a refused write must not invalidate the provider')
console.log('ok a concurrent edit is reported as stale_file and leaves neither a write nor a temp file')

/* -------------------------------------------------------------------------- */
/* A writer without a provider version fails closed                           */
/* -------------------------------------------------------------------------- */

const noVersionFs = {
  async resolve(path) { return { displayPath: path, targetKey: path } },
  async stat() { return { type: 'file' } },
  async readText(target) { return readFileSync(target.displayPath, 'utf8') },
  async writeText() { throw new Error('the writer must not be called without a version') },
}
const unverifiable = makeHost({ fs: noVersionFs })
const beforeVersionless = readFileSync(skillFile, 'utf8')
const refused = await unverifiable.call('/api/dsh-skill-manager/invocation', toggle(skillPath, { userInvocable: false }))
if (refused.status !== 409 || refused.body.code !== 'stale_unverifiable') {
  throw new Error(`a versionless writer must fail closed, got ${refused.status} ${JSON.stringify(refused.body)}`)
}
if (readFileSync(skillFile, 'utf8') !== beforeVersionless) throw new Error('a versionless write modified the file')
if (unverifiable.events.some(([eventName]) => eventName === 'fs/observed')) throw new Error('a versionless write invalidated the provider')
if (tempFiles().length !== 0) throw new Error(`a versionless write left temp files: ${tempFiles().join(', ')}`)
console.log('ok a writer without a provider version refuses instead of overwriting')

/* -------------------------------------------------------------------------- */
/* A stat failure is unverifiable, not a read failure                         */
/* -------------------------------------------------------------------------- */

// The spec says a missing provider version is always `stale_unverifiable`, and
// a throwing or empty stat is the same condition as a stat without `version`:
// the guard cannot be computed, so the write must be refused.
const statThrowsFs = {
  async resolve(path) { return { displayPath: path, targetKey: path } },
  async stat() { throw new Error('the backend refused to stat') },
  async readText(target) { return readFileSync(target.displayPath, 'utf8') },
  async writeText() { throw new Error('the writer must not run when the version is unknown') },
}
const unstatable = makeHost({ fs: statThrowsFs })
const beforeStatFailure = readFileSync(skillFile, 'utf8')
const statFailure = await unstatable.call('/api/dsh-skill-manager/invocation', toggle(skillPath, { userInvocable: false }))
if (statFailure.status !== 409 || statFailure.body.code !== 'stale_unverifiable') {
  throw new Error(`a throwing stat must fail closed, got ${statFailure.status} ${JSON.stringify(statFailure.body)}`)
}
if (readFileSync(skillFile, 'utf8') !== beforeStatFailure) throw new Error('a throwing stat still modified the file')
if (unstatable.events.some(([eventName]) => eventName === 'fs/observed')) {
  throw new Error('a throwing stat invalidated the provider')
}
console.log('ok a throwing stat is reported as stale_unverifiable')

/* -------------------------------------------------------------------------- */
/* A successful write without a returned version still invalidates            */
/* -------------------------------------------------------------------------- */

// The provider refreshes from `fs/observed`; withholding the emit because the
// writer did not hand back a version would leave a saved skill stale.
const silentVersionFs = {
  async resolve(path) { return { displayPath: path, targetKey: path } },
  async stat() { return { version: 'provider-2', type: 'file' } },
  async readText(target) { return readFileSync(target.displayPath, 'utf8') },
  async writeText(target, text) { writeFileSync(target.displayPath, text, 'utf8') },
}
const silent = makeHost({ fs: silentVersionFs })
const quiet = await silent.call('/api/dsh-skill-manager/invocation', toggle(skillPath, { modelInvocable: false }))
if (quiet.status !== 200 || quiet.body.ok !== true) {
  throw new Error(`a versionless response must still succeed, got ${quiet.status} ${JSON.stringify(quiet.body)}`)
}
const quietEvents = silent.events.filter(([eventName]) => eventName === 'fs/observed')
if (quietEvents.length !== 1) {
  throw new Error(`a successful write without a returned version must still invalidate, got ${quietEvents.length} events`)
}
if (quiet.body.refreshed !== true) throw new Error('the versionless write was not verified against the file')
console.log('ok a successful write without a returned version still emits fs/observed')

/* -------------------------------------------------------------------------- */
/* A junction-aliased skill is fenced by a root that contains it              */
/* -------------------------------------------------------------------------- */

// `dsh-fs-sandbox` contains a write by canonicalizing the target and requiring
// it under the policy's workspace root. This fence reproduces that verdict, so
// passing the scan root as the policy root fails exactly like the desktop did:
// the canonical target of an aliased skill is never under the alias.
function fenceAllows(policy, target) {
  if (policy?.mode !== 'workspace-write') return false
  const sensitive = process.platform !== 'win32'
  const comparable = (value) => (sensitive ? value : value.toLowerCase())
  const root = comparable(realpathSync.native(policy.workspaceRoot))
  const file = comparable(target.targetKey)
  return file === root || file.startsWith(root.endsWith(sep) ? root : root + sep)
}

const policies = []
const fencedFs = {
  async resolve(path) { return { displayPath: path, targetKey: realpathSync.native(path) } },
  async stat() { return { version: 'fenced-1', type: 'file' } },
  async readText(target) { return readFileSync(target.displayPath, 'utf8') },
  async writeText(target, text, options, signal, policy) {
    if (options === null || typeof options !== 'object' || !Number.isInteger(options.createMode)) {
      throw Object.assign(new Error('invalid write options'), { code: 'FS_INVALID_ARGUMENT' })
    }
    policies.push(policy)
    if (!fenceAllows(policy, target)) {
      throw Object.assign(
        new Error(`cannot write "${target.displayPath}": file access denied under workspace-write mode`),
        { code: 'FS_SANDBOX_DENIED' },
      )
    }
    writeFileSync(target.displayPath, text, 'utf8')
    return { operation: 'update', version: 'fenced-2' }
  },
}
const fenced = makeHost({ fs: fencedFs })
const aliasedWrite = await fenced.call('/api/dsh-skill-manager/invocation', toggle(aliasedPath, { userInvocable: false }))
if (aliasedWrite.status !== 200 || aliasedWrite.body.ok !== true) {
  throw new Error(`a junction-aliased skill must stay writable, got ${aliasedWrite.status} ${JSON.stringify(aliasedWrite.body)}`)
}
if (!readFileSync(aliasedPath, 'utf8').includes('user-invocable: false')) throw new Error('the aliased write did not reach the target file')
if (realpathSync.native(policies.at(-1).workspaceRoot) !== realpathSync.native(aliasedSkillDir)) {
  throw new Error(`the fence root must be the file directory for an alias, got ${policies.at(-1).workspaceRoot}`)
}
// The guard must not be widened for everyone: a skill the scan root really
// contains keeps the coarser root, so the fence still covers the whole root.
const plainWrite = await fenced.call('/api/dsh-skill-manager/invocation', toggle(skillPath, { userInvocable: false }))
if (plainWrite.status !== 200) throw new Error(`a scan-root skill must stay writable, got ${plainWrite.status}`)
if (realpathSync.native(policies.at(-1).workspaceRoot) !== realpathSync.native(join(userHome, 'skills'))) {
  throw new Error(`a contained skill must keep the scan root as the fence root, got ${policies.at(-1).workspaceRoot}`)
}
console.log('ok a junction-aliased skill is fenced by its own directory and a contained one by the scan root')

for (const [envName, value] of previousEnv) {
  if (value === undefined) delete process.env[envName]
  else process.env[envName] = value
}
if (existsSync(root)) rmSync(root, { recursive: true, force: true })
console.log('all fallback writer checks passed')