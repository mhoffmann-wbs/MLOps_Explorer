// git log, show, diff, reflog
import type { Draft } from 'immer'
import { Fail, fatal, print, printLines, type Ctx } from '../../context'
import { diffStat, splitLines, unifiedDiff, type FileChange } from '../../diff/lines'
import type { Commit, Hash, OutputLine, Repo, Tree } from '../../types'
import { last } from '../../util/args'
import { short } from '../../util/hash'
import { formatGitDate, parseApproxDate } from '../../util/time'
import { parse, treeChanges } from '../common'
import { graphRows } from '../graph'
import {
  currentBranch,
  headHash,
  headTree,
  pathspecMatches,
  reachable,
  requireRepo,
  subject,
  toRepoPath,
  worktree,
} from '../repo'
import { decorations, resolveRev, tryResolve } from '../revparse'

type R = Draft<Repo>

/** Splits positional args into revisions and paths, as git does (paths after `--`, or args that only exist as files). */
function revsAndPaths(ctx: Ctx, repo: R, positional: string[], rest: string[], dashdash: boolean): { revs: string[]; paths: string[] } {
  const revs: string[] = []
  const paths = rest.map((p) => toRepoPath(ctx.machine, repo, p))
  const known = new Set([...Object.keys(worktree(ctx.machine, repo)), ...Object.keys(repo.index), ...Object.keys(headTree(repo))])
  for (let i = 0; i < positional.length; i++) {
    const arg = positional[i]
    // Before `--` everything is a revision; without `--`, git guesses.
    if (dashdash || arg.includes('..') || tryResolve(repo, arg)) {
      revs.push(arg)
      continue
    }
    const rel = toRepoPath(ctx.machine, repo, arg)
    if (![...known].some((k) => pathspecMatches(rel, k))) resolveRev(repo, arg) // throws git's "ambiguous argument" error
    // Everything from the first path on is a path.
    paths.push(...positional.slice(i).map((p) => toRepoPath(ctx.machine, repo, p)))
    break
  }
  return { revs, paths }
}

const parentTree = (repo: R, c: Commit): Tree => (c.parents.length ? repo.commits[c.parents[0]].tree : {})

function touches(repo: R, c: Commit, paths: string[]): boolean {
  const matches = (p: string) => paths.some((spec) => pathspecMatches(spec, p))
  const changed = (a: Tree) => [...new Set([...Object.keys(a), ...Object.keys(c.tree)])].some((p) => matches(p) && a[p] !== c.tree[p])
  // A merge counts only if it differs from every parent (git's default history simplification).
  return c.parents.length ? c.parents.every((p) => changed(repo.commits[p].tree)) : changed({})
}

function countIn(tree: Tree, needle: string, paths: string[]): number {
  let n = 0
  for (const [p, text] of Object.entries(tree)) {
    if (paths.length && !paths.some((s) => pathspecMatches(s, p))) continue
    n += text.split(needle).length - 1
  }
  return n
}

function commitHeader(c: Commit, deco: Map<Hash, string[]>): OutputLine[] {
  const names = deco.get(c.hash)
  const out: OutputLine[] = [{ text: `commit ${c.hash}${names ? ` (${names.join(', ')})` : ''}`, tone: 'meta' }]
  if (c.parents.length > 1) out.push({ text: `Merge: ${c.parents.map(short).join(' ')}` })
  out.push({ text: `Author: ${c.author.name} <${c.author.email}>` }, { text: `Date:   ${formatGitDate(c.time)}` }, { text: '' })
  for (const line of c.message.split('\n')) out.push({ text: line ? `    ${line}` : '' })
  return out
}

function patchLines(changes: FileChange[]): OutputLine[] {
  return changes.flatMap((ch) => unifiedDiff(ch.path, ch.before, ch.after))
}

export function log(ctx: Ctx, args: string[]) {
  // `-3` means `-n 3`.
  const numeric = args.find((x) => /^-\d+$/.test(x))
  const a = parse(
    'log',
    args.filter((x) => x !== numeric),
    {
      bool: ['oneline', 'graph', 'all', 'stat', 'patch', 'decorate', 'no-decorate', 'reverse', 'first-parent', 'name-only'],
      value: ['max-count', 'since', 'after', 'until', 'before', 'author', 'grep', 'S', 'pretty', 'format'],
      alias: { n: 'max-count', p: 'patch', u: 'patch' },
    },
  )
  const repo = requireRepo(ctx)
  const { revs, paths } = revsAndPaths(ctx, repo, a.positional, a.rest, a.dashdash)
  const now = ctx.world.clock
  const oneline = a.flags.oneline || last(a.values.pretty) === 'oneline'

  const include: Hash[] = []
  const exclude = new Set<Hash>()
  for (const rev of revs) {
    const range = /^(.*?)\.\.(.*)$/.exec(rev)
    if (range) {
      for (const h of reachable(repo, [resolveRev(repo, range[1] || 'HEAD')])) exclude.add(h)
      include.push(resolveRev(repo, range[2] || 'HEAD'))
    } else include.push(resolveRev(repo, rev))
  }
  if (a.flags.all) {
    include.push(...Object.values(repo.branches), ...Object.values(repo.remoteBranches), ...Object.values(repo.tags).map((t) => t.target))
    const h = headHash(repo)
    if (h) include.push(h)
  }
  if (!revs.length && !a.flags.all) {
    const h = headHash(repo)
    if (!h) throw fatal(`your current branch '${currentBranch(repo)}' does not have any commits yet`)
    include.push(h)
  }

  let commits: Commit[]
  if (a.flags['first-parent']) {
    commits = []
    for (let h: Hash | undefined = include[0]; h; h = repo.commits[h].parents[0]) commits.push(repo.commits[h])
  } else {
    commits = [...reachable(repo, include)].filter((h) => !exclude.has(h)).map((h) => repo.commits[h])
    commits.sort((x, y) => y.seq - x.seq)
  }

  const since = last(a.values.since) ?? last(a.values.after)
  const until = last(a.values.until) ?? last(a.values.before)
  const sinceT = since ? parseApproxDate(since, now) : null
  const untilT = until ? parseApproxDate(until, now) : null
  if ((since && sinceT === null) || (until && untilT === null)) throw fatal(`could not understand the date '${since ?? until}'`)
  const authorRe = a.values.author?.map((x) => new RegExp(x.replace(/[.+?^${}()|[\]\\]/g, '\\$&'), 'i'))
  const grepRe = a.values.grep?.map((x) => safeRegex(x))
  const pickaxe = last(a.values.S)

  commits = commits.filter((c) => {
    if (sinceT !== null && c.time < sinceT) return false
    if (untilT !== null && c.time > untilT) return false
    if (authorRe && !authorRe.some((re) => re.test(`${c.author.name} <${c.author.email}>`))) return false
    if (grepRe && !grepRe.some((re) => re.test(c.message))) return false
    if (paths.length && !touches(repo, c, paths)) return false
    if (pickaxe !== undefined && countIn(parentTree(repo, c), pickaxe, paths) === countIn(c.tree, pickaxe, paths)) return false
    return true
  })
  const max = numeric ? Number(numeric.slice(1)) : a.values['max-count'] ? Number(last(a.values['max-count'])) : Infinity
  commits = commits.slice(0, max)
  if (a.flags.reverse) commits.reverse()

  const deco = a.flags['no-decorate'] ? new Map<Hash, string[]>() : decorations(repo)
  const rows = a.flags.graph ? graphRows(commits) : null

  commits.forEach((c, i) => {
    const lines: OutputLine[] = []
    if (oneline) {
      const names = deco.get(c.hash)
      lines.push({ text: `${short(c.hash)} ${names ? `(${names.join(', ')}) ` : ''}${subject(c)}` })
    } else {
      if (i > 0 && !rows) lines.push({ text: '' })
      lines.push(...commitHeader(c, deco))
    }
    const changes = c.parents.length < 2 ? treeChanges(parentTree(repo, c), c.tree) : []
    const shownChanges = paths.length ? changes.filter((ch) => paths.some((s) => pathspecMatches(s, ch.path))) : changes
    if (a.flags['name-only'] && shownChanges.length) lines.push(...(oneline ? [] : [{ text: '' }]), ...shownChanges.map((ch) => ({ text: ch.path })))
    if (a.flags.stat && shownChanges.length) lines.push(...(oneline ? [] : [{ text: '' }]), ...diffStat(shownChanges))
    if (a.flags.patch && shownChanges.length) lines.push(...(oneline ? [] : [{ text: '' }]), ...patchLines(shownChanges))

    if (!rows) {
      printLines(ctx, lines)
      return
    }
    const row = rows[i]
    for (const b of row.before) print(ctx, b)
    const [first, ...others] = lines
    ctx.out.push({ ...first, text: `${row.star} ${first.text}` })
    for (const aft of row.after) print(ctx, aft)
    for (const l of others) ctx.out.push({ ...l, text: `${row.cont} ${l.text}`.trimEnd() })
    if (!oneline && i < commits.length - 1) print(ctx, row.cont)
  })
}

function safeRegex(text: string): RegExp {
  try {
    return new RegExp(text)
  } catch {
    return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  }
}

export function show(ctx: Ctx, args: string[]) {
  const a = parse('show', args, { bool: ['stat', 'name-only', 'oneline', 'no-patch'], alias: { s: 'no-patch' } })
  const repo = requireRepo(ctx)
  const targets = a.positional.length ? a.positional : ['HEAD']
  const deco = decorations(repo)
  targets.forEach((target, i) => {
    if (i > 0) print(ctx)
    // `git show <rev>:<path>` prints a file as it was in that commit.
    const colon = target.indexOf(':')
    if (colon !== -1) {
      const rev = target.slice(0, colon) || 'HEAD'
      const path = target.slice(colon + 1).replace(/^\.\//, '')
      const tree = repo.commits[resolveRev(repo, rev)].tree
      if (!(path in tree)) throw fatal(`path '${path}' does not exist in '${rev}'`)
      for (const line of splitLines(tree[path])) print(ctx, line)
      return
    }
    const tag = repo.tags[target]
    if (tag?.message !== undefined) {
      print(ctx, `tag ${target}`, 'meta')
      print(ctx, `Tagger: ${tag.tagger!.name} <${tag.tagger!.email}>`)
      print(ctx, `Date:   ${formatGitDate(tag.time!)}`)
      print(ctx)
      print(ctx, tag.message)
      print(ctx)
    }
    const c = repo.commits[resolveRev(repo, target)]
    if (a.flags.oneline) print(ctx, `${short(c.hash)} ${subject(c)}`)
    else printLines(ctx, commitHeader(c, deco))
    if (c.parents.length > 1 || a.flags['no-patch']) return
    const changes = treeChanges(parentTree(repo, c), c.tree)
    if (!changes.length) return
    if (!a.flags.oneline) print(ctx)
    if (a.flags.stat) printLines(ctx, diffStat(changes))
    else if (a.flags['name-only']) for (const ch of changes) print(ctx, ch.path)
    else printLines(ctx, patchLines(changes))
  })
}

export function diff(ctx: Ctx, args: string[]) {
  const a = parse('diff', args, { bool: ['staged', 'cached', 'stat', 'name-only', 'name-status'] })
  const m = ctx.machine
  const repo = requireRepo(ctx)
  const { revs, paths } = revsAndPaths(ctx, repo, a.positional, a.rest, a.dashdash)
  const staged = a.flags.staged || a.flags.cached
  const wt = worktree(m, repo)
  // Untracked files never show up in git diff: limit the working tree to tracked paths.
  const trackedWt = (tracked: Tree): Tree => Object.fromEntries(Object.entries(wt).filter(([p]) => p in tracked || p in repo.index))

  let before: Tree
  let after: Tree
  const range = revs.length === 1 ? /^(.*?)\.\.(.*)$/.exec(revs[0]) : null
  if (range) {
    before = repo.commits[resolveRev(repo, range[1] || 'HEAD')].tree
    after = repo.commits[resolveRev(repo, range[2] || 'HEAD')].tree
  } else if (revs.length >= 2) {
    before = repo.commits[resolveRev(repo, revs[0])].tree
    after = repo.commits[resolveRev(repo, revs[1])].tree
  } else if (revs.length === 1) {
    before = repo.commits[resolveRev(repo, revs[0])].tree
    after = staged ? repo.index : trackedWt(before)
  } else if (staged) {
    before = headTree(repo)
    after = repo.index
  } else {
    before = repo.index
    after = trackedWt(repo.index)
  }

  let changes = treeChanges(before, after)
  if (paths.length) changes = changes.filter((c) => paths.some((s) => pathspecMatches(s, c.path)))
  if (!changes.length) return
  if (a.flags.stat) printLines(ctx, diffStat(changes))
  else if (a.flags['name-only']) for (const c of changes) print(ctx, c.path)
  else if (a.flags['name-status']) for (const c of changes) print(ctx, `${c.before === null ? 'A' : c.after === null ? 'D' : 'M'}\t${c.path}`)
  else printLines(ctx, patchLines(changes))
}

export function reflog(ctx: Ctx, args: string[]) {
  const a = parse('reflog', args, { value: ['max-count'], alias: { n: 'max-count' } })
  const repo = requireRepo(ctx)
  const sub = a.positional[0]
  if (sub && sub !== 'show' && sub !== 'HEAD') throw new Fail(`error: 'git reflog ${sub}' is not supported in this simulation`, 1)
  if (!repo.reflog.length) {
    if (!headHash(repo)) throw fatal(`your current branch '${currentBranch(repo)}' does not have any commits yet`)
    return
  }
  const deco = decorations(repo)
  const max = a.values['max-count'] ? Number(last(a.values['max-count'])) : Infinity
  repo.reflog.slice(0, max).forEach((e, i) => {
    const names = deco.get(e.hash)
    print(ctx, `${short(e.hash)} ${names ? `(${names.join(', ')}) ` : ''}HEAD@{${i}}: ${e.message}`)
  })
}
