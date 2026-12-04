// Three-way merges of whole trees, and applying their result to index + working tree.
import type { Draft } from 'immer'
import { emit, print, type Ctx } from '../context'
import { merge3 } from '../diff/merge3'
import type { Machine, OutputLine, Repo, Tree } from '../types'
import { overwriteError, setWorktreeFile, worktree } from './repo'

export interface TreeMerge {
  /** What goes into the index (conflicted paths keep "ours"). */
  index: Tree
  /** What goes into the working tree (conflicted paths get conflict markers). */
  worktree: Tree
  conflicts: string[]
  messages: OutputLine[]
}

export function mergeTrees(base: Tree, ours: Tree, theirs: Tree, labels: { ours: string; theirs: string }): TreeMerge {
  const index: Record<string, string> = {}
  const wt: Record<string, string> = {}
  const conflicts: string[] = []
  const messages: OutputLine[] = []
  const set = (p: string, v: string | undefined, w = v) => {
    if (v !== undefined) index[p] = v
    if (w !== undefined) wt[p] = w
  }

  const paths = [...new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])].sort()
  for (const p of paths) {
    const b = base[p]
    const o = ours[p]
    const t = theirs[p]
    if (o === t || b === t) set(p, o)
    else if (b === o) set(p, t)
    else if (o === undefined || t === undefined) {
      const deletedIn = o === undefined ? labels.ours : labels.theirs
      const keptIn = o === undefined ? labels.theirs : labels.ours
      messages.push({
        text: `CONFLICT (modify/delete): ${p} deleted in ${deletedIn} and modified in ${keptIn}.  Version ${keptIn} of ${p} left in tree.`,
        tone: 'err',
      })
      conflicts.push(p)
      set(p, o ?? t)
    } else {
      messages.push({ text: `Auto-merging ${p}` })
      const r = merge3(b ?? '', o, t, labels)
      if (r.conflict) {
        messages.push({ text: `CONFLICT (${b === undefined ? 'add/add' : 'content'}): Merge conflict in ${p}`, tone: 'err' })
        conflicts.push(p)
        set(p, o, r.text)
      } else set(p, r.text)
    }
  }
  return { index, worktree: wt, conflicts, messages }
}

/**
 * Writes a merge result over the current HEAD tree (`ours`). Fails without changes if it would overwrite
 * local modifications or untracked files.
 */
export function applyTreeMerge(ctx: Ctx, m: Draft<Machine>, repo: Draft<Repo>, ours: Tree, r: TreeMerge) {
  const wt = worktree(m, repo)
  const touched = [...new Set([...Object.keys(ours), ...Object.keys(r.worktree), ...Object.keys(r.index)])].filter(
    (p) => r.worktree[p] !== ours[p] || r.index[p] !== ours[p],
  )
  const dirty = touched.filter((p) => (p in ours || p in repo.index) && (repo.index[p] !== ours[p] || wt[p] !== repo.index[p]))
  if (dirty.length) throw overwriteError(m, repo, dirty, 'merge', false)
  const untracked = touched.filter((p) => !(p in ours) && !(p in repo.index) && p in wt && wt[p] !== r.worktree[p])
  if (untracked.length) throw overwriteError(m, repo, untracked, 'merge', true)

  for (const p of touched) {
    if (p in r.index) repo.index[p] = r.index[p]
    else delete repo.index[p]
    setWorktreeFile(m, repo, p, r.worktree[p] ?? null)
  }
  repo.unmerged = [...r.conflicts]
  ctx.out.push(...r.messages)
  if (r.conflicts.length) emit(ctx, { type: 'conflict', repo: repo.root, paths: [...r.conflicts] })
}

/** True if the merged index equals `tree` (nothing to commit). */
export const sameTree = (a: Tree, b: Tree) => {
  const ka = Object.keys(a)
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k])
}

export function printConflictFooter(ctx: Ctx) {
  print(ctx, 'Automatic merge failed; fix conflicts and then commit the result.', 'err')
}
