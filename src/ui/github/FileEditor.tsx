import { useState } from 'react'
import { ErrorFlash, type GhProps } from './GitHubView'
import type { GhPage } from './nav'

export type EditMode = { kind: 'edit'; path: string; content: string } | { kind: 'new' } | { kind: 'delete'; path: string }

type Props = Pick<GhProps, 'actor' | 'act' | 'go'> & {
  repo: string
  /** Repository that pull requests target (the upstream, for forks). */
  baseRepo: string
  branch: string
  mode: EditMode
  /** Directory the new file is created in. */
  dir: string
  /** Set when the user cannot write to `repo`: the change goes to a new branch in this fork (created first if needed). */
  fork?: { repo: string; exists: boolean }
  onDone: () => void
  onCancel: () => void
}

/** github.com's web editor: a text area, then the "Commit changes" dialog. */
export function FileEditor({ actor, act, go, repo, baseRepo, branch, mode, dir, fork, onDone, onCancel }: Props) {
  const [path, setPath] = useState(mode.kind === 'new' ? (dir ? dir + '/' : '') : mode.path)
  const [content, setContent] = useState(mode.kind === 'edit' ? mode.content : '')
  const [dialog, setDialog] = useState(mode.kind === 'delete')
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState(defaultMessage(mode, path))
  const [touched, setTouched] = useState(false)
  const [description, setDescription] = useState('')
  const [target, setTarget] = useState<'direct' | 'branch'>(fork ? 'branch' : 'direct')
  const [newBranch, setNewBranch] = useState(`${actor}-patch-1`)

  const msg = touched ? message : defaultMessage(mode, path)
  const cleanPath = path.trim().replace(/^\/+/, '')
  const pathOk = mode.kind !== 'new' || (cleanPath !== '' && !cleanPath.endsWith('/'))
  // As on github.com, there is nothing to commit until the file differs.
  const changed = mode.kind !== 'edit' || content !== mode.content

  const commit = () => {
    const full = description.trim() ? `${msg.trim()}\n\n${description.trim()}` : msg.trim()
    const toBranch = target === 'branch'
    // Like github.com: without write access the change is proposed from a branch in your fork.
    if (fork && !fork.exists) {
      const forkErr = act({ type: 'fork', repo })
      if (forkErr) return setError(forkErr)
    }
    const into = fork?.repo ?? repo
    const err = act({
      type: 'edit-file',
      repo: into,
      branch: toBranch ? newBranch.trim() : branch,
      ...(toBranch ? { from: branch } : {}),
      path: mode.kind === 'new' ? cleanPath : mode.path,
      content: mode.kind === 'delete' ? null : content,
      message: full,
    })
    if (err) return setError(err)
    if (toBranch) {
      go({ kind: 'compare', repo: fork ? repo : baseRepo, base: branch, head: { repo: into, branch: newBranch.trim() } } satisfies GhPage)
    } else onDone()
  }

  return (
    <div className="gh-file gh-editor">
      <div className="gh-file-head">
        {mode.kind === 'new' ? (
          <>
            <span className="muted">
              {repo.split('/')[1]} /
            </span>
            <input className="gh-path" placeholder="Name your file… (use / to make folders)" value={path} onChange={(e) => setPath(e.target.value)} autoFocus />
          </>
        ) : (
          <code>
            {mode.kind === 'delete' ? 'Delete ' : 'Editing '}
            {mode.path}
          </code>
        )}
        <span className="muted"> on {branch}</span>
        <span className="gh-spacer" />
        <button className="btn small" onClick={onCancel}>
          Cancel changes
        </button>
        {mode.kind !== 'delete' && (
          <button className="btn small primary" disabled={!pathOk || !changed} onClick={() => setDialog(true)}>
            Commit changes…
          </button>
        )}
      </div>
      {mode.kind !== 'delete' && (
        <textarea className="gh-textarea" spellCheck={false} value={content} onChange={(e) => setContent(e.target.value)} aria-label="File content" />
      )}
      {fork && (
        <p className="gh-note gh-fork-note">
          You are making changes in a project you don’t have write access to. Submitting a change will write it to a new branch in your fork{' '}
          <b>{fork.repo}</b>
          {fork.exists ? '' : ' (GitHub creates the fork for you)'}, so you can send a pull request.
        </p>
      )}
      {mode.kind === 'delete' && <p className="muted gh-note">Deleting a file is a commit like any other: it can be undone later with a revert.</p>}
      {dialog && (
        <div className="gh-modal-back" role="dialog" aria-modal="true" aria-label="Commit changes">
          <div className="gh-modal">
            <h3>{mode.kind === 'delete' ? 'Commit changes (delete file)' : 'Commit changes'}</h3>
            <ErrorFlash error={error} />
            <label>
              Commit message
              <input
                value={msg}
                onChange={(e) => {
                  setTouched(true)
                  setMessage(e.target.value)
                }}
              />
            </label>
            <label>
              Extended description (optional)
              <textarea rows={3} placeholder="Add an optional extended description…" value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            {!fork && (
              <label className="gh-check">
                <input type="radio" name="gh-target" checked={target === 'direct'} onChange={() => setTarget('direct')} />
                <span>
                  Commit directly to the <code>{branch}</code> branch
                </span>
              </label>
            )}
            <label className="gh-check">
              <input type="radio" name="gh-target" checked={target === 'branch'} onChange={() => setTarget('branch')} />
              <span>
                Create a <b>new branch</b> {fork ? <>in your fork <b>{fork.repo}</b> </> : null}for this commit and start a pull request
              </span>
            </label>
            {target === 'branch' && (
              <div className="gh-inline gh-indent">
                <span aria-hidden>⑂</span>
                <input value={newBranch} onChange={(e) => setNewBranch(e.target.value)} aria-label="New branch name" />
              </div>
            )}
            <div className="gh-modal-actions">
              <button
                className="btn small"
                onClick={() => {
                  setError(null)
                  if (mode.kind === 'delete') onCancel()
                  else setDialog(false)
                }}
              >
                Cancel
              </button>
              <button className="btn small primary" disabled={!msg.trim() || (target === 'branch' && !newBranch.trim())} onClick={commit}>
                {target === 'branch' ? 'Propose changes' : 'Commit changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function defaultMessage(mode: EditMode, path: string): string {
  const name = (mode.kind === 'new' ? path.trim() : mode.path).split('/').pop() || 'file'
  if (mode.kind === 'new') return `Create ${name}`
  if (mode.kind === 'delete') return `Delete ${name}`
  return `Update ${name}`
}
