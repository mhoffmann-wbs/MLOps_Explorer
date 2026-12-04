// git status, add, rm, mv, restore
import type { Draft } from 'immer'
import { emit, Fail, fatal, print, type Ctx } from '../../context'
import { abs, isDir } from '../../shell/fs'
import type { Machine, Repo, Tree } from '../../types'
import { last } from '../../util/args'
import { short } from '../../util/hash'
import { parse } from '../common'
import { isIgnored } from '../ignore'
import {
  collapseUntracked,
  currentBranch,
  displayPath,
  headHash,
  headTree,
  pathspecMatches,
  requireRepo,
  setWorktreeFile,
  status,
  toRepoPath,
  worktree,
} from '../repo'
import { resolveRev } from '../revparse'
import { trackingInfo } from '../../github/transport'

// ---- status ----

const entry = (label: string, path: string) => `\t${(label + ':').padEnd(12)}${path}`

/** The long `git status` text, also printed by `git commit` when there is nothing to commit. */
export function renderStatus(ctx: Ctx, m: Draft<Machine>, repo: Draft<Repo>) {
  const s = status(m, repo)
  const head = headHash(repo)
  const branch = currentBranch(repo)
  const show = (p: string) => displayPath(m, repo, p)
  const op = repo.op

  if (op?.kind === 'rebase') {
    print(ctx, `interactive rebase in progress; onto ${short(op.onto)}`)
  } else if (branch) print(ctx, `On branch ${branch}`)
  else print(ctx, `HEAD detached at ${short(head!)}`, 'err')

  if (!head) print(ctx, '\nNo commits yet\n')
  const tracking = op ? null : trackingInfo(repo)
  if (tracking) {
    for (const line of tracking) print(ctx, line)
    print(ctx)
  }

  if (op?.kind === 'merge') {
    if (s.unmerged.length) {
      print(ctx, 'You have unmerged paths.\n  (fix conflicts and run "git commit")\n  (use "git merge --abort" to abort the merge)\n')
    } else {
      print(ctx, 'All conflicts fixed but you are still merging.\n  (use "git commit" to conclude merge)\n')
    }
  } else if (op?.kind === 'cherry-pick' || op?.kind === 'revert') {
    const verb = op.kind === 'cherry-pick' ? 'cherry-picking' : 'reverting'
    print(ctx, `You are currently ${verb} commit ${short(op.commit)}.`)
    if (s.unmerged.length) {
      print(ctx, `  (fix conflicts and run "git ${op.kind} --continue")`)
      print(ctx, `  (use "git ${op.kind} --skip" to skip this patch)`)
    } else {
      print(ctx, `  (all conflicts fixed: run "git ${op.kind} --continue")`)
    }
    print(ctx, `  (use "git ${op.kind} --abort" to cancel the ${op.kind} operation)\n`)
  } else if (op?.kind === 'rebase') {
    print(ctx, `You are currently rebasing ${op.branch ? `branch '${op.branch}'` : 'a detached HEAD'} on '${short(op.onto)}'.`)
    if (s.unmerged.length) print(ctx, '  (fix conflicts and then run "git rebase --continue")')
    else print(ctx, '  (all conflicts fixed: run "git rebase --continue")')
    print(ctx, '  (use "git rebase --skip" to skip this patch)\n  (use "git rebase --abort" to check out the original branch)\n')
  }

  if (s.staged.length) {
    print(ctx, 'Changes to be committed:')
    print(ctx, head ? '  (use "git restore --staged <file>..." to unstage)' : '  (use "git rm --cached <file>..." to unstage)', 'muted')
    for (const e of s.staged) print(ctx, entry(e.kind, show(e.path)), 'ok')
    print(ctx)
  }
  if (s.unmerged.length) {
    print(ctx, 'Unmerged paths:')
    print(ctx, '  (use "git add <file>..." to mark resolution)', 'muted')
    for (const p of s.unmerged) {
      const kind = p in repo.index && p in worktree(m, repo) ? 'both modified' : 'deleted by them'
      print(ctx, `\t${kind}:   ${show(p)}`, 'err')
    }
    print(ctx)
  }
  if (s.unstaged.length) {
    const hasDeleted = s.unstaged.some((e) => e.kind === 'deleted')
    print(ctx, 'Changes not staged for commit:')
    print(ctx, `  (use "git ${hasDeleted ? 'add/rm' : 'add'} <file>..." to update what will be committed)`, 'muted')
    print(ctx, '  (use "git restore <file>..." to discard changes in working directory)', 'muted')
    for (const e of s.unstaged) print(ctx, entry(e.kind, show(e.path)), 'err')
    print(ctx)
  }
  const untracked = collapseUntracked(repo, s.untracked)
  if (untracked.length) {
    print(ctx, 'Untracked files:')
    print(ctx, '  (use "git add <file>..." to include in what will be committed)', 'muted')
    for (const p of untracked) print(ctx, `\t${show(p)}`, 'err')
    print(ctx)
  }

  if (s.staged.length) return
  if (s.unstaged.length || s.unmerged.length) print(ctx, 'no changes added to commit (use "git add" and/or "git commit -a")')
  else if (untracked.length) print(ctx, 'nothing added to commit but untracked files present (use "git add" to track)')
  else if (!head) print(ctx, 'nothing to commit (create/copy files and use "git add" to track)')
  else if (!op) print(ctx, 'nothing to commit, working tree clean')
}

export function statusCmd(ctx: Ctx, args: string[]) {
  const a = parse('status', args, { bool: ['short', 'branch', 'long'], alias: { s: 'short', b: 'branch' } })
  const repo = requireRepo(ctx)
  if (!a.flags.short) {
    renderStatus(ctx, ctx.machine, repo)
    return
  }
  const m = ctx.machine
  const s = status(m, repo)
  if (a.flags.branch) print(ctx, `## ${currentBranch(repo) ?? 'HEAD (no branch)'}`)
  const codes = new Map<string, [string, string]>()
  const code = (kind: string) => (kind === 'new file' ? 'A' : kind === 'deleted' ? 'D' : 'M')
  for (const e of s.staged) codes.set(e.path, [code(e.kind), ' '])
  for (const e of s.unstaged) codes.set(e.path, [codes.get(e.path)?.[0] ?? ' ', code(e.kind)])
  for (const p of s.unmerged) codes.set(p, ['U', 'U'])
  for (const [p, [x, y]] of [...codes].sort(([a1], [b1]) => a1.localeCompare(b1))) print(ctx, `${x}${y} ${displayPath(m, repo, p)}`)
  for (const p of collapseUntracked(repo, s.untracked)) print(ctx, `?? ${displayPath(m, repo, p)}`)
}

// ---- add / rm / mv ----

export function add(ctx: Ctx, args: string[]) {
  const a = parse('add', args, {
    bool: ['all', 'force', 'update', 'verbose', 'patch', 'dry-run'],
    alias: { A: 'all', f: 'force', u: 'update', v: 'verbose', p: 'patch', n: 'dry-run' },
  })
  if (a.flags.patch) throw new Fail("error: 'git add -p' (interactive staging) is not supported in this simulation; add whole files instead", 1)
  const m = ctx.machine
  const repo = requireRepo(ctx)
  const specs = [...a.positional, ...a.rest]
  if (!specs.length && !a.flags.all && !a.flags.update) {
    throw new Fail(
      [
        { text: 'Nothing specified, nothing added.' },
        { text: "hint: Maybe you wanted to say 'git add .'?", tone: 'hint' },
        { text: 'hint: Disable this message with "git config set advice.addEmptyPathspec false"', tone: 'hint' },
      ],
      0,
    )
  }
  const rels = specs.length ? specs.map((s) => toRepoPath(m, repo, s)) : ['']
  const wt = worktree(m, repo)
  const candidates = [...new Set([...Object.keys(wt), ...Object.keys(repo.index), ...repo.unmerged])].sort()
  const staged: string[] = []
  const ignored: string[] = []

  rels.forEach((rel, i) => {
    const matched = candidates.filter((p) => pathspecMatches(rel, p))
    const isExplicitIgnored = matched.length === 1 && matched[0] === rel && !(rel in repo.index) && isIgnored(wt, rel)
    if (isExplicitIgnored && !a.flags.force) {
      ignored.push(specs[i] ?? rel)
      return
    }
    if (!matched.length) throw fatal(`pathspec '${specs[i]}' did not match any files`)
    for (const p of matched) {
      const tracked = p in repo.index || repo.unmerged.includes(p)
      if (!tracked && (a.flags.update || (isIgnored(wt, p) && !a.flags.force))) continue
      if (p in wt) {
        if (repo.index[p] === wt[p] && !repo.unmerged.includes(p)) continue
        repo.index[p] = wt[p]
      } else if (p in repo.index) {
        delete repo.index[p]
      } else continue
      repo.unmerged = repo.unmerged.filter((u) => u !== p)
      staged.push(p)
    }
  })

  if (a.flags['dry-run'] || a.flags.verbose) for (const p of staged) print(ctx, `add '${p}'`)
  if (a.flags['dry-run']) throw new Fail(ctx.out.splice(0), 0)
  if (staged.length) emit(ctx, { type: 'staged', repo: repo.root, paths: staged })
  if (ignored.length) {
    print(ctx, 'The following paths are ignored by one of your .gitignore files:', 'err')
    for (const p of ignored) print(ctx, p, 'err')
    print(ctx, 'hint: Use -f if you really want to add them.', 'hint')
    print(ctx, 'hint: Disable this message with "git config set advice.addIgnoredFile false"', 'hint')
    ctx.exitCode = 1
  }
}

export function rm(ctx: Ctx, args: string[]) {
  const a = parse('rm', args, { bool: ['cached', 'recursive', 'force', 'quiet'], alias: { r: 'recursive', f: 'force', q: 'quiet' } })
  const m = ctx.machine
  const repo = requireRepo(ctx)
  const specs = [...a.positional, ...a.rest]
  if (!specs.length) throw new Fail('usage: git rm [--cached] [-r] [-f] <file>...', 129)
  const wt = worktree(m, repo)
  const head = headTree(repo)
  const removed: string[] = []
  for (const spec of specs) {
    const rel = toRepoPath(m, repo, spec)
    const matched = Object.keys(repo.index)
      .filter((p) => pathspecMatches(rel, p))
      .sort()
    if (!matched.length) throw fatal(`pathspec '${spec}' did not match any files`)
    if (!a.flags.recursive && matched.some((p) => p !== rel)) throw fatal(`not removing '${spec}' recursively without -r`)
    if (!a.flags.cached && !a.flags.force) {
      const modified = matched.filter((p) => repo.index[p] !== head[p] || (p in wt && wt[p] !== repo.index[p]))
      if (modified.length) {
        throw new Fail(
          [
            `error: the following file${modified.length > 1 ? 's have' : ' has'} local modifications:`,
            ...modified.map((p) => `    ${displayPath(m, repo, p)}`),
            '(use --cached to keep the file, or -f to force removal)',
          ].map((text) => ({ text, tone: 'err' as const })),
          1,
        )
      }
    }
    for (const p of matched) {
      delete repo.index[p]
      if (!a.flags.cached) setWorktreeFile(m, repo, p, null)
      removed.push(p)
    }
  }
  if (!a.flags.quiet) for (const p of removed) print(ctx, `rm '${p}'`)
  emit(ctx, { type: 'staged', repo: repo.root, paths: removed })
}

export function mv(ctx: Ctx, args: string[]) {
  const a = parse('mv', args, { bool: ['force'], alias: { f: 'force' } })
  const m = ctx.machine
  const repo = requireRepo(ctx)
  const [srcArg, dstArg] = a.positional
  if (!srcArg || !dstArg || a.positional.length > 2) throw new Fail('usage: git mv <source> <destination>', 129)
  const src = toRepoPath(m, repo, srcArg)
  let dst = toRepoPath(m, repo, dstArg)
  if (isDir(m, abs(m, dstArg))) dst = (dst ? dst + '/' : '') + src.slice(src.lastIndexOf('/') + 1)
  const wt = worktree(m, repo)
  const moving = Object.keys(repo.index).filter((p) => pathspecMatches(src, p))
  if (!moving.length) {
    throw fatal(src in wt ? `not under version control, source=${src}, destination=${dst}` : `bad source, source=${src}, destination=${dst}`)
  }
  if (dst in wt && !a.flags.force) throw fatal(`destination exists, source=${src}, destination=${dst}`)
  for (const p of moving) {
    const target = dst + p.slice(src.length)
    repo.index[target] = repo.index[p]
    delete repo.index[p]
    setWorktreeFile(m, repo, target, wt[p] ?? repo.index[target])
    setWorktreeFile(m, repo, p, null)
  }
  emit(ctx, { type: 'staged', repo: repo.root, paths: moving })
}

// ---- restore ----

export function restore(ctx: Ctx, args: string[]) {
  const a = parse('restore', args, {
    bool: ['staged', 'worktree'],
    value: ['source'],
    alias: { S: 'staged', W: 'worktree', s: 'source' },
  })
  const m = ctx.machine
  const repo = requireRepo(ctx)
  const specs = [...a.positional, ...a.rest]
  if (!specs.length) throw fatal('you must specify path(s) to restore')
  const staged = !!a.flags.staged
  const work = !!a.flags.worktree || !staged
  const sourceRev = last(a.values.source)
  const sourceTree: Tree = sourceRev ? repo.commits[resolveRev(repo, sourceRev)].tree : headTree(repo)
  // --worktree alone restores from the index; with --staged or --source it uses the source commit.
  const worktreeSource: Tree = staged || sourceRev ? sourceTree : repo.index
  const wt = worktree(m, repo)
  const unstaged: string[] = []

  for (const spec of specs) {
    const rel = toRepoPath(m, repo, spec)
    const known = [...new Set([...Object.keys(repo.index), ...Object.keys(sourceTree)])]
    const matched = known.filter((p) => pathspecMatches(rel, p))
    if (!matched.length) throw new Fail(`error: pathspec '${spec}' did not match any file(s) known to git`, 1)
    for (const p of matched) {
      if (repo.unmerged.includes(p) && work && !staged) throw new Fail(`error: path '${p}' is unmerged`, 1)
      if (staged) {
        if (p in sourceTree) repo.index[p] = sourceTree[p]
        else delete repo.index[p]
        repo.unmerged = repo.unmerged.filter((u) => u !== p)
        unstaged.push(p)
      }
      if (work) {
        if (!(p in worktreeSource) && !(p in wt)) continue
        setWorktreeFile(m, repo, p, worktreeSource[p] ?? null)
      }
    }
  }
  if (unstaged.length) emit(ctx, { type: 'unstaged', repo: repo.root, paths: unstaged })
}
