// A read-only, virtual view of `.git/` built from the repository state, so students can peek inside.
import type { Machine, Repo } from '../types'

/** Files inside `.git/`, keyed by path relative to `.git/`. */
export function dotGitFiles(repo: Repo): Record<string, string> {
  const files: Record<string, string> = {
    HEAD: repo.head.type === 'branch' ? `ref: refs/heads/${repo.head.name}\n` : `${repo.head.hash}\n`,
    config: [
      '[core]',
      '\trepositoryformatversion = 0',
      '\tfilemode = true',
      '\tbare = false',
      ...Object.entries(repo.config).map(([k, v]) => `# ${k} = ${v}`),
      ...Object.entries(repo.remotes).flatMap(([name, r]) => [`[remote "${name}"]`, `\turl = ${r.url}`, `\tfetch = +refs/heads/*:refs/remotes/${name}/*`]),
      '',
    ].join('\n'),
    description: "Unnamed repository; edit this file 'description' to name the repository.\n",
    'hooks/pre-commit.sample': '#!/bin/sh\n# An example hook script to verify what is about to be committed.\n# Rename to "pre-commit" to enable it.\n',
    'info/exclude': "# git ls-files --others --exclude-from=.git/info/exclude\n# Lines that start with '#' are comments.\n",
    index: `(binary) the staging area: ${Object.keys(repo.index).length} file(s)\n`,
  }
  for (const [name, hash] of Object.entries(repo.branches)) files[`refs/heads/${name}`] = hash + '\n'
  for (const [name, tag] of Object.entries(repo.tags)) files[`refs/tags/${name}`] = tag.target + '\n'
  for (const [name, hash] of Object.entries(repo.remoteBranches)) files[`refs/remotes/${name}`] = hash + '\n'
  if (!Object.keys(repo.branches).length) files['refs/heads/.keep'] = ''
  if (repo.stash.length) files['refs/stash'] = repo.stash[0].hash + '\n'
  if (repo.op?.kind === 'merge') {
    files.MERGE_HEAD = repo.op.theirs + '\n'
    files.MERGE_MSG = repo.op.message + '\n'
  }
  const log = [...repo.reflog]
    .reverse()
    .map((e) => `${e.hash}\t${e.message}`)
    .join('\n')
  if (log) files['logs/HEAD'] = log + '\n'
  for (const c of Object.values(repo.commits)) {
    files[`objects/${c.hash.slice(0, 2)}/${c.hash.slice(2)}`] = `(zlib-compressed commit object)\ncommit ${c.hash}\n`
  }
  if (!Object.keys(repo.commits).length) files['objects/info/.keep'] = ''
  return files
}

export interface VirtualHit {
  repo: Repo
  /** Path inside `.git/` ('' for `.git` itself). */
  rel: string
}

export function findDotGit(m: Machine, path: string): VirtualHit | null {
  for (const repo of Object.values(m.repos)) {
    const dir = (repo.root === '/' ? '' : repo.root) + '/.git'
    if (path === dir) return { repo, rel: '' }
    if (path.startsWith(dir + '/')) return { repo, rel: path.slice(dir.length + 1) }
  }
  return null
}

/** Directory listing inside `.git/` (names, dirs suffixed with `/`), or null if `rel` is not a directory there. */
export function listDotGit(repo: Repo, rel: string): string[] | null {
  const prefix = rel ? rel + '/' : ''
  const names = new Set<string>()
  for (const path of Object.keys(dotGitFiles(repo))) {
    if (!path.startsWith(prefix)) continue
    const rest = path.slice(prefix.length)
    const slash = rest.indexOf('/')
    const name = slash === -1 ? rest : rest.slice(0, slash) + '/'
    if (name && name !== '.keep') names.add(name)
  }
  if (!names.size && rel && !Object.keys(dotGitFiles(repo)).some((p) => p.startsWith(prefix))) return null
  return [...names].sort()
}
