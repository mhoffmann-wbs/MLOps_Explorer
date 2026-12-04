// Executes one workflow run, synchronously and deterministically. Each job gets its own throwaway runner machine in a
// one-machine mini-world, so the real world's clock and files stay untouched. `run:` lines go through the same `exec`
// the terminal uses, which means pytest, ruff and pip evaluate the project's actual files.
import { produce } from 'immer'
import type { Hash, JobRun, OutputLine, Registry, RunConclusion, RunEvent, StepRun, Tree, WorkflowProblem, World } from '../types'
import { createMachine, createWorld, exec } from '../world'
import { hashText } from '../util/hash'
import { span } from './duration'
import { ExprError, interpolate, shouldRun, type ExprContext } from './expressions'
import { actionSha, resolveAction, type ActionDef, type ActionOutcome, type RunFacts } from './uses'
import { parseWorkflow, type JobDef, type StepDef } from './workflow'

export interface RunRequest {
  repo: string
  /** Path of the workflow file. */
  path: string
  /** Its YAML source. */
  source: string
  event: RunEvent
  branch: string
  commit: Hash
  actor: string
  /** Set for pull_request runs: the PR number and its base branch. */
  pr?: { number: number; base: string }
  tree: Tree
  /** Secret values by name (empty for pull requests from forks). */
  secrets: Record<string, string>
  /** The registry (Docker Hub) as it is when the run starts: jobs log in to it and push to it. */
  registry: Registry
}

export interface RunOutcome {
  name: string
  conclusion: RunConclusion
  seconds: number
  problems: WorkflowProblem[]
  jobs: JobRun[]
  /** The registry after the run: pushes (and token `lastUsed`) made by its jobs. The caller stores it in the world. */
  registry: Registry
}

const RUNNER = 'runner'
const SHELL = 'shell: /usr/bin/bash -e {0}'
const out = (...texts: string[]): OutputLine[] => texts.map((text) => ({ text }))

/** Everything a job needs to know about its run. */
interface RunContext {
  req: RunRequest
  facts: RunFacts
  github: Record<string, string>
  workflowEnv: Record<string, string>
  mask: (text: string) => string
  /** Registry state handed from job to job: each job starts from what the earlier ones left. */
  registry: Registry
}

function githubContext(req: RunRequest): Record<string, string> {
  const pr = req.pr
  return {
    ref: pr ? `refs/pull/${pr.number}/merge` : `refs/heads/${req.branch}`,
    ref_name: pr ? `${pr.number}/merge` : req.branch,
    event_name: req.event,
    sha: req.commit,
    repository: req.repo,
    actor: req.actor,
    head_ref: pr ? req.branch : '',
    base_ref: pr ? pr.base : '',
    workspace: '',
  }
}

/** `GITHUB_*` variables for the shell: not listed in a step's `env:` block, exactly like on GitHub. */
function shellDefaults(rc: RunContext, workspace: string): Record<string, string> {
  const g = rc.github
  return {
    CI: 'true',
    GITHUB_ACTIONS: 'true',
    GITHUB_ACTOR: g.actor,
    GITHUB_EVENT_NAME: g.event_name,
    GITHUB_REF: g.ref,
    GITHUB_REF_NAME: g.ref_name,
    GITHUB_REPOSITORY: g.repository,
    GITHUB_SHA: g.sha,
    GITHUB_WORKSPACE: workspace,
    RUNNER_OS: 'Linux',
  }
}

const exprContext = (rc: RunContext, env: Record<string, string>, status: ExprContext['status']): ExprContext => ({
  github: rc.github,
  env,
  secrets: rc.req.secrets,
  runner: { os: 'Linux', arch: 'X64' },
  status,
})

/** Expands expressions in every value of a mapping, in order, so later entries may refer to earlier ones. */
function expandEnv(values: Record<string, string>, base: Record<string, string>, rc: RunContext): Record<string, string> {
  const result = { ...base }
  for (const [k, v] of Object.entries(values)) result[k] = interpolate(v, exprContext(rc, result, 'success'))
  return result
}

const stepTitle = (s: StepDef) => s.name ?? (s.uses ? `Run ${s.uses}` : `Run ${(s.run ?? '').trim().split('\n')[0]}`)

/** `Run …` header, the command, the shell and the `env:` block. */
function runHeader(command: string[], env: Record<string, string>): OutputLine[] {
  const envLines = Object.entries(env).length ? ['  env:', ...Object.entries(env).map(([k, v]) => `    ${k}: ${v}`)] : []
  return out(`Run ${command[0] ?? ''}`, ...command.map((l) => `  ${l}`), `  ${SHELL}`, ...envLines)
}

function usesHeader(uses: string, inputs: Record<string, string>, env: Record<string, string>): OutputLine[] {
  const withLines = Object.keys(inputs).length ? ['  with:', ...Object.entries(inputs).map(([k, v]) => `    ${k}: ${v}`)] : []
  const envLines = Object.keys(env).length ? ['  env:', ...Object.entries(env).map(([k, v]) => `    ${k}: ${v}`)] : []
  return out(`Run ${uses}`, ...withLines, ...envLines)
}

/** Seconds a shell line plausibly takes. */
function lineSeconds(line: string, seed: string): number {
  if (/pip3? install\b.*(--upgrade|-U)\s+pip\b/.test(line) || /pip3? install --upgrade pip/.test(line)) return span(`${seed} ${line}`, 1, 3)
  if (/\bpip3? install\b/.test(line)) return span(`${seed} ${line}`, 10, 25)
  if (/\b(pytest|ruff)\b/.test(line)) return span(`${seed} ${line}`, 1, 3)
  return span(`${seed} ${line}`, 0, 1)
}

/** A multi-line `run:` as bash sees it: blank lines and comments dropped, trailing `\` joins lines. */
function shellLines(script: string): string[] {
  const result: string[] = []
  let pending = ''
  for (const raw of script.split('\n')) {
    const line = raw.trim()
    if (!pending && (!line || line.startsWith('#'))) continue
    if (line.endsWith('\\')) pending += line.slice(0, -1) + ' '
    else {
      result.push((pending + line).trim())
      pending = ''
    }
  }
  if (pending) result.push(pending.trim())
  return result
}

interface StepResult {
  world: World
  conclusion: StepRun['conclusion']
  seconds: number
  log: OutputLine[]
  exportEnv?: Record<string, string>
}

class JobExecution {
  private world: World
  private env: Record<string, string>
  private readonly workspace: string
  private readonly steps: StepRun[] = []
  private failed = false

  private readonly job: JobDef
  private readonly rc: RunContext

  constructor(job: JobDef, rc: RunContext) {
    this.job = job
    this.rc = rc
    const repoName = rc.req.repo.split('/')[1]
    const host = `fv-az${1000 + (parseInt(hashText(`${rc.req.commit} ${job.id}`).slice(0, 6), 16) % 9000)}`
    this.workspace = `/home/runner/work/${repoName}/${repoName}`
    this.world = produce(createWorld([createMachine({ id: RUNNER, label: 'GitHub runner', user: 'runner', host, cwd: `work/${repoName}/${repoName}` })]), (w) => {
      w.registry = rc.registry
    })
    this.env = expandEnv(job.env, rc.workflowEnv, rc)
  }

  private mask(lines: OutputLine[]): OutputLine[] {
    return lines.map((l) => ({ ...l, text: this.rc.mask(l.text) }))
  }

  private record(name: string, r: Pick<StepResult, 'conclusion' | 'seconds' | 'log'>) {
    this.steps.push({ name, conclusion: r.conclusion, seconds: r.seconds, log: this.mask(r.log) })
  }

  /** "Set up job": runner info and resolving every `uses:`. Fails like GitHub when an action doesn't exist. */
  private setUp(): boolean {
    const image = /\d{2}\.\d{2}/.exec(this.job.runsOn)?.[0] ?? '24.04'
    const log = out(
      "Current runner version: '2.321.0'",
      'Operating System',
      '  Ubuntu',
      `  ${image}.1`,
      '  LTS',
      'Runner Image',
      `  Image: ubuntu-${image}`,
      '  Version: 20241215.1.0',
      'GITHUB_TOKEN Permissions',
      '  Contents: read',
      '  Metadata: read',
      '  Packages: read',
      'Secret source: Actions',
      'Prepare workflow directory',
      'Prepare all required actions',
      'Getting action download info',
    )
    let ok = true
    for (const s of this.job.steps) {
      if (!s.uses) continue
      const resolved = resolveAction(s.uses)
      if ('error' in resolved) {
        log.push({ text: `Error: ${resolved.error}`, tone: 'err' })
        ok = false
        break
      }
      log.push({ text: `Download action repository '${s.uses}' (SHA:${actionSha(s.uses)})` })
    }
    if (ok) log.push({ text: `Complete job name: ${this.job.name}` })
    this.record('Set up job', { conclusion: ok ? 'success' : 'failure', seconds: span(`setup ${this.rc.req.commit} ${this.job.id}`, 1, 3), log })
    return ok
  }

  private setEnv(env: Record<string, string>) {
    this.world = produce(this.world, (w) => {
      const m = w.machines[RUNNER]
      m.env = { ...shellDefaults(this.rc, this.workspace), ...env }
      m.cwd = this.workspace
    })
  }

  private failure(message: string, header: OutputLine[] = []): StepResult {
    return { world: this.world, conclusion: 'failure', seconds: 0, log: [...header, { text: `Error: ${message}`, tone: 'err' }] }
  }

  private runShell(step: StepDef, env: Record<string, string>): StepResult {
    const script = interpolate(step.run ?? '', exprContext(this.rc, env, 'success'))
    const commands = shellLines(script)
    const header = runHeader(script.trim().split('\n').map((l) => l.trim()), env)
    this.setEnv(env)
    const log = header
    let seconds = 0
    for (const line of commands) {
      const r = exec(this.world, RUNNER, line)
      this.world = r.world
      log.push(...r.output)
      seconds += lineSeconds(line, this.rc.req.commit)
      if (r.exitCode !== 0) {
        log.push({ text: `Error: Process completed with exit code ${r.exitCode}.`, tone: 'err' })
        return { world: this.world, conclusion: 'failure', seconds, log }
      }
    }
    return { world: this.world, conclusion: 'success', seconds, log }
  }

  private runUses(step: StepDef, def: ActionDef, env: Record<string, string>): StepResult {
    const given = Object.fromEntries(Object.entries(step.with).map(([k, v]) => [k, interpolate(v, exprContext(this.rc, env, 'success'))]))
    const inputs = { ...def.defaults?.(this.rc.facts), ...given }
    // Shown order: what the user wrote first, then GitHub's defaults.
    const shown = { ...given, ...Object.fromEntries(Object.entries(inputs).filter(([k]) => !(k in given))) }
    const header = usesHeader(step.uses ?? '', shown, env)
    this.setEnv(env)
    const r = def.run({ world: this.world, machineId: RUNNER, inputs, facts: this.rc.facts, workspace: this.workspace })
    this.world = r.world
    return { world: r.world, conclusion: r.ok ? 'success' : 'failure', seconds: r.seconds, log: [...header, ...r.log], exportEnv: r.exportEnv }
  }

  private runStep(step: StepDef): StepResult {
    const env = expandEnv(step.env, this.env, this.rc)
    try {
      if (!shouldRun(step.if, exprContext(this.rc, env, this.failed ? 'failure' : 'success'))) {
        return { world: this.world, conclusion: 'skipped', seconds: 0, log: [] }
      }
      if (step.run !== undefined) return this.runShell(step, env)
      const resolved = resolveAction(step.uses ?? '')
      if ('error' in resolved) return this.failure(resolved.error)
      return this.runUses(step, resolved.def, env)
    } catch (e) {
      if (e instanceof ExprError) return this.failure(`The expression is not valid: ${e.message}`)
      throw e
    }
  }

  execute(): JobRun {
    const { job, rc } = this
    if (!this.setUp()) {
      for (const s of job.steps) this.record(stepTitle(s), { conclusion: 'skipped', seconds: 0, log: [] })
      this.record('Complete job', { conclusion: 'success', seconds: 0, log: out('Cleaning up orphan processes') })
      return this.finish('failure')
    }
    const withPost: StepDef[] = []
    for (const step of job.steps) {
      const r = this.runStep(step)
      this.world = r.world
      if (r.exportEnv) this.env = { ...this.env, ...r.exportEnv }
      this.record(stepTitle(step), r)
      if (r.conclusion === 'failure') this.failed = true
      if (r.conclusion !== 'skipped' && step.uses) withPost.push(step)
    }
    // Cleanup of actions that have a "Post …" step, in reverse order, even after a failure.
    for (const step of withPost.reverse()) {
      const resolved = resolveAction(step.uses ?? '')
      if ('error' in resolved || !resolved.def.post) continue
      const r: ActionOutcome = resolved.def.post({ world: this.world, machineId: RUNNER, inputs: {}, facts: rc.facts, workspace: this.workspace })
      this.world = r.world
      this.record(`Post ${stepTitle(step)}`, { conclusion: 'success', seconds: r.seconds, log: r.log })
    }
    this.record('Complete job', { conclusion: 'success', seconds: 0, log: out(`Cleaning up orphan processes`) })
    return this.finish(this.failed ? 'failure' : 'success')
  }

  get registry(): Registry {
    return this.world.registry
  }

  private finish(conclusion: JobRun['conclusion']): JobRun {
    const { job } = this
    return {
      id: job.id,
      name: job.name,
      needs: job.needs,
      runsOn: job.runsOn,
      conclusion,
      seconds: this.steps.reduce((sum, s) => sum + s.seconds, 0),
      steps: this.steps,
    }
  }
}

const skippedJob = (job: JobDef): JobRun => ({ id: job.id, name: job.name, needs: job.needs, runsOn: job.runsOn, conclusion: 'skipped', seconds: 0, steps: [] })

/** Runs the jobs in `needs` order. Jobs without a dependency between them run in parallel: the run lasts as long as its longest chain. */
function runJobs(jobs: JobDef[], rc: RunContext): { jobs: JobRun[]; seconds: number; registry: Registry } {
  const done = new Map<string, JobRun>()
  const end = new Map<string, number>()
  while (done.size < jobs.length) {
    for (const job of jobs) {
      if (done.has(job.id) || !job.needs.every((n) => done.has(n))) continue
      const needed = job.needs.map((n) => done.get(n)!)
      const status = needed.every((n) => n.conclusion === 'success') ? 'success' : 'failure'
      const start = Math.max(0, ...job.needs.map((n) => end.get(n) ?? 0))
      const env = expandEnv(job.env, rc.workflowEnv, rc)
      let run: boolean
      try {
        run = shouldRun(job.if, exprContext(rc, env, status))
      } catch (e) {
        if (!(e instanceof ExprError)) throw e
        run = false
      }
      let result: JobRun
      if (run) {
        const execution = new JobExecution(job, rc)
        result = execution.execute()
        rc.registry = execution.registry
      } else result = skippedJob(job)
      done.set(job.id, result)
      end.set(job.id, start + result.seconds)
    }
  }
  return { jobs: jobs.map((j) => done.get(j.id)!), seconds: Math.max(0, ...end.values()), registry: rc.registry }
}

export function executeWorkflow(req: RunRequest): RunOutcome {
  const parsed = parseWorkflow(req.source)
  const name = parsed.workflow?.name ?? req.path
  if (!parsed.valid || !parsed.workflow) return { name, conclusion: 'startup_failure', seconds: 0, problems: parsed.problems, jobs: [], registry: req.registry }

  const secretValues = Object.values(req.secrets).filter(Boolean)
  const mask = (text: string) => secretValues.reduce((t, v) => t.split(v).join('***'), text)
  const facts: RunFacts = { repo: req.repo, commit: req.commit, branch: req.branch, actor: req.actor, tree: req.tree }
  const base: RunContext = { req, facts, github: githubContext(req), workflowEnv: {}, mask, registry: req.registry }
  const rc: RunContext = { ...base, workflowEnv: expandEnv(parsed.workflow.env, {}, base) }

  const { jobs, seconds, registry } = runJobs(parsed.workflow.jobs, rc)
  const conclusion: RunConclusion = jobs.some((j) => j.conclusion === 'failure') ? 'failure' : jobs.every((j) => j.conclusion === 'skipped') ? 'skipped' : 'success'
  return { name, conclusion, seconds, problems: parsed.problems, jobs, registry }
}
