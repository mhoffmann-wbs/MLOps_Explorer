// Missions: a start world, goals checked against the world and the command history, and a reference solution.
// Story text and hints live in src/content/; this is the part the engine (and the tests) need.
import type { World } from '../types'

export interface CommandRecord {
  machine: string
  line: string
  exitCode: number
  /** Output as plain text, for goals like "saw the buggy diff". */
  output: string
}

export interface MissionState {
  world: World
  history: CommandRecord[]
}

export interface Goal {
  id: string
  label: string
  done: (s: MissionState) => boolean
}

/** One step of a scripted sequence: a command line, or an editor save (path relative to the machine's cwd). */
export type Step =
  | string
  | {
      edit: string
      content: string | ((current: string) => string)
      machine?: string
    }

export interface Mission {
  id: string
  chapter: string
  title: string
  /** The machine the student starts on. */
  machine: string
  start: () => MissionState
  goals: Goal[]
  /** A command sequence that completes every goal from the start state. */
  solution: Step[]
}
