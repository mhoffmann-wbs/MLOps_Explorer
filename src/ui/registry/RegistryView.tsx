import { useState } from 'react'
import { formatSize, hubRepos, shortId } from '../../sim/docker'
import type { HubAction } from '../../sim/docker/hub'
import type { AccessToken, World } from '../../sim/types'
import { formatRelative } from '../../sim/util/time'
import './registry.css'

export type HubPage = { kind: 'home' } | { kind: 'repo'; repo: string } | { kind: 'new-repo' } | { kind: 'tokens' }

interface Props {
  world: World
  /** The signed-in workspace user. */
  actor: string
  /** Does something on the registry website; returns its refusal, if any. */
  act: (a: HubAction) => string | undefined
  type: (command: string) => void
  page: HubPage
  setPage: (p: HubPage) => void
}

const hubUrl = (p: HubPage) =>
  p.kind === 'home' ? 'hub.docker.example' : p.kind === 'repo' ? `hub.docker.example/r/${p.repo}` : p.kind === 'new-repo' ? 'hub.docker.example/repository/create' : 'hub.docker.example/settings/security'

type Sub = Pick<Props, 'world' | 'actor' | 'act' | 'type'>
type Go = (p: HubPage) => void

export function RegistryView({ page, setPage, ...props }: Props) {
  const [back, setBack] = useState<HubPage[]>([])
  const go: Go = (p) => {
    setBack((b) => [...b.slice(-30), page])
    setPage(p)
  }
  const { world, actor } = props
  const user = world.registry.users[actor]
  return (
    <div className="hub">
      <div className="hub-chrome">
        <button className="hub-nav-btn" disabled={!back.length} onClick={() => (setPage(back[back.length - 1]), setBack(back.slice(0, -1)))} aria-label="Back">
          ←
        </button>
        <button className="hub-nav-btn" onClick={() => go({ kind: 'home' })} aria-label="Registry home">
          ⌂
        </button>
        <div className="hub-address" title="Simulated: nothing here talks to a real registry">
          🔒 {hubUrl(page)}
        </div>
        <span className="hub-user" title={user ? `Signed in as ${actor}` : 'Not signed up yet'}>
          {user ? `@${actor}` : 'signed out'}
        </span>
      </div>
      <div className="hub-page">
        {!user ? (
          <SignUp actor={actor} act={props.act} />
        ) : page.kind === 'home' ? (
          <Home {...props} go={go} />
        ) : page.kind === 'repo' ? (
          <RepoPage {...props} repo={page.repo} go={go} />
        ) : page.kind === 'new-repo' ? (
          <NewRepo {...props} go={go} />
        ) : (
          <Tokens {...props} />
        )}
      </div>
    </div>
  )
}

function Flash({ error }: { error: string | null }) {
  return error ? <div className="hub-flash">{error}</div> : null
}

function SignUp({ actor, act }: { actor: string; act: Props['act'] }) {
  const [login, setLogin] = useState(actor)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  return (
    <form
      className="hub-form"
      onSubmit={(e) => {
        e.preventDefault()
        setError(act({ type: 'hub-signup', login, password }) ?? null)
      }}
    >
      <h2>Create your registry account</h2>
      <p className="muted">A registry stores Docker images so other machines (and CI) can pull them. Your username becomes the namespace of your images: <code>{login || 'you'}/weather-cleaner</code>.</p>
      <Flash error={error} />
      <label>
        Username
        <input value={login} onChange={(e) => setLogin(e.target.value)} required />
      </label>
      <label>
        Password
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </label>
      <button className="btn primary">Sign up</button>
    </form>
  )
}

function Home({ world, actor, go }: Sub & { go: Go }) {
  const repos = hubRepos(world, actor)
  const mine = repos.filter((r) => r.namespace === actor)
  const others = repos.filter((r) => r.namespace !== actor)
  const row = (r: (typeof repos)[number]) => (
    <button key={`${r.namespace}/${r.name}`} className="hub-row" onClick={() => go({ kind: 'repo', repo: `${r.namespace}/${r.name}` })}>
      <b>
        {r.namespace}/{r.name}
      </b>{' '}
      {r.private && <span className="hub-badge private">private</span>} <span className="muted">{r.description}</span>
      <span className="muted hub-right">{Object.keys(r.tags).length} tags · {r.pulls} pulls</span>
    </button>
  )
  return (
    <div className="hub-home">
      <aside className="hub-side">
        <b>Account</b>
        <button className="hub-link" onClick={() => go({ kind: 'new-repo' })}>
          ＋ Create repository
        </button>
        <button className="hub-link" onClick={() => go({ kind: 'tokens' })}>
          Settings → Personal access tokens ({world.registry.users[actor]?.tokens.length ?? 0})
        </button>
      </aside>
      <section>
        <h3>Your repositories</h3>
        {!mine.length && <p className="muted">None yet. Create one, then push an image to it.</p>}
        {mine.map(row)}
        <h3>Explore</h3>
        {!others.length && <p className="muted">No other public repositories here.</p>}
        {others.map(row)}
      </section>
    </div>
  )
}

function RepoPage({ world, actor, act, type, repo, go }: Sub & { repo: string; go: Go }) {
  const r = world.registry.repos[repo]
  const [error, setError] = useState<string | null>(null)
  if (!r) return <p className="muted">Repository not found.</p>
  const mine = r.namespace === actor
  const tags = Object.entries(r.tags).sort((a, b) => b[1].pushed - a[1].pushed)
  const first = tags[0]?.[0] ?? 'latest'
  return (
    <div>
      <h2>
        {repo} <span className={`hub-badge ${r.private ? 'private' : 'public'}`}>{r.private ? 'private' : 'public'}</span>
      </h2>
      <p className="muted">{r.description || 'No description.'}</p>
      <Flash error={error} />
      <div className="hub-cmdbox">
        <div className="hub-pane-title">Pull this image</div>
        <button className="hub-copy" onClick={() => type(`docker pull ${repo}:${first}`)}>
          <code>docker pull {repo}:{first}</code>
          <span>types it into the terminal</span>
        </button>
        {mine && (
          <>
            <div className="hub-pane-title">Push a new tag</div>
            <button className="hub-copy" onClick={() => type(`docker push ${repo}:${first}`)}>
              <code>docker push {repo}:&lt;tag&gt;</code>
              <span>first: docker tag weather-cleaner {repo}:&lt;tag&gt;</span>
            </button>
          </>
        )}
      </div>
      <h3>Tags</h3>
      {!tags.length ? (
        <p className="muted">This repository is empty. Push an image to it.</p>
      ) : (
        <div className="hub-table-wrap">
          <table className="hub-table">
            <thead>
              <tr>
                <th>Tag</th>
                <th>Digest</th>
                <th>Size</th>
                <th>Pushed</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {tags.map(([tag, t]) => (
                <tr key={tag}>
                  <td>
                    <b>{tag}</b>
                  </td>
                  <td>
                    <code>{shortId(t.digest)}</code>
                  </td>
                  <td>{formatSize(t.size)}</td>
                  <td>
                    {formatRelative(t.pushed, world.clock)} by {t.pusher}
                  </td>
                  <td>
                    <button className="btn small" onClick={() => type(`docker pull ${repo}:${tag}`)}>
                      docker pull
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {mine && (
        <>
          <h3>Settings</h3>
          <p>
            Visibility: <b>{r.private ? 'private' : 'public'}</b>.{' '}
            <span className="muted">{r.private ? 'Only you can see and pull it (others must log in with access).' : 'Anyone can pull it without logging in.'}</span>
          </p>
          <button className="btn" onClick={() => setError(act({ type: 'hub-set-visibility', repo, private: !r.private }) ?? null)}>
            Make {r.private ? 'public' : 'private'}
          </button>
        </>
      )}
      <p>
        <button className="hub-link" onClick={() => go({ kind: 'home' })}>
          ← All repositories
        </button>
      </p>
    </div>
  )
}

function NewRepo({ actor, act, go }: Sub & { go: Go }) {
  const [name, setName] = useState('weather-cleaner')
  const [description, setDescription] = useState('')
  const [isPrivate, setPrivate] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <form
      className="hub-form"
      onSubmit={(e) => {
        e.preventDefault()
        const err = act({ type: 'hub-create-repo', name, description, private: isPrivate })
        if (err) setError(err)
        else go({ kind: 'repo', repo: `${actor}/${name.trim()}` })
      }}
    >
      <h2>Create repository</h2>
      <Flash error={error} />
      <label>
        Repository name
        <div className="hub-inline">
          <span className="muted">{actor} /</span>
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
      </label>
      <label>
        Description (optional)
        <input value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className="hub-check">
        <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} /> Private
      </label>
      <button className="btn primary">Create</button>
    </form>
  )
}

const SCOPES: { value: AccessToken['scope']; label: string }[] = [
  { value: 'read', label: 'Read-only' },
  { value: 'read-write', label: 'Read & Write' },
  { value: 'read-write-delete', label: 'Read, Write & Delete' },
]

function Tokens({ world, actor, act }: Sub) {
  const user = world.registry.users[actor]
  const [name, setName] = useState('github-actions-token')
  const [scope, setScope] = useState<AccessToken['scope']>('read-write')
  const [error, setError] = useState<string | null>(null)
  // The token value is only revealed right after creation; leaving the page forgets it.
  const [fresh, setFresh] = useState<string | null>(null)
  const shown = fresh ? user.tokens.find((t) => t.name === fresh) : undefined
  return (
    <div className="hub-form wide">
      <h2>Personal access tokens</h2>
      <p className="muted">A token lets a program (like a CI job) log in to the registry without your password, and can be limited and revoked.</p>
      {shown && (
        <div className="hub-secret">
          <b>Copy your access token now. You won't be able to see it again.</b>
          <code className="hub-secret-value">{shown.value}</code>
          <div className="muted">Use it as the password in <code>docker login -u {actor}</code>, or save it as a GitHub secret.</div>
          <button className="btn small" onClick={() => setFresh(null)}>
            I copied it
          </button>
        </div>
      )}
      <h3>Your tokens</h3>
      {!user.tokens.length && <p className="muted">No tokens yet.</p>}
      {user.tokens.length > 0 && (
        <div className="hub-table-wrap">
          <table className="hub-table">
            <thead>
              <tr>
                <th>Description</th>
                <th>Scope</th>
                <th>Created</th>
                <th>Last used</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {user.tokens.map((t) => (
                <tr key={t.name}>
                  <td>
                    <b>{t.name}</b>
                  </td>
                  <td>{SCOPES.find((s) => s.value === t.scope)?.label}</td>
                  <td>{formatRelative(t.created, world.clock)}</td>
                  <td>{t.lastUsed ? formatRelative(t.lastUsed, world.clock) : 'never'}</td>
                  <td>
                    <button
                      className="btn small"
                      onClick={() => {
                        const err = act({ type: 'hub-revoke-token', name: t.name })
                        setError(err ?? null)
                        if (!err && fresh === t.name) setFresh(null)
                      }}
                    >
                      Revoke
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3>New access token</h3>
      <Flash error={error} />
      <form
        className="hub-form inner"
        onSubmit={(e) => {
          e.preventDefault()
          const err = act({ type: 'hub-create-token', name: name.trim(), scope })
          setError(err ?? null)
          if (!err) setFresh(name.trim())
        }}
      >
        <label>
          Description
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label>
          Access permissions
          <select value={scope} onChange={(e) => setScope(e.target.value as AccessToken['scope'])}>
            {SCOPES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <button className="btn primary">Generate</button>
      </form>
    </div>
  )
}
