/**
 * Frontmatter parsing and rewriting for one skill file.
 *
 * The provider is the authority: it reads the YAML block with the `yaml`
 * package, requires a non-empty string `name` and `description`, rejects the
 * legacy camelCase invocation keys, and accepts the boolean spellings below.
 * Parsing here mirrors those rules so the page and the model agree about which
 * skills exist and what their invocation state is.
 *
 * Reading is delegated to `yaml`. Writing stays surgical: the line editor
 * touches only the two invocation keys and preserves comments, quoting, CRLF
 * and the body. When the keys live in a shape the line editor cannot reach
 * (a flow mapping, an anchor), the YAML document is rewritten instead and the
 * result is parsed again before it is accepted.
 */

import { parse, parseDocument } from 'yaml'

const KEBAB_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const BOOLEAN_TRUE = new Set(['true', 'yes', 'on'])
const BOOLEAN_FALSE = new Set(['false', 'no', 'off'])
const LEGACY_KEYS = [
  ['disableModelInvocation', 'disable-model-invocation'],
  ['modelInvocable', 'disable-model-invocation'],
  ['userInvocable', 'user-invocable'],
]
const INVOCATION_KEY = /^["']?(disable-model-invocation|user-invocable)["']?\s*:/

function failure(code, message) {
  return { ok: false, code, message }
}

/**
 * Split the leading YAML block exactly as the provider does: the first line
 * must be `---` (a BOM is not stripped), and the block ends at the next line
 * that is exactly `---`.
 */
function splitFrontmatter(text) {
  if (typeof text !== 'string' || text.length === 0) return undefined
  if (text.charCodeAt(0) === 0xfeff) return undefined
  const firstLineEnd = text.indexOf('\n')
  if (firstLineEnd < 0) return undefined
  if (text.slice(0, firstLineEnd).replace(/\r$/, '') !== '---') return undefined
  const lines = text.split('\n')
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].replace(/\r$/, '') === '---') {
      return {
        lines,
        closing: index,
        closingStart: lines.slice(0, index).join('\n').length + 1,
        lineEnding: lines[0].endsWith('\r') ? '\r\n' : '\n',
      }
    }
  }
  return undefined
}

/**
 * Resolve one invocation key with the provider's spellings. A value outside
 * the accepted set invalidates the whole file, matching `frontmatterBoolean`.
 */
function readBoolean(data, key) {
  if (!Object.hasOwn(data, key)) return { ok: true, value: undefined }
  const value = data[key]
  if (typeof value === 'boolean') return { ok: true, value }
  if (value === 1 || value === '1') return { ok: true, value: true }
  if (value === 0 || value === '0') return { ok: true, value: false }
  if (typeof value === 'string') {
    const normalized = value.toLowerCase()
    if (BOOLEAN_TRUE.has(normalized)) return { ok: true, value: true }
    if (BOOLEAN_FALSE.has(normalized)) return { ok: true, value: false }
  }
  return { ok: false }
}

function readInvocation(data) {
  for (const [legacy, canonical] of LEGACY_KEYS) {
    if (Object.hasOwn(data, legacy)) {
      return failure(
        'frontmatter_legacy_key',
        `frontmatter field "${legacy}" is unsupported; use "${canonical}"`,
      )
    }
  }
  const disableModel = readBoolean(data, 'disable-model-invocation')
  const allowUser = readBoolean(data, 'user-invocable')
  if (!disableModel.ok || !allowUser.ok) {
    return failure('frontmatter_invalid_invocation', 'frontmatter invocation fields must be boolean')
  }
  return {
    ok: true,
    invocation: {
      modelInvocable: disableModel.value !== true,
      userInvocable: allowUser.value !== false,
    },
  }
}

/**
 * Parse one skill file's text. The result is the same state the provider
 * computes: name, description, optional whenToUse and the two invocation
 * flags. A failure carries a stable code; the caller decides how to word it.
 */
export function parseSkill(text) {
  const split = splitFrontmatter(text)
  if (!split) return failure('frontmatter_missing', 'The skill file has no YAML frontmatter block.')

  let data
  try {
    // Keep the line ending after the last frontmatter line: without it a CRLF
    // file would leave the trailing `\r` inside the last scalar.
    data = parse(`${split.lines.slice(1, split.closing).join('\n')}\n`)
  } catch {
    return failure('frontmatter_invalid', 'The YAML frontmatter could not be parsed.')
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return failure('frontmatter_invalid', 'The YAML frontmatter must be a mapping.')
  }

  const name = typeof data.name === 'string' && data.name.length > 0 ? data.name : undefined
  if (name === undefined) {
    return failure('frontmatter_missing_name', 'The frontmatter requires a non-empty string name.')
  }
  if (!KEBAB_PATTERN.test(name)) {
    return failure('frontmatter_invalid_name', `The skill name "${name}" is not kebab-case.`)
  }
  const description = typeof data.description === 'string' && data.description.length > 0
    ? data.description
    : undefined
  if (description === undefined) {
    return failure('frontmatter_missing_description', 'The frontmatter requires a non-empty string description.')
  }
  const invocation = readInvocation(data)
  if (!invocation.ok) return invocation

  const whenToUse = typeof data.whenToUse === 'string' && data.whenToUse.length > 0
    ? data.whenToUse
    : undefined
  return {
    ok: true,
    skill: {
      name,
      description,
      ...(whenToUse === undefined ? {} : { whenToUse }),
      modelInvocable: invocation.invocation.modelInvocable,
      userInvocable: invocation.invocation.userInvocable,
    },
  }
}

function matchesState(skill, next) {
  return skill.modelInvocable === next.modelInvocable
    && skill.userInvocable === next.userInvocable
}

/**
 * Split a frontmatter line into its code and a trailing `#` comment. An
 * invocation value is a boolean scalar, so the first `#` preceded by
 * whitespace starts the comment; YAML requires that whitespace, which keeps a
 * `#` that belongs to the value from being mistaken for one.
 */
function splitTrailingComment(line) {
  for (let index = 1; index < line.length; index += 1) {
    if (line[index] === '#' && /\s/.test(line[index - 1])) {
      return { comment: line.slice(index) }
    }
  }
  return { comment: '' }
}

/**
 * Surgical rewrite: keep every untouched byte, including the line ending on
 * each kept line. This is the path that produces a minimal diff in git.
 */
function rewriteLines(text, split, next) {
  const desired = new Map()
  if (next.modelInvocable === false) desired.set('disable-model-invocation', 'disable-model-invocation: true')
  if (next.userInvocable === false) desired.set('user-invocable', 'user-invocable: false')

  const output = []
  const emitted = new Set()
  const carriageReturn = split.lineEnding === '\r\n' ? '\r' : ''
  for (const line of split.lines.slice(1, split.closing)) {
    const hasCarriageReturn = line.endsWith('\r')
    const body = hasCarriageReturn ? line.slice(0, -1) : line
    const match = INVOCATION_KEY.exec(body)
    if (!match) {
      output.push(line)
      continue
    }
    const key = match[1]
    const suffix = hasCarriageReturn ? '\r' : ''
    const { comment } = splitTrailingComment(body)
    if (emitted.has(key) || !desired.has(key)) {
      // Dropping the key must not drop the note the user attached to it.
      if (!desired.has(key) && comment.length > 0) output.push(`${comment}${suffix}`)
      continue
    }
    emitted.add(key)
    output.push(`${desired.get(key)}${comment.length > 0 ? ` ${comment}` : ''}${suffix}`)
  }
  for (const [key, line] of desired) {
    if (emitted.has(key)) continue
    output.push(`${line}${carriageReturn}`)
  }

  const rebuilt = [
    split.lines[0],
    ...output,
    split.lines[split.closing],
    ...split.lines.slice(split.closing + 1),
  ].join('\n')
  const state = parseSkill(rebuilt)
  return state.ok && matchesState(state.skill, next) ? rebuilt : undefined
}

/**
 * Structural fallback for shapes the line editor cannot reach. The YAML
 * document expands a flow mapping and may fold a block scalar, so it is only
 * used after the surgical path fails verification.
 */
function rewriteDocument(text, split, next) {
  const source = `${split.lines.slice(1, split.closing).join('\n')}\n`.replace(/\r\n/g, '\n')
  let document
  try {
    document = parseDocument(source)
  } catch {
    return undefined
  }
  if (document.errors.length > 0) return undefined

  if (next.modelInvocable === false) document.set('disable-model-invocation', true)
  else document.delete('disable-model-invocation')
  if (next.userInvocable === false) document.set('user-invocable', false)
  else document.delete('user-invocable')

  let block = document.toString()
  if (block.length === 0) block = '\n'
  if (split.lineEnding === '\r\n') block = block.replace(/\n/g, '\r\n')
  if (!block.endsWith(split.lineEnding)) block += split.lineEnding
  const openingEnd = split.lines[0].length + 1
  const rebuilt = `${text.slice(0, openingEnd)}${block}${text.slice(split.closingStart)}`
  const state = parseSkill(rebuilt)
  return state.ok && matchesState(state.skill, next) ? rebuilt : undefined
}

/**
 * Rewrite only the two invocation keys. Both flags are required so the caller
 * cannot accidentally drop an untouched key by passing a partial state.
 */
export function rewriteInvocation(text, next) {
  if (typeof next?.modelInvocable !== 'boolean' || typeof next?.userInvocable !== 'boolean') {
    return failure('invalid_request', 'Both invocation flags must be booleans.')
  }
  const original = parseSkill(text)
  if (!original.ok) return original

  const split = splitFrontmatter(text)
  if (!split) return failure('frontmatter_missing', 'The skill file has no YAML frontmatter block.')

  const surgical = rewriteLines(text, split, next)
  if (surgical !== undefined) return { ok: true, text: surgical }

  const structural = rewriteDocument(text, split, next)
  if (structural !== undefined) return { ok: true, text: structural }

  return failure('frontmatter_rewrite_failed', 'The invocation keys could not be rewritten safely.')
}