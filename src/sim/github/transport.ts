// Talking to GitHub from a laptop: git remote, clone, fetch, pull, push, plus ssh-keygen and ssh -T.
import type { Draft } from 'immer'
import { emit, Fail, fatal, print, type Ctx } from '../context'
import { parse } from '../git/common'
import { mergeCommitish } from '../git/commands/merge'
import { rebaseOnto } from '../git/commands/sequencer'
import { emptyRepo } from '../git/commands/setup'
import { addReflog, currentBranch, headHash, isAncestor, reachable, requireRepo, setWorktreeFile } from '../git/repo'
import { tryResolve } from '../git/revparse'
import { abs, isDir, listDir, mkdirp, writeFile } from '../shell/fs'
import type { GhRepo, Hash, Repo } from '../types'
import { hashText, short } from '../util/hash'
import { basename } from '../util/path'
import { triggerPush } from '../ci/triggers'
import { recordPrPush } from './actions'
import { canRead, canWrite, HOST, parseRemoteUrl, sshIdentity, type RemoteUrl } from './model'

type R = Draft<Repo>

const ACCESS_HINT = ['fatal: Could not read from remote repository.', '', 'Please make sure you have the correct access rights', 'and the repository exists.']
const errLines = (lines: string[]) => lines.map((text) => ({ text, tone: 'err' as const }))

// ---- connecting ----

const GITHUB_FINGERPRINT = 'SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU'

/** First SSH contact with github.com: git/ssh ask to trust the host key, and remember it in known_hosts. */
function trustHost(ctx: Ctx) {
  const m = ctx.machine
  const known = `${m.home}/.ssh/known_hosts`
  if (m.files[known]?.includes(HOST)) return
  print(ctx, `The authenticity of host '${HOST} (140.82.121.4)' can't be established.`, 'hint')
  print(ctx, `ED25519 key fingerprint is ${GITHUB_FINGERPRINT}.`, 'hint')
  print(ctx, 'This key is not known by any other names.', 'hint')
  print(ctx, 'Are you sure you want to continue connecting (yes/no/[fingerprint])? yes', 'hint')
  print(ctx, `Warning: Permanently added '${HOST}' (ED25519) to the list of known hosts.`, 'hint')
  writeFile(m, known, (m.files[known] ?? '') + `${HOST} ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n`)
}

interface Connection {
  url: RemoteUrl
  gh: Draft<GhRepo>
  login: string | null
}

/** Opens a connection like git does, failing with git's / GitHub's messages. */
function connect(ctx: Ctx, rawUrl: string, intent: 'read' | 'write'): Connection {
  const url = parseRemoteUrl(rawUrl)
  if ('problem' in url) {
    if (url.problem === 'bad-host') throw new Fail(errLines([`ssh: Could not resolve hostname ${url.host}: nodename nor servname provided, or not known`, ...ACCESS_HINT]), 128)
    throw new Fail(errLines([`fatal: '${rawUrl}' does not appear to be a git repository`, ...ACCESS_HINT]), 128)
  }
  const gh = ctx.world.github.repos[url.full]
  let login: string | null = null
  if (url.protocol === 'ssh') {
    trustHost(ctx)
    login = sshIdentity(ctx.world, ctx.machine)
    if (!login) throw new Fail(errLines(['git@github.com: Permission denied (publickey).', ...ACCESS_HINT]), 128)
    if (!gh || !canRead(gh as GhRepo, login)) throw new Fail(errLines(['ERROR: Repository not found.', ...ACCESS_HINT]), 128)
    if (intent === 'write' && !canWrite(gh as GhRepo, login)) {
      throw new Fail(errLines([`ERROR: Permission to ${url.full}.git denied to ${login}.`, ...ACCESS_HINT]), 128)
    }
  } else {
    if (!gh || gh.private) throw new Fail(errLines(['remote: Repository not found.', `fatal: repository '${url.display}/' not found`]), 128)
    if (intent === 'write') {
      throw new Fail(
        errLines([
          'remote: Support for password authentication was removed on August 13, 2021.',
          'remote: Please see https://docs.github.com/get-started/getting-started-with-git/about-remote-repositories#cloning-with-https-urls for information on currently recommended modes of authentication.',
          `fatal: Authentication failed for '${url.display}/'`,
          '(In this course we push over SSH: use the git@github.com:… URL.)',
        ]),
        128,
      )
    }
  }
  return { url, gh: gh!, login }
}

function remoteUrl(repo: R, name: string): string {
  const r = repo.remotes[name]
  if (!r) throw new Fail(errLines([`fatal: '${name}' does not appear to be a git repository`, ...ACCESS_HINT]), 128)
  return r.url
}

const objectCounts = (commits: number) => ({ objects: commits * 3 + (commits ? 1 : 0), delta: Math.max(0, commits - 1) })

/** Copies every commit reachable from `tips` from one commit map into another. */
function copyReachable(from: { commits: GhRepo['commits'] }, to: { commits: GhRepo['commits'] }, tips: Hash[]): number {
  let n = 0
  for (const h of reachable(from, tips)) {
    if (!to.commits[h]) {
      to.commits[h] = from.commits[h]
      n++
    }
  }
  return n
}

const pad = (s: string, n: number) => s.padEnd(n)

// ---- git remote ----

export function remote(ctx: Ctx, args: string[]) {
  const repo = requireRepo(ctx)
  const [sub, ...rest] = args
  if (!sub || sub === '-v' || sub === '--verbose') {
    for (const [name, r] of Object.entries(repo.remotes)) {
      if (sub) {
        print(ctx, `${name}\t${r.url} (fetch)`)
        print(ctx, `${name}\t${r.url} (push)`)
      } else print(ctx, name)
    }
    return
  }
  switch (sub) {
    case 'show': {
      const names = rest.filter((x) => !x.startsWith('-'))
      if (!names.length) throw new Fail('usage: git remote show [<options>] <name>', 129)
      for (const name of names) remoteShow(ctx, repo, name)
      return
    }
    case 'add': {
      const [name, url] = rest
      if (!name || !url) throw new Fail('usage: git remote add <name> <url>', 129)
      if (repo.remotes[name]) throw new Fail(`error: remote ${name} already exists.`, 3)
      repo.remotes[name] = { url }
      return
    }
    case 'remove':
    case 'rm': {
      const [name] = rest
      if (!repo.remotes[name]) throw new Fail(`error: No such remote: '${name}'`, 2)
      delete repo.remotes[name]
      for (const b of Object.keys(repo.remoteBranches)) if (b.startsWith(name + '/')) delete repo.remoteBranches[b]
      for (const k of Object.keys(repo.config)) if (repo.config[k] === name && /^branch\..+\.remote$/.test(k)) delete repo.config[k]
      return
    }
    case 'rename': {
      const [from, to] = rest
      if (!repo.remotes[from]) throw new Fail(`error: No such remote: '${from}'`, 2)
      if (repo.remotes[to]) throw new Fail(`error: remote ${to} already exists.`, 3)
      repo.remotes[to] = repo.remotes[from]
      delete repo.remotes[from]
      for (const b of Object.keys(repo.remoteBranches)) {
        if (b.startsWith(from + '/')) {
          repo.remoteBranches[to + b.slice(from.length)] = repo.remoteBranches[b]
          delete repo.remoteBranches[b]
        }
      }
      for (const k of Object.keys(repo.config)) if (repo.config[k] === from && /^branch\..+\.remote$/.test(k)) repo.config[k] = to
      return
    }
    case 'set-url': {
      const [name, url] = rest
      if (!repo.remotes[name]) throw new Fail(`error: No such remote '${name}'`, 2)
      repo.remotes[name] = { url }
      return
    }
    case 'get-url': {
      print(ctx, remoteUrl(repo, rest[0]))
      return
    }
    default:
      throw new Fail(`error: unknown subcommand: \`${sub}'\nusage: git remote [-v] | add <name> <url> | remove <name> | rename <old> <new> | set-url <name> <url> | get-url <name> | show <name>`, 129)
  }
}

/** `git remote show <name>`: asks the (simulated) server for its branches and compares them with ours. */
function remoteShow(ctx: Ctx, repo: R, name: string) {
  const url = remoteUrl(repo, name)
  const { gh } = connect(ctx, url, 'read')
  print(ctx, `* remote ${name}`)
  print(ctx, `  Fetch URL: ${url}`)
  print(ctx, `  Push  URL: ${url}`)
  print(ctx, `  HEAD branch: ${gh.defaultBranch in gh.branches ? gh.defaultBranch : '(unknown)'}`)
  const prefix = name + '/'
  const stale = Object.keys(repo.remoteBranches)
    .filter((k) => k.startsWith(prefix) && !(k.slice(prefix.length) in gh.branches))
    .map((k) => k.slice(prefix.length))
  const all = [...new Set([...Object.keys(gh.branches), ...stale])].sort()
  if (all.length) {
    print(ctx, `  Remote branch${all.length > 1 ? 'es' : ''}:`)
    const w = Math.max(...all.map((b) => b.length))
    for (const b of all) {
      const state = !(b in gh.branches)
        ? "stale (use 'git remote prune' to remove)"
        : prefix + b in repo.remoteBranches
          ? 'tracked'
          : `new (next fetch will store in remotes/${name})`
      print(ctx, `    ${pad(b, w)} ${state}`)
    }
  }
  const pulls = Object.keys(repo.branches)
    .sort()
    .filter((b) => repo.config[`branch.${b}.remote`] === name && repo.config[`branch.${b}.merge`])
  if (pulls.length) {
    print(ctx, `  Local branch${pulls.length > 1 ? 'es' : ''} configured for 'git pull':`)
    const w = Math.max(...pulls.map((b) => b.length))
    for (const b of pulls) print(ctx, `    ${pad(b, w)} merges with remote ${repo.config[`branch.${b}.merge`].replace(/^refs\/heads\//, '')}`)
  }
  const pushes = Object.keys(repo.branches)
    .sort()
    .filter((b) => b in gh.branches)
  if (pushes.length) {
    print(ctx, `  Local ref${pushes.length > 1 ? 's' : ''} configured for 'git push':`)
    const w = Math.max(...pushes.map((b) => b.length))
    for (const b of pushes) {
      const mine = repo.branches[b]
      const theirs = gh.branches[b]
      const state = mine === theirs ? 'up to date' : repo.commits[theirs] && isAncestor(repo, theirs, mine) ? 'fast-forwardable' : 'local out of date'
      print(ctx, `    ${pad(b, w)} pushes to ${pad(b, w)} (${state})`)
    }
  }
}

/** The `[origin/main: ahead 1, behind 2]` part of `git branch -vv` (null if the branch has no upstream). */
export function branchUpstreamLabel(repo: Repo | R, branch: string): string | null {
  const remote = repo.config[`branch.${branch}.remote`]
  const merge = repo.config[`branch.${branch}.merge`]?.replace(/^refs\/heads\//, '')
  if (!remote || !merge) return null
  const up = `${remote}/${merge}`
  const theirs = repo.remoteBranches[up]
  if (!theirs) return `[${up}: gone]`
  const mine = repo.branches[branch]
  const a = reachable(repo, [mine])
  const b = reachable(repo, [theirs])
  const ahead = [...a].filter((h) => !b.has(h)).length
  const behind = [...b].filter((h) => !a.has(h)).length
  const parts = [ahead ? `ahead ${ahead}` : '', behind ? `behind ${behind}` : ''].filter(Boolean)
  return parts.length ? `[${up}: ${parts.join(', ')}]` : `[${up}]`
}

// ---- git clone ----

export function clone(ctx: Ctx, args: string[]) {
  const a = parse('clone', args, { bool: ['quiet'], value: ['branch'], alias: { q: 'quiet', b: 'branch' } })
  const [url, dirArg] = a.positional
  if (!url) throw new Fail('fatal: You must specify a repository to clone.', 129)
  const m = ctx.machine
  const parsed = parseRemoteUrl(url)
  const name = dirArg ?? ('full' in parsed ? parsed.full.split('/')[1] : basename(url).replace(/\.git$/, ''))
  const root = abs(m, name)
  if (m.files[root] !== undefined || (isDir(m, root) && listDir(m, root).length)) {
    throw fatal(`destination path '${name}' already exists and is not an empty directory.`)
  }
  print(ctx, `Cloning into '${name}'...`)
  const { gh } = connect(ctx, url, 'read')

  mkdirp(m, root)
  const repo = emptyRepo(root, gh.defaultBranch) as R
  repo.remotes.origin = { url }
  const tips = Object.values(gh.branches)
  const n = copyReachable(gh, repo, tips)
  for (const [b, h] of Object.entries(gh.branches)) repo.remoteBranches[`origin/${b}`] = h
  for (const [t, tag] of Object.entries(gh.tags)) repo.tags[t] = { ...tag }
  m.repos[root] = repo
  const branch = last(a.values.branch) ?? gh.defaultBranch
  repo.head = { type: 'branch', name: branch }
  repo.config[`branch.${branch}.remote`] = 'origin'
  repo.config[`branch.${branch}.merge`] = `refs/heads/${branch}`

  if (!tips.length) {
    print(ctx, 'warning: You appear to have cloned an empty repository.', 'hint')
    return
  }
  const tip = gh.branches[branch]
  if (!tip) throw fatal(`Remote branch ${branch} not found in upstream origin`)
  const c = objectCounts(n)
  for (const line of [
    `remote: Enumerating objects: ${c.objects}, done.`,
    `remote: Counting objects: 100% (${c.objects}/${c.objects}), done.`,
    `remote: Total ${c.objects} (delta ${c.delta}), reused ${c.objects} (delta ${c.delta}), pack-reused 0`,
    `Receiving objects: 100% (${c.objects}/${c.objects}), done.`,
    `Resolving deltas: 100% (${c.delta}/${c.delta}), done.`,
  ])
    print(ctx, line, 'muted')
  repo.branches[branch] = tip
  repo.index = { ...repo.commits[tip].tree }
  for (const [p, content] of Object.entries(repo.index)) setWorktreeFile(m, repo, p, content)
  addReflog(repo, tip, `clone: from ${url}`)
  emit(ctx, { type: 'fetched', machine: m.id, repo: root })
}

const last = <T>(xs: T[] | undefined) => xs?.[xs.length - 1]

// ---- git fetch ----

/** Fetches every branch of a remote into `<remote>/<branch>` and prints git's report. */
function fetchRemote(ctx: Ctx, repo: R, remoteName: string, prune: boolean): void {
  const url = remoteUrl(repo, remoteName)
  const { gh, url: parsed } = connect(ctx, url, 'read')
  const n = copyReachable(gh, repo, Object.values(gh.branches))
  const lines: string[] = []
  const width = Math.max(10, ...Object.keys(gh.branches).map((b) => b.length))
  for (const [b, h] of Object.entries(gh.branches).sort()) {
    const local = `${remoteName}/${b}`
    const old = repo.remoteBranches[local]
    if (old === h) continue
    if (!old) lines.push(` * [new branch]      ${pad(b, width)} -> ${local}`)
    else if (isAncestor(repo, old, h)) lines.push(`   ${short(old)}..${short(h)}  ${pad(b, width)} -> ${local}`)
    else lines.push(` + ${short(old)}...${short(h)} ${pad(b, width)} -> ${local}  (forced update)`)
    repo.remoteBranches[local] = h
  }
  for (const [t, tag] of Object.entries(gh.tags)) {
    if (!repo.tags[t]) {
      repo.tags[t] = { ...tag }
      lines.push(` * [new tag]         ${pad(t, width)} -> ${t}`)
    }
  }
  if (prune) {
    for (const local of Object.keys(repo.remoteBranches)) {
      if (local.startsWith(remoteName + '/') && !(local.slice(remoteName.length + 1) in gh.branches)) {
        delete repo.remoteBranches[local]
        lines.push(` - [deleted]         ${pad('(none)', width)} -> ${local}`)
      }
    }
  }
  if (!lines.length) return
  if (n) {
    const c = objectCounts(n)
    for (const line of [
      `remote: Enumerating objects: ${c.objects}, done.`,
      `remote: Counting objects: 100% (${c.objects}/${c.objects}), done.`,
      `remote: Total ${c.objects} (delta ${c.delta}), reused 0 (delta 0), pack-reused 0`,
      `Unpacking objects: 100% (${c.objects}/${c.objects}), done.`,
    ])
      print(ctx, line, 'muted')
  }
  print(ctx, `From ${parsed.display.replace(/\.git$/, '')}`)
  for (const l of lines) print(ctx, l)
  emit(ctx, { type: 'fetched', machine: ctx.machine.id, repo: repo.root })
}

export function fetch(ctx: Ctx, args: string[]) {
  const a = parse('fetch', args, { bool: ['all', 'prune', 'quiet', 'verbose'], alias: { p: 'prune', q: 'quiet', v: 'verbose' } })
  const repo = requireRepo(ctx)
  const remotes = a.flags.all ? Object.keys(repo.remotes) : [a.positional[0] ?? upstreamRemote(repo) ?? 'origin']
  if (!remotes.length || (!a.flags.all && !repo.remotes[remotes[0]] && !a.positional[0])) {
    throw new Fail('fatal: No remote repository specified.  Please, specify either a URL or a\nremote name from which new revisions should be fetched.', 128)
  }
  for (const r of remotes) fetchRemote(ctx, repo, r, !!a.flags.prune)
}

// ---- upstream helpers ----

function upstreamRemote(repo: R): string | undefined {
  const b = currentBranch(repo)
  return b ? repo.config[`branch.${b}.remote`] : undefined
}

function upstreamBranch(repo: R): string | undefined {
  const b = currentBranch(repo)
  return b ? repo.config[`branch.${b}.merge`]?.replace(/^refs\/heads\//, '') : undefined
}

/** `Your branch is ahead of 'origin/main' by 2 commits.` and friends (null if no upstream). */
export function trackingInfo(repo: Repo | R): string[] | null {
  const b = currentBranch(repo)
  if (!b) return null
  const remote = repo.config[`branch.${b}.remote`]
  const merge = repo.config[`branch.${b}.merge`]?.replace(/^refs\/heads\//, '')
  if (!remote || !merge) return null
  const up = `${remote}/${merge}`
  const theirs = repo.remoteBranches[up]
  const ours = headHash(repo)
  if (!theirs) return [`Your branch is based on '${up}', but the upstream is gone.`, '  (use "git branch --unset-upstream" to fixup)']
  if (!ours) return null
  const mine = reachable(repo, [ours])
  const other = reachable(repo, [theirs])
  const ahead = [...mine].filter((h) => !other.has(h)).length
  const behind = [...other].filter((h) => !mine.has(h)).length
  const commits = (n: number) => `${n} commit${n === 1 ? '' : 's'}`
  if (!ahead && !behind) return [`Your branch is up to date with '${up}'.`]
  if (ahead && !behind) return [`Your branch is ahead of '${up}' by ${commits(ahead)}.`, '  (use "git push" to publish your local commits)']
  if (behind && !ahead) return [`Your branch is behind '${up}' by ${commits(behind)}, and can be fast-forwarded.`, '  (use "git pull" to update your local branch)']
  return [
    `Your branch and '${up}' have diverged,`,
    `and have ${ahead} and ${behind} different commits each, respectively.`,
    '  (use "git pull" if you want to integrate the remote branch with yours)',
  ]
}

// ---- git pull ----

const DIVERGENT_HINT = [
  'You have divergent branches and need to specify how to reconcile them.',
  'You can do so by running one of the following commands sometime before',
  'your next pull:',
  '',
  '  git config pull.rebase false  # merge',
  '  git config pull.rebase true   # rebase',
  '  git config pull.ff only       # fast-forward only',
  '',
  'You can replace "git config" with "git config --global" to set a default',
  'preference for all repositories. You can also pass --rebase, --no-rebase,',
  'or --ff-only on the command line to override the configured default per',
  'invocation.',
]

export function pull(ctx: Ctx, args: string[]) {
  const a = parse('pull', args, { bool: ['rebase', 'no-rebase', 'ff-only', 'ff', 'no-ff', 'quiet'], alias: { r: 'rebase', q: 'quiet' } })
  const m = ctx.machine
  const repo = requireRepo(ctx)
  const branch = currentBranch(repo)
  if (!branch) {
    throw new Fail('You are not currently on a branch.\nPlease specify which branch you want to merge with.\nSee git-pull(1) for details.\n\n    git pull <remote> <branch>\n', 1)
  }
  const remoteName = a.positional[0] ?? upstreamRemote(repo)
  let remoteBranch = a.positional[1] ?? (a.positional[0] && a.positional[0] !== upstreamRemote(repo) ? undefined : upstreamBranch(repo))
  if (!remoteName || !remoteBranch) {
    if (a.positional[0] && repo.remotes[a.positional[0]]) {
      throw new Fail(
        `You asked to pull from the remote '${a.positional[0]}', but did not specify\na branch. Because this is not the default configured remote\nfor your current branch, you must specify a branch on the command line.`,
        1,
      )
    }
    throw new Fail(
      `There is no tracking information for the current branch.\nPlease specify which branch you want to merge with.\nSee git-pull(1) for details.\n\n    git pull <remote> <branch>\n\nIf you wish to set tracking information for this branch you can do so with:\n\n    git branch --set-upstream-to=origin/<branch> ${branch}\n`,
      1,
    )
  }
  fetchRemote(ctx, repo, remoteName, false)
  remoteBranch = remoteBranch!
  const theirs = repo.remoteBranches[`${remoteName}/${remoteBranch}`]
  if (!theirs) throw new Fail(`fatal: couldn't find remote ref ${remoteBranch}`, 1)
  const ours = headHash(repo)
  const display = parseRemoteUrl(remoteUrl(repo, remoteName))
  const where = 'display' in display ? display.display.replace(/\.git$/, '') : remoteName

  const diverged = !!ours && !isAncestor(repo, theirs, ours) && !isAncestor(repo, ours, theirs)
  let mode: 'merge' | 'rebase' | 'ff-only' | null = a.flags.rebase ? 'rebase' : a.flags['no-rebase'] ? 'merge' : a.flags['ff-only'] ? 'ff-only' : null
  if (!mode) {
    const cfg = (k: string) => repo.config[k] ?? m.globalConfig[k]
    const rebaseCfg = cfg('pull.rebase')
    if (rebaseCfg === 'true' || rebaseCfg === 'merges' || rebaseCfg === 'interactive') mode = 'rebase'
    else if (rebaseCfg === 'false') mode = 'merge'
    else if (cfg('pull.ff') === 'only') mode = 'ff-only'
  }
  if (diverged && !mode) {
    for (const h of DIVERGENT_HINT) print(ctx, `hint:${h ? ' ' + h : ''}`, 'hint')
    print(ctx, 'fatal: Need to specify how to reconcile divergent branches.', 'err')
    ctx.exitCode = 128
    return
  }
  if (mode === 'rebase' && diverged) {
    rebaseOnto(ctx, repo, theirs, `${remoteName}/${remoteBranch}`)
    return
  }
  mergeCommitish(ctx, repo, theirs, {
    label: theirs,
    mode: mode === 'ff-only' ? 'ff-only' : a.flags['no-ff'] ? 'no-ff' : 'ff',
    message: `Merge branch '${remoteBranch}' of ${where}${branch !== 'main' && branch !== 'master' ? ` into ${branch}` : ''}`,
    reflogName: remoteBranch,
    reflogPrefix: 'pull',
  })
}

// ---- git push ----

interface RefUpdate {
  src: string | null
  dst: string
  force: boolean
  tag: boolean
}

export function push(ctx: Ctx, args: string[]) {
  const a = parse('push', args, {
    bool: ['set-upstream', 'force', 'force-with-lease', 'delete', 'tags', 'dry-run', 'quiet', 'verbose'],
    alias: { u: 'set-upstream', f: 'force', d: 'delete', n: 'dry-run', q: 'quiet', v: 'verbose' },
  })
  const m = ctx.machine
  const repo = requireRepo(ctx)
  const branch = currentBranch(repo)
  let [remoteName, ...specs] = a.positional

  if (!specs.length && !a.flags.tags) {
    if (!branch) {
      throw new Fail(
        'fatal: You are not currently on a branch.\nTo push the history leading to the current (detached HEAD)\nstate now, use\n\n    git push origin HEAD:<name-of-remote-branch>\n',
        128,
      )
    }
    const up = upstreamBranch(repo)
    const upRemote = upstreamRemote(repo)
    const auto = (repo.config['push.autosetupremote'] ?? m.globalConfig['push.autosetupremote']) === 'true'
    if ((!up || (remoteName && remoteName !== upRemote)) && !a.flags['set-upstream'] && !auto) {
      const r = remoteName ?? (Object.keys(repo.remotes)[0] ?? 'origin')
      if (!Object.keys(repo.remotes).length && !remoteName) {
        throw new Fail(
          'fatal: No configured push destination.\nEither specify the URL from the command-line or configure a remote repository using\n\n    git remote add <name> <url>\n\nand then push using the remote name\n\n    git push <name>\n',
          128,
        )
      }
      throw new Fail(
        `fatal: The current branch ${branch} has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream ${r} ${branch}\n\nTo have this happen automatically for branches without a tracking\nupstream, see 'push.autoSetupRemote' in 'git help config'.\n`,
        128,
      )
    }
    remoteName ??= upRemote ?? 'origin'
    specs = [up && remoteName === upRemote ? `${branch}:${up}` : branch]
  }
  remoteName ??= 'origin'
  if (!repo.remotes[remoteName]) {
    throw new Fail(errLines([`fatal: '${remoteName}' does not appear to be a git repository`, ...ACCESS_HINT]), 128)
  }

  const updates: RefUpdate[] = []
  for (const raw of specs) {
    const force = a.flags.force || a.flags['force-with-lease'] || raw.startsWith('+')
    const spec = raw.replace(/^\+/, '')
    if (a.flags.delete) {
      updates.push({ src: null, dst: spec, force, tag: false })
      continue
    }
    const [srcName, dstName] = spec.includes(':') ? spec.split(':') : [spec, spec === 'HEAD' ? branch ?? 'HEAD' : spec]
    if (srcName === '') {
      updates.push({ src: null, dst: dstName, force, tag: false })
      continue
    }
    const isTag = srcName in repo.tags && !(srcName in repo.branches)
    const hash = isTag ? repo.tags[srcName].target : tryResolve(repo, srcName)
    if (!hash) throw new Fail(`error: src refspec ${srcName} does not match any\nerror: failed to push some refs to '${remoteUrl(repo, remoteName)}'`, 1)
    updates.push({ src: hash, dst: dstName.replace(/^refs\/heads\//, ''), force, tag: isTag })
  }
  if (a.flags.tags) for (const [t, tag] of Object.entries(repo.tags)) updates.push({ src: tag.target, dst: t, force: false, tag: true })

  const url = remoteUrl(repo, remoteName)
  const { gh, url: parsed, login } = connect(ctx, url, 'write')
  const actor = login ?? 'unknown'
  const lines: { text: string; tone?: 'err' | 'hint' }[] = []
  const remoteMsgs: string[] = []
  const upstreamMsgs: string[] = []
  let sent = 0
  let rejected = false
  let protectedHit: string | null = null

  for (const u of updates) {
    if (u.tag) {
      if (gh.tags[u.dst]?.target === u.src) continue
      sent += copyReachable(repo, gh, [u.src!])
      gh.tags[u.dst] = { ...repo.tags[u.dst] }
      lines.push({ text: ` * [new tag]         ${u.dst} -> ${u.dst}` })
      continue
    }
    const old = gh.branches[u.dst]
    if (u.src === null) {
      if (!old) {
        lines.push({ text: `error: unable to delete '${u.dst}': remote ref does not exist`, tone: 'err' })
        rejected = true
      } else if (u.dst === gh.defaultBranch) {
        lines.push({ text: ` ! [remote rejected] ${u.dst} (refusing to delete the current branch: refs/heads/${u.dst})`, tone: 'err' })
        rejected = true
      } else {
        delete gh.branches[u.dst]
        delete repo.remoteBranches[`${remoteName}/${u.dst}`]
        lines.push({ text: ` - [deleted]         ${u.dst}` })
        emit(ctx, { type: 'pushed', repo: parsed.full, branch: u.dst, from: old, to: null, actor })
      }
      continue
    }
    const src = u.src
    const localName = branchNameFor(repo, src) ?? u.dst
    const ref = `${localName} -> ${u.dst}`
    if (old === src) continue
    const rules = gh.protection[u.dst]
    if (rules?.requirePullRequest) {
      protectedHit = u.dst
      lines.push({ text: ` ! [remote rejected] ${ref} (protected branch hook declined)`, tone: 'err' })
      rejected = true
      continue
    }
    let forced = false
    if (old) {
      const known = !!repo.commits[old]
      const lease = repo.remoteBranches[`${remoteName}/${u.dst}`]
      if (a.flags['force-with-lease'] && lease !== old) {
        lines.push({ text: ` ! [rejected]        ${ref} (stale info)`, tone: 'err' })
        rejected = true
        continue
      }
      if (!known && !u.force) {
        lines.push({ text: ` ! [rejected]        ${ref} (fetch first)`, tone: 'err' })
        rejected = true
        continue
      }
      if (known && !isAncestor(repo, old, src)) {
        if (!u.force) {
          lines.push({ text: ` ! [rejected]        ${ref} (non-fast-forward)`, tone: 'err' })
          rejected = true
          continue
        }
        forced = true
      }
    }
    sent += copyReachable(repo, gh, [src])
    gh.branches[u.dst] = src
    gh.pushes.push({ branch: u.dst, actor, time: ctx.world.clock })
    repo.remoteBranches[`${remoteName}/${u.dst}`] = src
    triggerPush(ctx.world, parsed.full, u.dst, old ?? null, src, actor, ctx.events)
    recordPrPush(ctx.world, parsed.full, u.dst, actor, old ?? null, src, ctx.events)
    emit(ctx, { type: 'pushed', repo: parsed.full, branch: u.dst, from: old ?? null, to: src, actor })
    if (!old) {
      lines.push({ text: ` * [new branch]      ${ref}` })
      if (u.dst !== gh.defaultBranch) {
        remoteMsgs.push(
          'remote: ',
          `remote: Create a pull request for '${u.dst}' on GitHub by visiting:`,
          `remote:      https://github.com/${parsed.full}/pull/new/${u.dst}`,
          'remote: ',
        )
      }
    } else if (forced) lines.push({ text: ` + ${short(old)}...${short(src)} ${ref} (forced update)` })
    else lines.push({ text: `   ${short(old)}..${short(src)}  ${ref}` })
    if (a.flags['set-upstream'] && localName in repo.branches) {
      repo.config[`branch.${localName}.remote`] = remoteName
      repo.config[`branch.${localName}.merge`] = `refs/heads/${u.dst}`
      upstreamMsgs.push(`branch '${localName}' set up to track '${remoteName}/${u.dst}'.`)
    }
  }

  if (!lines.length) {
    print(ctx, 'Everything up-to-date')
    return
  }
  if (sent) {
    const c = objectCounts(sent)
    for (const line of [
      `Enumerating objects: ${c.objects}, done.`,
      `Counting objects: 100% (${c.objects}/${c.objects}), done.`,
      `Writing objects: 100% (${c.objects}/${c.objects}), ${(c.objects * 0.31).toFixed(2)} KiB | ${(c.objects * 0.31).toFixed(2)} MiB/s, done.`,
      `Total ${c.objects} (delta ${c.delta}), reused 0 (delta 0), pack-reused 0`,
    ])
      print(ctx, line, 'muted')
  }
  if (protectedHit) {
    print(ctx, `remote: error: GH006: Protected branch update failed for refs/heads/${protectedHit}.`, 'err')
    print(ctx, 'remote: - Changes must be made through a pull request.', 'err')
  }
  for (const r of remoteMsgs) print(ctx, r)
  print(ctx, `To ${parsed.display}`)
  for (const l of lines) print(ctx, l.text, l.tone)
  for (const r of upstreamMsgs) print(ctx, r)
  if (rejected) {
    print(ctx, `error: failed to push some refs to '${parsed.display}'`, 'err')
    const fetchFirst = lines.some((l) => l.text.includes('(fetch first)'))
    const nonFf = lines.some((l) => l.text.includes('(non-fast-forward)'))
    const hints = fetchFirst
      ? [
          'Updates were rejected because the remote contains work that you do not',
          'have locally. This is usually caused by another repository pushing to',
          "the same ref. If you want to integrate the remote changes, use",
          "'git pull' before pushing again.",
          "See the 'Note about fast-forwards' in 'git push --help' for details.",
        ]
      : nonFf
        ? [
            'Updates were rejected because the tip of your current branch is behind',
            'its remote counterpart. If you want to integrate the remote changes,',
            "use 'git pull' before pushing again.",
            "See the 'Note about fast-forwards' in 'git push --help' for details.",
          ]
        : []
    for (const h of hints) print(ctx, `hint: ${h}`, 'hint')
    ctx.exitCode = 1
  }
}

/** The local branch name pointing at `hash` (prefers the current branch). */
function branchNameFor(repo: R, hash: Hash): string | null {
  const cur = currentBranch(repo)
  if (cur && repo.branches[cur] === hash) return cur
  return Object.entries(repo.branches).find(([, h]) => h === hash)?.[0] ?? null
}

// ---- upstream configuration (git branch -u / --set-upstream-to) ----

export function setUpstream(ctx: Ctx, repo: R, upstream: string, branchName?: string) {
  const b = branchName ?? currentBranch(repo)
  if (!b) throw fatal('could not set upstream of HEAD to ' + upstream + ' when it does not point to any branch.')
  if (!(upstream in repo.remoteBranches)) {
    throw new Fail(`fatal: the requested upstream branch '${upstream}' does not exist\nhint: If you are planning on basing your work on an upstream\nhint: branch that already exists at the remote, you may need to\nhint: run "git fetch" to retrieve it.`, 128)
  }
  const slash = upstream.indexOf('/')
  repo.config[`branch.${b}.remote`] = upstream.slice(0, slash)
  repo.config[`branch.${b}.merge`] = `refs/heads/${upstream.slice(slash + 1)}`
  print(ctx, `branch '${b}' set up to track '${upstream}'.`)
}

// ---- ssh-keygen / ssh ----

export function sshKeygen(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  let type = 'ed25519'
  let comment = `${m.user}@${m.host}`
  let file: string | null = null
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-t') type = args[++i] ?? type
    else if (args[i] === '-C') comment = args[++i] ?? comment
    else if (args[i] === '-f') file = args[++i] ?? null
    else if (args[i] === '-b' || args[i] === '-N') i++
  }
  if (type !== 'ed25519' && type !== 'rsa') throw new Fail(`unknown key type ${type}`, 1)
  const path = file ? abs(m, file) : `${m.home}/.ssh/id_${type}`
  print(ctx, `Generating public/private ${type} key pair.`)
  print(ctx, `Enter file in which to save the key (${path}): `)
  if (m.files[path] !== undefined) {
    print(ctx, `${path} already exists.`)
    print(ctx, 'Overwrite (y/n)? n')
    ctx.exitCode = 1
    return
  }
  print(ctx, `Enter passphrase for "${path}" (empty for no passphrase): `)
  print(ctx, 'Enter same passphrase again: ')
  const seed = hashText(`${m.id}|${comment}|${ctx.world.seq++}|${type}`)
  const body = btoaSafe(seed + seed.slice(0, 8)).slice(0, 68)
  const pub = `ssh-${type} AAAAC3NzaC1lZDI1NTE5AAAAI${body} ${comment}\n`
  mkdirp(m, `${m.home}/.ssh`)
  writeFile(m, path, `-----BEGIN OPENSSH PRIVATE KEY-----\n(simulated private key: never share this file)\n${seed}\n-----END OPENSSH PRIVATE KEY-----\n`)
  writeFile(m, `${path}.pub`, pub)
  print(ctx, `Your identification has been saved in ${path}`)
  print(ctx, `Your public key has been saved in ${path}.pub`)
  print(ctx, 'The key fingerprint is:')
  print(ctx, `SHA256:${btoaSafe(hashText(pub)).slice(0, 43)} ${comment}`)
  print(ctx, '(The simulation accepts the defaults: no passphrase.)', 'muted')
}

function btoaSafe(hex: string): string {
  const bytes = hex.match(/../g)!.map((h) => String.fromCharCode(parseInt(h, 16))).join('')
  return btoa(bytes).replace(/=+$/, '')
}

export function ssh(ctx: Ctx, args: string[]) {
  const target = args.filter((x) => !x.startsWith('-')).pop()
  if (!target) throw new Fail('usage: ssh [-T] destination', 255)
  const host = target.includes('@') ? target.split('@')[1] : target
  if (host !== HOST) throw new Fail(`ssh: Could not resolve hostname ${host}: nodename nor servname provided, or not known`, 255)
  if (!target.startsWith('git@')) {
    throw new Fail(`${target.split('@')[0]}@${HOST}: Permission denied (publickey).\n(On GitHub, always connect as git@github.com.)`, 255)
  }
  trustHost(ctx)
  const login = sshIdentity(ctx.world, ctx.machine)
  if (!login) {
    // Not thrown: the host stays in known_hosts even though authentication failed, as with real ssh.
    print(ctx, 'git@github.com: Permission denied (publickey).', 'err')
    ctx.exitCode = 255
    return
  }
  print(ctx, `Hi ${login}! You've successfully authenticated, but GitHub does not provide shell access.`)
  // Real ssh exits with 1 here, because GitHub closes the session without a shell.
  ctx.exitCode = 1
}

