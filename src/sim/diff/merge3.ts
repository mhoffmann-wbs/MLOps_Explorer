// Line-based three-way merge (diff3). Changes from both sides that overlap or touch become a conflict,
// unless both sides made the identical change. That matches what students see from git.
import { diffLines, joinLines, splitLines } from './lines'

export interface MergeResult {
  text: string
  conflict: boolean
}

interface Change {
  side: 'ours' | 'theirs'
  /** Replaced base range [start, end). An insertion has start === end. */
  start: number
  end: number
  lines: string[]
}

function changesAgainstBase(base: string[], other: string[], side: Change['side']): Change[] {
  const changes: Change[] = []
  let pos = 0
  let current: Change | null = null
  for (const op of diffLines(base, other)) {
    if (op.type === 'eq') {
      if (current) changes.push(current)
      current = null
      pos++
      continue
    }
    current ??= { side, start: pos, end: pos, lines: [] }
    if (op.type === 'del') {
      current.end++
      pos++
    } else {
      current.lines.push(op.text)
    }
  }
  if (current) changes.push(current)
  return changes
}

/** One side's version of base[start, end), applying only that side's changes. */
function sideText(base: string[], start: number, end: number, changes: Change[]): string[] {
  const out: string[] = []
  let pos = start
  for (const c of changes) {
    out.push(...base.slice(pos, c.start), ...c.lines)
    pos = c.end
  }
  out.push(...base.slice(pos, end))
  return out
}

export function merge3(base: string, ours: string, theirs: string, labels: { ours: string; theirs: string }): MergeResult {
  if (ours === theirs || base === theirs) return { text: ours, conflict: false }
  if (base === ours) return { text: theirs, conflict: false }

  const eol = [ours, theirs, base].find((t) => t !== '')?.endsWith('\n') ?? true
  const b = splitLines(base)
  const all = [...changesAgainstBase(b, splitLines(ours), 'ours'), ...changesAgainstBase(b, splitLines(theirs), 'theirs')].sort(
    (x, y) => x.start - y.start || x.end - y.end,
  )

  // Group changes whose base ranges overlap or touch.
  const groups: { start: number; end: number; changes: Change[] }[] = []
  for (const c of all) {
    const g = groups[groups.length - 1]
    if (g && c.start <= g.end) {
      g.end = Math.max(g.end, c.end)
      g.changes.push(c)
    } else {
      groups.push({ start: c.start, end: c.end, changes: [c] })
    }
  }

  const out: string[] = []
  let conflict = false
  let pos = 0
  for (const g of groups) {
    out.push(...b.slice(pos, g.start))
    const mine = g.changes.filter((c) => c.side === 'ours')
    const yours = g.changes.filter((c) => c.side === 'theirs')
    const a = sideText(b, g.start, g.end, mine)
    if (!yours.length) out.push(...a)
    else {
      const t = sideText(b, g.start, g.end, yours)
      if (!mine.length || a.join('\n') === t.join('\n')) out.push(...t)
      else {
        conflict = true
        out.push(`<<<<<<< ${labels.ours}`, ...a, '=======', ...t, `>>>>>>> ${labels.theirs}`)
      }
    }
    pos = g.end
  }
  out.push(...b.slice(pos))
  return { text: joinLines(out, eol), conflict }
}

export const hasConflictMarkers = (text: string) => /^(<<<<<<<|=======|>>>>>>>)( |$)/m.test(text)
