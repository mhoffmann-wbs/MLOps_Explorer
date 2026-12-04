// Line diffs: LCS-based diff ops, unified-diff hunks (git's format) and --stat summaries.
import type { OutputLine } from '../types'
import { hashText } from '../util/hash'

export type OpType = 'eq' | 'del' | 'ins'

export interface DiffOp {
  type: OpType
  text: string
}

/** Lines of a file without line terminators; a trailing newline doesn't create an empty last line. */
export function splitLines(text: string): string[] {
  if (text === '') return []
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

export function joinLines(lines: string[], eol = true): string {
  return lines.length ? lines.join('\n') + (eol ? '\n' : '') : ''
}

/** Line diff from `a` to `b`. Deletions come before insertions within a change, like git's output. */
export function diffLines(a: string[], b: string[]): DiffOp[] {
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++
  let suf = 0
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++

  const ops: DiffOp[] = a.slice(0, pre).map((text) => ({ type: 'eq', text }))
  const am = a.slice(pre, a.length - suf)
  const bm = b.slice(pre, b.length - suf)
  const n = am.length
  const m = bm.length

  if (n * m > 4_000_000) {
    for (const text of am) ops.push({ type: 'del', text })
    for (const text of bm) ops.push({ type: 'ins', text })
  } else {
    // lcs[i][j] = length of the LCS of am[i..] and bm[j..], stored row-major.
    const w = m + 1
    const lcs = new Uint32Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] = am[i] === bm[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < n || j < m) {
      if (i < n && j < m && am[i] === bm[j]) {
        ops.push({ type: 'eq', text: am[i++] })
        j++
      } else if (j >= m || (i < n && lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) {
        ops.push({ type: 'del', text: am[i++] })
      } else {
        ops.push({ type: 'ins', text: bm[j++] })
      }
    }
  }
  for (const text of a.slice(a.length - suf)) ops.push({ type: 'eq', text })
  return ops
}

export interface Hunk {
  /** 1-based start lines and lengths, as in `@@ -aStart,aLen +bStart,bLen @@`. */
  aStart: number
  aLen: number
  bStart: number
  bLen: number
  ops: DiffOp[]
}

export function toHunks(ops: DiffOp[], context = 3): Hunk[] {
  const changed = ops.map((op, i) => (op.type === 'eq' ? -1 : i)).filter((i) => i >= 0)
  if (!changed.length) return []

  // Group change indices whose context windows touch.
  const ranges: [number, number][] = []
  for (const i of changed) {
    const lo = Math.max(0, i - context)
    const hi = Math.min(ops.length - 1, i + context)
    const prev = ranges[ranges.length - 1]
    if (prev && lo <= prev[1] + 1) prev[1] = hi
    else ranges.push([lo, hi])
  }

  // Line numbers before each op.
  const aLine: number[] = []
  const bLine: number[] = []
  let a = 0
  let b = 0
  for (const op of ops) {
    aLine.push(a)
    bLine.push(b)
    if (op.type !== 'ins') a++
    if (op.type !== 'del') b++
  }

  return ranges.map(([lo, hi]) => {
    const slice = ops.slice(lo, hi + 1)
    const aLen = slice.filter((op) => op.type !== 'ins').length
    const bLen = slice.filter((op) => op.type !== 'del').length
    // git shows the line *before* an empty range (e.g. `-0,0` for a new file).
    return { aStart: aLen ? aLine[lo] + 1 : aLine[lo], aLen, bStart: bLen ? bLine[lo] + 1 : bLine[lo], bLen, ops: slice }
  })
}

const range = (start: number, len: number) => (len === 1 ? `${start}` : `${start},${len}`)

export const blobId = (content: string) => hashText('blob\0' + content).slice(0, 7)

/** A `git diff` section for one file. `null` content means the file doesn't exist on that side. */
export function unifiedDiff(path: string, before: string | null, after: string | null): OutputLine[] {
  const out: OutputLine[] = [{ text: `diff --git a/${path} b/${path}`, tone: 'meta' }]
  if (before === null) out.push({ text: 'new file mode 100644', tone: 'meta' })
  if (after === null) out.push({ text: 'deleted file mode 100644', tone: 'meta' })
  const mode = before !== null && after !== null ? ' 100644' : ''
  out.push({ text: `index ${before === null ? '0000000' : blobId(before)}..${after === null ? '0000000' : blobId(after)}${mode}`, tone: 'meta' })
  out.push({ text: before === null ? '--- /dev/null' : `--- a/${path}`, tone: 'meta' })
  out.push({ text: after === null ? '+++ /dev/null' : `+++ b/${path}`, tone: 'meta' })
  for (const h of toHunks(diffLines(splitLines(before ?? ''), splitLines(after ?? '')))) {
    out.push({ text: `@@ -${range(h.aStart, h.aLen)} +${range(h.bStart, h.bLen)} @@`, tone: 'hunk' })
    for (const op of h.ops) {
      if (op.type === 'eq') out.push({ text: ' ' + op.text })
      else if (op.type === 'del') out.push({ text: '-' + op.text, tone: 'del' })
      else out.push({ text: '+' + op.text, tone: 'add' })
    }
  }
  return out
}

export function countChanges(before: string | null, after: string | null): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const op of diffLines(splitLines(before ?? ''), splitLines(after ?? ''))) {
    if (op.type === 'ins') added++
    if (op.type === 'del') removed++
  }
  return { added, removed }
}

export interface FileChange {
  path: string
  before: string | null
  after: string | null
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** The summary line: ` 2 files changed, 5 insertions(+), 1 deletion(-)`. */
export function statSummary(changes: FileChange[]): string {
  let added = 0
  let removed = 0
  for (const c of changes) {
    const n = countChanges(c.before, c.after)
    added += n.added
    removed += n.removed
  }
  const parts = [` ${plural(changes.length, 'file')} changed`]
  if (added || !removed) parts.push(`${added} insertion${added === 1 ? '' : 's'}(+)`)
  if (removed || !added) parts.push(`${removed} deletion${removed === 1 ? '' : 's'}(-)`)
  return parts.join(', ')
}

/** `--stat` lines (` README.md | 3 ++-`) followed by the summary. */
export function diffStat(changes: FileChange[], maxBar = 40): OutputLine[] {
  const rows = changes.map((c) => ({ path: c.path, ...countChanges(c.before, c.after) }))
  const nameWidth = Math.max(...rows.map((r) => r.path.length))
  const countWidth = Math.max(...rows.map((r) => String(r.added + r.removed).length))
  const maxTotal = Math.max(...rows.map((r) => r.added + r.removed))
  const scale = maxTotal > maxBar ? maxBar / maxTotal : 1
  const out: OutputLine[] = rows.map((r) => {
    const plus = Math.round(r.added * scale) || (r.added ? 1 : 0)
    const minus = Math.round(r.removed * scale) || (r.removed ? 1 : 0)
    return { text: ` ${r.path.padEnd(nameWidth)} | ${String(r.added + r.removed).padStart(countWidth)} ${'+'.repeat(plus)}${'-'.repeat(minus)}` }
  })
  out.push({ text: statSummary(changes) })
  return out
}
