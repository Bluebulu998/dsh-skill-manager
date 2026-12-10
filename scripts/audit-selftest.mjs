/**
 * Proof that the documentation audit is not vacuous.
 *
 * Each case takes the real corpus, applies one realistic rot (a path renamed,
 * a route typo, a constant drifting, a guard removed) and expects the matching
 * invariant to fire. Without this, a check could silently match nothing and
 * still print "audit: N invariants hold".
 *
 * The last assertion is the other half: the unmutated repo must be clean, so
 * this file also fails when the docs and the code diverge for real.
 */

import assert from 'node:assert/strict'
import { loadCorpus, runAudit } from './audit-docs.mjs'

const base = loadCorpus()

function cloneCorpus(ctx) {
  return {
    ...ctx,
    docs: ctx.docs.map((entry) => ({ ...entry })),
    sources: new Map(ctx.sources),
    testFiles: [...ctx.testFiles],
    skillFiles: [...ctx.skillFiles],
    manifest: JSON.parse(JSON.stringify(ctx.manifest)),
  }
}

function editDoc(ctx, file, edit) {
  const entry = ctx.docs.find((candidate) => candidate.file === file)
  assert.ok(entry, `fixture document missing: ${file}`)
  entry.text = edit(entry.text)
}

function editSource(ctx, file, edit) {
  const text = ctx.sources.get(file)
  assert.ok(text !== undefined, `fixture source missing: ${file}`)
  ctx.sources.set(file, edit(text))
}

function append(ctx, file, text) {
  editDoc(ctx, file, (current) => `${current}\n${text}\n`)
}

const cases = [
  {
    name: 'a renamed script path in prose',
    expect: 'doc.paths',
    mutate(ctx) { append(ctx, 'AGENTS.md', '`scripts/definitely-missing.mjs`') },
  },
  {
    name: 'an identifier that no longer exists',
    expect: 'doc.symbols',
    mutate(ctx) { append(ctx, 'AGENTS.md', '`missingIdentifierName()`') },
  },
  {
    name: 'an undocumented route',
    expect: 'doc.routes',
    mutate(ctx) { append(ctx, 'docs/inventory-response.md', '`GET /api/dsh-skill-manager/nope`') },
  },
  {
    name: 'a route documented with the wrong method',
    expect: 'doc.routes',
    mutate(ctx) {
      editDoc(ctx, 'docs/inventory-response.md', (text) => text.replace('`GET /api/dsh-skill-manager/inventory`', '`POST /api/dsh-skill-manager/inventory`'))
    },
  },
  {
    name: 'an error code that no longer exists',
    expect: 'doc.error-codes',
    mutate(ctx) { append(ctx, 'AGENTS.md', '`made_up_code`') },
  },
  {
    name: 'a pinned dependency drifting from its claim',
    expect: 'doc.constants',
    mutate(ctx) { ctx.manifest.dependencies.yaml = '2.9.2' },
  },
  {
    name: 'a timeout constant drifting from its claim',
    expect: 'doc.constants',
    mutate(ctx) {
      editDoc(ctx, 'docs/data-flow.md', (text) => text.replace('check 120s、update 300s、version 60s', 'check 90s、update 300s、version 60s'))
    },
  },
  {
    name: 'an extra field in the documented inventory example',
    expect: 'doc.inventory-example',
    mutate(ctx) {
      editDoc(ctx, 'docs/inventory-response.md', (text) => text.replace('"displaySource": "user-dsh", "displayRank": 10', '"displaySource": "user-dsh", "mysteryField": 1, "displayRank": 10'))
    },
  },
  {
    name: 'a wrong type in the documented inventory example',
    expect: 'doc.inventory-example',
    mutate(ctx) {
      editDoc(ctx, 'docs/inventory-response.md', (text) => text.replace('"displayRank": 10', '"displayRank": "10"'))
    },
  },
  {
    name: 'a hard-coded test count that drifted',
    expect: 'doc.test-count',
    mutate(ctx) { append(ctx, 'AGENTS.md', '999 个测试') },
  },
  {
    name: 'AGENTS.md growing past its context budget',
    expect: 'doc.budget',
    mutate(ctx) { editDoc(ctx, 'AGENTS.md', () => '填充上下文 '.repeat(400)) },
  },
  {
    name: 'a broken relative link',
    expect: 'doc.links',
    mutate(ctx) { append(ctx, 'AGENTS.md', '[missing](./does-not-exist.md)') },
  },
  {
    name: 'the page re-deriving display policy',
    expect: 'code.client-policy',
    mutate(ctx) { editSource(ctx, 'client.js', (text) => `${text}\nconst DISPLAY_RANKS = {}\n`) },
  },
  {
    name: 'the reveal launch hiding its window',
    expect: 'code.host-guards',
    mutate(ctx) { editSource(ctx, 'index.js', (text) => text.replace('windowsHide: false', 'windowsHide: true')) },
  },
  {
    name: 'the CLI runner switching to a pipe',
    expect: 'code.cli-guards',
    mutate(ctx) { editSource(ctx, 'lib/skill-updates.js', (text) => text.replace("stdio: ['ignore', logFd, logFd]", "stdio: 'pipe'")) },
  },
  {
    name: 'the metered API fallback losing its token gate',
    expect: 'code.upstream-policy',
    mutate(ctx) { editSource(ctx, 'lib/upstream.js', (text) => text.replace("reason !== 'git_unavailable' && !token", 'false')) },
  },
  {
    name: 'the page reading the skill registry snapshot',
    expect: 'code.no-registry',
    mutate(ctx) { editSource(ctx, 'index.js', (text) => `${text}\nctx.skills.snapshot()\n`) },
  },
  {
    name: 'a source label missing from the glossary',
    expect: 'glossary.sources',
    mutate(ctx) { editDoc(ctx, 'GLOSSARY.md', (text) => text.replace("`bundled`、`project-dsh`", '`project-dsh`')) },
  },
  {
    name: 'a shipped SKILL.md whose name no longer matches its folder',
    expect: 'skill.frontmatter',
    mutate(ctx) { editDoc(ctx, '.agents/skills/dsh-plugin-playwright/SKILL.md', (text) => text.replace('name: dsh-plugin-playwright', 'name: renamed-skill')) },
  },
  {
    name: 'the packer losing a leak check',
    expect: 'code.pack-guards',
    mutate(ctx) { editSource(ctx, 'scripts/pack.mjs', (text) => text.replaceAll('node_modules', 'modules')) },
  },
]

const clean = runAudit(base)
assert.deepEqual(clean, [], `the real repo must pass the audit:\n${JSON.stringify(clean, null, 2)}`)
console.log('ok the real corpus passes every invariant')

for (const testCase of cases) {
  const ctx = cloneCorpus(base)
  testCase.mutate(ctx)
  const findings = runAudit(ctx)
  const ids = new Set(findings.map((entry) => entry.id))
  assert.ok(ids.has(testCase.expect), `${testCase.name}: expected ${testCase.expect}, got ${[...ids].join(', ') || 'no findings'}`)
}

console.log(`ok ${cases.length} mutations are caught by the audit`)
console.log('all audit self-checks passed')