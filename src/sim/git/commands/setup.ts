// git init, git config
import { emit, Fail, fatal, print, type Ctx } from '../../context'
import { abs, isFile, mkdirp } from '../../shell/fs'
import type { Repo } from '../../types'
import { last } from '../../util/args'
import { parse } from '../common'
import { findRepo } from '../repo'

export function emptyRepo(root: string, branch: string): Repo {
  return {
    root,
    commits: {},
    branches: {},
    remoteBranches: {},
    remotes: {},
    tags: {},
    head: { type: 'branch', name: branch },
    index: {},
    unmerged: [],
    op: null,
    reflog: [],
    stash: [],
    config: {},
  }
}

export function init(ctx: Ctx, args: string[]) {
  const a = parse('init', args, { value: ['initial-branch'], alias: { b: 'initial-branch' }, bool: ['quiet'] })
  const m = ctx.machine
  const root = abs(m, a.positional[0] ?? '.')
  if (isFile(m, root)) throw fatal(`cannot mkdir ${a.positional[0]}: File exists`)
  mkdirp(m, root)
  if (m.repos[root]) {
    print(ctx, `Reinitialized existing Git repository in ${root}/.git/`)
    return
  }
  const branch = last(a.values['initial-branch']) ?? m.globalConfig['init.defaultbranch'] ?? 'main'
  m.repos[root] = emptyRepo(root, branch)
  emit(ctx, { type: 'init', repo: root })
  print(ctx, `Initialized empty Git repository in ${root}/.git/`)
}

export function config(ctx: Ctx, args: string[]) {
  const a = parse('config', args, {
    bool: ['global', 'local', 'list', 'unset', 'get'],
    alias: { l: 'list' },
  })
  const m = ctx.machine
  const repo = findRepo(m)
  const local = () => {
    if (!repo) throw fatal('not in a git directory')
    return repo.config
  }

  if (a.flags.list) {
    const entries = a.flags.global ? [m.globalConfig] : a.flags.local ? [local()] : [m.globalConfig, repo?.config ?? {}]
    for (const store of entries) for (const [k, v] of Object.entries(store)) print(ctx, `${k}=${v}`)
    return
  }

  const [rawKey, ...valueParts] = a.positional
  if (!rawKey) throw new Fail('error: no action specified\nusage: git config [--global] <name> [<value>]', 129)
  const dot = rawKey.lastIndexOf('.')
  if (dot <= 0 || dot === rawKey.length - 1) throw new Fail(`error: key does not contain a section: ${rawKey}`, 1)
  // Section and key names are case-insensitive in git.
  const key = rawKey.toLowerCase()
  const store = a.flags.global ? m.globalConfig : local()

  if (a.flags.unset) {
    if (!(key in store)) throw new Fail('', 5)
    delete store[key]
    return
  }
  if (!valueParts.length || a.flags.get) {
    const value = a.flags.global || a.flags.local ? store[key] : (repo?.config[key] ?? m.globalConfig[key])
    if (value === undefined) throw new Fail('', 1)
    print(ctx, value)
    return
  }
  store[key] = valueParts.join(' ')
}
