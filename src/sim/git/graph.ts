// ASCII commit graph for `git log --graph`: one column per line of history, `*` for the commit,
// `|\` where a merge opens a column and `|/` where two columns meet at their common parent.
import type { Commit, Hash } from '../types'

export interface GraphRow {
  /** Lines drawn before the commit row (columns joining). */
  before: string[]
  /** The commit row prefix, e.g. `| * |`. */
  star: string
  /** Lines drawn right after the commit row (a merge opening columns, or a column ending). */
  after: string[]
  /** Prefix for the commit's further output lines (message, stat, diff). */
  cont: string
}

const bars = (n: number) => Array.from({ length: n }, () => '|').join(' ')

/** `commits` must be in display order (children before parents). Parents outside the list are ignored. */
export function graphRows(commits: Commit[]): GraphRow[] {
  const shown = new Set<Hash>(commits.map((c) => c.hash))
  const cols: Hash[] = []
  const rows: GraphRow[] = []

  for (const c of commits) {
    const before: string[] = []
    const after: string[] = []
    let idx = cols.indexOf(c.hash)
    if (idx === -1) {
      cols.push(c.hash)
      idx = cols.length - 1
    }
    // Other columns waiting for this commit join into it, rightmost first.
    for (let j = cols.length - 1; j > idx; j--) {
      if (cols[j] !== c.hash) continue
      const chars = Array.from({ length: 2 * cols.length - 1 }, () => ' ')
      for (let k = 0; k < cols.length; k++) {
        if (k < j) chars[2 * k] = '|'
        else chars[2 * k - 1] = '/'
      }
      before.push(chars.join('').trimEnd())
      cols.splice(j, 1)
    }

    const star = cols.map((_, k) => (k === idx ? '*' : '|')).join(' ')
    const parents = c.parents.filter((p) => shown.has(p))
    if (!parents.length) {
      cols.splice(idx, 1)
      if (idx < cols.length) {
        // Columns to the right shift left into the freed slot.
        after.push(bars(idx) + (idx ? ' ' : '') + cols.slice(idx).map(() => '/').join(' '))
      }
    } else {
      cols[idx] = parents[0]
      const extra = parents.slice(1)
      if (extra.length) {
        const right = cols.length - idx - 1
        cols.splice(idx + 1, 0, ...extra)
        after.push((bars(idx + 1) + '\\' + ' \\'.repeat(right)).trimEnd())
      }
    }
    rows.push({ before, star, after, cont: bars(cols.length) || ' ' })
  }
  return rows
}
