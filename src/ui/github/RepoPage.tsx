import { useState } from 'react'
import { canWrite, httpsUrl, sshUrl } from '../../sim/github/model'
import { reachable, subject } from '../../sim/git/repo'
import type { BranchProtection, GhRepo } from '../../sim/types'
import { short } from '../../sim/util/hash'
import { formatRelative } from '../../sim/util/time'
import { ActionsTab, CommitMark } from './ActionsPages'
import { FileEditor, type EditMode } from './FileEditor'
import { ErrorFlash, type GhProps } from './GitHubView'
import type { GhPage, RepoTab } from './nav'

type Props = GhProps & { page: Extract<GhPage, { kind: 'repo' }> }

const NO_RULES: BranchProtection = { requirePullRequest: false, requiredApprovals: 0, requireChecks: false }

const TABS: [RepoTab, string][] = [
  ['code', '<> Code'],
  ['commits', 'Commits'],
  ['pulls', 'Pull requests'],
  ['actions', 'Actions'],
  ['settings', 'Settings'],
]

export function RepoPage(props: Props) {
  const { world, actor, act, go, page } = props
  const repo = world.github.repos[page.repo]
  const [error, setError] = useState<string | null>(null)
  if (!repo) return <p className="gh-empty">404: this repository does not exist (yet).</p>
  const writer = canWrite(repo, actor)
  const openPulls = world.github.pulls.filter((p) => p.repo === page.repo && p.state === 'open').length

  return (
    <div className="gh-repo">
      <div className="gh-repo-head">
        <h2>
          📘 <span className="muted">{repo.owner} /</span> <b>{repo.name}</b> <span className="badge">{repo.private ? 'Private' : 'Public'}</span>
        </h2>
        {repo.forkOf && (
          <div className="muted gh-forked">
            forked from{' '}
            <button className="gh-link" onClick={() => go({ kind: 'repo', repo: repo.forkOf!, tab: 'code' })}>
              {repo.forkOf}
            </button>
          </div>
        )}
        {repo.owner !== actor && (
          <button
            className="btn small gh-fork"
            onClick={() => {
              const err = act({ type: 'fork', repo: page.repo })
              if (err) setError(err)
              else go({ kind: 'repo', repo: `${actor}/${repo.name}`, tab: 'code' })
            }}
          >
            ⑂ Fork
          </button>
        )}
      </div>
      <ErrorFlash error={error} />
      <nav className="gh-tabs">
        {TABS.filter(([t]) => t !== 'settings' || writer).map(([t, label]) => (
          <button key={t} className={page.tab === t ? 'active' : ''} onClick={() => go({ kind: 'repo', repo: page.repo, tab: t })}>
            {label}
            {t === 'pulls' && openPulls > 0 && <span className="gh-count">{openPulls}</span>}
          </button>
        ))}
      </nav>
      {page.tab === 'code' && <CodeTab {...props} repo={repo} />}
      {page.tab === 'commits' && <CommitsTab {...props} repo={repo} />}
      {page.tab === 'pulls' && <PullsTab {...props} />}
      {page.tab === 'actions' && <ActionsTab {...props} repo={repo} writer={writer} />}
      {page.tab === 'settings' && writer && <SettingsTab {...props} repo={repo} />}
    </div>
  )
}

function CodeTab({ world, actor, act, go, type, page, repo }: Props & { repo: GhRepo }) {
  const [cloneOpen, setCloneOpen] = useState(false)
  const [editing, setEditing] = useState<EditMode | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const branches = Object.keys(repo.branches).sort()
  const ssh = sshUrl(page.repo)
  if (!branches.length) {
    return (
      <div className="gh-quick">
        <h3>Quick setup</h3>
        <p>
          This repository is empty. Its address: <code>{ssh}</code>
        </p>
        <h4>…or push an existing repository from the command line</h4>
        <div className="gh-cmds">
          {[`git remote add origin ${ssh}`, 'git branch -M main', 'git push -u origin main'].map((c) => (
            <button key={c} className="cmd-chip" onClick={() => type(c)}>
              {c}
            </button>
          ))}
        </div>
        <h4>…or clone it and start from scratch</h4>
        <div className="gh-cmds">
          <button className="cmd-chip" onClick={() => type(`git clone ${ssh}`)}>
            git clone {ssh}
          </button>
        </div>
      </div>
    )
  }
  const branch = page.branch && repo.branches[page.branch] ? page.branch : repo.defaultBranch in repo.branches ? repo.defaultBranch : branches[0]
  const tip = repo.commits[repo.branches[branch]]
  const commitCount = reachable(repo, [tip.hash]).size
  const dir = page.path ?? ''
  const entries = new Map<string, boolean>()
  for (const p of Object.keys(tip.tree)) {
    if (dir && !p.startsWith(dir + '/')) continue
    const rest = dir ? p.slice(dir.length + 1) : p
    const slash = rest.indexOf('/')
    entries.set(slash === -1 ? rest : rest.slice(0, slash), slash !== -1)
  }
  const sorted = [...entries].sort(([a, ad], [b, bd]) => Number(bd) - Number(ad) || a.localeCompare(b))
  const openFile = dir in tip.tree ? dir : null

  // "Compare & pull request" for branches the user pushed recently and that have no open PR.
  const recent = repo.pushes
    .filter((p) => p.actor === actor && p.branch !== repo.defaultBranch && repo.branches[p.branch] && world.clock - p.time < 3600)
    .filter((p) => !world.github.pulls.some((pr) => pr.state === 'open' && pr.head.repo === page.repo && pr.head.branch === p.branch))
  const banner = recent[recent.length - 1]
  const baseRepo = repo.forkOf ?? page.repo
  const canEdit = canWrite(repo, actor)
  // Without write access, editing goes through your fork (as on github.com).
  const myFork = Object.values(world.github.repos).find((r) => r.owner === actor && r.forkOf === page.repo)
  const fork = canEdit ? undefined : { repo: `${actor}/${myFork?.name ?? repo.name}`, exists: !!myFork }
  const viaFork = 'Fork this repository and propose changes'

  if (editing)
    return (
      <div className="gh-code">
        <FileEditor
          actor={actor}
          act={act}
          go={go}
          repo={page.repo}
          baseRepo={baseRepo}
          branch={branch}
          mode={editing}
          dir={openFile ? (openFile.includes('/') ? openFile.slice(0, openFile.lastIndexOf('/')) : '') : dir}
          fork={fork}
          onCancel={() => setEditing(null)}
          onDone={() => setEditing(null)}
        />
      </div>
    )

  return (
    <div className="gh-code">
      {banner && (
        <div className="gh-banner">
          <span>
            <b>{banner.branch}</b> had recent pushes {formatRelative(banner.time, world.clock)}
          </span>
          <button
            className="btn small primary"
            onClick={() => go({ kind: 'compare', repo: baseRepo, base: world.github.repos[baseRepo]?.defaultBranch ?? 'main', head: { repo: page.repo, branch: banner.branch } })}
          >
            Compare &amp; pull request
          </button>
        </div>
      )}
      <div className="gh-code-bar">
        <select value={branch} onChange={(e) => go({ ...page, branch: e.target.value, path: undefined })}>
          {branches.map((b) => (
            <option key={b} value={b}>
              ⑂ {b}
            </option>
          ))}
        </select>
        <span className="muted">
          {branches.length} branch{branches.length > 1 ? 'es' : ''}
        </span>
        <button className="gh-link" onClick={() => go({ kind: 'repo', repo: page.repo, tab: 'commits', branch })}>
          🕘 {commitCount} commits
        </button>
        <div className="gh-clone-wrap">
          {!openFile && (
            <span className="gh-add-wrap">
              <button className="btn small" title={canEdit ? undefined : viaFork} onClick={() => setAddOpen((o) => !o)}>
                Add file ▾
              </button>
              {addOpen && (
                <div className="gh-clone">
                  <button
                    className="gh-link"
                    onClick={() => {
                      setAddOpen(false)
                      setEditing({ kind: 'new' })
                    }}
                  >
                    ＋ Create new file
                  </button>
                </div>
              )}
            </span>
          )}
          <button className="btn small primary" onClick={() => setCloneOpen((o) => !o)}>
            &lt;&gt; Code ▾
          </button>
          {cloneOpen && (
            <div className="gh-clone">
              <b>Clone</b>
              {[
                ['SSH', ssh],
                ['HTTPS', httpsUrl(page.repo)],
              ].map(([label, url]) => (
                <div key={label}>
                  <span className="muted">{label}</span>
                  <button className="cmd-chip" title="Type the clone command into the terminal" onClick={() => type(`git clone ${url}`)}>
                    git clone {url}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="gh-last-commit">
        <b>{tip.author.name}</b> {subject(tip)} <code className="muted">{short(tip.hash)}</code>
        <span className="muted"> · {formatRelative(tip.time, world.clock)}</span>
        <CommitMark world={world} repo={page.repo} commit={tip.hash} go={go} />
      </div>
      {openFile ? (
        <div className="gh-file">
          <div className="gh-file-head">
            <button className="gh-link" onClick={() => go({ ...page, path: openFile.includes('/') ? openFile.slice(0, openFile.lastIndexOf('/')) : undefined })}>
              ← back
            </button>
            <code>{openFile}</code>
            <span className="gh-file-actions">
              <button
                className="btn small"
                title={canEdit ? 'Edit this file' : viaFork}
                aria-label="Edit this file"
                onClick={() => setEditing({ kind: 'edit', path: openFile, content: tip.tree[openFile] })}
              >
                ✏️ Edit
              </button>
              <button
                className="btn small"
                title={canEdit ? 'Delete this file' : viaFork}
                aria-label="Delete this file"
                onClick={() => setEditing({ kind: 'delete', path: openFile })}
              >
                🗑 Delete
              </button>
            </span>
          </div>
          <pre>{tip.tree[openFile]}</pre>
        </div>
      ) : (
        <>
          <ul className="gh-files">
            {dir && (
              <li>
                <button className="gh-link" onClick={() => go({ ...page, branch, path: dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : undefined })}>
                  📁 ..
                </button>
              </li>
            )}
            {sorted.map(([name, isDir]) => (
              <li key={name}>
                <button className="gh-link" onClick={() => go({ ...page, branch, path: dir ? `${dir}/${name}` : name })}>
                  {isDir ? '📁' : '📄'} {name}
                </button>
              </li>
            ))}
          </ul>
          {!dir && tip.tree['README.md'] && (
            <div className="gh-readme">
              <div className="gh-file-head">README.md</div>
              <pre>{tip.tree['README.md']}</pre>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function CommitsTab({ world, page, repo, go }: Props & { repo: GhRepo }) {
  const branches = Object.keys(repo.branches).sort()
  const branch = page.branch && repo.branches[page.branch] ? page.branch : repo.defaultBranch
  const tip = repo.branches[branch]
  if (!tip) return <p className="gh-empty muted">No commits yet.</p>
  const commits = [...reachable(repo, [tip])].map((h) => repo.commits[h]).sort((a, b) => b.seq - a.seq)
  return (
    <div className="gh-commits">
      <select value={branch} onChange={(e) => go({ ...page, branch: e.target.value })}>
        {branches.map((b) => (
          <option key={b}>{b}</option>
        ))}
      </select>
      <ul className="gh-list">
        {commits.map((c) => (
          <li key={c.hash} className="gh-commit">
            <span>
              <b>{subject(c)}</b>
              <br />
              <span className="muted">
                {c.author.name} committed {formatRelative(c.time, world.clock)}
                {c.parents.length > 1 ? ' · merge commit' : ''}
              </span>
            </span>
            <span className="gh-commit-end">
              <CommitMark world={world} repo={page.repo} commit={c.hash} go={go} />
              <code>{short(c.hash)}</code>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function PullsTab({ world, page, go }: Props) {
  const [showClosed, setShowClosed] = useState(false)
  const pulls = world.github.pulls.filter((p) => p.repo === page.repo)
  const shown = pulls.filter((p) => (showClosed ? p.state !== 'open' : p.state === 'open')).reverse()
  return (
    <div className="gh-pulls">
      <div className="gh-pulls-bar">
        <button className={'gh-filter' + (!showClosed ? ' active' : '')} onClick={() => setShowClosed(false)}>
          {pulls.filter((p) => p.state === 'open').length} Open
        </button>
        <button className={'gh-filter' + (showClosed ? ' active' : '')} onClick={() => setShowClosed(true)}>
          {pulls.filter((p) => p.state !== 'open').length} Closed
        </button>
        <button className="btn small primary" onClick={() => go({ kind: 'compare', repo: page.repo })}>
          New pull request
        </button>
      </div>
      {!shown.length && <p className="gh-empty muted">No {showClosed ? 'closed' : 'open'} pull requests.</p>}
      <ul className="gh-list">
        {shown.map((p) => (
          <li key={p.number}>
            <button className="gh-row" onClick={() => go({ kind: 'pr', repo: p.repo, number: p.number, tab: 'conversation' })}>
              <span className={`gh-state ${p.state}`}>{p.state}</span> <b>{p.title}</b>
              <span className="muted">
                {' '}
                #{p.number} by {p.author} · {p.head.repo.split('/')[0]}:{p.head.branch} → {p.base}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SettingsTab({ world, act, page, repo }: Props & { repo: GhRepo }) {
  const [error, setError] = useState<string | null>(null)
  const [collab, setCollab] = useState('')
  const [secret, setSecret] = useState({ name: '', value: '' })
  const rules = repo.protection[repo.defaultBranch]
  const run = (a: Parameters<typeof act>[0]) => setError(act(a) ?? null)
  const setRules = (patch: Partial<NonNullable<typeof rules>>) =>
    run({
      type: 'protect-branch',
      repo: page.repo,
      branch: repo.defaultBranch,
      rules: { ...NO_RULES, ...rules, ...patch },
    })
  return (
    <div className="gh-settings">
      <ErrorFlash error={error} />
      <section>
        <h3>Collaborators</h3>
        <p className="muted">People who can push to this repository and merge pull requests.</p>
        <ul>
          <li>
            {repo.owner} <span className="badge">owner</span>
          </li>
          {repo.collaborators.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <div className="gh-inline">
          <select value={collab} onChange={(e) => setCollab(e.target.value)}>
            <option value="">Add people…</option>
            {Object.keys(world.github.users)
              .filter((u) => u !== repo.owner && !repo.collaborators.includes(u))
              .map((u) => (
                <option key={u}>{u}</option>
              ))}
          </select>
          <button className="btn small" disabled={!collab} onClick={() => (run({ type: 'add-collaborator', repo: page.repo, login: collab }), setCollab(''))}>
            Add
          </button>
        </div>
      </section>
      <section>
        <h3>Branch protection: {repo.defaultBranch}</h3>
        <label className="gh-check">
          <input type="checkbox" checked={!!rules?.requirePullRequest} onChange={(e) => setRules({ requirePullRequest: e.target.checked })} /> Require a pull request
          before merging (no direct pushes)
        </label>
        <label className="gh-check">
          <input type="checkbox" checked={(rules?.requiredApprovals ?? 0) > 0} onChange={(e) => setRules({ requiredApprovals: e.target.checked ? 1 : 0 })} /> Require
          one approving review
        </label>
        <label className="gh-check">
          <input type="checkbox" checked={!!rules?.requireChecks} onChange={(e) => setRules({ requireChecks: e.target.checked })} /> Require status checks to pass
          (GitHub Actions)
        </label>
        <p className="muted gh-note">
          Needs a workflow with an <code>on: pull_request</code> trigger. Without one, no checks ever run on the pull request and GitHub has nothing to wait for.
        </p>
      </section>
      <section>
        <h3>Secrets and variables → Actions</h3>
        <p className="muted">Encrypted values for workflows. Once saved, nobody (not even you) can read them here again.</p>
        <ul>
          {Object.entries(repo.secrets).map(([name, s]) => (
            <li key={name}>
              🔒 <code>{name}</code> <span className="muted">updated {formatRelative(s.updated, world.clock)}</span>
            </li>
          ))}
        </ul>
        <div className="gh-inline">
          <input placeholder="NAME" value={secret.name} onChange={(e) => setSecret({ ...secret, name: e.target.value.toUpperCase() })} />
          <input placeholder="value" type="password" value={secret.value} onChange={(e) => setSecret({ ...secret, value: e.target.value })} />
          <button
            className="btn small"
            onClick={() => {
              const err = act({ type: 'set-secret', repo: page.repo, ...secret })
              setError(err ?? null)
              if (!err) setSecret({ name: '', value: '' })
            }}
          >
            Add secret
          </button>
        </div>
      </section>
    </div>
  )
}
