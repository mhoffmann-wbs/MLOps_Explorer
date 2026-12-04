import { useMemo } from 'react'
import { headCommit, subject } from '../../sim/git/repo'
import type { Machine, Repo } from '../../sim/types'
import { short } from '../../sim/util/hash'
import { relative } from '../../sim/util/path'
import { treeRows, type FileRow } from './trees'

interface Props {
  machine: Machine
  repo: Repo | undefined
  type: (command: string, select?: [number, number]) => void
  open: (absPath: string) => void
}

/** Short codes like `git status -s`, with the full word as tooltip. */
const WORK_LABEL: Record<FileRow['work'], [string, string]> = {
  clean: ['', 'unchanged'],
  untracked: ['U', 'untracked: git does not track this file yet'],
  modified: ['M', 'modified since it was staged'],
  deleted: ['D', 'deleted from the working directory'],
  conflict: ['!', 'merge conflict: fix it, then git add'],
  ignored: ['I', 'ignored by .gitignore'],
}
const STAGE_LABEL: Record<FileRow['stage'], [string, string]> = {
  same: ['', 'same as the last commit'],
  added: ['A', 'new file: will be added by the next commit'],
  modified: ['M', 'modified: the next commit will contain this version'],
  deleted: ['D', 'deleted: the next commit will remove it'],
  conflict: ['!', 'conflict'],
  absent: ['', ''],
}

export function ThreeTrees({ machine, repo, type, open }: Props) {
  const rows = useMemo(() => (repo ? treeRows(machine, repo) : []), [machine, repo])
  if (!repo) {
    return (
      <div className="trees-empty muted">
        Git tracks a project in three places: your <b>working directory</b>, the <b>staging area</b> and the <b>repository</b>. Create a repository
        first:{' '}
        <button className="cmd-chip" onClick={() => type('git init')}>
          git init
        </button>
      </div>
    )
  }

  const rel = (p: string) => relative(machine.cwd, `${repo.root}/${p}`)
  const quote = (p: string) => (/\s/.test(p) ? `"${p}"` : p)
  const head = headCommit(repo)
  const hasWorkChanges = rows.some((r) => ['untracked', 'modified', 'deleted', 'conflict'].includes(r.work))
  const hasStaged = rows.some((r) => ['added', 'modified', 'deleted'].includes(r.stage))
  const commitCmd = 'git commit -m ""'

  return (
    <div className="trees">
      <div className="tree-col">
        <h3 className="tree-title">Working directory</h3>
        <p className="tree-sub muted">the files you edit</p>
        <ul className="tree-list">
          {rows
            .filter((r) => r.inWork || r.work === 'deleted')
            .map((r) => (
              <li key={r.key} className={`tree-file work-${r.work}`}>
                <button
                  className="file-link"
                  title={r.path}
                  onClick={() => r.inWork && !r.path.endsWith('/') && open(`${repo.root}/${r.path}`)}
                  disabled={!r.inWork || r.path.endsWith('/')}
                >
                  {r.path}
                </button>
                {WORK_LABEL[r.work][0] && (
                  <span className="code-badge" title={WORK_LABEL[r.work][1]}>
                    {WORK_LABEL[r.work][0]}
                  </span>
                )}
                {['untracked', 'modified', 'deleted', 'conflict'].includes(r.work) && (
                  <button className="mini" title={`git add ${rel(r.path)}`} onClick={() => type(`git add ${quote(rel(r.path))}`)}>
                    +
                  </button>
                )}
              </li>
            ))}
        </ul>
      </div>

      <div className="tree-arrows">
        <button className="arrow fwd" disabled={!hasWorkChanges} onClick={() => type('git add .')} title="git add .: stage everything">
          <span aria-hidden>→</span>add
        </button>
        <button
          className="arrow back"
          onClick={() => type('git restore <file>', [12, 18])}
          title="git restore <file>: discard working-directory changes"
        >
          <span aria-hidden>←</span>restore
        </button>
      </div>

      <div className="tree-col">
        <h3 className="tree-title">Staging area</h3>
        <p className="tree-sub muted">what the next commit will contain</p>
        <ul className="tree-list">
          {rows
            .filter((r) => r.inIndex || r.stage === 'deleted' || r.stage === 'conflict')
            .map((r) => (
              <li key={r.key} className={`tree-file stage-${r.stage}`}>
                <span className="file-name" title={r.path}>
                  {r.path}
                </span>
                {STAGE_LABEL[r.stage][0] && (
                  <span className="code-badge" title={STAGE_LABEL[r.stage][1]}>
                    {STAGE_LABEL[r.stage][0]}
                  </span>
                )}
                {['added', 'modified', 'deleted'].includes(r.stage) && (
                  <button
                    className="mini"
                    title={`git restore --staged ${rel(r.path)}`}
                    onClick={() => type(`git restore --staged ${quote(rel(r.path))}`)}
                  >
                    −
                  </button>
                )}
              </li>
            ))}
        </ul>
      </div>

      <div className="tree-arrows">
        <button
          className="arrow fwd"
          disabled={!hasStaged && repo.op?.kind !== 'merge'}
          onClick={() => type(commitCmd, [15, 15])}
          title='git commit -m "…": save the staged snapshot'
        >
          <span aria-hidden>→</span>commit
        </button>
        <button className="arrow back" onClick={() => type('git restore --staged <file>', [21, 27])} title="git restore --staged <file>: unstage">
          <span aria-hidden>←</span>unstage
        </button>
      </div>

      <div className="tree-col">
        <h3 className="tree-title">Repository</h3>
        <p className="tree-sub muted">
          {head ? (
            <>
              latest commit <code>{short(head.hash)}</code> {subject(head)}
            </>
          ) : (
            'no commits yet'
          )}
        </p>
        <ul className="tree-list">
          {rows
            .filter((r) => r.inHead)
            .map((r) => (
              <li key={r.key} className="tree-file repo">
                <span className="file-name" title={r.path}>
                  {r.path}
                </span>
              </li>
            ))}
        </ul>
      </div>
    </div>
  )
}
