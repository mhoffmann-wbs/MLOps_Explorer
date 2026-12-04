// GitHub Actions look-alike: run list, run page with job graph and step logs, PR checks, commit marks.
// Renders WorkflowRun data from the engine; the "live" feel is purely presentational (see useLive).
import { useEffect, useState } from 'react'
import { dispatchableWorkflows, commitStatus, misplacedWorkflows, prChecks, runById, workflowFiles } from '../../sim/ci'
import type { CheckState } from '../../sim/ci'
import type { GhRepo, JobRun, PullRequest, RunConclusion, RunEvent, Tree, World, WorkflowRun } from '../../sim/types'
import { short } from '../../sim/util/hash'
import { formatRelative } from '../../sim/util/time'
import { ErrorFlash, type GhProps } from './GitHubView'
import type { GhPage } from './nav'

// ---------- small helpers ----------

type Disp = 'queued' | 'running' | RunConclusion

const GLYPH: Record<Disp, string> = { success: '✓', failure: '✗', skipped: '⊘', startup_failure: '⚠', queued: '○', running: '' }
const LABEL: Record<Disp, string> = {
  success: 'Success',
  failure: 'Failed',
  skipped: 'Skipped',
  startup_failure: 'Startup failure',
  queued: 'Queued',
  running: 'In progress',
}

export function StatusIcon({ state }: { state: Disp }) {
  return (
    <span className={`gh-st ${state}`} role="img" aria-label={LABEL[state]} title={LABEL[state]}>
      {state === 'running' ? <span className="gh-spin" /> : GLYPH[state]}
    </span>
  )
}

function fmtDuration(s: number): string {
  const n = Math.max(0, Math.round(s))
  return n < 60 ? `${n}s` : `${Math.floor(n / 60)}m ${n % 60}s`
}

function triggerText(run: WorkflowRun): string {
  switch (run.event as RunEvent) {
    case 'push':
      return `Pushed by ${run.actor}`
    case 'pull_request':
      return `Pull request #${run.pr ?? '?'} opened by ${run.actor}`
    case 'workflow_dispatch':
      return `Manually run by ${run.actor}`
  }
}

const tipTree = (repo: GhRepo | undefined): Tree => {
  const tip = repo?.branches[repo.defaultBranch]
  return (tip && repo?.commits[tip]?.tree) || {}
}

// ---------- timeline + live animation ----------

interface JobTime {
  start: number
  end: number
  steps: { start: number; end: number }[]
}

/** When each job and step starts and ends, in run seconds: jobs begin once everything in `needs` is done. */
function timeline(run: WorkflowRun): Record<string, JobTime> {
  const out: Record<string, JobTime> = {}
  const visit = (job: JobRun, stack: string[]): JobTime => {
    if (out[job.id]) return out[job.id]
    let start = 0
    for (const n of job.needs) {
      const dep = run.jobs.find((j) => j.id === n)
      if (dep && !stack.includes(dep.id)) start = Math.max(start, visit(dep, [...stack, job.id]).end)
    }
    let t = start
    const steps = job.steps.map((s) => ({ start: t, end: (t += s.seconds) }))
    return (out[job.id] = { start, end: Math.max(t, start + job.seconds), steps })
  }
  for (const j of run.jobs) visit(j, [])
  return out
}

const QUEUE_SECONDS = 0.8
// When each run was first shown (performance.now(), or 0 for "render complete"), so the replay continues
// across the run list and the run page instead of restarting or being cut short.
const shownAt = new Map<string, number>()
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * Presentational only: a run that just appeared is replayed as queued -> in progress -> done over a few
 * seconds. Returns the simulated run seconds so far (-1: queued), or null when the run renders complete.
 */
function useLive(run: WorkflowRun, now: number): number | null {
  const key = `${run.repo}#${run.id}@${run.created}`
  const total = Math.min(6, Math.max(2.5, run.seconds / 10))
  const [startedAt] = useState(() => {
    if (!shownAt.has(key)) {
      const fresh = now - run.created <= 300 && run.jobs.length > 0 && run.seconds > 0 && !reducedMotion()
      shownAt.set(key, fresh ? performance.now() : 0)
    }
    return shownAt.get(key)!
  })
  const [elapsed, setElapsed] = useState(() => (startedAt ? (performance.now() - startedAt) / 1000 : Infinity))
  const end = total + QUEUE_SECONDS
  useEffect(() => {
    if (!startedAt || (performance.now() - startedAt) / 1000 >= end) return
    const id = window.setInterval(() => {
      const e = (performance.now() - startedAt) / 1000
      setElapsed(e)
      if (e >= end) window.clearInterval(id)
    }, 120)
    return () => window.clearInterval(id)
  }, [startedAt, end])
  if (elapsed >= end) return null
  return elapsed < QUEUE_SECONDS ? -1 : ((elapsed - QUEUE_SECONDS) / total) * run.seconds
}

function phase(sim: number | null, start: number, end: number, done: Disp): Disp {
  if (sim === null || sim >= end) return done
  return sim >= start ? 'running' : 'queued'
}

function runDisplay(run: WorkflowRun, sim: number | null): Disp {
  return phase(sim, 0, run.seconds, run.conclusion)
}

// ---------- Actions tab ----------

export function ActionsTab({ world, act, go, page, repo, writer }: GhProps & { page: Extract<GhPage, { kind: 'repo' }>; repo: GhRepo; writer: boolean }) {
  const [filter, setFilter] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [branch, setBranch] = useState('')
  const tree = tipTree(repo)
  const runs = world.github.runs.filter((r) => r.repo === page.repo).sort((a, b) => b.id - a.id)
  const names = new Map<string, string>()
  for (const r of [...runs].reverse()) names.set(r.workflow, r.name)
  for (const p of workflowFiles(tree)) if (!names.has(p)) names.set(p, p)
  const shown = filter ? runs.filter((r) => r.workflow === filter) : runs
  const misplaced = misplacedWorkflows(tree)
  const dispatch = dispatchableWorkflows(tree).filter((w) => !filter || w.path === filter)
  const branches = Object.keys(repo.branches).sort()
  const chosen = branch && repo.branches[branch] ? branch : repo.defaultBranch

  return (
    <div className="gh-actions">
      {misplaced.length > 0 && (
        <div className="gh-warnbox">
          <b>⚠ These files look like workflows, but GitHub will never run them:</b>
          <ul>
            {misplaced.map((p) => (
              <li key={p}>
                <code>{p}</code>
              </li>
            ))}
          </ul>
          GitHub only looks in <code>.github/workflows/</code> (exact spelling, at the top level of the repository).
        </div>
      )}
      <ErrorFlash error={error} />
      {names.size === 0 && runs.length === 0 ? (
        <div className="gh-quick">
          <h3>Get started with GitHub Actions</h3>
          <p>
            A <b>workflow</b> is a YAML file in <code>.github/workflows/</code>, for example <code>.github/workflows/ci.yml</code>. It says <i>when</i> to run
            (<code>on:</code> push, pull request, manual button) and <i>what</i> to run (<code>jobs:</code> made of <code>steps:</code>).
          </p>
          <p>
            Push such a file and the run shows up here. Each run is checked on a fresh virtual machine, so it answers the question &ldquo;does it work
            anywhere, not just on my laptop?&rdquo;
          </p>
        </div>
      ) : (
        <div className="gh-actions-layout">
          <aside className="gh-actions-side" aria-label="Workflows">
            <b>Workflows</b>
            <button className={'gh-link' + (!filter ? ' active' : '')} onClick={() => setFilter(null)}>
              All workflows
            </button>
            {[...names].map(([path, name]) => (
              <button key={path} className={'gh-link' + (filter === path ? ' active' : '')} onClick={() => setFilter(path)} title={path}>
                {name}
              </button>
            ))}
          </aside>
          <div className="gh-actions-main">
            {writer &&
              dispatch.map((w) => (
                <div key={w.path} className="gh-dispatch">
                  <span>
                    <b>{w.name}</b> <span className="muted">has a workflow_dispatch trigger: it can be started by hand.</span>
                  </span>
                  <span className="gh-dispatch-ctl">
                    <label className="muted">
                      Branch{' '}
                      <select value={chosen} onChange={(e) => setBranch(e.target.value)} aria-label="Branch to run the workflow on">
                        {branches.map((b) => (
                          <option key={b}>{b}</option>
                        ))}
                      </select>
                    </label>
                    <button
                      className="btn small primary"
                      onClick={() => {
                        const err = act({ type: 'run-workflow', repo: page.repo, workflow: w.path, branch: chosen })
                        setError(err ?? null)
                      }}
                    >
                      Run workflow
                    </button>
                  </span>
                </div>
              ))}
            <div className="gh-runs-head">
              {shown.length} workflow run{shown.length === 1 ? '' : 's'}
              {filter && <span className="muted"> · {names.get(filter)}</span>}
            </div>
            {!shown.length && <p className="gh-empty muted">No runs yet. Push a commit that matches the workflow's <code>on:</code> trigger.</p>}
            <ul className="gh-list gh-runs">
              {shown.map((r) => (
                <RunRow key={r.id} run={r} world={world} go={go} />
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}

function RunRow({ run, world, go }: { run: WorkflowRun; world: World; go: GhProps['go'] }) {
  const sim = useLive(run, world.clock)
  const state = runDisplay(run, sim)
  const secs = sim === null ? run.seconds : Math.min(run.seconds, Math.max(0, sim))
  return (
    <li>
      <button className="gh-run-row" onClick={() => go({ kind: 'run', repo: run.repo, id: run.id })}>
        <StatusIcon state={state} />
        <span className="gh-run-main">
          <b>{run.title}</b>
          <span className="muted">
            {run.name} #{run.number}: {triggerText(run)}
          </span>
        </span>
        <span className="gh-chip">{run.branch}</span>
        <span className="gh-run-time muted">
          {formatRelative(run.created, world.clock)}
          <br />
          {state === 'queued' ? 'waiting…' : run.conclusion === 'startup_failure' ? '–' : fmtDuration(secs)}
        </span>
      </button>
    </li>
  )
}

// ---------- Run page ----------

export function RunPage({ world, go, page }: GhProps & { page: Extract<GhPage, { kind: 'run' }> }) {
  const run = runById(world, page.id)
  if (!run || run.repo !== page.repo) return <p className="gh-empty">404: this workflow run does not exist.</p>
  return <RunView key={run.id} run={run} world={world} go={go} job={page.job} />
}

function RunView({ run, world, go, job }: { run: WorkflowRun; world: World; go: GhProps['go']; job?: string }) {
  const sim = useLive(run, world.clock)
  const state = runDisplay(run, sim)
  const times = timeline(run)
  const jobRun = job ? run.jobs.find((j) => j.id === job) : undefined
  const errors = run.problems.filter((p) => p.severity === 'error')
  const secs = sim === null ? run.seconds : Math.min(run.seconds, Math.max(0, sim))
  const sha = short(run.commit)

  return (
    <div className="gh-run">
      <div className="gh-crumbs">
        <button className="gh-link" onClick={() => go({ kind: 'repo', repo: run.repo, tab: 'actions' })}>
          ← {run.repo} / Actions
        </button>
      </div>
      <div className="gh-run-head">
        <StatusIcon state={state} />
        <div>
          <h2>
            {run.title} <span className="muted">#{run.number}</span>
          </h2>
          <div className="muted">
            {run.name}: {triggerText(run)} · <span className="gh-chip">{run.branch}</span> · commit <code>{sha}</code>
          </div>
        </div>
      </div>
      <dl className="gh-run-facts">
        <div>
          <dt>Status</dt>
          <dd>{LABEL[state]}</dd>
        </div>
        <div>
          <dt>Total duration</dt>
          <dd>{run.conclusion === 'startup_failure' ? '–' : fmtDuration(secs)}</dd>
        </div>
        <div>
          <dt>Workflow file</dt>
          <dd>
            <button className="gh-link" onClick={() => go({ kind: 'repo', repo: run.repo, tab: 'code', branch: run.branch, path: run.workflow })}>
              {run.workflow}
            </button>
          </dd>
        </div>
      </dl>

      {run.problems.length > 0 && (
        <div className={'gh-problems' + (errors.length ? ' error' : '')} role="region" aria-label="Annotations">
          {run.conclusion === 'startup_failure' && (
            <p>
              <b>This workflow file is invalid, so GitHub could not start it.</b> No job ran: there is nothing to see below until the file is fixed.
            </p>
          )}
          <ul>
            {run.problems.map((p, i) => (
              <li key={i} className={p.severity}>
                <span aria-hidden>{p.severity === 'error' ? '✗' : '⚠'}</span>{' '}
                <span>
                  <b>{p.severity === 'error' ? 'Error' : 'Warning'}</b>{' '}
                  <code className="gh-where">
                    {run.workflow.split('/').pop()}
                    {p.line ? `#L${p.line}${p.col ? `:${p.col}` : ''}` : ''}
                  </code>{' '}
                  {p.message}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {run.jobs.length > 0 &&
        (jobRun ? (
          <JobView run={run} jobRun={jobRun} times={times} sim={sim} go={go} />
        ) : (
          <>
            <h3>Jobs</h3>
            <p className="muted gh-note">Jobs without a dependency run in parallel; an arrow means &ldquo;needs&rdquo;: the next job starts only if the previous one passed. Click a job for its logs.</p>
            <JobGraph run={run} times={times} sim={sim} onOpen={(id) => go({ kind: 'run', repo: run.repo, id: run.id, job: id })} />
          </>
        ))}
    </div>
  )
}

const BW = 210
const BH = 58
const CG = 64
const RG = 16
const PAD = 10

function JobGraph({ run, times, sim, onOpen }: { run: WorkflowRun; times: Record<string, JobTime>; sim: number | null; onOpen: (id: string) => void }) {
  const depth: Record<string, number> = {}
  const depthOf = (j: JobRun, stack: string[]): number => {
    if (j.id in depth) return depth[j.id]
    let d = 0
    for (const n of j.needs) {
      const dep = run.jobs.find((x) => x.id === n)
      if (dep && !stack.includes(dep.id)) d = Math.max(d, depthOf(dep, [...stack, j.id]) + 1)
    }
    return (depth[j.id] = d)
  }
  for (const j of run.jobs) depthOf(j, [])
  const cols = Math.max(...Object.values(depth)) + 1
  const rowIn: Record<string, number> = {}
  const count: number[] = Array(cols).fill(0)
  for (const j of run.jobs) rowIn[j.id] = count[depth[j.id]]++
  const pos = (j: JobRun) => ({ x: PAD + depth[j.id] * (BW + CG), y: PAD + rowIn[j.id] * (BH + RG) })
  const width = PAD * 2 + cols * BW + (cols - 1) * CG
  const height = PAD * 2 + Math.max(...count) * BH + (Math.max(...count) - 1) * RG
  const stateOf = (j: JobRun) => phase(sim, times[j.id].start, times[j.id].end, j.conclusion)

  return (
    <div className="gh-graph-wrap">
      <svg className="gh-jobgraph" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Job graph">
        {run.jobs.flatMap((j) =>
          j.needs.flatMap((n) => {
            const from = run.jobs.find((x) => x.id === n)
            if (!from) return []
            const a = pos(from)
            const b = pos(j)
            const x1 = a.x + BW
            const y1 = a.y + BH / 2
            const x2 = b.x
            const y2 = b.y + BH / 2
            const mid = (x1 + x2) / 2
            return [
              <g key={`${n}>${j.id}`} className={'gh-edge ' + (stateOf(from) === 'success' ? 'lit' : '')}>
                <path d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2 - 6},${y2}`} />
                <path className="head" d={`M${x2 - 8},${y2 - 5} L${x2},${y2} L${x2 - 8},${y2 + 5}`} />
              </g>,
            ]
          }),
        )}
        {run.jobs.map((j) => {
          const { x, y } = pos(j)
          const st = stateOf(j)
          const secs = sim === null ? j.seconds : Math.min(j.seconds, Math.max(0, sim - times[j.id].start))
          const name = j.name.length > 22 ? j.name.slice(0, 21) + '…' : j.name
          return (
            <g
              key={j.id}
              className={`gh-jobbox ${st}`}
              transform={`translate(${x},${y})`}
              role="button"
              tabIndex={0}
              aria-label={`Job ${j.name}: ${LABEL[st]}`}
              onClick={() => onOpen(j.id)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen(j.id))}
            >
              <title>{j.name}</title>
              <rect width={BW} height={BH} rx={8} />
              <circle className="ic" cx={26} cy={BH / 2} r={11} />
              {st === 'running' ? <circle className="spin" cx={26} cy={BH / 2} r={6} /> : <text className="glyph" x={26} y={BH / 2 + 5} textAnchor="middle">{GLYPH[st]}</text>}
              <text className="name" x={46} y={BH / 2 - 3}>
                {name}
              </text>
              <text className="dur" x={46} y={BH / 2 + 14}>
                {st === 'queued' ? 'queued' : st === 'skipped' ? 'skipped' : fmtDuration(secs)}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

function JobView({ run, jobRun, times, sim, go }: { run: WorkflowRun; jobRun: JobRun; times: Record<string, JobTime>; sim: number | null; go: GhProps['go'] }) {
  const t = times[jobRun.id]
  const stateOf = (j: JobRun) => phase(sim, times[j.id].start, times[j.id].end, j.conclusion)
  return (
    <div className="gh-jobview">
      <aside className="gh-actions-side" aria-label="Jobs">
        <button className="gh-link" onClick={() => go({ kind: 'run', repo: run.repo, id: run.id })}>
          ← Summary
        </button>
        <b>Jobs</b>
        {run.jobs.map((j) => (
          <button
            key={j.id}
            className={'gh-link gh-jobtab' + (j.id === jobRun.id ? ' active' : '')}
            onClick={() => go({ kind: 'run', repo: run.repo, id: run.id, job: j.id })}
          >
            <StatusIcon state={stateOf(j)} /> {j.name}
          </button>
        ))}
      </aside>
      <div className="gh-jobmain">
        <h3>
          {jobRun.name} <span className="muted">· runs-on: {jobRun.runsOn}</span>
        </h3>
        <StepList key={jobRun.id} jobRun={jobRun} t={t} sim={sim} />
      </div>
    </div>
  )
}

function StepList({ jobRun, t, sim }: { jobRun: JobRun; t: JobTime; sim: number | null }) {
  const [open, setOpen] = useState<Record<number, boolean>>({})
  return (
    <ul className="gh-steps">
      {jobRun.steps.map((s, i) => {
        const st = phase(sim, t.steps[i].start, t.steps[i].end, s.conclusion)
        const finished = st !== 'running' && st !== 'queued'
        const expanded = finished && (open[i] ?? s.conclusion === 'failure')
        const secs = sim === null ? s.seconds : Math.min(s.seconds, Math.max(0, sim - t.steps[i].start))
        return (
          <li key={i} className={`gh-step ${st}`}>
            <button className="gh-step-head" aria-expanded={expanded} disabled={!finished} onClick={() => setOpen({ ...open, [i]: !expanded })}>
              <span className="gh-chev" aria-hidden>
                {expanded ? '▾' : '▸'}
              </span>
              <StatusIcon state={st} />
              <span className="gh-step-name">{s.name}</span>
              <span className="muted">{st === 'queued' ? '' : s.conclusion === 'skipped' && finished ? 'skipped' : fmtDuration(secs)}</span>
            </button>
            {expanded && (
              <div className="gh-log" role="log">
                {s.log.length === 0 && <div className="gh-log-line tone-muted">{s.conclusion === 'skipped' ? 'This step was skipped.' : '(no output)'}</div>}
                {s.log.map((l, n) => (
                  <div key={n} className={`gh-log-line tone-${l.tone ?? 'out'}`}>
                    <span className="gh-log-no">{n + 1}</span>
                    <span className="gh-log-text">{l.text || ' '}</span>
                  </div>
                ))}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

// ---------- PR checks + commit marks ----------

export function PrChecks({ world, pr, go }: { world: World; pr: PullRequest; go: GhProps['go'] }) {
  const { state, runs } = prChecks(world, pr)
  if (state === 'none') return null
  const text =
    state === 'success' ? 'All checks have passed' : state === 'failure' ? 'Some checks were not successful' : "Some checks haven't completed yet"
  const rows = runs.flatMap((r) =>
    r.jobs.length
      ? r.jobs.map((j) => ({ key: `${r.id}/${j.id}`, label: `${r.name} / ${j.name}`, st: j.conclusion as Disp, secs: j.seconds, id: r.id, job: j.id as string | undefined, run: r }))
      : [{ key: `${r.id}`, label: r.name, st: r.conclusion as Disp, secs: 0, id: r.id, job: undefined, run: r }],
  )
  return (
    <div className={`gh-checks ${state}`}>
      <div className="gh-checks-head">
        <StatusIcon state={state === 'pending' ? 'running' : state} />
        <b>{text}</b>
        <span className="muted">
          {rows.filter((r) => r.st === 'success').length} of {rows.length} successful
        </span>
      </div>
      <ul>
        {rows.map((r) => (
          <li key={r.key}>
            <StatusIcon state={r.st} />
            <span className="gh-check-name">
              <b>{r.label}</b> <span className="muted">(pull_request)</span>
            </span>
            {r.secs > 0 && <span className="muted">{fmtDuration(r.secs)}</span>}
            <button className="gh-link" onClick={() => go({ kind: 'run', repo: r.run.repo, id: r.id, job: r.job })}>
              Details
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

const MARK: Record<CheckState, Disp> = { success: 'success', failure: 'failure', pending: 'running' }

/** The ✓ / ✗ next to a commit; clicking opens the latest run for it. */
export function CommitMark({ world, repo, commit, go }: { world: World; repo: string; commit: string; go: GhProps['go'] }) {
  const status = commitStatus(world, repo, commit)
  if (!status || !status.runs.length) return null
  const run = status.runs.reduce((a, b) => (b.id > a.id ? b : a))
  return (
    <button className="gh-commit-mark" aria-label={`Checks ${status.state}: open run`} title={`Checks: ${LABEL[MARK[status.state]]}`} onClick={() => go({ kind: 'run', repo: run.repo, id: run.id })}>
      <StatusIcon state={MARK[status.state]} />
    </button>
  )
}
