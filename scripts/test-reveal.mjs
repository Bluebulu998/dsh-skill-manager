/**
 * Explorer launch encoding (`explorerTarget` in `index.js`).
 *
 * Explorer parses its own command line and splits on commas and equals signs;
 * a raw path can therefore open a different folder without any error. It also
 * refuses percent-encoded non-ASCII and silently falls back to Documents. Both
 * behaviours are pinned here, because the code still looks plausible if either
 * replace is dropped.
 */

import { explorerTarget } from '../index.js'

const plain = explorerTarget('C:\\Users\\demo\\.dsh\\skills')
if (!plain.startsWith('file:///C:/')) throw new Error(`a drive path must become a file URL: ${plain}`)
if (plain.includes('\\')) throw new Error(`a file URL must use forward slashes: ${plain}`)
console.log('ok a drive path becomes a file URL')

const separators = explorerTarget('C:\\work\\a,b=c')
if (!separators.includes('%2C')) throw new Error(`a comma must be encoded: ${separators}`)
if (!separators.includes('%3D')) throw new Error(`an equals sign must be encoded: ${separators}`)
if (separators.includes(',') || separators.includes('=')) throw new Error(`raw separators survived: ${separators}`)
console.log('ok commas and equals signs are encoded for Explorer')

const unicode = explorerTarget('C:\\技能\\demo')
if (!unicode.includes('技能')) throw new Error(`non-ASCII must stay literal for Explorer: ${unicode}`)
if (/%[0-9A-F]{2}/i.test(unicode.replace(/^file:\/\/\//, ''))) {
  throw new Error(`non-ASCII must not stay percent-encoded: ${unicode}`)
}
console.log('ok non-ASCII is restored, not percent-encoded')

console.log('all reveal encoding checks passed')