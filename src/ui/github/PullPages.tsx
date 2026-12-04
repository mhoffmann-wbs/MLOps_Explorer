import { useState } from 'react'
import { canWrite, findPr, graphOf, mergeBlockers, prCommits, prConflicts, prTips, reviewStates } from '../../sim/github/model'
import { mergeBase, reachable, subject } from '../../sim/git/repo'
import type { LineComment, MergeMethod, PrEvent, PullRequest, ReviewState, Tree } from '../../sim/types'
import { short } from '../../sim/util/hash'
import { formatRelative } from '../../sim/util/time'
import { PrChecks } from './ActionsPages'
import { DiffView } from './DiffView'
import { ErrorFlash, type GhProps } from './GitHubView'
import type { GhPage, PrTab } from './nav'

// ---- compare / open a pull request ----

export function ComparePage({ world, actor, act, go, page }: GhProps & { page: Extract<GhPage, { kind: 'compare' }> }) {
  const baseRepo = world.github.repos[page.repo]
  // Heads: this repo and its forks.
  const headRepos = Object.values(world.github.repos).filter((r) => `${r.owner}/${r.name}` === page.repo || r.forkOf === page.repo)
  const [base, setBase] = useState(page.base ?? baseRepo?.defaultBranch ?? 'main')
  const [head, setHead] = useState(page.head ?? { repo: page.repo, branch: '' })
  const headRepo = world.github.repos[head.repo]
  const headBranches = headRepo ? Object.keys(headRepo.branches).sort() : []
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  if (!baseRepo) return <p className="gh-empty">Repository not found.</p>

  const baseTip = baseRepo.branches[base]
  const headTip = headRepo?.branches[head.branch]
  const graph = graphOf(baseRepo, headRepo)
  let before: Tree = {}
  let after: Tree = {}
  let commits: string[] = []
  if (baseTip && headTip) {
    const mb = mergeBase(graph, baseTip, headTip)
    before = mb ? graph.commits[mb].tree : {}
    after = graph.commits[headTip].tree
    const exclude = reachable(graph, [baseTip])
    commits = [...reachable(graph, [headTip])].filter((h) => !exclude.has(h)).sort((a, b) => graph.commits[a].seq - graph.commits[b].seq)
  }
  const defaultTitle = commits.length === 1 ? subject(graph.commits[commits[0]]) : head.branch.replace(/[-_/]/g, ' ')

  return (
    <div className="gh-compare">
      <h2>Open a pull request</h2>
      <p className="muted">Propose merging the changes on a branch into another. Others can review and discuss before anything is merged.</p>
      <div className="gh-compare-bar">
        <span>base:</span>
        <select value={base} onChange={(e) => setBase(e.target.value)}>
          {Object.keys(baseRepo.branches).map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
        <span>←</span>
        <span>compare:</span>
        <select value={head.repo} onChange={(e) => setHead({ repo: e.target.value, branch: '' })}>
          {headRepos.map((r) => (
            <option key={`${r.owner}/${r.name}`} value={`${r.owner}/${r.name}`}>
              {r.owner}/{r.name}
            </option>
          ))}
        </select>
        <select value={head.branch} onChange={(e) => setHead({ ...head, branch: e.target.value })}>
          <option value="">choose a branch…</option>
          {headBranches.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
      </div>
      <ErrorFlash error={error} />
      {head.branch && !commits.length && <p className="gh-note">There isn't anything to compare: {base} already has everything on {head.branch}.</p>}
      {commits.length > 0 && (
        <>
          <div className="gh-form gh-pr-form">
            <input placeholder="Title" value={title || defaultTitle} onChange={(e) => setTitle(e.target.value)} />
            <textarea rows={4} placeholder="Describe what this changes and why." value={body} onChange={(e) => setBody(e.target.value)} />
            <button
              className="btn primary"
              onClick={() => {
                const r = act({ type: 'open-pr', repo: page.repo, base, head, title: title || defaultTitle, body })
                if (r) return setError(r)
                const pr = [...world.github.pulls].filter((p) => p.repo === page.repo).length + 1
                go({ kind: 'pr', repo: page.repo, number: pr, tab: 'conversation' })
              }}
            >
              Create pull request
            </button>
            <span className="muted">
              as @{actor}: {commits.length} commit{commits.length > 1 ? 's' : ''}
            </span>
          </div>
          <DiffView before={before} after={after} />
        </>
      )}
    </div>
  )
}

// ---- a pull request ----

export function PullPage({ world, actor, act, go, page }: GhProps & { page: Extract<GhPage, { kind: 'pr' }> }) {
  const pr = findPr(world, page.repo, page.number)
  const [error, setError] = useState<string | null>(null)
  if (!pr) return <p className="gh-empty">Pull request not found.</p>
  const commits = prCommits(world, pr)
  const graph = graphOf(world.github.repos[pr.repo], world.github.repos[pr.head.repo])
  const tabs: [PrTab, string, number?][] = [
    ['conversation', 'Conversation', pr.timeline.filter((e) => e.type === 'comment' || e.type === 'review').length],
    ['commits', 'Commits', commits.length],
    ['files', 'Files changed'],
  ]
  const run = (a: Parameters<typeof act>[0]) => setError(act(a) ?? null)

  return (
    <div className="gh-pr">
      <h2>
        {pr.title} <span className="muted">#{pr.number}</span>
      </h2>
      <div className="gh-pr-meta">
        <span className={`gh-state big ${pr.state}`}>{pr.state === 'merged' ? '⑃ Merged' : pr.state === 'closed' ? '✕ Closed' : '⑂ Open'}</span>
        <span>
          <b>{pr.author}</b> {pr.state === 'merged' ? 'merged' : 'wants to merge'} {commits.length} commit{commits.length === 1 ? '' : 's'} into{' '}
          <code>{pr.base}</code> from{' '}
          <code>
            {pr.head.repo === pr.repo ? '' : `${pr.head.repo.split('/')[0]}:`}
            {pr.head.branch}
          </code>
        </span>
      </div>
      <nav className="gh-tabs">
        {tabs.map(([t, label, n]) => (
          <button key={t} className={page.tab === t ? 'active' : ''} onClick={() => go({ ...page, tab: t })}>
            {label}
            {n ? <span className="gh-count">{n}</span> : null}
          </button>
        ))}
      </nav>
      <ErrorFlash error={error} />
      {page.tab === 'conversation' && <Conversation pr={pr} world={world} actor={actor} run={run} go={go} graph={graph} />}
      {page.tab === 'commits' && (
        <ul className="gh-list">
          {commits.map((h) => (
            <li key={h} className="gh-commit">
              <span>
                <b>{subject(graph.commits[h])}</b>
                <br />
                <span className="muted">{graph.commits[h].author.name}</span>
              </span>
              <code>{short(h)}</code>
            </li>
          ))}
        </ul>
      )}
      {page.tab === 'files' && <FilesChanged pr={pr} world={world} actor={actor} run={run} graph={graph} />}
    </div>
  )
}

type Run = (a: Parameters<GhProps['act']>[0]) => void
type Graph = ReturnType<typeof graphOf>

function Timeline({ e, graph, now }: { e: PrEvent; graph: Graph; now: number }) {
  const when = <span className="muted"> · {formatRelative(e.time, now)}</span>
  switch (e.type) {
    case 'comment':
      return (
        <div className="gh-comment">
          <div className="gh-comment-head">
            <b>{e.author}</b> commented{when}
          </div>
          <p>{e.body}</p>
        </div>
      )
    case 'review': {
      const label: Record<ReviewState, string> = { approved: '✅ approved these changes', changes_requested: '✋ requested changes', commented: '💬 reviewed' }
      return (
        <div className={`gh-comment review-${e.state}`}>
          <div className="gh-comment-head">
            <b>{e.author}</b> {label[e.state]}
            {when}
          </div>
          {e.body && <p>{e.body}</p>}
          {e.comments.map((c, i) => (
            <div key={i} className="gh-line-ref">
              <code>
                {c.path}:{c.line}
              </code>{' '}
              {c.body}
            </div>
          ))}
        </div>
      )
    }
    case 'commits':
      return (
        <div className="gh-event">
          <b>{e.author}</b> added {e.hashes.length} commit{e.hashes.length > 1 ? 's' : ''}
          {when}
          <ul>
            {e.hashes.map((h) => (
              <li key={h}>
                <code>{short(h)}</code> {graph.commits[h] ? subject(graph.commits[h]) : ''}
              </li>
            ))}
          </ul>
        </div>
      )
    case 'merged':
      return (
        <div className="gh-event merged">
          ⑃ <b>{e.author}</b> merged this pull request{when}
        </div>
      )
    case 'closed':
      return (
        <div className="gh-event closed">
          ✕ <b>{e.author}</b> closed this pull request{when}
        </div>
      )
    case 'reopened':
      return (
        <div className="gh-event">
          ↺ <b>{e.author}</b> reopened this pull request{when}
        </div>
      )
    case 'head-deleted':
      return (
        <div className="gh-event">
          🗑 <b>{e.author}</b> deleted the head branch{when}
        </div>
      )
  }
}

function Conversation({ pr, world, actor, run, go, graph }: { pr: PullRequest; world: GhProps['world']; actor: string; run: Run; go: GhProps['go']; graph: Graph }) {
  const [comment, setComment] = useState('')
  const [method, setMethod] = useState<MergeMethod>('merge')
  const writer = canWrite(world.github.repos[pr.repo], actor)
  const blockers = mergeBlockers(world, pr)
  const conflicts = pr.state === 'open' ? prConflicts(world, pr) : []
  const states = reviewStates(pr)
  const headExists = !!prTips(world, pr).head
  const headWriter = canWrite(world.github.repos[pr.head.repo], actor)

  return (
    <div className="gh-conversation">
      <div className="gh-comment">
        <div className="gh-comment-head">
          <b>{pr.author}</b> opened this pull request · {formatRelative(pr.created, world.clock)}
        </div>
        <p>{pr.body || <span className="muted">No description provided.</span>}</p>
      </div>
      {pr.timeline.map((e, i) => (
        <Timeline key={i} e={e} graph={graph} now={world.clock} />
      ))}

      {pr.state === 'open' && <PrChecks world={world} pr={pr} go={go} />}
      {pr.state === 'open' && (
        <div className={'gh-merge-box' + (blockers.length ? ' blocked' : ' ready')}>
          {states.size > 0 && (
            <div>
              {[...states].map(([who, s]) => (
                <div key={who}>
                  {s === 'approved' ? '✅' : '✋'} <b>{who}</b> {s === 'approved' ? 'approved' : 'requested changes'}
                </div>
              ))}
            </div>
          )}
          {conflicts.length > 0 && (
            <div>
              ⚠ Conflicts in <code>{conflicts.join(', ')}</code>. Merge {pr.base} into your branch locally, resolve, and push.
            </div>
          )}
          {blockers.length ? blockers.map((b) => <div key={b}>⛔ {b}</div>) : <div>✔ This branch has no conflicts with the base branch.</div>}
          {writer ? (
            <div className="gh-merge-actions">
              <select value={method} onChange={(e) => setMethod(e.target.value as MergeMethod)}>
                <option value="merge">Create a merge commit</option>
                <option value="squash">Squash and merge</option>
                <option value="rebase">Rebase and merge</option>
              </select>
              <button className="btn primary" disabled={blockers.length > 0} onClick={() => run({ type: 'merge-pr', repo: pr.repo, number: pr.number, method })}>
                Merge pull request
              </button>
            </div>
          ) : (
            <div className="muted">Only people with write access to {pr.repo} can merge.</div>
          )}
        </div>
      )}
      {pr.state === 'merged' && headExists && headWriter && pr.head.branch !== world.github.repos[pr.head.repo]?.defaultBranch && (
        <div className="gh-merge-box ready">
          Pull request successfully merged and closed. You can safely delete the branch.
          <button className="btn small" onClick={() => run({ type: 'delete-branch', repo: pr.head.repo, branch: pr.head.branch })}>
            Delete branch
          </button>
        </div>
      )}

      <div className="gh-form">
        <textarea rows={3} placeholder="Leave a comment" value={comment} onChange={(e) => setComment(e.target.value)} />
        <div className="row-actions">
          {pr.state === 'open' && (writer || pr.author === actor) && (
            <button className="btn" onClick={() => (run({ type: 'close-pr', repo: pr.repo, number: pr.number, comment }), setComment(''))}>
              {comment.trim() ? 'Close with comment' : 'Close pull request'}
            </button>
          )}
          {pr.state === 'closed' && (
            <button className="btn" onClick={() => run({ type: 'reopen-pr', repo: pr.repo, number: pr.number })}>
              Reopen
            </button>
          )}
          <button className="btn primary" disabled={!comment.trim()} onClick={() => (run({ type: 'comment', repo: pr.repo, number: pr.number, body: comment }), setComment(''))}>
            Comment
          </button>
        </div>
      </div>
    </div>
  )
}

function FilesChanged({ pr, world, actor, run, graph }: { pr: PullRequest; world: GhProps['world']; actor: string; run: Run; graph: Graph }) {
  const [pending, setPending] = useState<LineComment[]>([])
  const [reviewing, setReviewing] = useState(false)
  const [body, setBody] = useState('')
  const [state, setState] = useState<ReviewState>('commented')
  const { base, head } = prTips(world, pr)
  const mergedTip = pr.merge?.commit
  const headTip = head ?? (pr.timeline.flatMap((e) => (e.type === 'commits' ? e.hashes : [])).pop() as string | undefined)
  if (!headTip || (!base && !mergedTip)) return <p className="gh-empty muted">The branches of this pull request are gone.</p>
  const mb = base ? mergeBase(graph, base, headTip) : null
  const before = mb ? graph.commits[mb].tree : {}
  const after = graph.commits[headTip].tree
  const existing = pr.timeline.flatMap((e) => (e.type === 'review' ? e.comments.map((c) => ({ ...c, author: e.author })) : []))
  const own = pr.author === actor

  return (
    <div className="gh-files-changed">
      {pr.state === 'open' && (
        <div className="gh-review-bar">
          <span className="muted">Tip: hover a line and click + to comment on it.</span>
          <button className="btn small primary" onClick={() => setReviewing((r) => !r)}>
            Review changes{pending.length ? ` (${pending.length})` : ''} ▾
          </button>
        </div>
      )}
      {reviewing && (
        <div className="gh-review-panel">
          <textarea rows={3} placeholder="Leave a summary of your review" value={body} onChange={(e) => setBody(e.target.value)} />
          {(['commented', 'approved', 'changes_requested'] as ReviewState[]).map((s) => (
            <label key={s} className="gh-check">
              <input type="radio" name="review" checked={state === s} disabled={own && s !== 'commented'} onChange={() => setState(s)} />
              <b>{s === 'commented' ? 'Comment' : s === 'approved' ? 'Approve' : 'Request changes'}</b>
              <span className="muted">
                {' '}
                {s === 'commented' ? 'General feedback without explicit approval.' : s === 'approved' ? 'Ready to merge.' : 'Must be addressed before merging.'}
              </span>
            </label>
          ))}
          <button
            className="btn primary"
            onClick={() => {
              run({ type: 'review', repo: pr.repo, number: pr.number, state, body, comments: pending })
              setPending([])
              setBody('')
              setReviewing(false)
            }}
          >
            Submit review
          </button>
        </div>
      )}
      <DiffView before={before} after={after} comments={existing} pending={pending} onComment={pr.state === 'open' ? (c) => setPending((p) => [...p, c]) : undefined} />
    </div>
  )
}
