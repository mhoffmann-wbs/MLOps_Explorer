// git commit
import { emit, Fail, fatal, type Ctx } from '../../context'
import { parse, printCommitSummary } from '../common'
import { sameTree } from '../merge'
import { author, createCommit, headCommit, headHash, headTree, moveHead, requireRepo, subject, worktree } from '../repo'
import { preCommitGate } from '../../tools/precommit'
import { continueOp } from './sequencer'
import { renderStatus } from './stage'

const NO_EDITOR_HINT = 'hint: There is no text editor in this simulation. Write the message inline: git commit -m "feat: describe your change"'

export function commitCmd(ctx: Ctx, args: string[]) {
  const a = parse('commit', args, {
    bool: ['all', 'amend', 'no-edit', 'allow-empty', 'quiet', 'verbose'],
    value: ['message'],
    alias: { a: 'all', m: 'message', q: 'quiet', v: 'verbose' },
  })
  const m = ctx.machine
  const repo = requireRepo(ctx)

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
  // During cherry-pick / revert / rebase, committing concludes the current step like --continue.
  if (repo.op && repo.op.kind !== 'merge') {
    continueOp(ctx, repo)
    return
  }

  if (a.flags.all) {
    const wt = worktree(m, repo)
    for (const p of Object.keys(repo.index)) {
      if (p in wt) repo.index[p] = wt[p]
      else delete repo.index[p]
    }
  }

  const previous = headCommit(repo)
  if (a.flags.amend && !previous) throw fatal('You have nothing to amend.')
  if (a.flags.amend && repo.op) throw fatal('You are in the middle of a merge -- cannot amend.')

  let message = a.values.message?.join('\n\n')
  if (message === undefined) {
    if (repo.op?.kind === 'merge') message = repo.op.message
    else if (a.flags.amend) message = previous!.message
  }
  if (message !== undefined && !message.trim()) throw new Fail('Aborting commit due to empty commit message.', 1)
  if (message === undefined) {
    throw new Fail(
      [
        { text: 'Aborting commit due to empty commit message.', tone: 'err' },
        { text: NO_EDITOR_HINT, tone: 'hint' },
      ],
      1,
    )
  }

  const who = author(m, repo)
  const head = headHash(repo)
  const merging = repo.op?.kind === 'merge' ? repo.op : null
  if (!a.flags.amend && !merging && !a.flags['allow-empty'] && sameTree(repo.index, headTree(repo))) {
    renderStatus(ctx, m, repo)
    ctx.exitCode = 1
    return
  }

  // pre-commit hooks may refuse the commit (and may already have reformatted files, so this is not a Fail).
  if (!preCommitGate(ctx, repo)) {
    ctx.exitCode = 1
    return
  }

  const parents = a.flags.amend ? [...previous!.parents] : merging ? [head!, merging.theirs] : head ? [head] : []
  const commit = createCommit(ctx, repo, { parents, tree: { ...repo.index }, message, author: who })
  const kind = a.flags.amend ? 'amend' : merging ? 'merge' : 'normal'
  const reflog = a.flags.amend ? 'commit (amend)' : merging ? 'commit (merge)' : parents.length ? 'commit' : 'commit (initial)'
  moveHead(ctx, repo, commit.hash, `${reflog}: ${subject(commit)}`)
  repo.op = null
  emit(ctx, { type: 'commit', repo: repo.root, hash: commit.hash, kind })
  if (!a.flags.quiet) printCommitSummary(ctx, repo, commit)
}
