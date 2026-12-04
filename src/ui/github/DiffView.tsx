import { Fragment, useState } from 'react'
import { diffLines, splitLines, toHunks } from '../../sim/diff/lines'
import type { LineComment, Tree } from '../../sim/types'

interface Props {
  before: Tree
  after: Tree
  /** Comments already made, shown under their line. */
  comments?: (LineComment & { author: string })[]
  /** Pending comments of the review being written. */
  pending?: LineComment[]
  /** When set, a "+" on each new/context line starts a line comment. */
  onComment?: (c: LineComment) => void
}

interface Row {
  kind: 'ctx' | 'add' | 'del' | 'hunk'
  text: string
  oldNo?: number
  newNo?: number
}

function rowsFor(before: string, after: string): Row[] {
  const rows: Row[] = []
  for (const h of toHunks(diffLines(splitLines(before), splitLines(after)))) {
    rows.push({ kind: 'hunk', text: `@@ -${h.aStart},${h.aLen} +${h.bStart},${h.bLen} @@` })
    let o = h.aLen ? h.aStart : h.aStart + 1
    let n = h.bLen ? h.bStart : h.bStart + 1
    for (const op of h.ops) {
      if (op.type === 'eq') rows.push({ kind: 'ctx', text: op.text, oldNo: o++, newNo: n++ })
      else if (op.type === 'del') rows.push({ kind: 'del', text: op.text, oldNo: o++ })
      else rows.push({ kind: 'add', text: op.text, newNo: n++ })
    }
  }
  return rows
}

export function DiffView({ before, after, comments = [], pending = [], onComment }: Props) {
  const files = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((p) => before[p] !== after[p]).sort()
  const [draft, setDraft] = useState<{ path: string; line: number; body: string } | null>(null)

  if (!files.length) return <p className="muted gh-empty">No changes.</p>
  return (
    <div className="gh-diff">
      {files.map((path) => {
        const rows = rowsFor(before[path] ?? '', after[path] ?? '')
        const added = rows.filter((r) => r.kind === 'add').length
        const removed = rows.filter((r) => r.kind === 'del').length
        return (
          <div key={path} className="gh-diff-file">
            <div className="gh-diff-head">
              <span className="gh-diff-counts">
                <span className="plus">+{added}</span> <span className="minus">−{removed}</span>
              </span>
              <code>{path}</code>
              {before[path] === undefined && <span className="badge">new file</span>}
              {after[path] === undefined && <span className="badge">deleted</span>}
            </div>
            <table className="gh-diff-table">
              <tbody>
                {rows.map((r, i) => {
                  const here = r.newNo !== undefined ? [...comments, ...pending.map((p) => ({ ...p, author: 'pending' }))].filter((c) => c.path === path && c.line === r.newNo) : []
                  return (
                    <Fragment key={i}>
                      <tr className={`row-${r.kind}`}>
                        <td className="ln">{r.oldNo ?? ''}</td>
                        <td className="ln">
                          {onComment && r.newNo !== undefined && (
                            <button className="add-comment" title="Comment on this line" onClick={() => setDraft({ path, line: r.newNo!, body: '' })}>
                              +
                            </button>
                          )}
                          {r.newNo ?? ''}
                        </td>
                        <td className="code">
                          <span className="sign">{r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : r.kind === 'hunk' ? '' : ' '}</span>
                          {r.text}
                        </td>
                      </tr>
                      {here.map((c, j) => (
                        <tr key={`c${j}`} className="comment-row">
                          <td colSpan={3}>
                            <div className={'line-comment' + (c.author === 'pending' ? ' pending' : '')}>
                              <b>{c.author === 'pending' ? 'Pending (part of your review)' : c.author}</b> {c.body}
                            </div>
                          </td>
                        </tr>
                      ))}
                      {draft && draft.path === path && draft.line === r.newNo && (
                        <tr className="comment-row">
                          <td colSpan={3}>
                            <div className="line-comment editing">
                              <textarea
                                autoFocus
                                placeholder="Leave a comment on this line"
                                value={draft.body}
                                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                              />
                              <div className="row-actions">
                                <button className="btn small" onClick={() => setDraft(null)}>
                                  Cancel
                                </button>
                                <button
                                  className="btn small primary"
                                  disabled={!draft.body.trim()}
                                  onClick={() => {
                                    onComment?.({ path, line: draft.line, body: draft.body.trim() })
                                    setDraft(null)
                                  }}
                                >
                                  Add review comment
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )
      })}
    </div>
  )
}

