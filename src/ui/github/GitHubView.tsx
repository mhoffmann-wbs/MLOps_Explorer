import { useState } from 'react'
import type { GhAction } from '../../sim/github/actions'
import { canWrite } from '../../sim/github/model'
import type { World } from '../../sim/types'
import { formatRelative } from '../../sim/util/time'
import { pageFromLink, urlOf, type GhPage } from './nav'
import { RunPage } from './ActionsPages'
import { ComparePage, PullPage } from './PullPages'
import { RepoPage } from './RepoPage'
import './github.css'

export interface GhProps {
  world: World
  actor: string
  /** Performs a GitHub action as `actor`; returns GitHub's refusal, if any. */
  act: (a: GhAction) => string | undefined
  go: (p: GhPage) => void
  /** Types a command into the terminal. */
  type: (command: string) => void
}

interface Props extends Omit<GhProps, 'go'> {
  page: GhPage
  setPage: (p: GhPage) => void
  /** Switch to another user ("switch hats"): anyone in the sandbox, the mission's teammates (read-only) in a mission. */
  setActor?: (login: string) => void
  /** Who can be chosen (all users when absent). */
  hats?: string[]
  /** Shown as the switcher's tooltip. */
  hatsNote?: string
}

export function GitHubView({ page, setPage, setActor, hats, hatsNote, ...props }: Props) {
  const [back, setBack] = useState<GhPage[]>([])
  const [showNotices, setShowNotices] = useState(false)
  const go = (p: GhPage) => {
    setBack((b) => [...b.slice(-30), page])
    setPage(p)
    setShowNotices(false)
  }
  const { world, actor } = props
  const notices = [...world.notices].reverse()

  return (
    <div className="gh">
      <div className="gh-chrome">
        <button className="gh-nav-btn" disabled={!back.length} onClick={() => (setPage(back[back.length - 1]), setBack(back.slice(0, -1)))} aria-label="Back">
          ←
        </button>
        <button className="gh-nav-btn" onClick={() => go({ kind: 'home' })} aria-label="GitHub home">
          ⌂
        </button>
        <div className="gh-address" title="Simulated: nothing here talks to the real GitHub">
          🔒 {urlOf(page)}
        </div>
        <div className="gh-bell-wrap">
          <button className="gh-nav-btn" onClick={() => setShowNotices((v) => !v)} aria-label="Notifications">
            🔔{notices.length > 0 && <span className="gh-bell-count">{notices.length}</span>}
          </button>
          {showNotices && (
            <div className="gh-notices">
              {!notices.length && <p className="muted">Nothing yet. Teammates' activity shows up here.</p>}
              {notices.map((n, i) => (
                <button key={i} className="gh-notice" onClick={() => n.link && go(pageFromLink(n.link))}>
                  <b>{n.actor}</b> {n.text.replace(new RegExp(`^${n.actor[0].toUpperCase() + n.actor.slice(1)} `), '')}
                  <span className="muted"> · {formatRelative(n.time, world.clock)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {setActor ? (
          <select className="gh-actor" value={actor} onChange={(e) => setActor(e.target.value)} title={hatsNote ?? 'Sandbox: act as another user'}>
            {(hats ?? Object.keys(world.github.users)).map((u) => (
              <option key={u} value={u}>
                @{u}
              </option>
            ))}
          </select>
        ) : (
          <span className="gh-avatar" title={`Signed in as ${actor}`}>
            {actor[0].toUpperCase()}
          </span>
        )}
      </div>
      <div className="gh-page">
        {page.kind === 'home' && <Home {...props} go={go} />}
        {page.kind === 'new-repo' && <NewRepo {...props} go={go} />}
        {page.kind === 'keys' && <Keys {...props} go={go} />}
        {page.kind === 'repo' && <RepoPage {...props} go={go} page={page} />}
        {page.kind === 'compare' && <ComparePage {...props} go={go} page={page} />}
        {page.kind === 'pr' && <PullPage {...props} go={go} page={page} />}
        {page.kind === 'run' && <RunPage {...props} go={go} page={page} />}
      </div>
    </div>
  )
}

export function ErrorFlash({ error }: { error: string | null }) {
  return error ? <div className="gh-flash">{error}</div> : null
}

function Home({ world, actor, go }: GhProps) {
  const repos = Object.values(world.github.repos)
  const mine = repos.filter((r) => canWrite(r, actor))
  const others = repos.filter((r) => !canWrite(r, actor) && !r.private)
  const myPulls = world.github.pulls.filter((p) => p.author === actor || canWrite(world.github.repos[p.repo], actor))
  return (
    <div className="gh-home">
      <aside className="gh-side">
        <div className="gh-side-head">
          <b>Your repositories</b>
          <button className="btn small primary" onClick={() => go({ kind: 'new-repo' })}>
            New
          </button>
        </div>
        {!mine.length && <p className="muted">None yet.</p>}
        {mine.map((r) => (
          <button key={`${r.owner}/${r.name}`} className="gh-link" onClick={() => go({ kind: 'repo', repo: `${r.owner}/${r.name}`, tab: 'code' })}>
            {r.owner}/{r.name}
          </button>
        ))}
        <div className="gh-side-head" style={{ marginTop: 14 }}>
          <b>Account</b>
        </div>
        <button className="gh-link" onClick={() => go({ kind: 'keys' })}>
          Settings → SSH keys ({world.github.users[actor]?.sshKeys.length ?? 0})
        </button>
      </aside>
      <section className="gh-main">
        <h3>Pull requests</h3>
        {!myPulls.length && <p className="muted">No pull requests involving you.</p>}
        {myPulls.map((p) => (
          <button key={`${p.repo}#${p.number}`} className="gh-row" onClick={() => go({ kind: 'pr', repo: p.repo, number: p.number, tab: 'conversation' })}>
            <span className={`gh-state ${p.state}`}>{p.state}</span> {p.title} <span className="muted">{p.repo}#{p.number}</span>
          </button>
        ))}
        <h3>Explore public repositories</h3>
        {!others.length && <p className="muted">Nothing else here yet.</p>}
        {others.map((r) => (
          <button key={`${r.owner}/${r.name}`} className="gh-row" onClick={() => go({ kind: 'repo', repo: `${r.owner}/${r.name}`, tab: 'code' })}>
            <b>
              {r.owner}/{r.name}
            </b>{' '}
            <span className="muted">{r.description}</span>
          </button>
        ))}
      </section>
    </div>
  )
}

function NewRepo({ actor, act, go }: GhProps) {
  const [name, setName] = useState('weather-cleaner')
  const [description, setDescription] = useState('')
  const [isPrivate, setPrivate] = useState(false)
  const [readme, setReadme] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <form
      className="gh-form"
      onSubmit={(e) => {
        e.preventDefault()
        const err = act({ type: 'create-repo', name, description, private: isPrivate, readme })
        if (err) setError(err)
        else go({ kind: 'repo', repo: `${actor}/${name.trim()}`, tab: 'code' })
      }}
    >
      <h2>Create a new repository</h2>
      <ErrorFlash error={error} />
      <label>
        Repository name
        <div className="gh-inline">
          <span className="muted">{actor} /</span>
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
      </label>
      <label>
        Description (optional)
        <input value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className="gh-check">
        <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} /> Private (only you and collaborators can see it)
      </label>
      <label className="gh-check">
        <input type="checkbox" checked={readme} onChange={(e) => setReadme(e.target.checked)} /> Add a README file
      </label>
      <p className="gh-note">
        Publishing an existing local project? Leave the repository <b>empty</b> (no README). Otherwise GitHub creates a first commit that your local
        history knows nothing about.
      </p>
      <button className="btn primary">Create repository</button>
    </form>
  )
}

function Keys({ world, actor, act }: GhProps) {
  const [title, setTitle] = useState('My laptop')
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const keys = world.github.users[actor]?.sshKeys ?? []
  return (
    <div className="gh-form">
      <h2>SSH keys</h2>
      <p className="muted">Keys that may push and pull as @{actor}. GitHub only ever needs the public key (the .pub file).</p>
      {keys.map((k, i) => (
        <div key={i} className="gh-key">
          🔑 <b>{k.title}</b> <code>{k.key.slice(0, 32)}…{k.key.slice(-18)}</code>
        </div>
      ))}
      {!keys.length && <p className="muted">There are no SSH keys associated with your account.</p>}
      <h3>New SSH key</h3>
      <ErrorFlash error={error} />
      <label>
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        Key
        <textarea rows={4} placeholder="Begins with 'ssh-ed25519' … paste the output of: cat ~/.ssh/id_ed25519.pub" value={key} onChange={(e) => setKey(e.target.value)} />
      </label>
      <button
        className="btn primary"
        onClick={() => {
          const err = act({ type: 'add-ssh-key', title, key })
          setError(err ?? null)
          if (!err) setKey('')
        }}
      >
        Add SSH key
      </button>
    </div>
  )
}
