// GitHub model helpers: URLs, permissions, SSH identity, pull request state.
import type { Draft } from 'immer'
import { prChecks } from '../ci'
import { isAncestor, mergeBase, reachable, type CommitGraph } from '../git/repo'
import { mergeTrees } from '../git/merge'
import type { GhRepo, Hash, Machine, PullRequest, World } from '../types'

type W = World | Draft<World>

export const HOST = 'github.com'
export const fullName = (r: { owner: string; name: string }) => `${r.owner}/${r.name}`
export const sshUrl = (full: string) => `git@github.com:${full}.git`
export const httpsUrl = (full: string) => `https://github.com/${full}.git`

export interface RemoteUrl {
  protocol: 'ssh' | 'https'
  /** `owner/name` */
  full: string
  /** How git names the remote in output: `github.com:owner/name.git` or the https URL. */
  display: string
}

export type UrlProblem = { problem: 'bad-host'; host: string } | { problem: 'not-a-url' }

export function parseRemoteUrl(url: string): RemoteUrl | UrlProblem {
  const ssh = /^(?:ssh:\/\/)?git@([^:/]+)[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url)
  const https = /^https?:\/\/([^/]+)\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url)
  const m = ssh ?? https
  if (!m) return { problem: 'not-a-url' }
  if (m[1] !== HOST) return { problem: 'bad-host', host: m[1] }
  const full = `${m[2]}/${m[3]}`
  return ssh ? { protocol: 'ssh', full, display: `${HOST}:${full}.git` } : { protocol: 'https', full, display: httpsUrl(full) }
}

export function newGhRepo(owner: string, name: string, opts: Partial<GhRepo> = {}): GhRepo {
  return {
    owner,
    name,
    description: '',
    private: false,
    forkOf: null,
    defaultBranch: 'main',
    commits: {},
    branches: {},
    tags: {},
    collaborators: [],
    protection: {},
    secrets: {},
    pushes: [],
    ...opts,
  }
}

export const canWrite = (repo: GhRepo, login: string) => repo.owner === login || repo.collaborators.includes(login)
export const canRead = (repo: GhRepo, login: string | null) => !repo.private || (login !== null && canWrite(repo, login))

/** The GitHub user whose registered SSH key matches one of the machine's public keys (null if none). */
export function sshIdentity(world: W, m: Machine | Draft<Machine>): string | null {
  const keys = Object.entries(m.files)
    .filter(([p]) => p.startsWith(`${m.home}/.ssh/`) && p.endsWith('.pub'))
    .map(([, k]) => k.trim())
  for (const user of Object.values(world.github.users)) {
    if (user.sshKeys.some((k) => keys.includes(k.key.trim()))) return user.login
  }
  return null
}

/** A commit graph spanning several GitHub repos (forks share history). */
export function graphOf(...repos: (GhRepo | Draft<GhRepo> | undefined)[]): CommitGraph {
  const commits = {}
  for (const r of repos) if (r) Object.assign(commits, r.commits)
  return { commits }
}

export const prKey = (pr: { repo: string; number: number }) => `${pr.repo}#${pr.number}`
export const findPr = (world: W, repo: string, number: number) => world.github.pulls.find((p) => p.repo === repo && p.number === number)

export function prTips(world: W, pr: PullRequest): { base: Hash | undefined; head: Hash | undefined } {
  return {
    base: world.github.repos[pr.repo]?.branches[pr.base],
    head: world.github.repos[pr.head.repo]?.branches[pr.head.branch],
  }
}

/** Commits on the head branch that are not on the base branch, oldest first. */
export function prCommits(world: W, pr: PullRequest): Hash[] {
  const graph = graphOf(world.github.repos[pr.repo], world.github.repos[pr.head.repo])
  if (pr.state === 'merged' && pr.merge) {
    // After merging, show what was merged: the PR commits as of the merge.
    const head = pr.timeline.filter((e) => e.type === 'commits').flatMap((e) => (e.type === 'commits' ? e.hashes : []))
    return head
  }
  const { base, head } = prTips(world, pr)
  if (!head) return []
  const exclude = base ? reachable(graph, [base]) : new Set<Hash>()
  return [...reachable(graph, [head])].filter((h) => !exclude.has(h)).sort((a, b) => graph.commits[a].seq - graph.commits[b].seq)
}

/** Paths that would conflict when merging the PR (empty = mergeable). */
export function prConflicts(world: W, pr: PullRequest): string[] {
  const graph = graphOf(world.github.repos[pr.repo], world.github.repos[pr.head.repo])
  const { base, head } = prTips(world, pr)
  if (!base || !head || isAncestor(graph, head, base)) return []
  const mb = mergeBase(graph, base, head)
  if (!mb) return []
  return mergeTrees(graph.commits[mb].tree, graph.commits[base].tree, graph.commits[head].tree, { ours: pr.base, theirs: pr.head.branch }).conflicts
}

/** Each reviewer's latest decisive review (approved / changes requested). */
export function reviewStates(pr: PullRequest): Map<string, 'approved' | 'changes_requested'> {
  const out = new Map<string, 'approved' | 'changes_requested'>()
  for (const e of pr.timeline) if (e.type === 'review' && e.state !== 'commented') out.set(e.author, e.state)
  return out
}

/** Reasons the PR can't be merged right now (empty = ready). */
export function mergeBlockers(world: W, pr: PullRequest): string[] {
  const out: string[] = []
  if (pr.state !== 'open') return [`This pull request is ${pr.state}.`]
  const { head } = prTips(world, pr)
  if (!head) return ['The head branch was deleted.']
  if (!prCommits(world, pr).length) out.push(`There is nothing to merge: ${pr.head.branch} has no commits that ${pr.base} doesn't have.`)
  if (prConflicts(world, pr).length) out.push('This branch has conflicts that must be resolved.')
  const rules = world.github.repos[pr.repo]?.protection[pr.base]
  const states = reviewStates(pr)
  if ([...states.values()].includes('changes_requested')) out.push('Changes were requested by a reviewer.')
  if (rules?.requiredApprovals) {
    const approvals = [...states.entries()].filter(([who, s]) => s === 'approved' && who !== pr.author).length
    if (approvals < rules.requiredApprovals) out.push(`At least ${rules.requiredApprovals} approving review is required.`)
  }
  if (rules?.requireChecks) {
    const checks = prChecks(world, pr)
    if (checks.state === 'failure') out.push('Required status checks have not passed.')
    else if (checks.state !== 'success') out.push('Waiting for status checks to be reported.')
  }
  return out
}
