// Parses and validates the supported subset of GitHub's workflow YAML, reporting problems the way GitHub does:
// `(Line: 5, Col: 3): Unexpected value 'job'`. A YAML syntax error means the workflow never starts.
import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node, type Scalar } from 'yaml'
import type { WorkflowProblem } from '../types'

export interface TriggerFilter {
  branches?: string[]
  paths?: string[]
}

export interface Triggers {
  push?: TriggerFilter
  pull_request?: TriggerFilter
  workflow_dispatch?: boolean
}

export interface StepDef {
  name?: string
  uses?: string
  with: Record<string, string>
  run?: string
  env: Record<string, string>
  if?: string
  id?: string
}

export interface JobDef {
  id: string
  name: string
  runsOn: string
  needs: string[]
  timeoutMinutes?: number
  if?: string
  env: Record<string, string>
  steps: StepDef[]
}

export interface Workflow {
  name?: string
  env: Record<string, string>
  jobs: JobDef[]
}

export interface ParsedWorkflow {
  /** Null when the YAML itself is broken. */
  workflow: Workflow | null
  /** The `on:` section as far as it could be read (null: unreadable, treated as "every push and pull request"). */
  triggers: Triggers | null
  problems: WorkflowProblem[]
  /** False when any problem has severity 'error': the run is a `startup_failure`. */
  valid: boolean
}

/** Real keys the simulation does not run. `error`: ignoring them would change the result; `warn`: harmless to skip. */
const UNSUPPORTED: Record<string, Record<string, 'error' | 'warn'>> = {
  top: { permissions: 'warn', concurrency: 'warn', defaults: 'warn', 'run-name': 'warn' },
  on: {
    schedule: 'warn',
    release: 'warn',
    issues: 'warn',
    issue_comment: 'warn',
    workflow_call: 'warn',
    workflow_run: 'warn',
    pull_request_target: 'warn',
    pull_request_review: 'warn',
    create: 'warn',
    delete: 'warn',
    fork: 'warn',
    watch: 'warn',
    repository_dispatch: 'warn',
  },
  filter: { 'branches-ignore': 'error', 'paths-ignore': 'error', tags: 'error', 'tags-ignore': 'error', types: 'error' },
  dispatch: { inputs: 'warn' },
  job: {
    strategy: 'error',
    services: 'error',
    container: 'error',
    outputs: 'error',
    permissions: 'warn',
    concurrency: 'warn',
    defaults: 'error',
    environment: 'warn',
    'continue-on-error': 'error',
  },
  step: { shell: 'error', 'working-directory': 'error', 'continue-on-error': 'error', 'timeout-minutes': 'warn' },
}

/** Environments the runner image catalogue knows. */
const RUNNERS = /^ubuntu-(latest|20\.04|22\.04|24\.04)$/

const CREDENTIAL_KEY = /(pass(word|wd)?|token|secret|api[-_]?key|credential)/i

class Reader {
  readonly problems: WorkflowProblem[] = []

  private readonly lines: LineCounter

  constructor(lines: LineCounter) {
    this.lines = lines
  }

  private add(node: Node | null | undefined, severity: WorkflowProblem['severity'], text: string) {
    const { line, col } = node?.range ? this.lines.linePos(node.range[0]) : { line: 1, col: 1 }
    this.problems.push({ message: `(Line: ${line}, Col: ${col}): ${text}`, line, col, severity })
  }

  error(node: Node | null | undefined, text: string) {
    this.add(node, 'error', text)
  }

  warn(node: Node | null | undefined, text: string) {
    this.add(node, 'warning', text)
  }

  /** The node has the wrong shape (GitHub: "A sequence was not expected", "Unexpected value 'x'"). */
  unexpected(node: Node | null | undefined) {
    if (isMap(node)) this.error(node, 'A mapping was not expected')
    else if (isSeq(node)) this.error(node, 'A sequence was not expected')
    else if (isScalar(node)) this.error(node, `Unexpected value '${text(node)}'`)
    else this.error(node, 'A value is required here')
  }

  notSupported(key: Scalar, severity: 'error' | 'warn', what: string) {
    const msg = `'${text(key)}' is not supported in this simulation${severity === 'warn' ? ' and is ignored' : ''}${what ? ` (${what})` : ''}`
    this.add(key, severity === 'error' ? 'error' : 'warning', msg)
  }
}

const text = (n: Node | null | undefined): string => (isScalar(n) ? (n.value === null || n.value === undefined ? '' : String(n.value)) : '')

type Handlers = Record<string, (value: Node | null, key: Scalar) => void>

/** Visits the keys of a mapping: known keys go to their handler, unsupported ones are reported, the rest are "unexpected". */
function eachKey(r: Reader, node: Node | null, handlers: Handlers, unsupported: Record<string, 'error' | 'warn'> = {}, what = '') {
  if (!isMap(node)) return r.unexpected(node)
  for (const pair of node.items) {
    const key = pair.key as Scalar
    const name = text(key)
    const value = (pair.value as Node | null) ?? null
    if (name in handlers) handlers[name](value, key)
    else if (name in unsupported) r.notSupported(key, unsupported[name], what)
    else r.error(key, `Unexpected value '${name}'`)
  }
}

function readString(r: Reader, node: Node | null): string | undefined {
  if (isScalar(node) && typeof node.value !== 'object') return text(node)
  r.unexpected(node)
  return undefined
}

/** A string or a list of strings (`needs: build`, `branches: [main, "release/**"]`). */
function readStrings(r: Reader, node: Node | null): string[] {
  if (isScalar(node)) return [text(node)]
  if (isSeq(node)) return node.items.flatMap((i) => (isScalar(i) ? [text(i)] : (r.unexpected(i as Node), [])))
  r.unexpected(node)
  return []
}

/** `env:` / `with:` mapping of names to scalars. Credential-looking keys with literal values draw a warning. */
function readValues(r: Reader, node: Node | null, section: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!node) return out
  if (!isMap(node)) {
    r.unexpected(node)
    return out
  }
  for (const pair of node.items) {
    const key = text(pair.key as Node)
    const value = pair.value as Node | null
    if (value && !isScalar(value)) {
      r.unexpected(value)
      continue
    }
    const str = text(value)
    out[key] = str
    if (CREDENTIAL_KEY.test(key) && str && !str.includes('${{')) {
      r.warn(pair.key as Node, `Hard-coded credential in '${section}.${key}'. Never put secrets in a workflow file; use \${{ secrets.NAME }} instead.`)
    }
  }
  return out
}

function readFilter(r: Reader, node: Node | null): TriggerFilter {
  const out: TriggerFilter = {}
  if (!node || (isScalar(node) && node.value === null)) return out
  eachKey(
    r,
    node,
    { branches: (v) => (out.branches = readStrings(r, v)), paths: (v) => (out.paths = readStrings(r, v)) },
    UNSUPPORTED.filter,
  )
  return out
}

function readTriggers(r: Reader, node: Node | null): Triggers {
  const out: Triggers = {}
  const known = (name: string, value: Node | null, key: Node | null) => {
    if (name === 'push' || name === 'pull_request') out[name] = readFilter(r, value)
    else if (name === 'workflow_dispatch') {
      out.workflow_dispatch = true
      if (isMap(value)) eachKey(r, value, {}, UNSUPPORTED.dispatch)
    } else if (name in UNSUPPORTED.on) r.notSupported(key as Scalar, 'warn', 'it never triggers here')
    else r.error(key, `Unexpected value '${name}'`)
  }
  if (isScalar(node)) known(text(node), null, node)
  else if (isSeq(node)) for (const item of node.items) known(text(item as Node), null, item as Node)
  else if (isMap(node)) for (const pair of node.items) known(text(pair.key as Node), (pair.value as Node | null) ?? null, pair.key as Node)
  else r.unexpected(node)
  return out
}

function readStep(r: Reader, node: Node | null): StepDef | null {
  const step: StepDef = { with: {}, env: {} }
  let hasUses = false as boolean
  let hasRun = false as boolean
  eachKey(
    r,
    node,
    {
      name: (v) => (step.name = readString(r, v)),
      uses: (v) => {
        step.uses = readString(r, v)
        hasUses = true
      },
      with: (v) => (step.with = readValues(r, v, 'with')),
      run: (v) => {
        step.run = readString(r, v)
        hasRun = true
      },
      env: (v) => (step.env = readValues(r, v, 'env')),
      if: (v) => (step.if = readString(r, v)),
      id: (v) => (step.id = readString(r, v)),
    },
    UNSUPPORTED.step,
  )
  if (hasUses && hasRun) r.error(node, 'A step cannot have both the `uses` and `run` keys')
  else if (!hasUses && !hasRun && isMap(node)) r.error(node, 'Required property is missing: run (every step needs either `uses` or `run`)')
  return step
}

interface JobNodes {
  def: JobDef
  key: Scalar
  needs: { name: string; node: Node }[]
}

function readJob(r: Reader, id: string, key: Scalar, node: Node | null): JobNodes {
  const def: JobDef = { id, name: id, runsOn: '', needs: [], env: {}, steps: [] }
  const needs: JobNodes['needs'] = []
  let hasSteps = false
  eachKey(
    r,
    node,
    {
      name: (v) => (def.name = readString(r, v) ?? id),
      'runs-on': (v, k) => {
        def.runsOn = readString(r, v) ?? ''
        if (def.runsOn && !RUNNERS.test(def.runsOn)) r.error(k, `Runner '${def.runsOn}' is not supported in this simulation (use ubuntu-latest)`)
      },
      needs: (v) => {
        def.needs = readStrings(r, v)
        const items = isSeq(v) ? (v.items as Node[]) : v ? [v] : []
        items.forEach((n, i) => needs.push({ name: def.needs[i], node: n }))
      },
      'timeout-minutes': (v) => {
        const n = Number(text(v))
        if (!Number.isFinite(n) || n <= 0) r.unexpected(v)
        else def.timeoutMinutes = n
      },
      if: (v) => (def.if = readString(r, v)),
      env: (v) => (def.env = readValues(r, v, 'env')),
      steps: (v) => {
        hasSteps = true
        if (!isSeq(v)) return r.unexpected(v)
        for (const item of v.items) {
          const step = readStep(r, item as Node)
          if (step) def.steps.push(step)
        }
      },
    },
    UNSUPPORTED.job,
  )
  if (isMap(node)) {
    if (!def.runsOn && !node.has('runs-on')) r.error(key, 'Required property is missing: runs-on')
    if (!hasSteps) r.error(key, 'Required property is missing: steps')
  }
  return { def, key, needs }
}

/** `needs` must point at existing jobs and must not loop. */
function checkNeeds(r: Reader, jobs: JobNodes[]) {
  const ids = new Set(jobs.map((j) => j.def.id))
  for (const j of jobs) {
    for (const n of j.needs) if (!ids.has(n.name)) r.error(n.node, `Job '${j.def.id}' depends on unknown job '${n.name}'.`)
  }
  const byId = new Map(jobs.map((j) => [j.def.id, j]))
  const done = new Set<string>()
  const visit = (id: string, path: string[]): string[] | null => {
    if (path.includes(id)) return [...path.slice(path.indexOf(id)), id]
    if (done.has(id)) return null
    for (const dep of byId.get(id)?.def.needs ?? []) {
      if (!byId.has(dep)) continue
      const cycle = visit(dep, [...path, id])
      if (cycle) return cycle
    }
    done.add(id)
    return null
  }
  for (const j of jobs) {
    const cycle = visit(j.def.id, [])
    if (cycle) {
      r.error(j.key, `Job '${cycle[cycle.length - 2]}' depends on job '${cycle[cycle.length - 1]}' which creates a cycle in the dependency graph.`)
      return
    }
  }
}

function readWorkflow(r: Reader, root: Node | null): { workflow: Workflow; triggers: Triggers | null } {
  const workflow: Workflow = { env: {}, jobs: [] }
  let triggers: Triggers | null = null
  const jobs: JobNodes[] = []
  let sawJobs = false
  eachKey(
    r,
    root,
    {
      name: (v) => (workflow.name = readString(r, v)),
      on: (v) => (triggers = readTriggers(r, v)),
      env: (v) => (workflow.env = readValues(r, v, 'env')),
      jobs: (v) => {
        sawJobs = true
        if (!isMap(v)) return r.unexpected(v)
        for (const pair of v.items) jobs.push(readJob(r, text(pair.key as Node), pair.key as Scalar, (pair.value as Node | null) ?? null))
      },
    },
    UNSUPPORTED.top,
  )
  if (isMap(root)) {
    if (!triggers && !root.has('on')) r.error(root, 'No event triggers defined in `on`')
    if (!sawJobs) r.error(root, 'Required property is missing: jobs')
  }
  checkNeeds(r, jobs)
  workflow.jobs = jobs.map((j) => j.def)
  return { workflow, triggers }
}

export function parseWorkflow(source: string): ParsedWorkflow {
  const lines = new LineCounter()
  const doc = parseDocument(source, { lineCounter: lines })
  const r = new Reader(lines)

  if (doc.errors.length) {
    // A mis-indented key makes the YAML library blame the line *before* it; GitHub points at the offending line.
    const multiline = doc.errors.find((e) => e.code === 'MULTILINE_IMPLICIT_KEY')
    const { line, col } = multiline ? lines.linePos(multiline.pos[1] - 1) : lines.linePos(doc.errors[0].pos[0])
    r.problems.push({ message: `You have an error in your yaml syntax on line ${line}`, line, col, severity: 'error' })
    // The `on:` section may still be readable, which decides whether GitHub even tries to start the workflow.
    let triggers: Triggers | null = null
    if (isMap(doc.contents)) {
      const on = doc.contents.items.find((p) => text(p.key as Node) === 'on')
      if (on) triggers = readTriggers(new Reader(lines), (on.value as Node | null) ?? null)
    }
    return { workflow: null, triggers, problems: r.problems, valid: false }
  }

  const { workflow, triggers } = readWorkflow(r, doc.contents as Node | null)
  return { workflow, triggers, problems: r.problems, valid: !r.problems.some((p) => p.severity === 'error') }
}
