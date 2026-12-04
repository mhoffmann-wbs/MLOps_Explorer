// Applying steps to a mission state, and the predicates goals are built from.
import { findRepo, reachable, status } from '../git/repo'
import { inProject, PROJECT_DIR, STARTER_FILES } from '../project/files'
import type { Commit, Hash, Repo, World } from '../types'
import { createMachine, createWorld, exec, saveFile } from '../world'
import { applyHub, describeHubAction } from '../docker/hub'
import { applyGithub, describeAction } from '../github/actions'
import type { SimEvent } from '../types'
import { react } from './bots'
import type { Bot, CommandRecord, Goal, Mission, MissionState, Step } from './types'

export function applyStep(state: MissionState, machine: string, step: Step, bots?: Bot[], student = 'ada'): MissionState {
  let next: MissionState
  let events: SimEvent[] = []
  if (typeof step === 'object' && 'command' in step) return applyStep(state, machine, step.command(state), bots, student)
  if (typeof step === 'string') {
    const r = exec(state.world, machine, step)
    const record: CommandRecord = { machine, line: step, exitCode: r.exitCode, output: r.output.map((l) => l.text).join('\n') }
    next = { ...state, world: r.world, history: [...state.history, record] }
    events = r.events
  } else if ('github' in step) {
    const actor = step.actor ?? student
    const action = typeof step.github === 'function' ? step.github(state) : step.github
    const r = applyGithub(state.world, actor, action)
    const record: CommandRecord = { machine: 'github', line: describeAction(actor, action), exitCode: r.error ? 1 : 0, output: r.error ?? '' }
    next = { ...state, world: r.world, history: [...state.history, record] }
    events = r.events
  } else if ('hub' in step) {
    const actor = step.actor ?? student
    const action = typeof step.hub === 'function' ? step.hub(state) : step.hub
    const r = applyHub(state.world, actor, action)
    const record: CommandRecord = { machine: 'hub', line: describeHubAction(actor, action), exitCode: r.error ? 1 : 0, output: r.error ?? '' }
    next = { ...state, world: r.world, history: [...state.history, record] }
    events = r.events
  } else if ('edit' in step) {
    const on = step.machine ?? machine
    const m = state.world.machines[on]
    const path = step.edit.startsWith('/') ? step.edit : `${m.cwd}/${step.edit}`
    const content = typeof step.content === 'function' ? step.content(m.files[path] ?? '') : step.content
    next = { ...state, world: saveFile(state.world, on, path, content) }
    events = [{ type: 'file-written', machine: on, path }]
  } else {
    return state // a machine switch: the caller tracks the active machine
  }
  return react(next, bots, events).state
}

/** Runs setup steps that must all succeed (mission start states). The setup history is not kept. */
export function prepare(world: World, machine: string, steps: Step[]): MissionState {
  let state: MissionState = { world, history: [] }
  let active = machine
  for (const step of steps) {
    if (typeof step === 'object' && 'machine' in step && !('edit' in step)) {
      active = step.machine
      continue
    }
    state = applyStep(state, active, step)
    const last = state.history[state.history.length - 1]
    if (typeof step !== 'object' || 'github' in step || 'hub' in step || 'command' in step) {
      if (last.exitCode !== 0) throw new Error(`mission setup step failed: ${typeof step === 'string' ? step : last.line}\n${last.output}`)
    }
  }
  return { world: state.world, history: [] }
}

export function playSolution(mission: Mission): MissionState {
  let state = mission.start()
  let active = mission.machine
  for (const step of mission.solution) {
    if (typeof step === 'object' && 'machine' in step && !('edit' in step)) active = step.machine
    else state = applyStep(state, active, step, mission.bots, mission.student)
  }
  return state
}

export const goalStatus = (mission: Mission, state: MissionState) => mission.goals.map((g) => ({ goal: g, done: g.done(state) }))

// ---- start worlds ----

export const GIT_USER = { 'user.name': 'Ada Lovelace', 'user.email': 'ada@example.com' }

/** Your laptop with the starter project in ~/weather-cleaner. */
export function laptop(opts: { configured?: boolean; files?: Record<string, string>; cwd?: string } = {}): World {
  return createWorld([
    createMachine({
      id: 'you',
      label: 'Your laptop',
      files: inProject(opts.files ?? STARTER_FILES),
      cwd: opts.cwd ?? PROJECT_DIR,
      globalConfig: opts.configured === false ? {} : GIT_USER,
    }),
  ])
}

// ---- predicates ----

export const PROJECT_ROOT = `/home/you/${PROJECT_DIR}`

export function projectRepo(s: MissionState, machine = 'you'): Repo | undefined {
  return findRepo(s.world.machines[machine], PROJECT_ROOT)
}

export function headCommits(repo: Repo | undefined, branch?: string): Commit[] {
  if (!repo) return []
  const start = branch ? repo.branches[branch] : repo.head.type === 'branch' ? repo.branches[repo.head.name] : repo.head.hash
  return start ? [...reachable(repo, [start])].map((h) => repo.commits[h]) : []
}

export const commitByMessage = (repo: Repo | undefined, message: RegExp): Commit | undefined =>
  repo && Object.values(repo.commits).find((c) => message.test(c.message))

export const isReachable = (repo: Repo, from: Hash | undefined, target: Hash) => !!from && reachable(repo, [from]).has(target)

/** Did the student run a matching command (successfully, unless `anyExit`)? */
export const ran = (s: MissionState, pattern: RegExp, opts: { anyExit?: boolean; output?: RegExp } = {}) =>
  s.history.some((c) => pattern.test(c.line) && (opts.anyExit || c.exitCode === 0) && (!opts.output || opts.output.test(c.output)))

export const reflogHas = (repo: Repo | undefined, pattern: RegExp) => !!repo?.reflog.some((e) => pattern.test(e.message))

export const CONVENTIONAL = /^(feat|fix|docs|chore|refactor|data|test|ci|style|perf|build)(\([\w-]+\))?!?: \S/

export function workingTreeClean(s: MissionState, machine = 'you'): boolean {
  const repo = projectRepo(s, machine)
  if (!repo || repo.op) return false
  const st = status(s.world.machines[machine], repo)
  return !st.staged.length && !st.unstaged.length && !st.unmerged.length && !st.untracked.length
}

export const goal = (id: string, label: string, done: Goal['done']): Goal => ({ id, label, done })
