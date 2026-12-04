// Lays out a repository's commits as a lane graph: newest on top, one column per line of development.
// Commits that no branch or tag reaches any more, but the reflog still remembers, are included as "ghosts":
// that is what `reset --hard` leaves behind and what `git reflog` can rescue.
import { headHash, reachable } from '../../sim/git/repo'
import type { Commit, Hash, Repo } from '../../sim/types'

export interface RefLabel {
  kind: 'head' | 'branch' | 'tag' | 'remote'
  name: string
  /** For branches: HEAD points here. */
  current?: boolean
}

export interface GraphNode {
  commit: Commit
  row: number
  col: number
  ghost: boolean
  isHead: boolean
  refs: RefLabel[]
}

export interface GraphEdge {
  from: Hash
  to: Hash
  x1: number
  y1: number
  x2: number
  y2: number
  /** Lane whose colour the edge takes. */
  lane: number
  ghost: boolean
}

export interface GraphLayout {
  nodes: GraphNode[]
  edges: GraphEdge[]
  lanes: number
}

export const ROW = 34
export const LANE = 20
export const PAD = 14

export function layoutGraph(repo: Repo): GraphLayout {
  const head = headHash(repo)
  const tips = [
    ...Object.values(repo.branches),
    ...Object.values(repo.tags).map((t) => t.target),
    ...Object.values(repo.remoteBranches),
    ...(head ? [head] : []),
  ]
  const live = reachable(repo, tips)
  const ghosts = [...reachable(repo, repo.reflog.slice(0, 30).map((e) => e.hash))].filter((h) => !live.has(h))
  const commits = [...live, ...ghosts].map((h) => repo.commits[h]).sort((a, b) => b.seq - a.seq)

  const refs = new Map<Hash, RefLabel[]>()
  const add = (h: Hash, r: RefLabel) => refs.set(h, [...(refs.get(h) ?? []), r])
  const currentBranch = repo.head.type === 'branch' ? repo.head.name : null
  if (repo.head.type === 'detached') add(repo.head.hash, { kind: 'head', name: 'HEAD' })
  for (const [name, h] of Object.entries(repo.branches).sort()) add(h, { kind: 'branch', name, current: name === currentBranch })
  for (const [name, h] of Object.entries(repo.remoteBranches).sort()) add(h, { kind: 'remote', name })
  for (const [name, t] of Object.entries(repo.tags).sort()) add(t.target, { kind: 'tag', name })

  // Column assignment: each column "expects" the next commit of its line.
  const cols: (Hash | null)[] = []
  const nodes: GraphNode[] = []
  const position = new Map<Hash, GraphNode>()
  const ghostSet = new Set(ghosts)
  const free = () => {
    const i = cols.indexOf(null)
    return i === -1 ? cols.push(null) - 1 : i
  }

  commits.forEach((c, row) => {
    let col = cols.indexOf(c.hash)
    if (col === -1) col = free()
    for (let j = 0; j < cols.length; j++) if (cols[j] === c.hash) cols[j] = null
    const [first, ...others] = c.parents
    if (first && !cols.includes(first)) cols[col] = first
    for (const p of others) if (!cols.includes(p)) cols[free()] = p
    const node: GraphNode = { commit: c, row, col, ghost: ghostSet.has(c.hash), isHead: c.hash === head, refs: refs.get(c.hash) ?? [] }
    nodes.push(node)
    position.set(c.hash, node)
  })

  const edges: GraphEdge[] = []
  for (const n of nodes) {
    for (const p of n.commit.parents) {
      const target = position.get(p)
      if (!target) continue
      edges.push({
        from: n.commit.hash,
        to: p,
        x1: x(n.col),
        y1: y(n.row),
        x2: x(target.col),
        y2: y(target.row),
        lane: Math.max(n.col, target.col),
        ghost: n.ghost,
      })
    }
  }
  return { nodes, edges, lanes: Math.max(1, ...nodes.map((n) => n.col + 1)) }
}

export const x = (col: number) => PAD + col * LANE
export const y = (row: number) => ROW / 2 + row * ROW

/**
 * SVG path for an edge. A branch line stays in its own lane until just above the parent, then bends in;
 * a merge's second parent bends out right below the merge commit, then runs down its lane.
 */
export function edgePath(e: GraphEdge): string {
  if (e.x1 === e.x2) return `M${e.x1},${e.y1} L${e.x2},${e.y2}`
  const bend = ROW * 0.8
  if (e.x1 > e.x2) {
    const yb = e.y2 - bend
    return `M${e.x1},${e.y1} L${e.x1},${yb} C${e.x1},${yb + bend / 2} ${e.x2},${e.y2 - bend / 2} ${e.x2},${e.y2}`
  }
  const yb = e.y1 + bend
  return `M${e.x1},${e.y1} C${e.x1},${e.y1 + bend / 2} ${e.x2},${yb - bend / 2} ${e.x2},${yb} L${e.x2},${e.y2}`
}
