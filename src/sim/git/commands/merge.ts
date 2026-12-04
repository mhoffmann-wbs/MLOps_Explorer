// git merge
import type { Draft } from 'immer'
import { emit, Fail, fatal, print, type Ctx } from '../../context'
import type { Hash, Repo } from '../../types'
import { short } from '../../util/hash'
import { last } from '../../util/args'
import { parse, printStat } from '../common'
import { applyTreeMerge, mergeTrees, printConflictFooter } from '../merge'
import {
  author,
  checkoutTree,
  createCommit,
  currentBranch,
  headHash,
  headTree,
  isAncestor,
  mergeBase,
  moveHead,
  requireRepo,
  setWorktreeFile,
  changedPaths,
} from '../repo'
import { tryResolve } from '../revparse'
import { commitCmd } from './commit'

export function merge(ctx: Ctx, args: string[]) {
  const a = parse('merge', args, {
    bool: ['no-ff', 'ff-only', 'ff', 'abort', 'continue', 'no-edit', 'squash', 'quit'],
    value: ['message'],
    alias: { m: 'message' },
  })
  const m = ctx.machine
  const repo = requireRepo(ctx)

  if (a.flags.abort) {
    if (repo.op?.kind !== 'merge') throw fatal('There is no merge to abort (MERGE_HEAD missing).')
    const head = headTree(repo)
    for (const p of new Set([...repo.unmerged, ...changedPaths(head, repo.index)])) {
      if (p in head) repo.index[p] = head[p]
      else delete repo.index[p]
      setWorktreeFile(m, repo, p, head[p] ?? null)
    }
    repo.unmerged = []
    repo.op = null
    return
  }
  if (a.flags.continue) {
    if (repo.op?.kind !== 'merge') throw fatal('There is no merge in progress (MERGE_HEAD missing).')
    commitCmd(ctx, [])
    return
  }
  if (a.flags.squash) throw new Fail("error: 'git merge --squash' is not supported in this simulation (try squash merges on a pull request)", 1)
  if (repo.op?.kind === 'merge') {
    throw new Fail('fatal: You have not concluded your merge (MERGE_HEAD exists).\nPlease, commit your changes before you merge.', 128)
  }
  if (repo.op) throw fatal(`a ${repo.op.kind} is in progress; finish it with --continue or --abort first`)
  if (repo.unmerged.length) throw new Fail('error: Merging is not possible because you have unmerged files.', 128)

  let name = a.positional[0]
  if (!name) {
    // Without an argument, git merges the branch's upstream.
    const branch = currentBranch(repo)
    const remote = branch ? repo.config[`branch.${branch}.remote`] : undefined
    const ref = branch ? repo.config[`branch.${branch}.merge`] : undefined
    if (!remote || !ref) throw fatal('No remote for the current branch.')
    name = `${remote}/${ref.replace(/^refs\/heads\//, '')}`
  }
  const theirs = tryResolve(repo, name)
  if (!theirs) throw new Fail(`merge: ${name} - not something we can merge`, 1)
  const mode = a.flags['ff-only'] ? 'ff-only' : a.flags['no-ff'] ? 'no-ff' : 'ff'
  mergeCommitish(ctx, repo, theirs, { label: name, mode, message: last(a.values.message), reflogName: name })
}

export interface MergeOptions {
  /** Name shown in conflict markers and the default message. */
  label: string
  mode: 'ff' | 'no-ff' | 'ff-only'
  message?: string
  /** Name used in reflog entries (`merge <name>: …`, `pull: …`). */
  reflogName: string
  /** Reflog prefix override, e.g. `pull` for `git pull`. */
  reflogPrefix?: string
}

/** The heart of `git merge` (and of `git pull` with the merge strategy). */
export function mergeCommitish(ctx: Ctx, repo: Draft<Repo>, theirs: Hash, opts: MergeOptions) {
  const m = ctx.machine
  const ours = headHash(repo)
  const branch = currentBranch(repo)
  const theirsCommit = repo.commits[theirs]
  const prefix = opts.reflogPrefix ?? `merge ${opts.reflogName}`

  // Merging into an unborn branch just points it at the other commit.
  if (!ours) {
    checkoutTree(m, repo, theirsCommit.tree, 'merge')
    moveHead(ctx, repo, theirs, `${prefix}: Fast-forward`)
    print(ctx, `Fast-forward`)
    return
  }
  if (isAncestor(repo, theirs, ours)) {
    print(ctx, 'Already up to date.')
    return
  }
  const canFastForward = isAncestor(repo, ours, theirs)
  if (canFastForward && opts.mode !== 'no-ff') {
    const before = headTree(repo)
    checkoutTree(m, repo, theirsCommit.tree, 'merge')
    moveHead(ctx, repo, theirs, `${prefix}: Fast-forward`)
    print(ctx, `Updating ${short(ours)}..${short(theirs)}`)
    print(ctx, 'Fast-forward')
    printStat(ctx, before, theirsCommit.tree)
    return
  }
  if (opts.mode === 'ff-only') {
    throw new Fail(
      [
        ...["Diverging branches can't be fast-forwarded, you need to either:", '', '\tgit merge --no-ff', '', 'or:', '', '\tgit rebase', ''].map(
          (t) => ({ text: `hint:${t ? ' ' + t : ''}`, tone: 'hint' as const }),
        ),
        { text: 'fatal: Not possible to fast-forward, aborting.', tone: 'err' },
      ],
      128,
    )
  }

  const base = mergeBase(repo, ours, theirs)
  if (!base) throw fatal('refusing to merge unrelated histories')
  const ourTree = headTree(repo)
  const r = mergeTrees(repo.commits[base].tree, ourTree, theirsCommit.tree, { ours: 'HEAD', theirs: opts.label })
  const message = opts.message ?? defaultMergeMessage(repo, opts.label, branch)
  const who = author(m, repo)
  applyTreeMerge(ctx, m, repo, ourTree, r)

  if (r.conflicts.length) {
    repo.op = { kind: 'merge', theirs, message }
    printConflictFooter(ctx)
    ctx.exitCode = 1
    return
  }
  const commit = createCommit(ctx, repo, { parents: [ours, theirs], tree: { ...repo.index }, message, author: who })
  moveHead(ctx, repo, commit.hash, `${prefix}: Merge made by the 'ort' strategy.`)
  emit(ctx, { type: 'commit', repo: repo.root, hash: commit.hash, kind: 'merge' })
  print(ctx, "Merge made by the 'ort' strategy.")
  printStat(ctx, ourTree, commit.tree)
}

function defaultMergeMessage(repo: { branches: Record<string, string>; tags: Record<string, unknown>; remoteBranches: Record<string, string> }, name: string, into: string | null): string {
  const what = name in repo.branches
    ? `branch '${name}'`
    : name in repo.tags
      ? `tag '${name}'`
      : name in repo.remoteBranches
        ? `remote-tracking branch '${name}'`
        : `commit '${name}'`
  return `Merge ${what}${into && into !== 'main' && into !== 'master' ? ` into ${into}` : ''}`
}
