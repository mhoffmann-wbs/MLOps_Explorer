// A workspace session: every step (command or editor save) produces a snapshot. The time machine moves a cursor
// over them; a new step after rewinding drops the "future". Because the engine is deterministic, a session can be
// stored as its list of steps and rebuilt by replaying them.
import { applyHub, describeHubAction, type HubAction } from './docker/hub'
import { applyGithub, describeAction, type GhAction } from './github/actions'
import { react } from './missions/bots'
import type { Bot, MissionState, Step } from './missions/types'
import type { OutputLine, SimEvent } from './types'
import { exec, prompt, saveFile } from './world'

/** A serialisable step: a command line, or an editor save with the full file content. */
export type SessionStep =
  | { machine: string; command: string }
  | { machine: string; edit: string; content: string }
  | { machine: string; actor: string; github: GhAction }
  | { machine: string; actor: string; hub: HubAction }

export interface Snapshot {
  state: MissionState
  /** The step that produced this snapshot (null for the start). */
  step: SessionStep | null
  /** The prompt shown before the command, e.g. `you@laptop weather-cleaner %`. */
  prompt: string
  output: OutputLine[]
  events: SimEvent[]
  exitCode: number
}

export interface Session {
  snapshots: Snapshot[]
  cursor: number
}

export function startSession(start: MissionState): Session {
  return { snapshots: [{ state: start, step: null, prompt: '', output: [], events: [], exitCode: 0 }], cursor: 0 }
}

export const current = (s: Session): Snapshot => s.snapshots[s.cursor]

function applySessionStep(state: MissionState, step: SessionStep, bots?: Bot[]): Snapshot {
  const machine = state.world.machines[step.machine]
  let snap: Snapshot
  if ('command' in step) {
    const r = exec(state.world, step.machine, step.command)
    snap = {
      state: {
        ...state,
        world: r.world,
        history: [...state.history, { machine: step.machine, line: step.command, exitCode: r.exitCode, output: r.output.map((l) => l.text).join('\n') }],
      },
      step,
      prompt: prompt(machine),
      output: r.output,
      events: r.events,
      exitCode: r.exitCode,
    }
  } else if ('github' in step || 'hub' in step) {
    const r = 'github' in step ? applyGithub(state.world, step.actor, step.github) : applyHub(state.world, step.actor, step.hub)
    const line = 'github' in step ? describeAction(step.actor, step.github) : describeHubAction(step.actor, step.hub)
    snap = {
      state: { ...state, world: r.world, history: [...state.history, { machine: 'github' in step ? 'github' : 'hub', line, exitCode: r.error ? 1 : 0, output: r.error ?? '' }] },
      step,
      prompt: '',
      output: r.error ? [{ text: r.error, tone: 'err' }] : [],
      events: r.events,
      exitCode: r.error ? 1 : 0,
    }
  } else {
    const path = step.edit.startsWith('/') ? step.edit : `${machine.cwd}/${step.edit}`
    snap = {
      state: { ...state, world: saveFile(state.world, step.machine, path, step.content) },
      step,
      prompt: prompt(machine),
      output: [],
      events: [{ type: 'file-written', machine: step.machine, path }],
      exitCode: 0,
    }
  }
  // Teammates react to what the student just did.
  const reacted = react(snap.state, bots, snap.events)
  return { ...snap, state: reacted.state, events: [...snap.events, ...reacted.events] }
}

/** Applies a step at the cursor, discarding any snapshots after it. */
export function perform(s: Session, step: SessionStep, bots?: Bot[]): Session {
  const snapshots = [...s.snapshots.slice(0, s.cursor + 1), applySessionStep(current(s).state, step, bots)]
  return { snapshots, cursor: snapshots.length - 1 }
}

export function rewind(s: Session, index: number): Session {
  return { ...s, cursor: Math.max(0, Math.min(index, s.snapshots.length - 1)) }
}

export function sessionSteps(s: Session): SessionStep[] {
  return s.snapshots.slice(1).map((snap) => snap.step!)
}

export function replay(start: MissionState, steps: SessionStep[], cursor?: number, bots?: Bot[]): Session {
  let s = startSession(start)
  for (const step of steps) s = perform(s, step, bots)
  return cursor === undefined ? s : rewind(s, cursor)
}

/**
 * The session step for one step of a mission's scripted sequence, as the student would do it on `machine`
 * (`null` for a machine switch, which changes no state). Editor saves resolve their path and content now.
 */
export function sessionStepFor(state: MissionState, machine: string, step: Step, actor: string): SessionStep | null {
  if (typeof step === 'string') return { machine, command: step }
  if ('edit' in step) {
    const on = step.machine ?? machine
    const m = state.world.machines[on]
    const path = step.edit.startsWith('/') ? step.edit : `${m.cwd}/${step.edit}`
    return { machine: on, edit: path, content: typeof step.content === 'function' ? step.content(m.files[path] ?? '') : step.content }
  }
  if ('github' in step) return { machine, actor: step.actor ?? actor, github: typeof step.github === 'function' ? step.github(state) : step.github }
  if ('hub' in step) return { machine, actor: step.actor ?? actor, hub: typeof step.hub === 'function' ? step.hub(state) : step.hub }
  if ('command' in step) return { machine, command: step.command(state) }
  return null
}
