/**
 * Scan-root derivation (`providerConfigs` in `index.js`).
 *
 * The page must list the roots the active profile actually composes, and that
 * composition has two shapes that are easy to lose in a refactor:
 * - a direct host row (`dsh-skill-filesystem` mounted at the profile root);
 * - a preset row (`dsh-agent-preset`) whose provider lives in `config.plugins`.
 *
 * It also pins the `!!js` case: a custom directory the preset computes at
 * runtime cannot be read as a path, so it is counted in `skippedCustom` and the
 * packaged preset fallback covers it. This is the only place the derivation can
 * be tested without a full host, hence the internal export.
 */

import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { providerConfigs } from '../index.js'

const root = mkdtempSync(join(tmpdir(), 'dsh-skill-manager-roots-'))
const customA = join(root, 'skills-a')
const customB = join(root, 'skills-b')
const dshHome = join(root, 'dsh-home')
mkdirSync(customA, { recursive: true })
mkdirSync(customB, { recursive: true })

const previous = {
  DSH_HOME: process.env.DSH_HOME,
  DSH_BUNDLED_SKILL_DIR: process.env.DSH_BUNDLED_SKILL_DIR,
}
delete process.env.DSH_HOME
delete process.env.DSH_BUNDLED_SKILL_DIR

function scopeWith(rows) {
  return {
    get(name) {
      if (name === 'configEditor') return { configuration: () => rows }
      return undefined
    },
    logger: { warn() {} },
  }
}

let failed = false
try {
  // Shape 1: the provider is a direct host row.
  const direct = providerConfigs(scopeWith([{
    entry: { options: { name: '@deepseek-ai/dsh-skill-filesystem', config: {} } },
    inherited: { includeDefaultRoots: true, customSkillDirs: [customA] },
    override: {},
  }]))
  if (direct.length !== 1) throw new Error(`a direct provider row must produce one config, got ${direct.length}`)
  if (direct[0].customSkillDirs.length !== 1 || direct[0].customSkillDirs[0] !== resolve(customA)) {
    throw new Error(`a direct row's customSkillDirs were not read: ${JSON.stringify(direct[0].customSkillDirs)}`)
  }
  if (direct[0].includeDefaultRoots !== true) throw new Error('includeDefaultRoots must default to true')
  console.log('ok a direct provider row is read')

  // Shape 2: the provider is a child of the preset row, under config.plugins.
  const nested = providerConfigs(scopeWith([{
    entry: { options: { name: '@deepseek-ai/dsh-agent-preset', config: {} } },
    inherited: {},
    override: {
      plugins: [{
        name: '@deepseek-ai/dsh-skill-filesystem',
        config: { includeDefaultRoots: false, customSkillDirs: [customB] },
      }],
    },
  }]))
  if (nested.length !== 1) throw new Error(`a preset child row must produce one config, got ${nested.length}`)
  if (nested[0].customSkillDirs[0] !== resolve(customB)) throw new Error('a preset child row\'s customSkillDirs were not read')
  if (nested[0].includeDefaultRoots !== false) throw new Error('a preset child row must keep includeDefaultRoots: false')
  console.log('ok a provider nested in a preset row is read')

  // Shape 3: an unresolvable (`!!js`) custom entry is counted, not guessed.
  const computed = providerConfigs(scopeWith([{
    entry: { options: { name: '@deepseek-ai/dsh-skill-filesystem', config: {} } },
    inherited: { customSkillDirs: [customA, { __js: 'computed()' }] },
    override: {},
  }]))
  if (computed[0].customSkillDirs.length !== 1) throw new Error('a non-string custom entry must not become a path')
  if (computed[0].skippedCustom !== 1) throw new Error(`a computed custom entry must be counted, got ${computed[0].skippedCustom}`)
  console.log('ok a computed custom directory is counted instead of guessed')

  // dshHome comes from the config when present, then the environment, then home.
  const homed = providerConfigs(scopeWith([{
    entry: { options: { name: '@deepseek-ai/dsh-skill-filesystem', config: {} } },
    inherited: { dshHome },
    override: {},
  }]))
  if (homed[0].dshHome !== resolve(dshHome)) throw new Error(`config dshHome was ignored: ${homed[0].dshHome}`)

  process.env.DSH_HOME = join(root, 'env-home')
  const fromEnv = providerConfigs(scopeWith([{
    entry: { options: { name: '@deepseek-ai/dsh-skill-filesystem', config: {} } },
    inherited: {},
    override: {},
  }]))
  if (fromEnv[0].dshHome !== resolve(process.env.DSH_HOME)) throw new Error(`DSH_HOME was ignored: ${fromEnv[0].dshHome}`)
  console.log('ok dshHome resolution keeps config, environment, home order')

  // A broken configEditor must degrade to one default config, not throw.
  const broken = providerConfigs({
    get() { return { configuration() { throw new Error('boom') } } },
    logger: { warn() {} },
  })
  if (broken.length !== 1) throw new Error('a broken configEditor must fall back to one default config')
  console.log('ok a broken configEditor degrades to the default roots')
} catch (error) {
  failed = true
  throw error
} finally {
  for (const [name, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  rmSync(root, { recursive: true, force: true })
  if (!failed) console.log('all scan-root derivation checks passed')
}
