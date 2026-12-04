// git reset, git stash
import type { Draft } from 'immer'
import { emit, Fail, fatal, print, printLines, type Ctx } from '../../context'
import { diffStat, unifiedDiff } from '../../diff/lines'
import { merge3 } from '../../diff/merge3'
import type { Repo, StashEntry, Tree } from '../../types'
import { hashText, short } from '../../util/hash'
import { parse, treeChanges } from '../common'
import { forceTree, headHash, headTree, moveHead, pathspecMatches, requireRepo, setWorktreeFile, status, subject, toRepoPath, worktree, currentBranch, displayPath, overwriteError } from '../repo'
import { resolveRev, tryResolve } from '../revparse'
import { renderStatus } from './stage'

type R = Draft<Repo>

function printUnstaged(ctx: Ctx, repo: R) {
  const s = status(ctx.machine, repo)
  if (!s.unstaged.length) return
  print(ctx, 'Unstaged changes after reset:')
  for (const e of s.unstaged) print(ctx, `${e.kind === 'deleted' ? 'D' : 'M'}\t${e.path}`)
}

export function reset(ctx: Ctx, args: string[]) {
  const a = parse('reset', args, { bool: ['soft', 'mixed', 'hard', 'quiet'], alias: { q: 'quiet' } })
  const m = ctx.machine
  const repo = requireRepo(ctx)
  const mode = a.flags.hard ? 'hard' : a.flags.soft ? 'soft' : 'mixed'
  const explicitMode = a.flags.hard || a.flags.soft || a.flags.mixed

  let rev: string | undefined
  let paths: string[] = [...a.rest]
  const [first, ...more] = a.positional
  if (first !== undefined) {
    if (a.dashdash || tryResolve(repo, first)) {
      rev = first
      paths = [...more, ...paths]
    } else {
      // Not a revision: it must name a file, or it's an unknown revision (e.g. HEAD~1 on the first commit).
      const rel = toRepoPath(m, repo, first)
      const known = [...Object.keys(repo.index), ...Object.keys(headTree(repo)), ...Object.keys(worktree(m, repo))]
      if (!known.some((p) => pathspecMatches(rel, p))) resolveRev(repo, first)
      paths = [...a.positional, ...paths]
    }
  }

  // Path mode: unstage files (index ← commit), leave HEAD alone.
  if (paths.length) {
    if (explicitMode && mode !== 'mixed') throw fatal(`Cannot do ${mode} reset with paths.`)
    const source = rev ? repo.commits[resolveRev(repo, rev)].tree : headTree(repo)
    const unstaged: string[] = []
    for (const spec of paths) {
      const rel = toRepoPath(m, repo, spec)
      const matched = [...new Set([...Object.keys(repo.index), ...Object.keys(source)])].filter((p) => pathspecMatches(rel, p))
      if (!matched.length && !rev) {
        // git treats an unknown name as a revision first.
        resolveRev(repo, spec)
      }
      for (const p of matched) {
        if (p in source) repo.index[p] = source[p]
        else delete repo.index[p]
        repo.unmerged = repo.unmerged.filter((u) => u !== p)
        unstaged.push(p)
      }
    }
    emit(ctx, { type: 'unstaged', repo: repo.root, paths: unstaged })
    if (!a.flags.quiet) printUnstaged(ctx, repo)
    return
  }

  const head = headHash(repo)
  if (!head && !rev) {
    // Unborn branch: `git reset` just empties the index.
    if (mode === 'hard') forceTree(m, repo, {})
    else repo.index = {}
    return
  }
  const target = rev ? resolveRev(repo, rev) : head!
  const targetTree: Tree = repo.commits[target].tree

  if (mode === 'hard') forceTree(m, repo, targetTree)
  else if (mode === 'mixed') {
    repo.index = { ...targetTree }
    repo.unmerged = []
  }
  if (mode !== 'soft') repo.op = null
  moveHead(ctx, repo, target, `reset: moving to ${rev ?? 'HEAD'}`)
  emit(ctx, { type: 'unstaged', repo: repo.root, paths: [] })
  if (a.flags.quiet) return
  if (mode === 'hard') print(ctx, `HEAD is now at ${short(target)} ${subject(repo.commits[target])}`)
  else if (mode === 'mixed') printUnstaged(ctx, repo)
}

// ---- stash ----

function stashIndex(repo: R, arg: string | undefined): number {
  if (!repo.stash.length) throw new Fail('No stash entries found.', 1)
  if (arg === undefined) return 0
  const n = /^(?:stash@\{)?(\d+)\}?$/.exec(arg)
  if (!n || Number(n[1]) >= repo.stash.length) throw new Fail(`error: ${arg} is not a valid reference`, 1)
  return Number(n[1])
}

function applyStash(ctx: Ctx, repo: R, entry: StashEntry): boolean {
  const m = ctx.machine
  const base = repo.commits[entry.base].tree
  const head = headTree(repo)
  const wt = worktree(m, repo)
  const changed = [...new Set([...Object.keys(base), ...Object.keys(entry.worktree)])].filter((p) => base[p] !== entry.worktree[p])
  const dirty = changed.filter((p) => (p in head || p in repo.index) && (wt[p] !== head[p] || repo.index[p] !== head[p]))
  if (dirty.length) throw overwriteError(m, repo, dirty, 'merge', false)
  const untracked = changed.filter((p) => !(p in head) && !(p in repo.index) && p in wt && wt[p] !== entry.worktree[p])
  if (untracked.length) throw new Fail(untracked.map((p) => `${displayPath(m, repo, p)} already exists, no checkout`).join('\n') + '\nerror: could not restore untracked files from stash', 1)

  const conflicts: string[] = []
  for (const p of changed) {
    const stashed = entry.worktree[p]
    let result: string | undefined
    if (head[p] === base[p]) result = stashed
    else if (stashed === undefined || head[p] === undefined) {
      result = head[p]
      conflicts.push(p)
    } else {
      print(ctx, `Auto-merging ${p}`)
      const r = merge3(base[p] ?? '', head[p], stashed, { ours: 'Updated upstream', theirs: 'Stashed changes' })
      result = r.text
      if (r.conflict) {
        print(ctx, `CONFLICT (content): Merge conflict in ${p}`, 'err')
        conflicts.push(p)
      }
    }
    setWorktreeFile(m, repo, p, result ?? null)
    // Files that were newly added (staged) when stashed come back staged.
    if (!(p in base) && p in entry.index && !(p in repo.index) && result !== undefined) repo.index[p] = result
  }
  repo.unmerged = [...new Set([...repo.unmerged, ...conflicts])]
  return conflicts.length === 0
}

export function stash(ctx: Ctx, args: string[]) {
  const sub = args[0] && !args[0].startsWith('-') ? args[0] : 'push'
  const rest = args[0] && !args[0].startsWith('-') ? args.slice(1) : args
  const m = ctx.machine
  const repo = requireRepo(ctx)

  switch (sub) {
    case 'push':
    case 'save': {
      const a = parse('stash', rest, { bool: ['include-untracked', 'keep-index', 'quiet'], value: ['message'], alias: { u: 'include-untracked', m: 'message', q: 'quiet' } })
      const head = headHash(repo)
      if (!head) throw fatal('You do not have the initial commit yet')
      if (repo.unmerged.length) throw new Fail(repo.unmerged.map((p) => `${p}: needs merge`).join('\n'), 1)
      const s = status(m, repo)
      const untracked = a.flags['include-untracked'] ? s.untracked : []
      if (!s.staged.length && !s.unstaged.length && !untracked.length) {
        print(ctx, 'No local changes to save')
        return
      }
      const wt = worktree(m, repo)
      const tracked = new Set([...Object.keys(repo.index), ...Object.keys(headTree(repo))])
      const saved: Record<string, string> = {}
      for (const [p, text] of Object.entries(wt)) if (tracked.has(p) || untracked.includes(p)) saved[p] = text
      const userMessage = a.values.message?.join(' ') ?? (sub === 'save' ? a.positional.join(' ') : '')
      const branch = currentBranch(repo) ?? '(no branch)'
      const message = userMessage ? `On ${branch}: ${userMessage}` : `WIP on ${branch}: ${short(head)} ${subject(repo.commits[head])}`
      const entry: StashEntry = {
        hash: hashText(`stash\0${ctx.world.seq++}\0${message}\0${JSON.stringify(saved)}`),
        message,
        base: head,
        index: { ...repo.index },
        worktree: saved,
      }
      repo.stash.unshift(entry)
      forceTree(m, repo, headTree(repo))
      for (const p of untracked) setWorktreeFile(m, repo, p, null)
      emit(ctx, { type: 'stash', repo: repo.root, action: 'push' })
      if (!a.flags.quiet) print(ctx, `Saved working directory and index state ${message}`)
      return
    }
    case 'list':
      repo.stash.forEach((e, i) => print(ctx, `stash@{${i}}: ${e.message}`))
      return
    case 'show': {
      const a = parse('stash', rest, { bool: ['patch', 'stat'], alias: { p: 'patch' } })
      const entry = repo.stash[stashIndex(repo, a.positional[0])]
      const changes = treeChanges(repo.commits[entry.base].tree, entry.worktree)
      if (!changes.length) return
      if (a.flags.patch) printLines(ctx, changes.flatMap((c) => unifiedDiff(c.path, c.before, c.after)))
      else printLines(ctx, diffStat(changes))
      return
    }
    case 'apply':
    case 'pop': {
      const a = parse('stash', rest, { bool: ['index', 'quiet'], alias: { q: 'quiet' } })
      const i = stashIndex(repo, a.positional[0])
      const entry = repo.stash[i]
      const clean = applyStash(ctx, repo, entry)
      emit(ctx, { type: 'stash', repo: repo.root, action: sub })
      if (!clean) {
        if (sub === 'pop') print(ctx, 'The stash entry is kept in case you need it again.')
        ctx.exitCode = 1
        return
      }
      if (!a.flags.quiet) renderStatus(ctx, m, repo)
      if (sub === 'pop') {
        repo.stash.splice(i, 1)
        print(ctx, `Dropped stash@{${i}} (${entry.hash})`)
      }
      return
    }
    case 'drop': {
      const i = stashIndex(repo, rest[0])
      const [entry] = repo.stash.splice(i, 1)
      emit(ctx, { type: 'stash', repo: repo.root, action: 'drop' })
      print(ctx, `Dropped stash@{${i}} (${entry.hash})`)
      return
    }
    case 'clear':
      repo.stash = []
      return
    default:
      throw new Fail(`error: unknown subcommand: \`${sub}'\nusage: git stash [push [-m <message>] [-u]] | list | show | pop | apply | drop | clear`, 129)
  }
}
