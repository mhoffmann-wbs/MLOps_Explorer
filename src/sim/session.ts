// A workspace session: every step (command or editor save) produces a snapshot. The time machine moves a cursor
// over them; a new step after rewinding drops the "future". Because the engine is deterministic, a session can be
// stored as its list of steps and rebuilt by replaying them.
import type { MissionState } from './missions/types'
import type { OutputLine, SimEvent } from './types'
import { exec, prompt, saveFile } from './world'

/** A serialisable step: a command line, or an editor save with the full file content. */
export type SessionStep = { machine: string; command: string } | { machine: string; edit: string; content: string }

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

function applySessionStep(state: MissionState, step: SessionStep): Snapshot {
  const machine = state.world.machines[step.machine]
  if ('command' in step) {
    const r = exec(state.world, step.machine, step.command)
    return {
      state: {
        world: r.world,
        history: [...state.history, { machine: step.machine, line: step.command, exitCode: r.exitCode, output: r.output.map((l) => l.text).join('\n') }],
      },
      step,
      prompt: prompt(machine),
      output: r.output,
      events: r.events,
      exitCode: r.exitCode,
    }
  }
  const path = step.edit.startsWith('/') ? step.edit : `${machine.cwd}/${step.edit}`
  return {
    state: { world: saveFile(state.world, step.machine, path, step.content), history: state.history },
    step,
    prompt: prompt(machine),
    output: [],
    events: [{ type: 'file-written', machine: step.machine, path }],
    exitCode: 0,
  }
}

/** Applies a step at the cursor, discarding any snapshots after it. */
export function perform(s: Session, step: SessionStep): Session {
  const snapshots = [...s.snapshots.slice(0, s.cursor + 1), applySessionStep(current(s).state, step)]
  return { snapshots, cursor: snapshots.length - 1 }
}

export function rewind(s: Session, index: number): Session {
  return { ...s, cursor: Math.max(0, Math.min(index, s.snapshots.length - 1)) }
}

export function sessionSteps(s: Session): SessionStep[] {
  return s.snapshots.slice(1).map((snap) => snap.step!)
}

export function replay(start: MissionState, steps: SessionStep[], cursor?: number): Session {
  let s = startSession(start)
  for (const step of steps) s = perform(s, step)
  return cursor === undefined ? s : rewind(s, cursor)
}
