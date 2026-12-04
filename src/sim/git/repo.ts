// Repository model helpers: locating the repo, HEAD and refs, the working tree, status, commits and checkout.
import type { Draft } from 'immer'
import { emit, Fail, fatal, type Ctx } from '../context'
import { isDir, writeFile } from '../shell/fs'
import type { Commit, Hash, Machine, Person, Repo, Tree, World } from '../types'
import { hashText } from '../util/hash'
import { isInside, relative, resolve } from '../util/path'
import { isIgnored } from './ignore'

type M = Machine | Draft<Machine>
type R = Repo | Draft<Repo>

export function findRepo<T extends M>(m: T, path = m.cwd): T['repos'][string] | undefined {
  let best: string | undefined
  for (const root of Object.keys(m.repos)) if (isInside(path, root) && (!best || root.length > best.length)) best = root
  return best === undefined ? undefined : (m.repos[best] as T['repos'][string])
}

export function requireRepo(ctx: Ctx): Draft<Repo> {
  const repo = findRepo(ctx.machine)
  if (!repo) throw fatal('not a git repository (or any of the parent directories): .git')
  return repo
}

// ---- HEAD and refs ----

export function currentBranch(repo: R): string | null {
  return repo.head.type === 'branch' ? repo.head.name : null
}

export function headHash(repo: R): Hash | null {
  return repo.head.type === 'branch' ? (repo.branches[repo.head.name] ?? null) : repo.head.hash
}

export function headCommit(repo: R): Commit | null {
  const h = headHash(repo)
  return h ? repo.commits[h] : null
}

export function headTree(repo: R): Tree {
  return headCommit(repo)?.tree ?? {}
}

export function addReflog(repo: Draft<Repo>, hash: Hash, message: string) {
  repo.reflog.unshift({ hash, message })
}

/** Moves HEAD (the current branch, or HEAD itself when detached) to `hash`, logging it in the reflog. */
export function moveHead(ctx: Ctx, repo: Draft<Repo>, hash: Hash, reflog: string) {
  const from = headHash(repo)
  if (repo.head.type === 'branch') repo.branches[repo.head.name] = hash
  else repo.head = { type: 'detached', hash }
  addReflog(repo, hash, reflog)
  emit(ctx, { type: 'head-moved', repo: repo.root, from, to: hash, reason: reflog })
}

/** Points HEAD at a branch or a detached commit (checkout/switch), logging it in the reflog. */
export function setHead(ctx: Ctx, repo: Draft<Repo>, head: Repo['head'], reflog: string) {
  const from = headHash(repo)
  repo.head = head
  const to = headHash(repo)
  if (to) addReflog(repo, to, reflog)
  emit(ctx, { type: 'head-moved', repo: repo.root, from, to, reason: reflog })
}

export function config(m: M, repo: R | undefined, key: string): string | undefined {
  return repo?.config[key] ?? m.globalConfig[key]
}

export function author(m: M, repo: R): Person {
  const name = config(m, repo, 'user.name')
  const email = config(m, repo, 'user.email')
  if (name && email) return { name, email }
  throw new Fail(
    [
      'Author identity unknown',
      '',
      '*** Please tell me who you are.',
      '',
      'Run',
      '',
      '  git config --global user.email "you@example.com"',
      '  git config --global user.name "Your Name"',
      '',
      "to set your account's default identity.",
      'Omit --global to set the identity only in this repository.',
      '',
      `fatal: unable to auto-detect email address (got '${m.user}@${m.host}.(none)')`,
    ].map((text) => ({ text, tone: 'err' as const })),
  )
}

// ---- commits and history ----

/** Creates a commit object (deterministic hash) without storing it anywhere. */
export function makeCommit(
  world: Draft<World>,
  data: { parents: Hash[]; tree: Tree; message: string; author: Person; time?: number },
): Commit {
  const seq = world.seq++
  const time = data.time ?? world.clock
  const treeText = Object.keys(data.tree)
    .sort()
    .map((p) => `${p}\0${hashText(data.tree[p])}`)
    .join('\n')
  const hash = hashText(JSON.stringify([treeText, data.parents, data.message, data.author, time, seq]))
  return { hash, parents: [...data.parents], tree: { ...data.tree }, message: data.message, author: { ...data.author }, time, seq }
}

export function createCommit(
  ctx: Ctx,
  repo: Draft<Repo>,
  data: { parents: Hash[]; tree: Tree; message: string; author: Person; time?: number },
): Commit {
  const commit = makeCommit(ctx.world, data)
  repo.commits[commit.hash] = commit
  return commit
}

/** First line of a commit message. */
export const subject = (c: Commit) => c.message.split('\n')[0]

/** Anything with a commit map: a local repo, a GitHub repo, or a merged view of several. */
export type CommitGraph = { commits: Record<Hash, Commit> }

/** All commits reachable from `hashes` (inclusive). */
export function reachable(repo: CommitGraph, hashes: Iterable<Hash>): Set<Hash> {
  const seen = new Set<Hash>()
  const stack = [...hashes]
  while (stack.length) {
    const h = stack.pop()!
    if (seen.has(h) || !repo.commits[h]) continue
    seen.add(h)
    stack.push(...repo.commits[h].parents)
  }
  return seen
}

/** True if `a` is `b` or one of its ancestors. */
export const isAncestor = (repo: CommitGraph, a: Hash, b: Hash) => reachable(repo, [b]).has(a)

/** The best common ancestor of two commits (null if unrelated). */
export function mergeBase(repo: CommitGraph, a: Hash, b: Hash): Hash | null {
  const fromA = reachable(repo, [a])
  const common = [...reachable(repo, [b])].filter((h) => fromA.has(h))
  // Best = not an ancestor of another common ancestor; prefer the newest.
  const best = common.filter((c) => !common.some((o) => o !== c && isAncestor(repo, c, o)))
  best.sort((x, y) => repo.commits[y].seq - repo.commits[x].seq)
  return best[0] ?? null
}

export function changedPaths(a: Tree, b: Tree): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((p) => a[p] !== b[p]).sort()
}

// ---- working tree ----

/** Files in the working tree, keyed by repo-relative path. */
export function worktree(m: M, repo: R): Record<string, string> {
  const out: Record<string, string> = {}
  const prefix = repo.root === '/' ? '/' : repo.root + '/'
  for (const [path, content] of Object.entries(m.files)) {
    if (!path.startsWith(prefix)) continue
    const rel = path.slice(prefix.length)
    // Files inside a nested repository belong to that repository.
    if (findRepo(m, path)?.root !== repo.root) continue
    out[rel] = content
  }
  return out
}

export const absPath = (repo: R, rel: string) => (repo.root === '/' ? '/' : repo.root + '/') + rel

/** Writes (or deletes, with null) a working-tree file. Deleting removes directories left empty, like git. */
export function setWorktreeFile(m: Draft<Machine>, repo: R, rel: string, content: string | null) {
  const path = absPath(repo, rel)
  if (content !== null) {
    writeFile(m, path, content)
    return
  }
  delete m.files[path]
  let dir = path.slice(0, path.lastIndexOf('/'))
  while (dir.length > repo.root.length && isDir(m, dir)) {
    const prefix = dir + '/'
    const used = Object.keys(m.files).some((f) => f.startsWith(prefix)) || Object.keys(m.dirs).some((d) => d.startsWith(prefix))
    if (used) break
    delete m.dirs[dir]
    dir = dir.slice(0, dir.lastIndexOf('/'))
  }
}

/** A command-line path as a repo-relative path ('' for the root). */
export function toRepoPath(m: M, repo: R, arg: string): string {
  const path = resolve(m.cwd, arg, m.home)
  if (!isInside(path, repo.root)) throw fatal(`${arg}: '${arg}' is outside repository at '${repo.root}'`)
  return path === repo.root ? '' : path.slice(repo.root.length + (repo.root === '/' ? 0 : 1))
}

/** Does a repo-relative pathspec (file, directory, '' for everything, or a glob) match `path`? */
export function pathspecMatches(spec: string, path: string): boolean {
  if (spec === '' || spec === path || path.startsWith(spec + '/')) return true
  if (!/[*?[]/.test(spec)) return false
  // In git pathspecs `*` also matches `/`, so `*.py` finds `src/clean.py`.
  const body = spec.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${body}$`).test(path)
}

/** A repo-relative path shown relative to the current directory, as git does in status output. */
export function displayPath(m: M, repo: R, rel: string): string {
  const shown = relative(m.cwd, absPath(repo, rel))
  return rel.endsWith('/') && !shown.endsWith('/') ? shown + '/' : shown
}

// ---- status ----

export type ChangeKind = 'new file' | 'modified' | 'deleted'

export interface StatusEntry {
  path: string
  kind: ChangeKind
}

export interface Status {
  staged: StatusEntry[]
  unstaged: StatusEntry[]
  /** Untracked files (full paths). */
  untracked: string[]
  unmerged: string[]
}

export function status(m: M, repo: R): Status {
  const head = headTree(repo)
  const wt = worktree(m, repo)
  const unmerged = new Set(repo.unmerged)
  const staged: StatusEntry[] = []
  const unstaged: StatusEntry[] = []

  for (const path of changedPaths(head, repo.index)) {
    if (unmerged.has(path)) continue
    staged.push({ path, kind: !(path in head) ? 'new file' : !(path in repo.index) ? 'deleted' : 'modified' })
  }
  for (const path of Object.keys(repo.index).sort()) {
    if (unmerged.has(path)) continue
    if (!(path in wt)) unstaged.push({ path, kind: 'deleted' })
    else if (wt[path] !== repo.index[path]) unstaged.push({ path, kind: 'modified' })
  }
  const untracked = Object.keys(wt)
    .filter((p) => !(p in repo.index) && !unmerged.has(p) && !isIgnored(wt, p))
    .sort()
  return { staged, unstaged, untracked, unmerged: [...repo.unmerged].sort() }
}

/** Untracked paths as git lists them: a directory without any tracked files collapses to `dir/`. */
export function collapseUntracked(repo: R, untracked: string[]): string[] {
  const tracked = Object.keys(repo.index)
  const shown = new Set<string>()
  for (const path of untracked) {
    const parts = path.split('/')
    let entry = path
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/') + '/'
      if (!tracked.some((t) => t.startsWith(dir))) {
        entry = dir
        break
      }
    }
    shown.add(entry)
  }
  return [...shown].sort()
}

export const isClean = (s: Status) => !s.staged.length && !s.unstaged.length && !s.unmerged.length

// ---- checkout ----

/**
 * Moves index and working tree from the HEAD tree to `target`, keeping unrelated local changes, as checkout/merge do.
 * Throws (and changes nothing) if local changes or untracked files would be overwritten.
 */
export function checkoutTree(m: Draft<Machine>, repo: Draft<Repo>, target: Tree, action: 'checkout' | 'merge') {
  const head = headTree(repo)
  const wt = worktree(m, repo)
  const blocked: string[] = []
  const untrackedBlocked: string[] = []
  const paths = [...new Set([...Object.keys(head), ...Object.keys(target), ...Object.keys(repo.index)])].sort()

  for (const p of paths) {
    if (head[p] === target[p]) continue
    const tracked = p in head || p in repo.index
    if (!tracked) {
      if (p in wt && wt[p] !== target[p]) untrackedBlocked.push(p)
      continue
    }
    const dirty = repo.index[p] !== head[p] || wt[p] !== repo.index[p]
    const alreadyThere = repo.index[p] === target[p] && wt[p] === target[p]
    if (dirty && !alreadyThere) blocked.push(p)
  }

  if (blocked.length) throw overwriteError(m, repo, blocked, action, false)
  if (untrackedBlocked.length) throw overwriteError(m, repo, untrackedBlocked, action, true)

  for (const p of paths) {
    if (head[p] === target[p]) continue
    if (p in target) repo.index[p] = target[p]
    else delete repo.index[p]
    setWorktreeFile(m, repo, p, target[p] ?? null)
  }
}

/** git's refusal when an operation would overwrite local changes (or untracked files). */
export function overwriteError(m: M, repo: R, paths: string[], action: 'checkout' | 'merge', untracked: boolean): Fail {
  const verb = action === 'checkout' ? 'switch branches' : 'merge'
  const lines = untracked
    ? [`error: The following untracked working tree files would be overwritten by ${action}:`]
    : [`error: Your local changes to the following files would be overwritten by ${action}:`]
  lines.push(...paths.map((p) => `\t${displayPath(m, repo, p)}`))
  lines.push(untracked ? `Please move or remove them before you ${verb}.` : `Please commit your changes or stash them before you ${verb}.`)
  lines.push('Aborting')
  return new Fail(
    lines.map((text) => ({ text, tone: 'err' as const })),
    1,
  )
}

/** Resets index and working tree to `target` for every tracked path, discarding local changes (reset --hard). */
export function forceTree(m: Draft<Machine>, repo: Draft<Repo>, target: Tree) {
  const paths = new Set([...Object.keys(headTree(repo)), ...Object.keys(repo.index), ...Object.keys(target)])
  for (const p of paths) setWorktreeFile(m, repo, p, target[p] ?? null)
  repo.index = { ...target }
  repo.unmerged = []
}
