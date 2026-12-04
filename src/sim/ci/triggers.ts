// Decides which workflows run for a push, a pull request update or the "Run workflow" button, runs them, and
// records the runs in the world (plus an event and a notice per run). Workflow files are read from the commit being
// built, as on GitHub.
import { current, type Draft } from 'immer'
import { mergeBase, subject } from '../git/repo'
import { graphOf } from '../github/model'
import type { Hash, Notice, PullRequest, RunEvent, SimEvent, Tree, World, WorkflowRun } from '../types'
import { executeWorkflow } from './runner'
import { workflowFiles } from './index'
import { parseWorkflow, type TriggerFilter, type Triggers } from './workflow'

// ---- glob matching (GitHub filter pattern syntax) ----

/** `*` matches within a path segment, `**` across segments, `?` one character. */
export function globToRegExp(pattern: string): RegExp {
  let source = ''
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === '*' && pattern[i + 1] === '*') {
      i++
      if (pattern[i + 1] === '/') {
        source += '(?:.*/)?'
        i++
      } else source += '.*'
    } else if (ch === '*') source += '[^/]*'
    else if (ch === '?') source += '[^/]'
    else source += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${source}$`)
}

/** Whether `name` passes a list of patterns: the last matching pattern wins, `!` negates. */
export function matchesPatterns(patterns: string[], name: string): boolean {
  let included = false
  for (const p of patterns) {
    if (p.startsWith('!')) {
      if (globToRegExp(p.slice(1)).test(name)) included = false
    } else if (globToRegExp(p).test(name)) included = true
  }
  return included
}

// ---- changed files ----

function diffPaths(a: Tree, b: Tree): string[] {
  return Object.keys({ ...a, ...b }).filter((p) => a[p] !== b[p])
}

type RepoLike = Draft<World>['github']['repos'][string]

/** Files a push touched: old tip to new tip; a new branch compares against its merge base with the default branch. */
function pushedPaths(repo: RepoLike, branch: string, from: Hash | null, to: Hash): string[] {
  const tree = repo.commits[to].tree
  if (from && repo.commits[from]) return diffPaths(repo.commits[from].tree, tree)
  const def = repo.branches[repo.defaultBranch]
  if (branch !== repo.defaultBranch && def) {
    const mb = mergeBase(graphOf(repo), def, to)
    if (mb) return diffPaths(repo.commits[mb].tree, tree)
  }
  return Object.keys(tree)
}

function prPaths(repo: RepoLike, base: Hash, head: Hash): string[] {
  const mb = mergeBase(graphOf(repo), base, head)
  return mb ? diffPaths(repo.commits[mb].tree, repo.commits[head].tree) : Object.keys(repo.commits[head].tree)
}

// ---- which workflows run ----

interface Trigger {
  /** Repository the run belongs to (a fork's pull request runs in the base repo). */
  repo: string
  event: RunEvent
  /** Branch pushed, or the PR's head branch. */
  branch: string
  commit: Hash
  actor: string
  /** Files changed by the push / pull request (for `paths`). */
  changed: string[]
  pr?: PullRequest
  /** Run only this workflow file (the dispatch button). */
  only?: string
  /** Secrets are withheld (a pull request from a fork). */
  noSecrets?: boolean
}

function passes(filter: TriggerFilter, branch: string, changed: string[]): boolean {
  if (filter.branches && !matchesPatterns(filter.branches, branch)) return false
  if (filter.paths && !changed.some((p) => matchesPatterns(filter.paths!, p))) return false
  return true
}

function wantsRun(triggers: Triggers | null, t: Trigger): boolean {
  // An unreadable `on:` still makes GitHub try, and fail, on every push and pull request.
  const on = triggers ?? { push: {}, pull_request: {} }
  if (t.event === 'workflow_dispatch') return !!on.workflow_dispatch
  const filter = on[t.event]
  if (!filter) return false
  return passes(filter, t.event === 'pull_request' ? t.pr!.base : t.branch, t.changed)
}

function notify(w: Draft<World>, run: WorkflowRun, events: SimEvent[]) {
  const where = run.pr ? `PR #${run.pr}` : run.branch
  const text =
    run.conclusion === 'success'
      ? `✓ ${run.name} passed on ${where}: ${run.title}`
      : run.conclusion === 'skipped'
        ? `${run.name} was skipped on ${where}: ${run.title}`
        : run.conclusion === 'startup_failure'
          ? `✗ ${run.name} could not start on ${where} (invalid workflow file): ${run.title}`
          : `✗ ${run.name} failed on ${where}: ${run.title}`
  const notice: Notice = { time: w.clock, actor: 'github-actions', text, link: `${run.repo}/actions/runs/${run.id}` }
  w.notices.push(notice)
  events.push({ type: 'notice', notice })
}

function startRuns(w: Draft<World>, t: Trigger, events: SimEvent[]): WorkflowRun[] {
  const repo = w.github.repos[t.repo]
  const commit = repo?.commits[t.commit]
  if (!commit) return []
  const secrets = t.noSecrets ? {} : Object.fromEntries(Object.entries(repo.secrets).map(([name, s]) => [name, s.value]))
  const started: WorkflowRun[] = []
  for (const path of workflowFiles(commit.tree)) {
    if (t.only && t.only !== path) continue
    const source = commit.tree[path]
    if (!wantsRun(parseWorkflow(source).triggers, t)) continue
    const outcome = executeWorkflow({
      repo: t.repo,
      path,
      source,
      event: t.event,
      branch: t.branch,
      commit: t.commit,
      actor: t.actor,
      pr: t.pr ? { number: t.pr.number, base: t.pr.base } : undefined,
      tree: commit.tree,
      secrets,
      registry: current(w.registry),
    })
    w.registry = outcome.registry
    const run: WorkflowRun = {
      id: w.github.runs.length + 1,
      repo: t.repo,
      number: w.github.runs.filter((r) => r.repo === t.repo).length + 1,
      workflow: path,
      name: outcome.name,
      event: t.event,
      branch: t.branch,
      commit: t.commit,
      title: subject(commit),
      actor: t.actor,
      ...(t.pr ? { pr: t.pr.number } : {}),
      created: w.clock,
      conclusion: outcome.conclusion,
      seconds: outcome.seconds,
      problems: outcome.problems,
      jobs: outcome.jobs,
    }
    w.github.runs.push(run)
    events.push({ type: 'workflow-run', repo: t.repo, run: run.id, conclusion: run.conclusion })
    notify(w, run, events)
    started.push(run)
  }
  return started
}

// ---- entry points ----

/** A branch was pushed (git push, a web edit, or a merged pull request). Deleting a branch triggers nothing. */
export function triggerPush(w: Draft<World>, repo: string, branch: string, from: Hash | null, to: Hash, actor: string, events: SimEvent[]) {
  const gh = w.github.repos[repo]
  if (!gh?.commits[to]) return
  startRuns(w, { repo, event: 'push', branch, commit: to, actor, changed: pushedPaths(gh, branch, from, to) }, events)
}

/** A pull request was opened or reopened, or its head branch got new commits. */
export function triggerPullRequest(w: Draft<World>, pr: Draft<PullRequest>, actor: string, events: SimEvent[]) {
  const base = w.github.repos[pr.repo]
  const head = w.github.repos[pr.head.repo]?.branches[pr.head.branch]
  const baseTip = base?.branches[pr.base]
  if (!head || !baseTip || !base.commits[head]) return
  startRuns(
    w,
    { repo: pr.repo, event: 'pull_request', branch: pr.head.branch, commit: head, actor, changed: prPaths(base, baseTip, head), pr: pr as PullRequest, noSecrets: pr.head.repo !== pr.repo },
    events,
  )
}

/** Finds the workflow a "Run workflow" request means (path, file name or `name:`) and checks it can be dispatched. */
export function resolveDispatch(tree: Tree, workflow: string): { path: string } | { error: string } {
  const files = workflowFiles(tree)
  const path = files.find((p) => p === workflow || p.endsWith(`/${workflow}`) || parseWorkflow(tree[p]).workflow?.name === workflow)
  if (!path) return { error: `Workflow '${workflow}' not found.` }
  if (!parseWorkflow(tree[path]).triggers?.workflow_dispatch) return { error: "Workflow does not have 'workflow_dispatch' trigger" }
  return { path }
}

export function triggerDispatch(w: Draft<World>, repo: string, path: string, branch: string, actor: string, events: SimEvent[]) {
  const tip = w.github.repos[repo]?.branches[branch]
  if (tip) startRuns(w, { repo, event: 'workflow_dispatch', branch, commit: tip, actor, changed: [], only: path }, events)
}
