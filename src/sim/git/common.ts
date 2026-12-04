// Shared bits of git command output and argument handling.
import type { Draft } from 'immer'
import { Fail, print, type Ctx } from '../context'
import { diffStat, statSummary, type FileChange } from '../diff/lines'
import type { Commit, Repo, Tree } from '../types'
import { ArgError, parseArgs, type ArgSpec, type ParsedArgs } from '../util/args'
import { short } from '../util/hash'
import { changedPaths, currentBranch, subject } from './repo'

export function parse(cmd: string, args: string[], spec: ArgSpec): ParsedArgs {
  try {
    return parseArgs(args, spec)
  } catch (e) {
    if (e instanceof ArgError) throw new Fail(`error: ${e.message}\nusage: see 'git ${cmd} --help' (or the cheat sheet)`, 129)
    throw e
  }
}

export function treeChanges(before: Tree, after: Tree): FileChange[] {
  return changedPaths(before, after).map((path) => ({ path, before: before[path] ?? null, after: after[path] ?? null }))
}

/** `create mode 100644 x` / `delete mode 100644 x` lines after a commit or merge summary. */
export function modeLines(changes: FileChange[]): string[] {
  return changes.flatMap((c) =>
    c.before === null ? [` create mode 100644 ${c.path}`] : c.after === null ? [` delete mode 100644 ${c.path}`] : [],
  )
}

/** The output of a successful commit: `[main abc1234] msg`, the change summary and create/delete mode lines. */
export function printCommitSummary(ctx: Ctx, repo: Draft<Repo>, commit: Commit, opts: { showDate?: boolean } = {}) {
  const branch = currentBranch(repo) ?? 'detached HEAD'
  const root = commit.parents.length === 0 ? ' (root-commit)' : ''
  print(ctx, `[${branch}${root} ${short(commit.hash)}] ${subject(commit)}`)
  if (opts.showDate) print(ctx, ` Date: ${new Date(commit.time * 1000).toUTCString()}`)
  if (commit.parents.length > 1) return
  const parentTree = commit.parents.length ? repo.commits[commit.parents[0]].tree : {}
  const changes = treeChanges(parentTree, commit.tree)
  print(ctx, changes.length ? statSummary(changes) : ' 0 files changed')
  for (const line of modeLines(changes)) print(ctx, line)
}

/** `--stat` style output after a fast-forward or merge. */
export function printStat(ctx: Ctx, before: Tree, after: Tree) {
  const changes = treeChanges(before, after)
  if (!changes.length) return
  ctx.out.push(...diffStat(changes))
  for (const line of modeLines(changes)) print(ctx, line)
}

/** How a revision is named in reflog messages and conflict markers: the branch name, else the short hash. */
export const refLabel = (repo: Draft<Repo>) => currentBranch(repo) ?? short(repo.head.type === 'detached' ? repo.head.hash : '')
