// Missions: a start world, goals checked against the world and the command history, and a reference solution.
// Story text and hints live in src/content/; this is the part the engine (and the tests) need.
import type { HubAction } from '../docker/hub'
import type { GhAction } from '../github/actions'
import type { SimEvent, World } from '../types'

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
  /** Bots that have already acted (each acts once). */
  fired?: string[]
}

/** A scripted teammate: acts once, the first time `when` is true after a student step. */
export interface Bot {
  id: string
  when: (s: MissionState, events: SimEvent[]) => boolean
  act: (s: MissionState) => MissionState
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
  /** A GitHub web action; a function computes it from the current state (e.g. pasting the key just generated). */
  | { github: GhAction | ((s: MissionState) => GhAction); actor?: string }
  /** A registry (Docker Hub look-alike) web action. */
  | { hub: HubAction | ((s: MissionState) => HubAction); actor?: string }
  /** A command line that depends on the state, e.g. logging in with the access token just created. */
  | { command: (s: MissionState) => string }
  /** Switch the active machine (terminal tab) for the following commands. */
  | { machine: string }

export interface Mission {
  id: string
  chapter: string
  title: string
  /** The machine the student starts on. */
  machine: string
  /** The student's GitHub login (for actions in the GitHub view). */
  student?: string
  /** Other GitHub users whose view the student may look at ("switch hats"); bots play them, so it is read-only. */
  hats?: string[]
  bots?: Bot[]
  start: () => MissionState
  goals: Goal[]
  /** A command sequence that completes every goal from the start state. */
  solution: Step[]
}
