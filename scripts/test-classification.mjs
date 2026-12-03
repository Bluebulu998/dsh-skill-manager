/**
 * The host is the only owner of page classification. These checks pin the
 * contract the client renders:
 * - provider rank and display rank stay separate (and disagree on purpose);
 * - an archive root is shown as `bundled` and marked read-only even though the
 *   provider reports its source as `custom`;
 * - both project sources land in one project group keyed by the repository;
 * - roots and skills receive the same four fields, so the page never has to
 *   re-derive a group, a source label, or a read-only flag from a path.
 */

import { classifyRoot, isArchivePath, providerRankOf } from '../lib/classification.js'

const normalizePath = (value) => String(value).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const archiveRoot = 'C:\\install\\resources\\app.asar\\dsh\\skills'

let threw = false
try {
  classifyRoot({ path: 'C:\\skills', source: 'custom' })
} catch (error) {
  threw = error instanceof TypeError
}
if (!threw) throw new Error('classifyRoot must require normalizePath')
console.log('ok classification rejects a missing normalizePath')

if (!(providerRankOf('project-dsh') < providerRankOf('custom')
  && providerRankOf('custom') < providerRankOf('user-dsh')
  && providerRankOf('user-dsh') < providerRankOf('user-agents')
  && providerRankOf('user-agents') < providerRankOf('bundled'))) {
  throw new Error('provider ranks must keep the shadowing order')
}
if (providerRankOf('unknown') !== 999) throw new Error('an unknown provider source must sort last')
console.log('ok provider rank keeps the shadowing order')

const user = classifyRoot({ path: 'C:\\Users\\me\\.dsh\\skills', source: 'user-dsh' }, normalizePath)
const agents = classifyRoot({ path: 'C:\\Users\\me\\.agents\\skills', source: 'user-agents' }, normalizePath)
const custom = classifyRoot({ path: 'C:\\Users\\me\\custom-skills', source: 'custom' }, normalizePath)
const projectDsh = classifyRoot({
  path: 'D:\\repo\\.dsh\\skills',
  source: 'project-dsh',
  project: { path: 'D:\\repo', titles: ['Repo'] },
}, normalizePath)
const projectAgents = classifyRoot({
  path: 'D:\\repo\\.agents\\skills',
  source: 'project-agents',
  project: { path: 'D:\\repo', titles: ['Repo'] },
}, normalizePath)

if (user.displayRank !== 10 || agents.displayRank !== 20 || custom.displayRank !== 30) {
  throw new Error('global display ranks must lead the page')
}
if (projectDsh.displayRank !== 100 || projectAgents.displayRank !== 100) {
  throw new Error('both project sources must share the project group rank')
}
if (!(user.displayRank < projectDsh.displayRank)) throw new Error('global roots must display before projects')
console.log('ok display rank is global-first and separate from provider rank')

if (projectDsh.group.kind !== 'project' || projectDsh.group.path !== 'D:\\repo') {
  throw new Error('a project root must carry its project group')
}
if (projectDsh.group.key !== projectAgents.group.key) {
  throw new Error('both project sources of one repository must share a group key')
}
if (!Array.isArray(projectDsh.group.titles) || projectDsh.group.titles[0] !== 'Repo') {
  throw new Error('a project group must carry its workspace titles')
}
if (user.group.kind !== 'source' || user.group.key !== 'source:user-dsh') {
  throw new Error('a global root must carry its source group')
}
console.log('ok project sources share one group and global roots get a source group')

const archive = classifyRoot({ path: archiveRoot, source: 'custom' }, normalizePath)
if (archive.displaySource !== 'bundled') throw new Error('an archive path must display as bundled, not its provider source')
if (archive.readOnly !== true) throw new Error('an archive path must be read-only')
if (archive.displayRank !== 40) throw new Error('bundled must display after custom')
if (archive.group.key !== 'source:bundled' || archive.group.source !== 'bundled') {
  throw new Error('an archive root must land in the bundled source group')
}
if (custom.displaySource !== 'custom' || custom.readOnly !== false) throw new Error('a real custom root must stay editable')
console.log('ok an archive root becomes bundled and read-only once')

if (!isArchivePath(archiveRoot) || !isArchivePath('C:\\x\\app.asar\\SKILL.md')) {
  throw new Error('archive detection must accept a path inside app.asar')
}
if (isArchivePath('C:\\x\\app.asar.unpacked\\SKILL.md') || isArchivePath('C:\\x\\plain\\SKILL.md')) {
  throw new Error('archive detection must not match unpacked or plain paths')
}
console.log('ok archive detection is one shared predicate')

console.log('all classification checks passed')