// git cherry-pick, git revert, git rebase: apply commits one by one, stopping on conflicts.
import type { Draft } from 'immer'
import { emit, Fail, fatal, print, type Ctx } from '../../context'
import type { Hash, Operation, Person, Repo, Tree } from '../../types'
import { last } from '../../util/args'
import { short } from '../../util/hash'
import { parse, printCommitSummary } from '../common'
import { applyTreeMerge, mergeTrees, sameTree } from '../merge'
import {
  addReflog,
  author,
  checkoutTree,
  createCommit,
  currentBranch,
  forceTree,
  headHash,
  headTree,
  isAncestor,
  moveHead,
  reachable,
  requireRepo,
  status,
  subject,
} from '../repo'
import { resolveRev } from '../revparse'

type Kind = 'cherry-pick' | 'revert' | 'rebase'
type R = Draft<Repo>

interface Plan {
  base: Tree
  theirs: Tree
  message: string
  author: Person
  time?: number
  label: string
}

function plan(ctx: Ctx, repo: R, kind: Kind, hash: Hash, mainline?: number): Plan {
  const c = repo.commits[hash]
  if (c.parents.length > 1 && !mainline) {
    throw new Fail(`error: commit ${hash} is a merge but no -m option was given.\nfatal: ${kind} failed`, 128)
  }
  const parent = c.parents[(mainline ?? 1) - 1]
  const parentTree = parent ? repo.commits[parent].tree : {}
  if (kind === 'revert') {
    return {
      base: c.tree,
      theirs: parentTree,
      message: `Revert "${subject(c)}"\n\nThis reverts commit ${hash}.`,
      author: author(ctx.machine, repo),
      label: `parent of ${short(hash)} (${subject(c)})`,
    }
  }
  return {
    base: parentTree,
    theirs: c.tree,
    message: c.message,
    author: c.author,
    time: c.time,
    label: `${short(hash)} (${subject(c)})`,
  }
}

function commitPlan(ctx: Ctx, repo: R, kind: Kind, p: Plan, reflogVerb: string) {
  const head = headHash(repo)
  const commit = createCommit(ctx, repo, { parents: head ? [head] : [], tree: { ...repo.index }, message: p.message, author: p.author, time: p.time })
  moveHead(ctx, repo, commit.hash, `${reflogVerb}: ${subject(commit)}`)
  emit(ctx, { type: 'commit', repo: repo.root, hash: commit.hash, kind: kind === 'revert' ? 'revert' : kind })
  if (kind !== 'rebase') printCommitSummary(ctx, repo, commit)
}

function conflictHints(ctx: Ctx, kind: Kind, hash: Hash, subj: string) {
  const what = `${short(hash)}... ${subj}`
  if (kind === 'rebase') {
    print(ctx, `error: could not apply ${what}`, 'err')
    for (const h of [
      'Resolve all conflicts manually, mark them as resolved with',
      '"git add/rm <conflicted_files>", then run "git rebase --continue".',
      'You can instead skip this commit: run "git rebase --skip".',
      'To abort and get back to the state before "git rebase", run "git rebase --abort".',
    ])
      print(ctx, `hint: ${h}`, 'hint')
    print(ctx, `Could not apply ${what}`, 'err')
    return
  }
  print(ctx, `error: could not ${kind === 'revert' ? 'revert' : 'apply'} ${what}`, 'err')
  for (const h of [
    'After resolving the conflicts, mark them with',
    '"git add/rm <pathspec>", then run',
    `"git ${kind} --continue".`,
    `You can instead skip this commit with "git ${kind} --skip".`,
    `To abort and get back to the state before "git ${kind}",`,
    `run "git ${kind} --abort".`,
  ])
    print(ctx, `hint: ${h}`, 'hint')
}

/** Applies `todo` in order. Returns false if it stopped (conflict or empty pick) with `repo.op` set. */
function run(ctx: Ctx, repo: R, kind: Kind, todo: Hash[], op: (current: Hash, remaining: Hash[]) => Operation, mainline?: number): boolean {
  for (let i = 0; i < todo.length; i++) {
    const hash = todo[i]
    const p = plan(ctx, repo, kind, hash, mainline)
    const ours = headTree(repo)
    const r = mergeTrees(p.base, ours, p.theirs, { ours: 'HEAD', theirs: p.label })
    applyTreeMerge(ctx, ctx.machine, repo, ours, r)
    if (r.conflicts.length) {
      repo.op = op(hash, todo.slice(i + 1))
      conflictHints(ctx, kind, hash, subject(repo.commits[hash]))
      ctx.exitCode = 1
      return false
    }
    if (sameTree(repo.index, ours)) {
      if (kind === 'rebase') continue // Already upstream: git drops the commit.
      repo.op = op(hash, todo.slice(i + 1))
      print(ctx, `The previous ${kind} is now empty, possibly due to conflict resolution.`, 'err')
      print(ctx, `Use "git ${kind} --skip" to skip it, or "git ${kind} --abort" to cancel.`, 'hint')
      ctx.exitCode = 1
      return false
    }
    commitPlan(ctx, repo, kind, p, kind === 'rebase' ? 'rebase (pick)' : kind)
  }
  return true
}

function requireNoUnmerged(repo: R) {
  if (repo.unmerged.length) {
    throw new Fail(
      [
        { text: 'error: Committing is not possible because you have unmerged files.', tone: 'err' },
        { text: "hint: Fix them up in the work tree, and then use 'git add/rm <file>'", tone: 'hint' },
        { text: 'hint: as appropriate to mark resolution and make a commit.', tone: 'hint' },
        { text: 'fatal: Exiting because of an unresolved conflict.', tone: 'err' },
      ],
      128,
    )
  }
}

// ---- cherry-pick / revert ----

function pickOrRevert(kind: 'cherry-pick' | 'revert') {
  return (ctx: Ctx, args: string[]) => {
    const a = parse(kind, args, {
      bool: ['continue', 'abort', 'skip', 'quit', 'no-edit', 'edit', 'x'],
      value: ['mainline'],
      alias: { m: 'mainline' },
    })
    const repo = requireRepo(ctx)
    const op = repo.op
    const ours = op?.kind === kind ? op : null

    if (a.flags.continue || a.flags.abort || a.flags.skip || a.flags.quit) {
      if (!ours) throw new Fail(`error: no ${kind} in progress\nfatal: ${kind} failed`, 128)
      if (a.flags.quit) {
        repo.op = null
        return
      }
      if (a.flags.abort) {
        forceTree(ctx.machine, repo, repo.commits[ours.origHead].tree)
        if (headHash(repo) !== ours.origHead) moveHead(ctx, repo, ours.origHead, `reset: moving to ${short(ours.origHead)}`)
        repo.op = null
        return
      }
      if (a.flags.skip) forceTree(ctx.machine, repo, headTree(repo))
      else continueOp(ctx, repo)
      if (a.flags.skip) {
        repo.op = null
        run(ctx, repo, kind, ours.remaining, (commit, remaining) => ({ ...ours, commit, remaining }), ours.mainline)
      }
      return
    }

    if (op) throw fatal(`a ${op.kind} is already in progress; use --continue, --skip or --abort`)
    if (!a.positional.length) throw new Fail(`usage: git ${kind} <commit>...`, 129)
    const head = headHash(repo)
    if (!head) throw fatal(`can't ${kind} into an unborn branch`)
    requireNoUnmerged(repo)

    const todo: Hash[] = []
    for (const arg of a.positional) {
      const range = /^(.*)\.\.(.*)$/.exec(arg)
      if (range) {
        const exclude = reachable(repo, [resolveRev(repo, range[1] || 'HEAD')])
        const commits = [...reachable(repo, [resolveRev(repo, range[2] || 'HEAD')])].filter((h) => !exclude.has(h))
        todo.push(...commits.sort((x, y) => repo.commits[x].seq - repo.commits[y].seq))
      } else todo.push(resolveRev(repo, arg))
    }
    const mainline = a.values.mainline ? Number(last(a.values.mainline)) : undefined
    const base: Operation = { kind, commit: todo[0], remaining: [], origHead: head, mainline }
    const finished = run(ctx, repo, kind, todo, (commit, remaining) => ({ ...base, commit, remaining }), mainline)
    if (finished) repo.op = null
  }
}

export const cherryPick = pickOrRevert('cherry-pick')
export const revert = pickOrRevert('revert')

// ---- rebase ----

function finishRebase(ctx: Ctx, repo: R, op: Extract<Operation, { kind: 'rebase' }>) {
  const head = headHash(repo)!
  repo.op = null
  if (op.branch) {
    repo.branches[op.branch] = head
    repo.head = { type: 'branch', name: op.branch }
    addReflog(repo, head, `rebase (finish): returning to refs/heads/${op.branch}`)
    emit(ctx, { type: 'head-moved', repo: repo.root, from: op.origHead, to: head, reason: 'rebase (finish)' })
  }
  print(ctx, `Successfully rebased and updated ${op.branch ? `refs/heads/${op.branch}` : 'detached HEAD'}.`, 'ok')
}

function continueRebase(ctx: Ctx, repo: R, op: Extract<Operation, { kind: 'rebase' }>) {
  repo.op = null
  const ok = run(ctx, repo, 'rebase', op.remaining, (current, remaining) => ({ ...op, current, remaining }))
  if (ok) finishRebase(ctx, repo, op)
}

export function rebase(ctx: Ctx, args: string[]) {
  const a = parse('rebase', args, { bool: ['continue', 'abort', 'skip', 'quit', 'interactive'], alias: { i: 'interactive' } })
  const m = ctx.machine
  const repo = requireRepo(ctx)
  const op = repo.op?.kind === 'rebase' ? repo.op : null

  if (a.flags.continue || a.flags.abort || a.flags.skip || a.flags.quit) {
    if (!op) throw fatal('No rebase in progress?')
    if (a.flags.quit) {
      repo.op = null
      return
    }
    if (a.flags.abort) {
      forceTree(m, repo, repo.commits[op.origHead].tree)
      if (op.branch) {
        repo.branches[op.branch] = op.origHead
        repo.head = { type: 'branch', name: op.branch }
      } else repo.head = { type: 'detached', hash: op.origHead }
      addReflog(repo, op.origHead, `rebase (abort): returning to ${op.branch ? `refs/heads/${op.branch}` : short(op.origHead)}`)
      emit(ctx, { type: 'head-moved', repo: repo.root, from: null, to: op.origHead, reason: 'rebase (abort)' })
      repo.op = null
      return
    }
    if (a.flags.skip) {
      forceTree(m, repo, headTree(repo))
      continueRebase(ctx, repo, op)
    } else continueOp(ctx, repo)
    return
  }

  if (a.flags.interactive) throw new Fail("error: interactive rebase ('git rebase -i') is not supported in this simulation", 1)
  if (repo.op) throw fatal(`a ${repo.op.kind} is in progress; finish it with --continue or --abort first`)
  let upstreamArg = a.positional[0]
  if (!upstreamArg) {
    const branch = currentBranch(repo)
    const remote = branch ? repo.config[`branch.${branch}.remote`] : undefined
    const ref = branch ? repo.config[`branch.${branch}.merge`] : undefined
    if (!remote || !ref) {
      throw new Fail('fatal: There is no tracking information for the current branch.\nPlease specify which branch you want to rebase against.', 128)
    }
    upstreamArg = `${remote}/${ref.replace(/^refs\/heads\//, '')}`
  }
  rebaseOnto(ctx, repo, resolveRev(repo, upstreamArg), upstreamArg)
}

/** The heart of `git rebase <upstream>` (and of `git pull --rebase`). */
export function rebaseOnto(ctx: Ctx, repo: R, upstream: Hash, label: string) {
  const m = ctx.machine
  const head = headHash(repo)
  if (!head) throw fatal(`invalid upstream '${label}'`)
  const s = status(m, repo)
  if (s.unstaged.length || s.unmerged.length) throw new Fail('error: cannot rebase: You have unstaged changes.\nerror: Please commit or stash them.', 1)
  if (s.staged.length) throw new Fail('error: cannot rebase: Your index contains uncommitted changes.\nerror: Please commit or stash them.', 1)

  const branch = currentBranch(repo)
  if (isAncestor(repo, upstream, head)) {
    print(ctx, `Current branch ${branch ?? 'HEAD'} is up to date.`)
    return
  }
  const exclude = reachable(repo, [upstream])
  const todo = [...reachable(repo, [head])]
    .filter((h) => !exclude.has(h) && repo.commits[h].parents.length < 2)
    .sort((x, y) => repo.commits[x].seq - repo.commits[y].seq)

  checkoutTree(m, repo, repo.commits[upstream].tree, 'checkout')
  repo.head = { type: 'detached', hash: upstream }
  addReflog(repo, upstream, `rebase (start): checkout ${label}`)
  const state: Extract<Operation, { kind: 'rebase' }> = {
    kind: 'rebase',
    branch,
    origHead: head,
    onto: upstream,
    ontoLabel: label,
    current: todo[0] ?? upstream,
    remaining: todo,
  }
  continueRebase(ctx, repo, state)
}

// ---- continuing after conflicts (also used by `git commit` while an operation is in progress) ----

export function continueOp(ctx: Ctx, repo: R) {
  const op = repo.op
  if (!op || op.kind === 'merge') return
  requireNoUnmerged(repo)
  if (op.kind === 'rebase') {
    if (!sameTree(repo.index, headTree(repo))) {
      const p = plan(ctx, repo, 'rebase', op.current)
      commitPlan(ctx, repo, 'rebase', p, 'rebase (continue)')
    }
    continueRebase(ctx, repo, op)
    return
  }
  if (!sameTree(repo.index, headTree(repo))) {
    const p = plan(ctx, repo, op.kind, op.commit, op.mainline)
    commitPlan(ctx, repo, op.kind, p, op.kind)
  }
  repo.op = null
  const base = op
  const finished = run(ctx, repo, op.kind, op.remaining, (commit, remaining) => ({ ...base, commit, remaining }), op.mainline)
  if (finished) repo.op = null
}
