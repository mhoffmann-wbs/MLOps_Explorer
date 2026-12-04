// Tab completion for the terminal: commands, git subcommands, branches/tags and file paths.
import { findRepo } from '../../sim/git/repo'
import { listDir } from '../../sim/shell/fs'
import type { Machine } from '../../sim/types'
import { resolve } from '../../sim/util/path'

const SHELL = ['cd', 'ls', 'pwd', 'cat', 'mkdir', 'touch', 'rm', 'mv', 'echo', 'clear', 'code', 'git']
const GIT = [
  'init', 'config', 'status', 'add', 'rm', 'mv', 'restore', 'commit', 'log', 'show', 'diff', 'reflog',
  'branch', 'switch', 'checkout', 'tag', 'merge', 'reset', 'revert', 'stash', 'cherry-pick', 'rebase',
]
/** git subcommands whose arguments are usually revisions. */
const REV_COMMANDS = new Set(['switch', 'checkout', 'merge', 'rebase', 'cherry-pick', 'revert', 'reset', 'branch', 'show', 'log', 'diff', 'tag'])

function commonPrefix(words: string[]): string {
  let p = words[0] ?? ''
  for (const w of words) while (!w.startsWith(p)) p = p.slice(0, -1)
  return p
}

function pathCandidates(m: Machine, partial: string): string[] {
  const slash = partial.lastIndexOf('/')
  const dirPart = slash === -1 ? '' : partial.slice(0, slash + 1)
  const dir = resolve(m.cwd, dirPart || '.', m.home)
  let names = listDir(m, dir)
  if (m.repos[dir]) names = ['.git/', ...names]
  const base = partial.slice(slash + 1)
  return names.filter((n) => n.startsWith(base) && (base.startsWith('.') || !n.startsWith('.') || n === '.gitignore')).map((n) => dirPart + n)
}

export interface Completion {
  /** The new input text (unchanged if nothing to complete). */
  text: string
  /** Shown when several candidates remain. */
  options: string[]
}

export function complete(m: Machine, input: string): Completion {
  const words = input.split(/\s+/)
  const partial = words[words.length - 1]
  const before = words.slice(0, -1)
  let candidates: string[]
  if (before.length === 0) candidates = SHELL.filter((c) => c.startsWith(partial))
  else if (before[0] === 'git' && before.length === 1) candidates = GIT.filter((c) => c.startsWith(partial))
  else {
    candidates = pathCandidates(m, partial)
    const repo = findRepo(m)
    if (before[0] === 'git' && REV_COMMANDS.has(before[1]) && repo) {
      const refs = [...Object.keys(repo.branches), ...Object.keys(repo.tags), ...Object.keys(repo.remoteBranches)]
      candidates = [...refs.filter((r) => r.startsWith(partial)), ...candidates]
    }
  }
  candidates = [...new Set(candidates)]
  if (!candidates.length) return { text: input, options: [] }
  const prefix = commonPrefix(candidates)
  const done = candidates.length === 1 && !candidates[0].endsWith('/')
  const text = [...before, prefix].join(' ') + (done ? ' ' : '')
  return { text, options: candidates.length > 1 && prefix === partial ? candidates : [] }
}
