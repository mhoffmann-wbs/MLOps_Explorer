import { useEffect, useMemo, useState } from 'react'
import type { Demo } from '../../content/commands'
import { runDemo } from '../../content/demos'
import { headCommit, subject } from '../../sim/git/repo'
import { projectRepo } from '../../sim/missions/runner'
import type { MissionState } from '../../sim/missions/types'
import type { Repo, WorkflowRun } from '../../sim/types'
import { short } from '../../sim/util/hash'
import { edgePath, LANE, layoutGraph, PAD, ROW, x, y } from '../graph/layout'
import { treeRows, type FileRow } from '../workspace/trees'
import '../graph/graph.css'

type Phase = 'before' | 'after'

const MAX_ROWS = 8
/** A demo flips to its "after" state on its own this long after it opens. */
const FIRST_FLIP_MS = 1100
const LOOP_MS = 2400

/** Before/after of one command, computed by the real engine. Mounted only when the card is opened. */
export function MiniDemo({ demos }: { demos: Demo[] }) {
  const [index, setIndex] = useState(0)
  const demo = demos[Math.min(index, demos.length - 1)]
  return (
    <div className="cs-demo">
      {demos.length > 1 && (
        <div className="cs-tabs" role="tablist">
          {demos.map((d, i) => (
            <button key={d.title ?? i} role="tab" aria-selected={i === index} className={`cs-tab${i === index ? ' on' : ''}`} onClick={() => setIndex(i)}>
              {d.title ?? `Example ${i + 1}`}
            </button>
          ))}
        </div>
      )}
      <DemoRun key={index} demo={demo} />
    </div>
  )
}

/** One demo: starts on "before", runs the command by itself after a moment, and can loop. */
function DemoRun({ demo }: { demo: Demo }) {
  const result = useMemo(() => runDemo(demo), [demo])
  const [phase, setPhase] = useState<Phase>('before')
  const [looping, setLooping] = useState(false)

  useEffect(() => {
    const t = window.setTimeout(() => setPhase('after'), FIRST_FLIP_MS)
    return () => window.clearTimeout(t)
  }, [])

  useEffect(() => {
    if (!looping) return
    const t = window.setInterval(() => setPhase((p) => (p === 'before' ? 'after' : 'before')), LOOP_MS)
    return () => window.clearInterval(t)
  }, [looping])

  const state = result[phase]
  const view = demo.view ?? 'git'
  const file = demo.showFile ? result.before.world.machines.you.files[`${result.before.world.machines.you.cwd}/${demo.showFile}`] : undefined

  return (
    <>
      <div className="cs-controls">
        <div className="cs-phase" role="group" aria-label="State">
          <button className={`btn${phase === 'before' ? ' active' : ''}`} onClick={() => setPhase('before')}>
            Before
          </button>
          <span aria-hidden>→</span>
          <button className={`btn${phase === 'after' ? ' active' : ''}`} onClick={() => setPhase('after')}>
            After
          </button>
        </div>
        <button className={`btn${looping ? ' active' : ''}`} aria-pressed={looping} onClick={() => setLooping(!looping)}>
          {looping ? '⏸ Pause' : '▶ Play'}
        </button>
        <code className="cs-run">$ {result.line}</code>
      </div>

      {file !== undefined && (
        <figure className="cs-file-view">
          <figcaption>{demo.showFile}</figcaption>
          <pre>{file}</pre>
        </figure>
      )}
      <div className="cs-stage">
        {view === 'git' && <GitState state={state} phase={phase} />}
        {view === 'actions' && <ActionsState state={state} phase={phase} />}
        <Terminal phase={phase} line={result.line} failed={result.exitCode !== 0} lines={result.output} />
      </div>
      {demo.caption && <p className="cs-caption muted">{demo.caption}</p>}
    </>
  )
}

function Terminal({ phase, line, failed, lines }: { phase: Phase; line: string; failed: boolean; lines: { text: string; tone?: string }[] }) {
  return (
    <div className="cs-term" aria-live="polite">
      <div className="cs-term-line cs-prompt">$ {phase === 'after' ? line : ''}</div>
      {phase === 'before' && <div className="cs-term-line cs-tone-muted">(not run yet)</div>}
      {phase === 'after' &&
        (lines.length ? (
          lines.map((l, i) => (
            <div key={i} className={`cs-term-line cs-tone-${l.tone ?? 'out'}`}>
              {l.text || ' '}
            </div>
          ))
        ) : (
          <div className="cs-term-line cs-tone-muted">(no output{failed ? '' : ': it worked silently'})</div>
        ))}
    </div>
  )
}

// ---- GitHub Actions: the runs a push started ----

const MARK = { success: '✓', failure: '✗', skipped: '–' } as const

/** The workflow runs of the demo's repository, with the jobs and steps of the newest one. */
function ActionsState({ state, phase }: { state: MissionState; phase: Phase }) {
  const runs = state.world.github.runs.filter((r) => r.repo === 'ada/weather-cleaner')
  const run: WorkflowRun | undefined = runs[runs.length - 1]
  if (!run) return <p className="cs-none muted">No workflow run yet. {phase === 'before' ? 'Push to start one.' : 'This push did not start one.'}</p>
  return (
    <div className="cs-workflow-run">
      <p className="cs-run-head">
        <span className={`cs-badge cs-badge-${run.conclusion}`}>{MARK[run.conclusion as keyof typeof MARK] ?? '…'} {run.conclusion}</span>{' '}
        <b>{run.name}</b> <span className="muted">#{run.number} · {run.event} on {run.branch} · {runs.length} {runs.length === 1 ? 'run' : 'runs'} so far</span>
      </p>
      {run.problems.map((p, i) => (
        <p key={i} className="cs-problem">
          {p.severity}: {p.message}
        </p>
      ))}
      <div className="cs-jobs">
        {run.jobs.map((j) => (
          <section key={`${phase}-${j.id}`} className={`cs-job cs-job-${j.conclusion}`}>
            <h4>
              {MARK[j.conclusion]} {j.name} {j.needs.length > 0 && <span className="muted">needs {j.needs.join(', ')}</span>}
            </h4>
            <ul>
              {j.steps.map((st, i) => (
                <li key={i} className={`cs-step cs-step-${st.conclusion}`}>
                  {MARK[st.conclusion]} {st.name}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}

// ---- git state: commit graph and the three trees ----

function GitState({ state, phase }: { state: MissionState; phase: Phase }) {
  const repo = projectRepo(state)
  const machine = state.world.machines.you
  const rows = useMemo(() => (repo ? treeRows(machine, repo) : []), [machine, repo])
  if (!repo) return <p className="cs-none muted">There is no repository here yet.</p>
  return (
    <div className="cs-git">
      <MiniGraph repo={repo} />
      <Trees repo={repo} rows={rows} phase={phase} />
    </div>
  )
}

function MiniGraph({ repo }: { repo: Repo }) {
  const layout = useMemo(() => layoutGraph(repo), [repo])
  const nodes = layout.nodes.slice(0, MAX_ROWS)
  if (!nodes.length) return <p className="cs-none muted">No commits yet.</p>
  const shown = new Set(nodes.map((n) => n.commit.hash))
  const width = PAD * 2 + (layout.lanes - 1) * LANE
  return (
    <div className="cs-graph" role="img" aria-label="Commit graph">
      <div className="graph-canvas" style={{ height: nodes.length * ROW, ['--graph-w' as string]: `${width}px` }}>
        <svg className="graph-svg" width={width} height={nodes.length * ROW} aria-hidden>
          {layout.edges
            .filter((e) => shown.has(e.from) && shown.has(e.to))
            .map((e) => (
              <path key={`${e.from}-${e.to}`} d={edgePath(e)} className={`edge lane-${e.lane % 8}${e.ghost ? ' ghost' : ''}`} />
            ))}
          {nodes.map((n) => (
            <g key={n.commit.hash} className="node-g" style={{ transform: `translate(${x(n.col)}px, ${y(n.row)}px)` }}>
              <circle r={n.commit.parents.length > 1 ? 5 : 6.5} className={`node lane-${n.col % 8}${n.ghost ? ' ghost' : ''}${n.isHead ? ' head' : ''}`} />
            </g>
          ))}
        </svg>
        <ol className="graph-rows">
          {nodes.map((n) => (
            <li key={n.commit.hash} className={`graph-row${n.ghost ? ' ghost' : ''}`} style={{ top: n.row * ROW, height: ROW, cursor: 'default' }}>
              <code className="hash">{short(n.commit.hash)}</code>
              {n.refs.map((r) => (
                <span key={r.kind + r.name} className={`ref ref-${r.kind}${r.current ? ' current' : ''}`}>
                  {r.current ? `HEAD → ${r.name}` : r.kind === 'tag' ? `🏷 ${r.name}` : r.name}
                </span>
              ))}
              <span className="subject">{subject(n.commit)}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

const WORK_MARK: Partial<Record<FileRow['work'], string>> = { untracked: 'U', modified: 'M', deleted: 'D', conflict: '!' }
const STAGE_MARK: Partial<Record<FileRow['stage'], string>> = { added: 'A', modified: 'M', deleted: 'D', conflict: '!' }

/** Where each file's changes sit right now: working directory, staging area, repository. */
function Trees({ repo, rows, phase }: { repo: Repo; rows: FileRow[]; phase: Phase }) {
  const work = rows.filter((r) => WORK_MARK[r.work])
  const staged = rows.filter((r) => STAGE_MARK[r.stage])
  const head = headCommit(repo)
  const stashed = repo.stash.length
  return (
    <div className="cs-trees">
      <Tile title="Working directory" hint="edited, not staged">
        {work.map((r) => (
          <File key={`${phase}-${r.key}`} path={r.path} mark={WORK_MARK[r.work]!} kind={r.work} />
        ))}
      </Tile>
      <Tile title="Staging area" hint="next commit">
        {staged.map((r) => (
          <File key={`${phase}-${r.key}`} path={r.path} mark={STAGE_MARK[r.stage]!} kind={r.stage} />
        ))}
      </Tile>
      <Tile title="Repository" hint="history">
        {head && (
          <li key={`${phase}-${head.hash}`} className="cs-file cs-head">
            <code>{short(head.hash)}</code> <span>{subject(head)}</span>
          </li>
        )}
        {stashed > 0 && (
          <li key={`${phase}-stash-${stashed}`} className="cs-file cs-stash">
            stash: {stashed} {stashed === 1 ? 'entry' : 'entries'}
          </li>
        )}
      </Tile>
    </div>
  )
}

function Tile({ title, hint, children }: { title: string; hint: string; children: React.ReactNode[] | React.ReactNode }) {
  const empty = Array.isArray(children) ? children.every((c) => !c || (Array.isArray(c) && !c.length)) : !children
  return (
    <section className="cs-tile">
      <h4>
        {title} <span className="muted">{hint}</span>
      </h4>
      <ul>{empty ? <li className="cs-file cs-empty muted">nothing</li> : children}</ul>
    </section>
  )
}

function File({ path, mark, kind }: { path: string; mark: string; kind: string }) {
  return (
    <li className={`cs-file cs-file-${kind}`}>
      <b className="cs-mark">{mark}</b> <span>{path}</span>
    </li>
  )
}
