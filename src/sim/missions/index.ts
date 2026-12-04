import { CHAPTER1 } from './chapter1'
import { CHAPTER2 } from './chapter2'
import { CHAPTER3 } from './chapter3'
import { CHAPTER4 } from './chapter4'
import { withUsers } from '../github/setup'
import { laptop } from './runner'
import type { Mission, MissionState } from './types'

export const MISSIONS: Mission[] = [...CHAPTER1, ...CHAPTER2, ...CHAPTER3, ...CHAPTER4]

export const missionById = (id: string) => MISSIONS.find((m) => m.id === id)

/** The free sandbox: your laptop with the starter project, git configured, no repository yet; GitHub with the cast of users. */
export const sandboxStart = (): MissionState => ({ world: withUsers(laptop()), history: [] })
