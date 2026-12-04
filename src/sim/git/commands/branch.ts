// git branch, switch, checkout, tag
import type { Draft } from 'immer'
import { emit, Fail, failWithHints, fatal, print, type Ctx } from '../../context'
import type { Hash, Head, Repo } from '../../types'
import { last } from '../../util/args'
import { short } from '../../util/hash'
import { parse } from '../common'
import {
  author,
  checkoutTree,
  currentBranch,
  headHash,
  isAncestor,
  pathspecMatches,
  reachable,
  requireRepo,
  setHead,
  setWorktreeFile,
  status,
  subject,
  toRepoPath,
} from '../repo'
import { resolveRev, tryResolve } from '../revparse'
import { branchUpstreamLabel, setUpstream, trackingInfo } from '../../github/transport'

type R = Draft<Repo>

export function validBranchName(name: string): boolean {
  return (
    !!name &&
    !name.startsWith('-') &&
    !name.endsWith('/') &&
    !name.endsWith('.lock') &&
    !name.endsWith('.') &&
    !name.includes('..') &&
    !name.includes('//') &&
    !/[\s~^:?*[\\]/.test(name) &&
    name !== 'HEAD' &&
    !name.includes('@{')
  )
}

function createBranch(ctx: Ctx, repo: R, name: string, start: Hash, force = false) {
  if (!validBranchName(name)) throw fatal(`'${name}' is not a valid branch name`)
  if (name in repo.branches && !force) throw fatal(`a branch named '${name}' already exists`)
  if (force && currentBranch(repo) === name) throw fatal(`cannot force update the branch '${name}' used by worktree at '${repo.root}'`)
  repo.branches[name] = start
  emit(ctx, { type: 'branch-created', repo: repo.root, name })
}

function startPoint(repo: R, arg: string | undefined): Hash {
  if (arg) return resolveRev(repo, arg)
  const head = headHash(repo)
  if (!head) throw fatal(`not a valid object name: '${currentBranch(repo)}'`)
  return head
}

// ---- git branch ----

export function branch(ctx: Ctx, args: string[]) {
  const a = parse('branch', args, {
    bool: ['delete', 'force-delete', 'move', 'force-move', 'all', 'remotes', 'verbose', 'list', 'show-current', 'force', 'merged', 'no-merged', 'unset-upstream'],
    value: ['set-upstream-to'],
    alias: { d: 'delete', D: 'force-delete', m: 'move', M: 'force-move', a: 'all', r: 'remotes', v: 'verbose', l: 'list', f: 'force', u: 'set-upstream-to' },
  })
  const repo = requireRepo(ctx)
  const upstream = last(a.values['set-upstream-to'])
  if (upstream) {
    setUpstream(ctx, repo, upstream, a.positional[0])
    return
  }
  if (a.flags['unset-upstream']) {
    const b = a.positional[0] ?? currentBranch(repo)
    if (!b || !repo.config[`branch.${b}.remote`]) throw fatal(`branch '${b}' has no upstream information`)
    delete repo.config[`branch.${b}.remote`]
    delete repo.config[`branch.${b}.merge`]
    return
  }
  const cur = currentBranch(repo)
  const head = headHash(repo)

  if (a.flags['show-current']) {
    if (cur) print(ctx, cur)
    return
  }

  if (a.flags.delete || a.flags['force-delete']) {
    const force = a.flags['force-delete'] || a.flags.force
    if (!a.positional.length) throw fatal('branch name required')
    for (const name of a.positional) {
      if (!(name in repo.branches)) {
        print(ctx, `error: branch '${name}' not found.`, 'err')
        ctx.exitCode = 1
        continue
      }
      if (name === cur) throw new Fail(`error: cannot delete branch '${name}' used by worktree at '${repo.root}'`, 1)
      const tip = repo.branches[name]
      if (!force && (!head || !isAncestor(repo, tip, head))) {
        throw failWithHints(`error: the branch '${name}' is not fully merged.`, [`If you are sure you want to delete it, run 'git branch -D ${name}'`])
      }
      delete repo.branches[name]
      emit(ctx, { type: 'branch-deleted', repo: repo.root, name })
      print(ctx, `Deleted branch ${name} (was ${short(tip)}).`)
    }
    return
  }

  if (a.flags.move || a.flags['force-move']) {
    const [x, y] = a.positional
    const [from, to] = y ? [x, y] : [cur, x]
    if (!from || !to) throw fatal('branch name required')
    if (!(from in repo.branches) && !(from === cur && !head)) throw fatal(`no branch named '${from}'`)
    if (!validBranchName(to)) throw fatal(`'${to}' is not a valid branch name`)
    if (to in repo.branches && !a.flags['force-move']) throw fatal(`a branch named '${to}' already exists`)
    if (from in repo.branches) {
      repo.branches[to] = repo.branches[from]
      delete repo.branches[from]
    }
    if (from === cur) repo.head = { type: 'branch', name: to }
    emit(ctx, { type: 'branch-deleted', repo: repo.root, name: from })
    emit(ctx, { type: 'branch-created', repo: repo.root, name: to })
    return
  }

  if (a.positional.length && !a.flags.list) {
    const [name, start] = a.positional
    createBranch(ctx, repo, name, startPoint(repo, start), !!a.flags.force)
    return
  }

  // Listing
  const filter = (h: Hash) =>
    !(a.flags.merged || a.flags['no-merged']) || (head ? isAncestor(repo, h, head) === !!a.flags.merged : false)
  const verbosity = args.reduce((n, x) => n + (x === '--verbose' ? 1 : /^-[a-zA-Z]+$/.test(x) ? x.split('v').length - 1 : 0), 0)
  const veryVerbose = verbosity > 1
  const rows: [string, Hash, boolean][] = []
  if (!a.flags.remotes) {
    if (repo.head.type === 'detached') rows.push([`(HEAD detached at ${short(repo.head.hash)})`, repo.head.hash, true])
    for (const name of Object.keys(repo.branches).sort()) if (filter(repo.branches[name])) rows.push([name, repo.branches[name], name === cur])
  }
  if (a.flags.all || a.flags.remotes) {
    for (const name of Object.keys(repo.remoteBranches).sort()) rows.push([a.flags.all ? `remotes/${name}` : name, repo.remoteBranches[name], false])
  }
  const width = Math.max(0, ...rows.map(([n]) => n.length))
  for (const [name, hash, current] of rows) {
    const up = veryVerbose && name in repo.branches ? branchUpstreamLabel(repo, name) : null
    const text = a.flags.verbose ? `${name.padEnd(width)} ${short(hash)} ${up ? up + ' ' : ''}${subject(repo.commits[hash])}` : name
    print(ctx, `${current ? '*' : ' '} ${text}`, current ? 'ok' : undefined)
  }
}

// ---- switching ----

/** Previous branch for `git switch -` / `git checkout -`, from the reflog. */
function previousBranch(repo: R): string {
  for (const e of repo.reflog) {
    const m = /^checkout: moving from (\S+) to /.exec(e.message)
    if (m) return m[1]
  }
  throw fatal('invalid reference: @{-1}')
}

/** Moves HEAD to a branch or commit, updating index and working tree, and prints what git prints. */
function switchTo(ctx: Ctx, repo: R, target: Head, label: string) {
  if (repo.unmerged.length) throw new Fail('error: you need to resolve your current index first', 1)
  const m = ctx.machine
  const oldHead = headHash(repo)
  const oldLabel = currentBranch(repo) ?? (oldHead ? short(oldHead) : 'HEAD')
  const newHash = target.type === 'branch' ? repo.branches[target.name] : target.hash
  if (target.type === 'branch' && repo.head.type === 'branch' && repo.head.name === target.name) {
    print(ctx, `Already on '${target.name}'`)
    return
  }
  if (newHash) checkoutTree(m, repo, repo.commits[newHash].tree, 'checkout')

  // Leaving a detached HEAD: warn about commits no branch or tag points to.
  if (repo.head.type === 'detached' && oldHead && oldHead !== newHash) {
    const refs = [...Object.values(repo.branches), ...Object.values(repo.tags).map((t) => t.target)]
    if (target.type === 'branch' && repo.branches[target.name]) refs.push(repo.branches[target.name])
    const kept = reachable(repo, refs)
    const lost = [...reachable(repo, [oldHead])].filter((h) => !kept.has(h)).sort((x, y) => repo.commits[y].seq - repo.commits[x].seq)
    if (lost.length) {
      print(ctx, `Warning: you are leaving ${lost.length} commit${lost.length > 1 ? 's' : ''} behind, not connected to\nany of your branches:\n`, 'err')
      for (const h of lost.slice(0, 5)) print(ctx, `  ${short(h)} ${subject(repo.commits[h])}`)
      print(ctx, `\nIf you want to keep ${lost.length > 1 ? 'them' : 'it'} by creating a new branch, this may be a good time\nto do so with:\n\n git branch <new-branch-name> ${short(oldHead)}\n`, 'hint')
    } else {
      print(ctx, `Previous HEAD position was ${short(oldHead)} ${subject(repo.commits[oldHead])}`)
    }
  }

  setHead(ctx, repo, target, `checkout: moving from ${oldLabel} to ${label}`)
  const s = status(m, repo)
  const carried = new Map<string, string>()
  for (const e of [...s.staged, ...s.unstaged]) carried.set(e.path, e.kind === 'new file' ? 'A' : e.kind === 'deleted' ? 'D' : 'M')
  for (const [p, code] of [...carried].sort()) print(ctx, `${code}\t${p}`)
}

function detachedAdvice(ctx: Ctx, repo: R, hash: Hash, label: string) {
  print(ctx, `Note: switching to '${label}'.\n`)
  print(
    ctx,
    "You are in 'detached HEAD' state. You can look around, make experimental\nchanges and commit them, and you can discard any commits you make in this\nstate without impacting any branches by switching back to a branch.\n\nIf you want to create a new branch to retain commits you create, you may\ndo so (now or later) by using -c with the switch command. Example:\n\n  git switch -c <new-branch-name>\n\nOr undo this operation with:\n\n  git switch -\n",
    'hint',
  )
  print(ctx, `HEAD is now at ${short(hash)} ${subject(repo.commits[hash])}`)
}

/** If `name` only exists as a remote-tracking branch, create a local branch tracking it (git's DWIM). */
function trackRemote(ctx: Ctx, repo: R, name: string): boolean {
  const matches = Object.keys(repo.remoteBranches).filter((r) => r.slice(r.indexOf('/') + 1) === name)
  if (matches.length !== 1) return false
  const remote = matches[0].slice(0, matches[0].indexOf('/'))
  createBranch(ctx, repo, name, repo.remoteBranches[matches[0]])
  repo.config[`branch.${name}.remote`] = remote
  repo.config[`branch.${name}.merge`] = `refs/heads/${name}`
  print(ctx, `branch '${name}' set up to track '${matches[0]}'.`)
  return true
}

function switchOrCreate(ctx: Ctx, repo: R, name: string, start: string | undefined, force: boolean) {
  const head = headHash(repo)
  // On an unborn branch, `switch -c x` just renames where HEAD points.
  if (!head && !start) {
    if (name in repo.branches) throw fatal(`a branch named '${name}' already exists`)
    if (!validBranchName(name)) throw fatal(`'${name}' is not a valid branch name`)
    repo.head = { type: 'branch', name }
    print(ctx, `Switched to a new branch '${name}'`)
    return
  }
  const startHash = startPoint(repo, start)
  const existed = name in repo.branches
  createBranch(ctx, repo, name, startHash, force)
  switchTo(ctx, repo, { type: 'branch', name }, name)
  print(ctx, existed ? `Switched to and reset branch '${name}'` : `Switched to a new branch '${name}'`)
}

export function switchCmd(ctx: Ctx, args: string[]) {
  const a = parse('switch', args, {
    bool: ['detach', 'discard-changes', 'force'],
    value: ['create', 'force-create'],
    alias: { c: 'create', C: 'force-create', d: 'detach', f: 'force' },
  })
  const repo = requireRepo(ctx)
  const create = last(a.values.create) ?? last(a.values['force-create'])
  if (create) {
    switchOrCreate(ctx, repo, create, a.positional[0], !!a.values['force-create'])
    return
  }
  let name = a.positional[0]
  if (!name) throw fatal('missing branch or commit argument')
  if (name === '-') name = previousBranch(repo)

  if (a.flags.detach) {
    const hash = resolveRev(repo, name)
    switchTo(ctx, repo, { type: 'detached', hash }, short(hash))
    print(ctx, `HEAD is now at ${short(hash)} ${subject(repo.commits[hash])}`)
    return
  }
  if (name in repo.branches) {
    const already = currentBranch(repo) === name
    switchTo(ctx, repo, { type: 'branch', name }, name)
    if (!already) print(ctx, `Switched to branch '${name}'`)
    for (const line of trackingInfo(repo) ?? []) print(ctx, line)
    return
  }
  if (trackRemote(ctx, repo, name)) {
    switchTo(ctx, repo, { type: 'branch', name }, name)
    print(ctx, `Switched to a new branch '${name}'`)
    return
  }
  if (tryResolve(repo, name)) {
    throw failWithHints(`fatal: a branch is expected, got commit '${name}'`, ['If you want to detach HEAD at the commit, try again with the --detach option.'], 128)
  }
  throw failWithHints(`fatal: invalid reference: ${name}`, [`If you meant to create a new branch, use: git switch -c ${name}`], 128)
}

export function checkout(ctx: Ctx, args: string[]) {
  const a = parse('checkout', args, {
    bool: ['detach', 'force'],
    value: ['b', 'B'],
    alias: { f: 'force' },
  })
  const m = ctx.machine
  const repo = requireRepo(ctx)
  const create = last(a.values.b) ?? last(a.values.B)
  if (create) {
    switchOrCreate(ctx, repo, create, a.positional[0], !!a.values.B)
    return
  }

  // File mode: `git checkout -- file`, `git checkout <rev> -- file`, or a lone argument that is only a path.
  const first = a.positional[0]
  const isRev = first !== undefined && (first === '-' || first in repo.branches || !!tryResolve(repo, first))
  const fileMode = a.dashdash || (first !== undefined && !isRev && !trackRemoteCandidate(repo, first))
  if (fileMode) {
    const rev = a.dashdash ? a.positional[0] : undefined
    const specs = a.dashdash ? a.rest : a.positional
    if (!specs.length) throw fatal('you must specify path(s) to restore')
    const source = rev ? repo.commits[resolveRev(repo, rev)].tree : repo.index
    let count = 0
    for (const spec of specs) {
      const rel = toRepoPath(m, repo, spec)
      const matched = Object.keys(source).filter((p) => pathspecMatches(rel, p))
      if (!matched.length) throw new Fail(`error: pathspec '${spec}' did not match any file(s) known to git`, 1)
      for (const p of matched) {
        if (rev) repo.index[p] = source[p]
        setWorktreeFile(m, repo, p, source[p])
        count++
      }
    }
    print(ctx, `Updated ${count} path${count === 1 ? '' : 's'} from ${rev ? short(resolveRev(repo, rev)) : 'the index'}`)
    return
  }

  if (!first) throw fatal('You are on a branch yet to be born')
  const name = first === '-' ? previousBranch(repo) : first
  if (name in repo.branches && !a.flags.detach) {
    const already = currentBranch(repo) === name
    switchTo(ctx, repo, { type: 'branch', name }, name)
    if (!already) print(ctx, `Switched to branch '${name}'`)
    return
  }
  if (!a.flags.detach && trackRemote(ctx, repo, name)) {
    switchTo(ctx, repo, { type: 'branch', name }, name)
    print(ctx, `Switched to a new branch '${name}'`)
    return
  }
  const hash = resolveRev(repo, name)
  switchTo(ctx, repo, { type: 'detached', hash }, name)
  detachedAdvice(ctx, repo, hash, name)
}

function trackRemoteCandidate(repo: R, name: string): boolean {
  return Object.keys(repo.remoteBranches).some((r) => r.slice(r.indexOf('/') + 1) === name)
}

// ---- git tag ----

export function tag(ctx: Ctx, args: string[]) {
  const a = parse('tag', args, {
    bool: ['annotate', 'delete', 'list', 'force'],
    value: ['message'],
    alias: { a: 'annotate', d: 'delete', l: 'list', m: 'message', f: 'force' },
  })
  const repo = requireRepo(ctx)
  if (a.flags.delete) {
    for (const name of a.positional) {
      const t = repo.tags[name]
      if (!t) throw new Fail(`error: tag '${name}' not found.`, 1)
      delete repo.tags[name]
      print(ctx, `Deleted tag '${name}' (was ${short(t.target)})`)
    }
    return
  }
  if (!a.positional.length || a.flags.list) {
    for (const name of Object.keys(repo.tags).sort()) if (!a.positional[0] || pathspecMatches(a.positional[0], name)) print(ctx, name)
    return
  }
  const [name, rev] = a.positional
  if (!validBranchName(name)) throw fatal(`'${name}' is not a valid tag name.`)
  if (name in repo.tags && !a.flags.force) throw fatal(`tag '${name}' already exists`)
  const target = startPoint(repo, rev)
  const message = a.values.message?.join('\n\n')
  if (a.flags.annotate && message === undefined) {
    throw failWithHints('fatal: no tag message given', ['There is no text editor in this simulation. Use: git tag -a v1.0 -m "First release"'], 128)
  }
  repo.tags[name] =
    message === undefined ? { target } : { target, message, tagger: author(ctx.machine, repo), time: ctx.world.clock }
  emit(ctx, { type: 'tag', repo: repo.root, name })
}
