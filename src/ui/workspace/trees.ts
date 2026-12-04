// The "three trees" model for the UI: every file's state in the working directory, staging area and repository.
import { isIgnored } from '../../sim/git/ignore'
import { headTree, worktree } from '../../sim/git/repo'
import type { Machine, Repo } from '../../sim/types'

export type WorkState = 'clean' | 'untracked' | 'modified' | 'deleted' | 'conflict' | 'ignored'
export type StageState = 'same' | 'added' | 'modified' | 'deleted' | 'conflict' | 'absent'

export interface FileRow {
  path: string
  work: WorkState
  /** Present in the working directory. */
  inWork: boolean
  stage: StageState
  inIndex: boolean
  inHead: boolean
  /** Changes fingerprint, so rows re-animate when something about them changes. */
  key: string
}

export function treeRows(m: Machine, repo: Repo): FileRow[] {
  const head = headTree(repo)
  const wt = worktree(m, repo)
  const unmerged = new Set(repo.unmerged)
  // Files inside an ignored folder (e.g. .venv/) collapse into one row for the folder.
  const ignoredDir = (p: string) => {
    const parts = p.split('/')
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/')
      if (isIgnored(wt, `${dir}/x`) && !(p in repo.index) && !(p in head)) return dir + '/'
    }
    return null
  }
  const collapsed = new Set<string>()
  const visible = Object.keys(wt).filter((p) => {
    const d = ignoredDir(p)
    if (d) collapsed.add(d)
    return !d
  })
  const paths = [...new Set([...Object.keys(head), ...Object.keys(repo.index), ...visible, ...unmerged])].sort()
  const dirRows: FileRow[] = [...collapsed].map((d) => ({
    path: d,
    work: 'ignored',
    inWork: true,
    stage: 'absent',
    inIndex: false,
    inHead: false,
    key: d,
  }))
  return [
    ...dirRows,
    ...paths.map((path) => {
      const inWork = path in wt
      const inIndex = path in repo.index
      const inHead = path in head
      let work: WorkState
      if (unmerged.has(path)) work = 'conflict'
      else if (!inIndex && inWork) work = isIgnored(wt, path) ? 'ignored' : 'untracked'
      else if (inIndex && !inWork) work = 'deleted'
      else if (inIndex && wt[path] !== repo.index[path]) work = 'modified'
      else work = 'clean'
      let stage: StageState
      if (unmerged.has(path)) stage = 'conflict'
      else if (!inIndex) stage = inHead ? 'deleted' : 'absent'
      else if (!inHead) stage = 'added'
      else if (head[path] !== repo.index[path]) stage = 'modified'
      else stage = 'same'
      const key = `${path}|${work}|${stage}|${(wt[path] ?? '').length}|${(repo.index[path] ?? '').length}|${(head[path] ?? '').length}`
      return { path, work, inWork, stage, inIndex, inHead, key }
    }),
  ].sort((x, y) => x.path.localeCompare(y.path))
}
