// Reading and resolving conflict markers in a file, for the editor's "keep mine / theirs / both" buttons.

export interface ConflictBlock {
  /** Line index of `<<<<<<<` and of `>>>>>>>` (inclusive). */
  start: number
  end: number
  oursLabel: string
  theirsLabel: string
  ours: string[]
  theirs: string[]
}

export function findConflicts(text: string): ConflictBlock[] {
  const lines = text.split('\n')
  const blocks: ConflictBlock[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('<<<<<<<')) continue
    const mid = lines.findIndex((l, j) => j > i && l === '=======')
    const end = lines.findIndex((l, j) => j > mid && l.startsWith('>>>>>>>'))
    if (mid === -1 || end === -1) break
    blocks.push({
      start: i,
      end,
      oursLabel: lines[i].slice(7).trim(),
      theirsLabel: lines[end].slice(7).trim(),
      ours: lines.slice(i + 1, mid),
      theirs: lines.slice(mid + 1, end),
    })
    i = end
  }
  return blocks
}

export type Resolution = 'ours' | 'theirs' | 'both'

/** Replaces the `index`-th conflict block with the chosen side(s). */
export function resolveConflict(text: string, index: number, choice: Resolution): string {
  const block = findConflicts(text)[index]
  if (!block) return text
  const lines = text.split('\n')
  const keep = choice === 'ours' ? block.ours : choice === 'theirs' ? block.theirs : [...block.ours, ...block.theirs]
  lines.splice(block.start, block.end - block.start + 1, ...keep)
  return lines.join('\n')
}
