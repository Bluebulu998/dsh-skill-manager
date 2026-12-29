import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { URL } from 'node:url'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

// Synthetic install-archive path for the fixture. It is never read from disk:
// the page only needs an `.asar` segment to classify the root as bundled and
// read-only, so keep it clearly fake instead of resembling a real install.
const ARCHIVE_ROOT = 'C:\\demo-install\\resources\\app.asar\\dsh\\skills'

const inventoryPayload = {
  ok: true,
  generatedAt: '2026-01-01T00:00:00.000Z',
  workspaces: [
    { id: 'w1', path: 'D:\\work', title: 'Demo workspace' },
    { id: 'w2', path: 'D:\\other', title: 'Other project' },
  ],
  roots: [
    {
      path: 'D:\\work\\.dsh\\skills',
      source: 'project-dsh',
      rank: 100,
      exists: true,
      isDirectory: true,
      workspaceTitle: 'Demo workspace',
      project: { path: 'D:\\work', titles: ['Demo workspace'] },
      displaySource: 'project-dsh',
      displayRank: 100,
      readOnly: false,
      group: { kind: 'project', key: 'project:d:\\work', path: 'D:\\work', titles: ['Demo workspace'] },
    },
    {
      path: 'D:\\other\\.agents\\skills',
      source: 'project-agents',
      rank: 200,
      exists: true,
      isDirectory: true,
      project: { path: 'D:\\other', titles: ['Other project'] },
      displaySource: 'project-agents',
      displayRank: 100,
      readOnly: false,
      group: { kind: 'project', key: 'project:d:\\other', path: 'D:\\other', titles: ['Other project'] },
    },
    {
      path: 'C:\\Users\\demo\\.dsh\\skills',
      source: 'user-dsh',
      rank: 400,
      exists: true,
      isDirectory: true,
      displaySource: 'user-dsh',
      displayRank: 10,
      readOnly: false,
      group: { kind: 'source', key: 'source:user-dsh', source: 'user-dsh' },
    },
    {
      path: 'C:\\Users\\demo\\.agents\\skills',
      source: 'user-agents',
      rank: 500,
      exists: false,
      isDirectory: false,
      displaySource: 'user-agents',
      displayRank: 20,
      readOnly: false,
      group: { kind: 'source', key: 'source:user-agents', source: 'user-agents' },
    },
    {
      path: ARCHIVE_ROOT,
      source: 'custom',
      rank: 300,
      exists: true,
      isDirectory: true,
      displaySource: 'bundled',
      displayRank: 40,
      readOnly: true,
      group: { kind: 'source', key: 'source:bundled', source: 'bundled' },
    },
  ],
  skills: [
    {
      name: 'demo-skill',
      description: 'A demo skill used by the page test.',
      wordCount: 1500,
      descriptionWordCount: 8,
      path: 'D:\\work\\.dsh\\skills\\demo\\SKILL.md',
      rootPath: 'D:\\work\\.dsh\\skills',
      rootDisplayPath: 'D:\\work\\.dsh\\skills',
      source: 'project-dsh',
      provider: 'filesystem',
      displaySource: 'project-dsh',
      displayRank: 100,
      readOnly: false,
      group: { kind: 'project', key: 'project:d:\\work', path: 'D:\\work', titles: ['Demo workspace'] },
      modelInvocable: true,
      userInvocable: true,
      workspaces: ['D:\\work'],
      workspaceTitles: ['Demo workspace'],
      project: { path: 'D:\\work', titles: ['Demo workspace'] },
      registry: {
        source: 'mattpocock/skills',
        sourceType: 'github',
        sourceUrl: 'https://github.com/mattpocock/skills.git',
        pluginName: 'mattpocock-skills',
        commit: '9169c92c5e536f285f006f878095963b4afc675e',
        installedAt: '2026-12-02T21:56:00.213Z',
        scope: 'project',
      },
    },
    {
      name: 'other-skill',
      description: 'A second project skill from another repository.',
      wordCount: 2500,
      descriptionWordCount: 7,
      path: 'D:\\other\\.agents\\skills\\other\\SKILL.md',
      rootPath: 'D:\\other\\.agents\\skills',
      rootDisplayPath: 'D:\\other\\.agents\\skills',
      source: 'project-agents',
      provider: 'filesystem',
      displaySource: 'project-agents',
      displayRank: 100,
      readOnly: false,
      group: { kind: 'project', key: 'project:d:\\other', path: 'D:\\other', titles: ['Other project'] },
      modelInvocable: true,
      userInvocable: true,
      workspaces: ['D:\\other'],
      workspaceTitles: ['Other project'],
      project: { path: 'D:\\other', titles: ['Other project'] },
    },
    {
      name: 'quiet-skill',
      description: 'A skill hidden from the model.\n',
      // Deliberately above the red threshold: a hidden skill must stay muted.
      wordCount: 300,
      descriptionWordCount: 120,
      path: 'C:\\Users\\demo\\.dsh\\skills\\quiet\\SKILL.md',
      rootPath: 'C:\\Users\\demo\\.dsh\\skills',
      rootDisplayPath: '~\\.dsh\\skills',
      source: 'user-dsh',
      provider: 'filesystem',
      displaySource: 'user-dsh',
      displayRank: 10,
      readOnly: false,
      group: { kind: 'source', key: 'source:user-dsh', source: 'user-dsh' },
      modelInvocable: false,
      userInvocable: true,
      workspaces: [],
      workspaceTitles: [],
    },
    {
      name: 'packaged-skill',
      description: 'A skill that ships inside the installation archive.',
      wordCount: 900,
      descriptionWordCount: 80,
      path: `${ARCHIVE_ROOT}\\packaged-skill\\SKILL.md`,
      rootPath: ARCHIVE_ROOT,
      rootDisplayPath: ARCHIVE_ROOT,
      source: 'custom',
      provider: 'filesystem',
      displaySource: 'bundled',
      displayRank: 40,
      readOnly: true,
      group: { kind: 'source', key: 'source:bundled', source: 'bundled' },
      modelInvocable: true,
      userInvocable: true,
      workspaces: [],
      workspaceTitles: [],
    },
  ],
  warnings: [
    '「retro」被更高优先级的同名技能覆盖（来源：项目「minimax-code」；生效文件：D:\\work\\.dsh\\skills\\retro\\SKILL.md）；改动被覆盖的 C:\\Users\\demo\\.agents\\skills\\retro\\SKILL.md 不会影响模型看到的目录。',
    'D:\\work\\.dsh\\skills\\broken.md：YAML frontmatter 无法解析。',
  ],
}

const calls = []
async function fetchStub(url, init = {}) {
  const path = new URL(url).pathname
  calls.push({ path, init })
  if (path.endsWith('/inventory')) {
    return { ok: true, status: 200, async json() { return inventoryPayload } }
  }
  if (path.endsWith('/invocation')) {
    const body = JSON.parse(init.body)
    const skill = inventoryPayload.skills.find((entry) => entry.path === body.path)
    const invocation = {
      modelInvocable: body.modelInvocable !== undefined ? body.modelInvocable : skill.modelInvocable,
      userInvocable: body.userInvocable !== undefined ? body.userInvocable : skill.userInvocable,
    }
    skill.modelInvocable = invocation.modelInvocable
    skill.userInvocable = invocation.userInvocable
    return { ok: true, status: 200, async json() { return { ok: true, invocation, refreshed: true } } }
  }
  if (path.endsWith('/reveal')) return { ok: true, status: 200, async json() { return { ok: true } } }
  return { ok: false, status: 404, async json() { return { ok: false, code: 'not_found' } } }
}

let factory
const sandbox = {
  window: { __ModuleLoader__: { load(entry) { factory = entry.factory } } },
  document: { baseURI: 'http://127.0.0.1:1/' },
  fetch: fetchStub,
  URL,
  console,
  setTimeout,
  clearTimeout,
  Promise,
}
vm.createContext(sandbox)
vm.runInContext(source, sandbox)

// Minimal React runtime capable of one function component with hooks.
const cells = []
let cursor = 0
let dirty = false
const pendingEffectCells = []
function sameDeps(left, right) {
  if (!left || !right || left.length !== right.length) return false
  return left.every((value, index) => Object.is(value, right[index]))
}
function cell() {
  const index = cursor
  cursor += 1
  if (!(index in cells)) cells[index] = {}
  return cells[index]
}
const ReactStub = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState(initial) {
    const slot = cell()
    if (!('value' in slot)) slot.value = typeof initial === 'function' ? initial() : initial
    return [slot.value, (next) => {
      const value = typeof next === 'function' ? next(slot.value) : next
      if (!Object.is(value, slot.value)) {
        slot.value = value
        dirty = true
      }
    }]
  },
  useRef(initial) {
    const slot = cell()
    if (!('ref' in slot)) slot.ref = { current: initial }
    return slot.ref
  },
  useEffect(fn, deps) {
    const slot = cell()
    if (!sameDeps(deps, slot.deps)) {
      slot.deps = deps
      slot.fn = fn
      pendingEffectCells.push(slot)
    }
  },
  useMemo(fn, deps) {
    const slot = cell()
    if (!sameDeps(deps, slot.deps)) {
      slot.deps = deps
      slot.value = fn()
    }
    return slot.value
  },
  useCallback(fn, deps) {
    const slot = cell()
    if (!sameDeps(deps, slot.deps)) {
      slot.deps = deps
      slot.value = fn
    }
    return slot.value
  },
}

const registrations = []
const sandboxPlugin = factory((id) => {
  if (id === 'react') return ReactStub
  throw new Error(`unexpected module: ${id}`)
})
sandboxPlugin.apply({
  get(name) {
    if (name === 'slots') {
      return {
        inject(_owner, callback) { registrations.push(callback()); return () => {} },
        register(options, component) { return { options, component, dispose() {} } },
      }
    }
    return undefined
  },
  effect(fn) { fn(); return () => {} },
})

const pageRegistration = registrations.find((entry) => entry.options && entry.options.name === 'main')
if (!pageRegistration) throw new Error('main page not registered')

function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children ?? []).map(textOf).join('|')
}
function expand(node) {
  if (node === null || node === undefined) return node
  if (typeof node === 'string' || typeof node === 'number') return node
  if (Array.isArray(node)) return node.map(expand)
  if (typeof node.type === 'function') return expand(node.type(node.props))
  return { ...node, children: (node.children ?? []).map(expand) }
}
function find(node, predicate, found = []) {
  if (!node || typeof node !== 'object') return found
  if (Array.isArray(node)) { node.forEach((child) => find(child, predicate, found)); return found }
  if (predicate(node)) found.push(node)
  ;(node.children ?? []).forEach((child) => find(child, predicate, found))
  return found
}

async function settle() {
  for (let round = 0; round < 12; round += 1) {
    cursor = 0
    pendingEffectCells.length = 0
    const tree = expand(pageRegistration.component({}))
    const runnable = pendingEffectCells.slice()
    for (const slot of runnable) {
      if (typeof slot.cleanup === 'function') slot.cleanup()
      slot.cleanup = slot.fn()
    }
    await new Promise((done) => setTimeout(done, 5))
    if (!dirty) return tree
    dirty = false
  }
  throw new Error('page did not settle')
}

let tree = await settle()
let text = textOf(tree)
if (!text.includes('demo-skill') || !text.includes('quiet-skill')) throw new Error(`skills missing from page: ${text}`)
if (text.includes('扫描根目录')) throw new Error('scan-root section should no longer be rendered')
if (!text.includes('D:\\work')) throw new Error('project path missing from its group header')
if (!text.includes('用户 · DSH')) throw new Error('source labels missing')

// Warnings are shown verbatim under a warning banner. A shadowed-skill
// warning does not mean the scan was incomplete, so the page must not replace
// the host's sentence with a fixed "scan incomplete" claim.
const warningBanner = find(tree, (node) => node.props && node.props.className === 'dsc-warnings')[0]
if (!warningBanner || warningBanner.props.role !== 'status') throw new Error('warning banner missing')
const warningItems = find(warningBanner, (node) => node.type === 'li').map(textOf)
if (warningItems.length !== 2) throw new Error(`expected two warning entries, got ${JSON.stringify(warningItems)}`)
if (!warningItems[0].includes('同名技能覆盖') || !warningItems[1].includes('broken.md')) {
  throw new Error(`warning entries should be shown verbatim: ${JSON.stringify(warningItems)}`)
}
if (text.includes('扫描未完成') || text.includes('列表可能不完整')) {
  throw new Error('the page must not claim the scan was incomplete for a shadow warning')
}
console.log('ok warnings are shown verbatim under a warning banner')

// The provider keeps a block scalar's trailing newline; the page must not
// render it, and the tooltip must match what the row shows.
const descriptions = find(tree, (node) => node.props && node.props.className === 'dsc-skill-desc')
const quietDescription = descriptions.find((node) => textOf(node).includes('A skill hidden from the model'))
if (!quietDescription) throw new Error('quiet-skill description is not rendered')
if (textOf(quietDescription) !== 'A skill hidden from the model.') {
  throw new Error(`description whitespace is not trimmed for display: ${JSON.stringify(textOf(quietDescription))}`)
}
if (quietDescription.props.title !== 'A skill hidden from the model.') {
  throw new Error(`description tooltip is not trimmed: ${JSON.stringify(quietDescription.props.title)}`)
}

// Global groups lead; each project gets its own section.
const groupSections = find(tree, (node) => node.props && node.props.className === 'dsc-source-group')
if (groupSections.length !== 4) throw new Error(`expected four source groups, got ${groupSections.length}`)
if (!textOf(groupSections[0]).includes('quiet-skill')) throw new Error('the user group should stay first')
const projectGroup = groupSections.find((section) => textOf(section).includes('demo-skill'))
if (!projectGroup) throw new Error('project group missing')
if (groupSections.indexOf(projectGroup) !== 2) throw new Error('project group should follow the global and bundled groups')
if (!textOf(projectGroup).includes('项目 · Demo workspace')) throw new Error('project group should be labelled with its project')
const otherProjectGroup = groupSections.find((section) => textOf(section).includes('other-skill'))
if (!otherProjectGroup) throw new Error('second project group missing')
if (groupSections.indexOf(otherProjectGroup) !== 3) throw new Error('each project should get its own group')
if (textOf(projectGroup).includes('other-skill')) throw new Error('skills from different projects must not share a group')
if (!textOf(otherProjectGroup).includes('项目 · Other project')) throw new Error('second project group should be labelled with its project')
if (!textOf(otherProjectGroup).includes('D:\\other')) throw new Error('project group should show its root path')

// The header chip is the group's directory, never the raw provider source id.
function chipOf(section) {
  return find(section, (node) => node.props && typeof node.props.className === 'string'
    && node.props.className.split(' ').includes('dsc-chip'))[0]
}
const userChip = chipOf(groupSections[0])
if (!userChip || textOf(userChip) !== 'C:\\Users\\demo\\.dsh\\skills') throw new Error(`user group should show its full directory, got ${userChip && textOf(userChip)}`)
if (text.includes('user-dsh')) throw new Error('raw source id leaked into the page')
const projectChip = chipOf(projectGroup)
if (!projectChip || textOf(projectChip) !== 'D:\\work') throw new Error(`project group should show its directory, got ${projectChip && textOf(projectChip)}`)

// Row paths keep their previous bases: project rows are relative to the
// repository, global rows keep the home-relative scan root (shortened to `~`).
function rowFor(section, name) {
  return find(section, (node) => node.props && node.props.className === 'dsc-row' && textOf(node).includes(name))[0]
}
function pathOf(row) {
  return find(row, (node) => node.props && node.props.className === 'dsc-skill-path')[0]
}
const demoRow = rowFor(projectGroup, 'demo-skill')
const demoPath = demoRow && pathOf(demoRow)
if (!demoPath || textOf(demoPath) !== '.dsh\\skills\\demo') throw new Error(`project row path should be relative to the project root, got ${demoPath && textOf(demoPath)}`)
if (demoPath.props.title !== 'D:\\work\\.dsh\\skills\\demo\\SKILL.md') throw new Error('project row should keep the full path as a tooltip')
if (textOf(demoRow).includes('Demo workspace')) throw new Error('project row should not repeat the workspace title')
const otherRow = rowFor(otherProjectGroup, 'other-skill')
const otherPath = otherRow && pathOf(otherRow)
if (!otherPath || textOf(otherPath) !== '.agents\\skills\\other') throw new Error(`second project row path should be relative to its own root, got ${otherPath && textOf(otherPath)}`)
const quietRow = rowFor(groupSections[0], 'quiet-skill')
const quietPath = quietRow && pathOf(quietRow)
if (!quietPath || textOf(quietPath) !== '~\\.dsh\\skills\\quiet') throw new Error(`global row should keep the home-relative scan root, got ${quietPath && textOf(quietPath)}`)
if (quietPath.props.title !== 'C:\\Users\\demo\\.dsh\\skills\\quiet\\SKILL.md') throw new Error('global row should keep the full path as a tooltip')
console.log('ok group headers show full directories and rows keep their path bases')

// Word-count chips: two counts on each row, coloured by threshold, and a
// description count that greys out whenever the model cannot see the skill.
function countChipsOf(row) {
  return find(row, (node) => node.props && typeof node.props.className === 'string'
    && node.props.className.split(' ').includes('dsc-count-chip'))
}
const demoChips = countChipsOf(demoRow)
if (demoChips.length !== 2) throw new Error(`expected two word-count chips per row, got ${demoChips.length}`)
if (demoChips[0].props.className !== 'dsc-count-chip') throw new Error(`short description count should stay neutral: ${demoChips[0].props.className}`)
if (textOf(demoChips[0]) !== '描述 8 词') throw new Error(`description chip text wrong: ${textOf(demoChips[0])}`)
if (!demoChips[0].props.title.includes('>70 橙') || !demoChips[0].props.title.includes('>100 红')) {
  throw new Error(`description chip tooltip should state thresholds: ${demoChips[0].props.title}`)
}
if (demoChips[1].props.className !== 'dsc-count-chip is-orange') {
  throw new Error(`a 1,500-word SKILL.md should be orange: ${demoChips[1].props.className}`)
}
if (textOf(demoChips[1]).replace(/\|/g, '') !== 'SKILL.md 1,500 词') {
  throw new Error(`SKILL.md chip text wrong: ${textOf(demoChips[1])}`)
}
if (!demoChips[1].props.title.includes('>1,000 橙') || !demoChips[1].props.title.includes('>2,000 红')) {
  throw new Error(`file chip tooltip should state thresholds: ${demoChips[1].props.title}`)
}
const otherChips = countChipsOf(otherRow)
if (otherChips[1].props.className !== 'dsc-count-chip is-red') {
  throw new Error(`a 2,500-word SKILL.md should be red: ${otherChips[1].props.className}`)
}
const quietChips = countChipsOf(quietRow)
if (quietChips[0].props.className !== 'dsc-count-chip is-muted') {
  throw new Error(`a hidden skill's description count must stay muted: ${quietChips[0].props.className}`)
}
if (!quietChips[0].props.title.includes('模型不可见')) {
  throw new Error(`muted chip tooltip should explain the grey state: ${quietChips[0].props.title}`)
}
if (quietChips[1].props.className !== 'dsc-count-chip') {
  throw new Error(`a 300-word SKILL.md should stay neutral: ${quietChips[1].props.className}`)
}
const packagedChips = countChipsOf(rowFor(
  groupSections.find((section) => textOf(section).includes('packaged-skill')),
  'packaged-skill',
))
if (packagedChips[0].props.className !== 'dsc-count-chip is-orange') {
  throw new Error(`an 80-word description should be orange: ${packagedChips[0].props.className}`)
}
console.log('ok word-count chips follow thresholds and grey out hidden descriptions')
const archiveGroup = groupSections.find((section) => textOf(section).includes('packaged-skill'))
if (!archiveGroup || !textOf(archiveGroup).includes('内置')) throw new Error('packaged skill should be grouped as bundled')
if (!textOf(archiveGroup).includes('位于安装包内，只读')) throw new Error('packaged skill should be marked read-only')
const archiveChip = chipOf(archiveGroup)
if (!archiveChip || textOf(archiveChip) !== ARCHIVE_ROOT) throw new Error('bundled group should show its archive directory')
const packagedPath = pathOf(rowFor(archiveGroup, 'packaged-skill'))
if (!packagedPath || textOf(packagedPath) !== `${ARCHIVE_ROOT}\\packaged-skill`) throw new Error(`bundled row should use its root-relative path, got ${packagedPath && textOf(packagedPath)}`)
console.log('ok page renders skills, global-first groups and source labels')

// A skill the skills CLI installed shows the repository it came from; a skill
// without a lock entry shows no source badge.
const registryBadges = find(tree, (node) => node.props
  && typeof node.props.className === 'string' && node.props.className.includes('dsc-tag-registry'))
if (registryBadges.length !== 1) throw new Error(`expected one registry badge, got ${registryBadges.length}`)
if (textOf(registryBadges[0]) !== 'mattpocock/skills') {
  throw new Error(`the badge should name the source repository, got ${textOf(registryBadges[0])}`)
}
const badgeTitle = registryBadges[0].props.title
if (!badgeTitle.includes('https://github.com/mattpocock/skills.git')) throw new Error('the badge tooltip should carry the source url')
if (!badgeTitle.includes('mattpocock-skills')) throw new Error('the badge tooltip should carry the plugin name')
if (!badgeTitle.includes('9169c92')) throw new Error('the badge tooltip should carry the short commit')
if (!badgeTitle.includes('2026-12-02')) throw new Error('the badge tooltip should carry the install date')
const demoBadge = find(demoRow, (node) => node.props
  && typeof node.props.className === 'string' && node.props.className.includes('dsc-tag-registry'))
if (demoBadge.length !== 1) throw new Error('the badge should sit on the skill row')
console.log('ok a registered skill shows the repository it was installed from')

// A group header can collapse its own skill list and expand it again.
const collapseButton = find(projectGroup, (node) => node.type === 'button' && node.props && node.props['aria-label'] === '收起')[0]
if (!collapseButton || collapseButton.props['aria-expanded'] !== true) throw new Error('group collapse button missing')
if (textOf(collapseButton) !== '') throw new Error('collapse toggle should be an arrow, not text')
if (find(collapseButton, (node) => node.type === 'svg').length !== 1) throw new Error('collapse toggle should render an arrow')
const openArrow = find(collapseButton, (node) => node.props && node.props.className === 'dsc-group-arrow is-open')
if (openArrow.length !== 1) throw new Error('expanded group should show an open arrow')
collapseButton.props.onClick()
tree = await settle()
const collapsedGroup = find(tree, (node) => node.props && node.props.className === 'dsc-source-group' && textOf(node).includes('项目 · Demo workspace'))[0]
if (!collapsedGroup) throw new Error('collapsed project group missing')
if (textOf(collapsedGroup).includes('demo-skill')) throw new Error('collapsed group should hide its skills')
if (find(collapsedGroup, (node) => node.props && node.props.className === 'dsc-list').length !== 0) throw new Error('collapsed group should not render a skill list')
if (!textOf(tree).includes('other-skill')) throw new Error('collapsing one group must not hide the others')
const expandButton = find(collapsedGroup, (node) => node.type === 'button' && node.props && node.props['aria-label'] === '展开')[0]
if (!expandButton || expandButton.props['aria-expanded'] !== false) throw new Error('collapsed group should offer an expand button')
const closedArrow = find(expandButton, (node) => node.props && node.props.className === 'dsc-group-arrow')
if (closedArrow.length !== 1 || closedArrow[0].props.className.includes('is-open')) throw new Error('collapsed group should show a closed arrow')
expandButton.props.onClick()
tree = await settle()
const expandedGroup = find(tree, (node) => node.props && node.props.className === 'dsc-source-group' && textOf(node).includes('项目 · Demo workspace'))[0]
if (!expandedGroup || !textOf(expandedGroup).includes('demo-skill')) throw new Error('expanded group should show its skills again')
console.log('ok groups can be collapsed and expanded')

// The hit area is the whole header row (title, count, directory chip), not
// just the arrow button; clicks on buttons inside the row stay with them.
const isGroupHead = (node) => node.props && node.props.className === 'dsc-group-head'
const rowClick = { target: { closest: () => null } }
const buttonClick = { target: { closest: () => ({ tagName: 'BUTTON' }) } }
const sectionOf = (label) => find(tree, (node) => node.props && node.props.className === 'dsc-source-group' && textOf(node).includes(label))[0]
const head = find(expandedGroup, isGroupHead)[0]
if (!head || typeof head.props.onClick !== 'function') throw new Error('group header row should be clickable')
head.props.onClick(buttonClick)
tree = await settle()
if (!textOf(sectionOf('项目 · Demo workspace')).includes('demo-skill')) throw new Error('clicking a header button must not toggle the group')
find(sectionOf('项目 · Demo workspace'), isGroupHead)[0].props.onClick(rowClick)
tree = await settle()
if (textOf(sectionOf('项目 · Demo workspace')).includes('demo-skill')) throw new Error('clicking the header row should collapse the group')
find(sectionOf('项目 · Demo workspace'), isGroupHead)[0].props.onClick(rowClick)
tree = await settle()
if (!textOf(sectionOf('项目 · Demo workspace')).includes('demo-skill')) throw new Error('clicking the header row again should expand the group')
console.log('ok the whole group header toggles the group')

// Find the checkbox whose aria-label names quiet-skill and whose checked value is false.
const checkboxes = find(tree, (node) => node.type === 'input' && node.props && typeof node.props['aria-label'] === 'string')
const quietBox = checkboxes.find((box) => box.props['aria-label'] === '对模型可见 quiet-skill')
if (!quietBox) throw new Error('quiet-skill model checkbox missing')
if (quietBox.props.checked !== false) throw new Error('model-visible checkbox should start false')
if (typeof quietBox.props.onChange !== 'function') throw new Error('checkbox has no change handler')

const archivedBoxes = checkboxes.filter((box) => box.props['aria-label'].includes('packaged-skill'))
if (archivedBoxes.length !== 2) throw new Error(`expected two toggles for the packaged skill, got ${archivedBoxes.length}`)
if (archivedBoxes.some((box) => box.props.disabled !== true)) throw new Error('packaged-skill toggles must be disabled')

quietBox.props.onChange({ target: { checked: true } })
tree = await settle()
const enabled = find(tree, (node) => node.type === 'input' && node.props && node.props.checked === true && node.props['aria-label'] === '对模型可见 quiet-skill')
if (enabled.length !== 1) throw new Error('optimistic update did not flip the checkbox')
const quietVisibleRow = rowFor(find(tree, (node) => node.props && node.props.className === 'dsc-source-group' && textOf(node).includes('quiet-skill'))[0], 'quiet-skill')
if (countChipsOf(quietVisibleRow)[0].props.className !== 'dsc-count-chip is-red') {
  throw new Error('making a skill model-visible should restore its description threshold colour')
}
const saveCall = calls.find((call) => call.path.endsWith('/invocation'))
if (!saveCall) throw new Error('no invocation request was sent')
if (JSON.parse(saveCall.init.body).path !== 'C:\\Users\\demo\\.dsh\\skills\\quiet\\SKILL.md') throw new Error('wrong save path')
if (JSON.parse(saveCall.init.body).modelInvocable !== true) throw new Error('wrong save flag')
console.log('ok checkbox toggling saves and updates the row')

// Each group header carries an open-folder button at its right edge.
const groupOpenButtons = find(tree, (node) => node.type === 'button' && node.props
  && typeof node.props.className === 'string' && node.props.className.includes('dsc-group-open'))
if (groupOpenButtons.length !== 4) throw new Error(`expected one open button per group, got ${groupOpenButtons.length}`)
if (groupOpenButtons.filter((button) => button.props.disabled !== true).length !== 3) throw new Error('expected three enabled open buttons')
if (groupOpenButtons.filter((button) => button.props.disabled === true).length !== 1) throw new Error('the bundled group open button should be disabled')

const demoSection = find(tree, (node) => node.props && node.props.className === 'dsc-source-group' && textOf(node).includes('项目 · Demo workspace'))[0]
const demoHead = find(demoSection, (node) => node.props && node.props.className === 'dsc-group-head')[0]
const demoOpen = find(demoHead, (node) => node.type === 'button' && node.props
  && typeof node.props.className === 'string' && node.props.className.includes('dsc-group-open'))[0]
if (!demoOpen || demoOpen.props.title !== 'D:\\work') throw new Error('project group open button should target the project root')
if (demoHead.children[demoHead.children.length - 1] !== demoOpen) throw new Error('open folder button should sit at the right edge of the group header')
demoOpen.props.onClick()
tree = await settle()
const revealCall = calls.find((call) => call.path.endsWith('/reveal'))
if (!revealCall) throw new Error('open folder did not call the reveal route')
if (JSON.parse(revealCall.init.body).path !== 'D:\\work') throw new Error(`project group should open the project root, got ${JSON.parse(revealCall.init.body).path}`)

const userSection = find(tree, (node) => node.props && node.props.className === 'dsc-source-group' && textOf(node).includes('用户 · DSH'))[0]
const userOpen = find(userSection, (node) => node.type === 'button' && node.props
  && typeof node.props.className === 'string' && node.props.className.includes('dsc-group-open'))[0]
userOpen.props.onClick()
tree = await settle()
const userReveal = calls.filter((call) => call.path.endsWith('/reveal')).pop()
if (JSON.parse(userReveal.init.body).path !== 'C:\\Users\\demo\\.dsh\\skills') throw new Error('source group should open its scan root')
console.log('ok each group has an open-folder button and opens its own folder')

// Search filters by name and description, highlights hits, and restores the
// pre-search collapse state when cleared.
const searchInput = () => find(tree, (node) => node.type === 'input'
  && node.props && node.props.type === 'search')[0]
const searchSection = (label) => find(tree, (node) => node.props
  && node.props.className === 'dsc-source-group' && textOf(node).includes(label))[0]

async function searchFor(value) {
  const box = searchInput()
  if (!box) throw new Error('search input missing')
  box.props.onChange({ target: { value } })
  tree = await settle()
}

let searchBox = searchInput()
if (!searchBox) throw new Error('search box missing')
if (searchBox.props.value !== '') throw new Error('search should start empty')
if (searchBox.props.placeholder !== '搜索技能名或描述') throw new Error('search placeholder is missing')

await searchFor('OTHER')
text = textOf(tree)
if (!text.includes('other-skill')) throw new Error('search hid the matching skill')
if (text.includes('demo-skill') || text.includes('quiet-skill') || text.includes('packaged-skill')) {
  throw new Error('search left non-matching skills on screen')
}
const otherSearchSection = searchSection('other-skill')
const otherHits = find(otherSearchSection, (node) => node.type === 'mark').map(textOf)
if (!otherHits.includes('other')) throw new Error(`name hit was not highlighted: ${otherHits.join(',')}`)
console.log('ok search filters by name, is case-insensitive and highlights the hit')

// Whitespace separates terms, and the terms may land in different fields.
await searchFor('other  repository')
text = textOf(tree)
if (!text.includes('other-skill') || text.includes('demo-skill')) throw new Error('multi-term search did not narrow the list')
const otherHitsAgain = find(searchSection('other-skill'), (node) => node.type === 'mark').map(textOf)
if (!otherHitsAgain.includes('other') || !otherHitsAgain.includes('repository')) {
  throw new Error(`both terms should be highlighted: ${otherHitsAgain.join(',')}`)
}
console.log('ok search terms use AND across name and description')

// A description-only hit still shows the row.
await searchFor('installation archive')
text = textOf(tree)
if (!text.includes('packaged-skill')) throw new Error('description-only search missed the skill')
if (text.includes('demo-skill') || text.includes('other-skill') || text.includes('quiet-skill')) {
  throw new Error('description-only search left non-matching skills on screen')
}
console.log('ok search finds description-only matches')

// No result gets its own empty state instead of the normal scan-root hint.
await searchFor('zzz-no-such-skill')
if (find(tree, (node) => node.props && node.props.className === 'dsc-source-group').length !== 0) {
  throw new Error('no-match search should hide every group')
}
if (!textOf(tree).includes('没有匹配的技能')) throw new Error('no-match empty state missing')
const clearFromEmpty = find(tree, (node) => node.type === 'button' && textOf(node) === '清空搜索')[0]
if (!clearFromEmpty) throw new Error('no-match state should offer a clear button')
clearFromEmpty.props.onClick()
tree = await settle()
if (searchInput().props.value !== '') throw new Error('empty-state clear did not reset the query')
if (!['demo-skill', 'other-skill', 'quiet-skill', 'packaged-skill'].every((name) => textOf(tree).includes(name))) {
  throw new Error('clearing the search should restore every skill')
}
console.log('ok no-match search shows a dedicated empty state with a clear action')

// Escape clears the box instead of leaving the page or doing nothing.
await searchFor('demo')
let escaped = false
searchInput().props.onKeyDown({
  key: 'Escape',
  preventDefault: () => { escaped = true },
  stopPropagation: () => {},
})
tree = await settle()
if (!escaped) throw new Error('Escape should be handled by the search box')
if (searchInput().props.value !== '') throw new Error('Escape did not clear the search')
if (!textOf(tree).includes('quiet-skill')) throw new Error('Escape did not restore the list')
console.log('ok Escape clears the search')

// Search expands a collapsed group; clearing restores the collapsed state.
let demoSearchSection = searchSection('项目 · Demo workspace')
let demoCollapse = find(demoSearchSection, (node) => node.type === 'button'
  && node.props && node.props['aria-label'] === '收起')[0]
if (!demoCollapse) throw new Error('demo group collapse button missing')
demoCollapse.props.onClick()
tree = await settle()
if (textOf(searchSection('项目 · Demo workspace')).includes('demo-skill')) {
  throw new Error('collapsing the demo group should hide its skill')
}
await searchFor('demo')
if (!textOf(searchSection('项目 · Demo workspace')).includes('demo-skill')) {
  throw new Error('search should auto-expand a collapsed group with a match')
}
const searchStatus = find(tree, (node) => node.props && typeof node.props.className === 'string'
  && node.props.className.includes('dsc-search-status'))[0]
if (!searchStatus || !textOf(searchStatus).includes('1 / 4')) {
  throw new Error(`search status should count filtered rows: ${searchStatus ? textOf(searchStatus) : 'missing'}`)
}
searchInput().props.onChange({ target: { value: '' } })
tree = await settle()
if (textOf(searchSection('项目 · Demo workspace')).includes('demo-skill')) {
  throw new Error('clearing the search should restore the pre-search collapsed group')
}
const demoExpand = find(searchSection('项目 · Demo workspace'), (node) => node.type === 'button'
  && node.props && node.props['aria-label'] === '展开')[0]
demoExpand.props.onClick()
tree = await settle()
console.log('ok search expands collapsed groups and clearing restores the collapse state')

// The user may collapse a result group while searching; clearing still returns
// to the state from before the search began.
await searchFor('demo')
const duringSearchCollapse = find(searchSection('项目 · Demo workspace'), (node) => node.type === 'button'
  && node.props && node.props['aria-label'] === '收起')[0]
if (!duringSearchCollapse) throw new Error('search results should still be collapsible')
duringSearchCollapse.props.onClick()
tree = await settle()
if (textOf(searchSection('项目 · Demo workspace')).includes('demo-skill')) {
  throw new Error('collapsing a result group during search should hide its rows')
}
searchInput().props.onChange({ target: { value: '' } })
tree = await settle()
if (!textOf(searchSection('项目 · Demo workspace')).includes('demo-skill')) {
  throw new Error('clearing the search should undo the temporary collapse')
}
console.log('ok result groups can be collapsed during search without leaking state')

// Search composes with the visibility filter instead of replacing it.
await searchFor('demo')
const userOnlyFilter = find(tree, (node) => node.type === 'button'
  && node.props && node.props['aria-pressed'] === false && textOf(node) === '仅用户')[0]
if (!userOnlyFilter) throw new Error('user-only filter missing')
userOnlyFilter.props.onClick()
tree = await settle()
if (textOf(tree).includes('demo-skill')) throw new Error('visibility filter should hide the demo skill')
if (!textOf(tree).includes('没有匹配的技能')) throw new Error('composed filters should show the no-match state')
const allFilter = find(tree, (node) => node.type === 'button'
  && node.props && node.props['aria-pressed'] === false && textOf(node) === '全部')[0]
allFilter.props.onClick()
tree = await settle()
if (!textOf(tree).includes('demo-skill')) throw new Error('resetting the visibility filter should bring the match back')
const clearHit = find(tree, (node) => node.type === 'button'
  && node.props && node.props.className === 'dsc-search-clear')[0]
if (!clearHit) throw new Error('search clear button missing while a query is active')
clearHit.props.onClick()
tree = await settle()
if (searchInput().props.value !== '') throw new Error('search clear button did not reset the query')
if (!['demo-skill', 'other-skill', 'quiet-skill', 'packaged-skill'].every((name) => textOf(tree).includes(name))) {
  throw new Error('clearing the query should restore the full list')
}
console.log('ok search composes with visibility filters and the clear button resets it')

console.log('all page rendering and interaction checks passed')