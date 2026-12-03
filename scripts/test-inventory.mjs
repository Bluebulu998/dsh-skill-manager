/**
 * The inventory index is the query seam behind the page: one full scan fills
 * it, then every toggle or reveal looks up one normalized path.
 *
 * These checks pin the contract the routes rely on:
 * - `read()` scans once and returns the inventory;
 * - repeated hits never rescan (a toggle costs one map lookup);
 * - a miss rebuilds exactly once, which finds a skill created after the
 *   snapshot without a manual refresh;
 * - `invalidate()` forces the next lookup to rebuild;
 * - scan roots and project folders resolve to their reveal targets;
 * - a missing dependency is a construction error, not a silent full scan.
 */

import { createInventoryIndex } from '../lib/inventory-index.js'

const normalizePath = (value) => String(value).replace(/\\/g, '/').toLowerCase()

const rootPath = 'C:\\repo\\.dsh\\skills'
const agentsRootPath = 'C:\\Users\\me\\.agents\\skills'
const projectPath = 'C:\\repo'
const alpha = { name: 'alpha', path: `${rootPath}\\alpha\\SKILL.md`, rootPath, rank: 400 }
const beta = { name: 'beta', path: `${agentsRootPath}\\beta\\SKILL.md`, rootPath: agentsRootPath, rank: 300 }

let scans = 0
const roots = [
  { path: rootPath, isDirectory: true, rank: 400, project: { path: projectPath, titles: ['Repo'] } },
  { path: agentsRootPath, isDirectory: true, rank: 300 },
]
let skills = [alpha, beta]

function scan() {
  scans += 1
  return { roots, skills, warnings: [] }
}

let threw = false
try {
  createInventoryIndex({ normalizePath })
} catch (error) {
  threw = error instanceof TypeError
}
if (!threw) throw new Error('a missing scan function must be rejected')
threw = false
try {
  createInventoryIndex({ scan })
} catch (error) {
  threw = error instanceof TypeError
}
if (!threw) throw new Error('a missing normalizePath function must be rejected')
console.log('ok the index rejects a missing scan or normalize function')

const index = createInventoryIndex({ scan, normalizePath })
const inventory = index.read()
if (scans !== 1) throw new Error(`read must scan once, got ${scans}`)
if (inventory.skills.length !== 2 || inventory.roots.length !== 2) throw new Error('read must return the scan snapshot')
console.log('ok read performs the full scan and returns the inventory')

const hit = index.findSkill('c:/repo/.DSH/skills/alpha/SKILL.md')
if (hit !== alpha) throw new Error('findSkill must normalize the path before lookup')
for (let attempt = 0; attempt < 5; attempt += 1) index.findSkill(alpha.path)
if (scans !== 1) throw new Error(`repeated hits must not rescan, got ${scans} scans`)
console.log('ok repeated skill hits are map reads')

const gamma = { name: 'gamma', path: `${rootPath}\\gamma\\SKILL.md`, rootPath, rank: 400 }
skills = [...skills, gamma]
const created = index.findSkill(gamma.path)
if (created !== gamma) throw new Error('a miss must rebuild and find a skill created after the snapshot')
if (scans !== 2) throw new Error(`a hit after the rebuild must not scan again, got ${scans}`)
index.findSkill(gamma.path)
if (scans !== 2) throw new Error(`a hit must stay a map read, got ${scans}`)
console.log('ok a miss rebuilds once and finds a newly created skill')

const missing = index.findSkill('C:\\elsewhere\\SKILL.md')
if (missing !== undefined) throw new Error('an unknown path must stay a miss')
console.log('ok an unknown skill path is a miss, not an error')

const scanRoot = index.findFolder('C:\\REPO\\.dsh\\skills')
if (scanRoot?.kind !== 'scan-root' || scanRoot.root !== roots[0]) throw new Error('a scan root must resolve for reveal')
const project = index.findFolder(projectPath)
if (project?.kind !== 'project' || project.project !== roots[0].project) throw new Error('a project folder must resolve for reveal')
const unknownFolder = index.findFolder('C:\\elsewhere')
if (unknownFolder !== undefined) throw new Error('an unknown folder must not resolve')
console.log('ok scan roots and project folders resolve to their reveal targets')

const beforeInvalidate = scans
index.invalidate()
if (scans !== beforeInvalidate) throw new Error('invalidate must not scan by itself')
index.findSkill(alpha.path)
if (scans !== beforeInvalidate + 1) throw new Error('the first lookup after invalidate must rebuild')
console.log('ok invalidate defers the rebuild to the next lookup')

index.invalidate()
index.read()
if (scans !== beforeInvalidate + 2) throw new Error('read after invalidate must rescan')
console.log('ok read after invalidate performs a fresh full scan')

console.log('all inventory index checks passed')