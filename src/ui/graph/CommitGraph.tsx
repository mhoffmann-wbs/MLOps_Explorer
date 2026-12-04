import { useMemo, useState } from 'react'
import { diffStat } from '../../sim/diff/lines'
import { treeChanges } from '../../sim/git/common'
import { subject } from '../../sim/git/repo'
import type { Repo } from '../../sim/types'
import { short } from '../../sim/util/hash'
import { formatGitDate } from '../../sim/util/time'
import { edgePath, LANE, layoutGraph, PAD, ROW, x, y } from './layout'
import './graph.css'

interface Props {
  repo: Repo | undefined
  /** Types a command into the terminal. */
  type: (command: string) => void
}

export function CommitGraph({ repo, type }: Props) {
  const layout = useMemo(() => (repo ? layoutGraph(repo) : null), [repo])
  const [selected, setSelected] = useState<string | null>(null)

  if (!repo) {
    return (
      <div className="graph-empty muted">
        Not a git repository yet. <button className="cmd-chip" onClick={() => type('git init')}>git init</button>
      </div>
    )
  }
  if (!layout || !layout.nodes.length) {
    const branch = repo.head.type === 'branch' ? repo.head.name : 'HEAD'
    return (
      <div className="graph-empty muted">
        No commits yet on <span className="ref ref-branch current">{branch}</span>. Stage files and make your first commit.
      </div>
    )
  }

  const width = PAD * 2 + (layout.lanes - 1) * LANE
  const height = layout.nodes.length * ROW
  const sel = layout.nodes.find((n) => n.commit.hash === selected)

  return (
    <div className="graph">
      <div className="graph-scroll">
        <div className="graph-canvas" style={{ height, ['--graph-w' as string]: `${width}px` }}>
          <svg className="graph-svg" width={width} height={height} aria-hidden>
            {layout.edges.map((e) => (
              <path key={`${e.from}-${e.to}`} d={edgePath(e)} className={`edge lane-${e.lane % 8}${e.ghost ? ' ghost' : ''}`} />
            ))}
            {layout.nodes.map((n) => (
              <g key={n.commit.hash} className="node-g" style={{ transform: `translate(${x(n.col)}px, ${y(n.row)}px)` }}>
                <circle
                  r={n.commit.parents.length > 1 ? 5 : 6.5}
                  className={`node lane-${n.col % 8}${n.ghost ? ' ghost' : ''}${n.isHead ? ' head' : ''}`}
                />
              </g>
            ))}
          </svg>
          <ol className="graph-rows">
            {layout.nodes.map((n) => (
              <li
                key={n.commit.hash}
                className={'graph-row' + (n.ghost ? ' ghost' : '') + (selected === n.commit.hash ? ' selected' : '')}
                style={{ top: n.row * ROW, height: ROW }}
                onClick={() => setSelected(selected === n.commit.hash ? null : n.commit.hash)}
                title={n.ghost ? 'No branch points here any more, but the reflog remembers it' : undefined}
              >
                <code className="hash">{short(n.commit.hash)}</code>
                {n.refs.map((r) => (
                  <span key={r.kind + r.name} className={`ref ref-${r.kind}${r.current ? ' current' : ''}`}>
                    {r.current ? `HEAD → ${r.name}` : r.kind === 'tag' ? `🏷 ${r.name}` : r.name}
                  </span>
                ))}
                <span className="subject">{subject(n.commit)}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
      {sel && (
        <div className="commit-detail">
          <div className="commit-detail-head">
            <code>{short(sel.commit.hash)}</code>
            <span className="muted">
              {sel.commit.author.name} · {formatGitDate(sel.commit.time)}
            </span>
            <button className="cmd-chip" onClick={() => type(`git show ${short(sel.commit.hash)}`)}>
              git show {short(sel.commit.hash)}
            </button>
          </div>
          <pre className="commit-message">{sel.commit.message}</pre>
          {sel.commit.parents.length < 2 && (
            <pre className="commit-stat">
              {diffStat(treeChanges(sel.commit.parents[0] ? repo.commits[sel.commit.parents[0]].tree : {}, sel.commit.tree))
                .map((l) => l.text)
                .join('\n')}
            </pre>
          )}
          {sel.ghost && <p className="muted">Unreachable: no branch or tag points to this commit. `git reflog` still knows it.</p>}
        </div>
      )}
    </div>
  )
}
