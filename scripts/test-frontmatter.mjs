import assert from 'node:assert/strict'
import { parseSkill, rewriteInvocation } from '../lib/frontmatter.js'

const base = `---\n# top comment\nname: demo\ndescription: A demo\nmetadata:\n  version: 1\n---\n\n# Body\n\nKeep this text.\n`
const both = (modelInvocable, userInvocable) => ({ modelInvocable, userInvocable })

function stateOf(result) {
  assert.equal(result.ok, true)
  return {
    modelInvocable: result.skill.modelInvocable,
    userInvocable: result.skill.userInvocable,
  }
}

// --- parsing ---------------------------------------------------------------

assert.deepEqual(parseSkill(base), {
  ok: true,
  skill: {
    name: 'demo',
    description: 'A demo',
    modelInvocable: true,
    userInvocable: true,
  },
})
console.log('ok parses the default invocation state')

const quoted = '---\nname: demo\ndescription: A demo\n"user-invocable": false\n---\nBody\n'
assert.equal(stateOf(parseSkill(quoted)).userInvocable, false)
console.log('ok quoted invocation keys are read like the provider reads them')

const legacy = '---\nname: demo\ndescription: A demo\nuserInvocable: false\n---\nBody\n'
assert.equal(parseSkill(legacy).code, 'frontmatter_legacy_key')
console.log('ok legacy camelCase invocation keys invalidate the file')

const invalidBoolean = '---\nname: demo\ndescription: A demo\nuser-invocable: maybe\n---\nBody\n'
assert.equal(parseSkill(invalidBoolean).code, 'frontmatter_invalid_invocation')
console.log('ok a non-boolean invocation value invalidates the file')

const numeric = '---\nname: demo\ndescription: A demo\ndisable-model-invocation: 1\nuser-invocable: 0\n---\nBody\n'
assert.deepEqual(stateOf(parseSkill(numeric)), both(false, false))
console.log('ok numeric invocation values are accepted')

const flow = '---\n{name: demo, description: A demo, user-invocable: false}\n---\nBody\n'
assert.deepEqual(stateOf(parseSkill(flow)), both(true, false))
console.log('ok flow-mapping frontmatter parses')

const block = '---\nname: demo\ndescription: >\n  A demo\n  over two lines\n---\nBody\n'
assert.equal(parseSkill(block).skill.description.trim(), 'A demo over two lines')
console.log('ok block scalars parse')

const withBom = `\uFEFF${base}`
assert.equal(parseSkill(withBom).code, 'frontmatter_missing')
console.log('ok a BOM before the opening fence is rejected, matching the provider')

assert.equal(parseSkill('---\ndescription: only\n---\nBody\n').code, 'frontmatter_missing_name')
assert.equal(parseSkill('---\nname: Not-Kebab\ndescription: A demo\n---\nBody\n').code, 'frontmatter_invalid_name')
assert.equal(parseSkill('---\nname: demo\n---\nBody\n').code, 'frontmatter_missing_description')
console.log('ok name and description follow the provider rules')

// --- rewriting -------------------------------------------------------------

const hidden = rewriteInvocation(base, both(false, true))
assert.equal(hidden.ok, true)
assert.ok(hidden.text.includes('disable-model-invocation: true'))
assert.ok(hidden.text.endsWith('# Body\n\nKeep this text.\n'))
assert.ok(hidden.text.includes('# top comment'))
assert.deepEqual(stateOf(parseSkill(hidden.text)), both(false, true))
console.log('ok disabling the model writes only that key and preserves the body/comments')

const noUser = rewriteInvocation(hidden.text, both(false, false))
assert.equal(noUser.ok, true)
assert.ok(noUser.text.includes('user-invocable: false'))
assert.equal(noUser.text.split('disable-model-invocation').length - 1, 1)
assert.deepEqual(stateOf(parseSkill(noUser.text)), both(false, false))
console.log('ok both keys are written exactly once')

const restored = rewriteInvocation(noUser.text, both(true, true))
assert.equal(restored.ok, true)
assert.ok(!/disable-model-invocation|user-invocable/.test(restored.text))
assert.ok(restored.text.includes('metadata:\n  version: 1'))
assert.deepEqual(stateOf(parseSkill(restored.text)), both(true, true))
console.log('ok enabling removes the keys and keeps unrelated fields')

// The comment attached to the key line belongs to the user, not to the value:
// replacing the value must carry it over, and removing the key must leave it.
const annotated = '---\nname: demo\ndescription: A demo\ndisable-model-invocation: false # keep me\n---\nBody\n'
const annotatedKept = rewriteInvocation(annotated, both(false, true))
assert.equal(annotatedKept.ok, true)
assert.ok(annotatedKept.text.includes('disable-model-invocation: true # keep me'))
assert.deepEqual(stateOf(parseSkill(annotatedKept.text)), both(false, true))
console.log('ok rewriting a key keeps the comment on its line')

const annotatedRemoved = rewriteInvocation(annotated, both(true, true))
assert.equal(annotatedRemoved.ok, true)
assert.ok(annotatedRemoved.text.includes('# keep me'))
assert.ok(!annotatedRemoved.text.includes('disable-model-invocation'))
assert.deepEqual(stateOf(parseSkill(annotatedRemoved.text)), both(true, true))
console.log('ok removing a key keeps its comment as its own line')

// CRLF on every line: the surgical path must keep it.
const crlf = '---\r\nname: demo\r\ndescription: A demo\r\n---\r\nBody\r\n'
const crlfOut = rewriteInvocation(crlf, both(false, false))
assert.equal(crlfOut.ok, true)
assert.ok(crlfOut.text.includes('disable-model-invocation: true\r\nuser-invocable: false\r\n'))
assert.ok(crlfOut.text.endsWith('---\r\nBody\r\n'))
assert.deepEqual(stateOf(parseSkill(crlfOut.text)), both(false, false))
console.log('ok CRLF is preserved')

// A quoted key is still a block entry, so the surgical path handles it.
const quotedOut = rewriteInvocation(quoted, both(true, true))
assert.equal(quotedOut.ok, true)
assert.ok(!quotedOut.text.includes('user-invocable'))
assert.ok(quotedOut.text.endsWith('---\nBody\n'))
assert.equal(stateOf(parseSkill(quotedOut.text)).userInvocable, true)
console.log('ok quoted invocation keys are removed on enable')

// A flow mapping cannot be edited line by line; the document fallback must
// still produce a valid state and leave the body alone.
const flowOut = rewriteInvocation(flow, both(false, true))
assert.equal(flowOut.ok, true)
assert.ok(flowOut.text.includes('disable-model-invocation: true'))
assert.ok(!flowOut.text.includes('user-invocable'))
assert.ok(flowOut.text.endsWith('---\nBody\n'))
assert.deepEqual(stateOf(parseSkill(flowOut.text)), both(false, true))
console.log('ok flow-mapping frontmatter falls back to a structural rewrite')

const crlfFlow = '---\r\n{name: demo, description: A demo, user-invocable: false}\r\n---\r\nBody\r\n'
const crlfFlowOut = rewriteInvocation(crlfFlow, both(false, true))
assert.equal(crlfFlowOut.ok, true)
assert.deepEqual(stateOf(parseSkill(crlfFlowOut.text)), both(false, true))
assert.ok(crlfFlowOut.text.endsWith('---\r\nBody\r\n'))
console.log('ok a structural rewrite keeps CRLF')

// A folded block scalar can be reformatted by the fallback; its value and the
// body must survive.
const blockOut = rewriteInvocation(block, both(false, true))
assert.equal(blockOut.ok, true)
assert.equal(parseSkill(blockOut.text).skill.description.trim(), 'A demo over two lines')
assert.ok(blockOut.text.endsWith('---\nBody\n'))
console.log('ok block-scalar descriptions survive the fallback')

// Quoted top-level names are not the invocation keys; they must be untouched.
const quotedName = '---\n"name": demo\n"description": A demo\n---\nBody\n'
const quotedNameOut = rewriteInvocation(quotedName, both(false, true))
assert.equal(quotedNameOut.ok, true)
assert.equal(parseSkill(quotedNameOut.text).skill.name, 'demo')
assert.ok(quotedNameOut.text.includes('"name": demo'))
console.log('ok unrelated quoted keys are preserved')

assert.equal(rewriteInvocation('# no frontmatter\n', both(false, true)).code, 'frontmatter_missing')
assert.equal(rewriteInvocation('---\ndescription: only\n---\nBody\n', both(false, true)).code, 'frontmatter_missing_name')
assert.equal(rewriteInvocation(base, { modelInvocable: false }).code, 'invalid_request')
console.log('ok invalid input is refused before any text is returned')

console.log(process.exitCode === 1 ? 'frontmatter checks failed' : 'all frontmatter checks passed')