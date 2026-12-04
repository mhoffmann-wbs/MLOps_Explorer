// GitHub Actions: the public API the rest of the engine and the UI use. Parsing lives in `workflow.ts`, running in
// `runner.ts`, deciding what runs when in `triggers.ts` (used by the push and pull request code paths).
import type { Draft } from 'immer'
import type { Hash, PullRequest, Tree, World, WorkflowRun } from '../types'
import { parseWorkflow } from './workflow'

export { parseWorkflow } from './workflow'
export type { ParsedWorkflow, Workflow } from './workflow'

type W = World | Draft<World>

export const WORKFLOW_DIR = '.github/workflows/'

/** Paths of workflow files GitHub picks up (`.github/workflows/*.yml` / `*.yaml`, not in subfolders). */
export function workflowFiles(tree: Tree): string[] {
  return Object.keys(tree).filter((p) => p.startsWith(WORKFLOW_DIR) && /^[^/]+\.ya?ml$/.test(p.slice(WORKFLOW_DIR.length)))
}

/**
 * YAML files that look like workflows but sit where GitHub never looks (`.github/workflow/ci.yml`,
 * `github/workflows/ci.yml`, `ci.yml` in the root, …). The Actions tab warns about them.
 */
export function misplacedWorkflows(tree: Tree): string[] {
  const real = new Set(workflowFiles(tree))
  return Object.keys(tree).filter((p) => /\.ya?ml$/.test(p) && !real.has(p) && /^["']?on["']?:/m.test(tree[p]) && /^jobs:/m.test(tree[p]))
}

/** Workflows in `tree` that declare `on: workflow_dispatch` (the "Run workflow" button). */
export function dispatchableWorkflows(tree: Tree): { path: string; name: string }[] {
  return workflowFiles(tree).flatMap((path) => {
    const parsed = parseWorkflow(tree[path])
    return parsed.triggers?.workflow_dispatch ? [{ path, name: parsed.workflow?.name ?? path }] : []
  })
}

export type CheckState = 'success' | 'failure' | 'pending'

/** The newest run per workflow file. */
function latestPerWorkflow(runs: WorkflowRun[]): WorkflowRun[] {
  const latest = new Map<string, WorkflowRun>()
  for (const r of runs) if (!latest.has(r.workflow) || latest.get(r.workflow)!.id < r.id) latest.set(r.workflow, r)
  return [...latest.values()].sort((a, b) => a.id - b.id)
}

/** Runs finish instantly in the simulation, so only failure or success remain; a skipped run doesn't block. */
function combine(runs: WorkflowRun[]): CheckState {
  return runs.some((r) => r.conclusion === 'failure' || r.conclusion === 'startup_failure') ? 'failure' : 'success'
}

/** The combined status of the latest runs for a commit in a repo (null: no runs). Drives ✓/✗ next to commits. */
export function commitStatus(world: W, repo: string, commit: Hash): { state: CheckState; runs: WorkflowRun[] } | null {
  const runs = latestPerWorkflow(world.github.runs.filter((r) => r.repo === repo && r.commit === commit) as WorkflowRun[])
  return runs.length ? { state: combine(runs), runs } : null
}

/** Checks shown on a PR: the latest `pull_request` run per workflow for the PR's current head commit. */
export function prChecks(world: W, pr: PullRequest): { state: CheckState | 'none'; runs: WorkflowRun[] } {
  const head = world.github.repos[pr.head.repo]?.branches[pr.head.branch]
  const runs = latestPerWorkflow(
    world.github.runs.filter((r) => r.repo === pr.repo && r.event === 'pull_request' && r.pr === pr.number && r.commit === head) as WorkflowRun[],
  )
  return runs.length ? { state: combine(runs), runs } : { state: 'none', runs: [] }
}

export const runById = (world: W, id: number) => world.github.runs.find((r) => r.id === id) as WorkflowRun | undefined
