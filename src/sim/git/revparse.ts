// Revision syntax: HEAD, @, branch, tag, origin/main, (short) hashes, HEAD@{n}, and ~n / ^n suffixes.
import type { Draft } from 'immer'
import { failWithHints, Fail } from '../context'
import type { Hash, Repo } from '../types'
import { headHash } from './repo'

type R = Repo | Draft<Repo>

function resolveBase(repo: R, name: string): Hash | null {
  if (name === 'HEAD' || name === '@') return headHash(repo)
  const reflog = /^(?:HEAD|@)?@\{(\d+)\}$/.exec(name)
  if (reflog) return repo.reflog[Number(reflog[1])]?.hash ?? null
  const ref = name.replace(/^refs\/heads\//, '').replace(/^refs\/tags\//, '')
  if (ref in repo.branches) return repo.branches[ref]
  if (ref in repo.tags) return repo.tags[ref].target
  const remote = name.replace(/^refs\/remotes\//, '').replace(/^remotes\//, '')
  if (remote in repo.remoteBranches) return repo.remoteBranches[remote]
  if (/^[0-9a-f]{4,40}$/.test(name)) {
    const found = Object.keys(repo.commits).filter((h) => h.startsWith(name))
    if (found.length === 1) return found[0]
    if (found.length > 1) throw new Fail(`error: short object ID ${name} is ambiguous`, 128)
  }
  return null
}

/** Resolves a revision to a commit hash, or null if it doesn't name one. */
export function tryResolve(repo: R, rev: string): Hash | null {
  const m = /^(.*?)((?:[~^]\d*)*)$/.exec(rev)
  if (!m || !m[1]) return null
  let hash = resolveBase(repo, m[1])
  for (const [, op, num] of m[2].matchAll(/([~^])(\d*)/g)) {
    if (!hash) return null
    const n = num === '' ? 1 : Number(num)
    if (op === '~') {
      for (let i = 0; i < n && hash; i++) hash = repo.commits[hash].parents[0] ?? null
    } else if (n > 0) {
      hash = repo.commits[hash].parents[n - 1] ?? null
    }
  }
  return hash
}

/** Like tryResolve, but fails with git's "unknown revision" message. */
export function resolveRev(repo: R, rev: string): Hash {
  const hash = tryResolve(repo, rev)
  if (hash) return hash
  throw failWithHints(
    `fatal: ambiguous argument '${rev}': unknown revision or path not in the working tree.\nUse '--' to separate paths from revisions, like this:\n'git <command> [<revision>...] -- [<file>...]'`,
    [],
    128,
  )
}

/** Names pointing at each commit, for log decorations: `HEAD -> main, tag: v1.0, origin/main`. */
export function decorations(repo: R): Map<Hash, string[]> {
  const out = new Map<Hash, string[]>()
  const add = (hash: Hash, name: string) => out.set(hash, [...(out.get(hash) ?? []), name])
  const current = repo.head.type === 'branch' ? repo.head.name : null
  const head = headHash(repo)
  if (head) add(head, current ? `HEAD -> ${current}` : 'HEAD')
  for (const [name, tag] of Object.entries(repo.tags).sort()) add(tag.target, `tag: ${name}`)
  for (const [name, hash] of Object.entries(repo.remoteBranches).sort()) add(hash, name)
  for (const [name, hash] of Object.entries(repo.branches).sort()) if (name !== current) add(hash, name)
  return out
}
