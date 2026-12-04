import { CHAPTER1 } from './chapter1'
import { laptop } from './runner'
import type { Mission, MissionState } from './types'

export const MISSIONS: Mission[] = [...CHAPTER1]

export const missionById = (id: string) => MISSIONS.find((m) => m.id === id)

/** The free sandbox: your laptop with the starter project, git configured, no repository yet. */
export const sandboxStart = (): MissionState => ({ world: laptop(), history: [] })
