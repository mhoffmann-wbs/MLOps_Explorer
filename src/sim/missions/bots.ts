// Running scripted teammates after each student step, and the helpers their scripts use.
import { produce } from 'immer'
import { applyGithub, type GhAction } from '../github/actions'
import { CLOCK_STEP } from '../util/time'
import type { Notice, SimEvent } from '../types'
import type { Bot, MissionState } from './types'

/** Lets bots react to what just happened; bots may trigger each other (bounded). */
export function react(state: MissionState, bots: Bot[] | undefined, events: SimEvent[]): { state: MissionState; events: SimEvent[] } {
  if (!bots?.length) return { state, events: [] }
  let s = state
  const produced: SimEvent[] = []
  let recent = events
  for (let round = 0; round < 5; round++) {
    const ready = bots.filter((b) => !(s.fired ?? []).includes(b.id) && b.when(s, recent))
    if (!ready.length) break
    const before = s.world.notices.length
    for (const bot of ready) s = { ...bot.act(s), fired: [...(s.fired ?? []), bot.id] }
    recent = s.world.notices.slice(before).map((notice) => ({ type: 'notice', notice }) as SimEvent)
    produced.push(...recent)
  }
  return { state: s, events: produced }
}

/** A bot doing something on GitHub. Scripts must be valid: a refusal is a bug in the mission. */
export function botDoes(s: MissionState, actor: string, action: GhAction, notice?: Omit<Notice, 'time' | 'actor'>): MissionState {
  const r = applyGithub(s.world, actor, action, notice)
  if (r.error) throw new Error(`bot ${actor} could not ${action.type}: ${r.error}`)
  return { ...s, world: r.world }
}

/** A bot saying something without doing anything on GitHub (e.g. "Robin pulled your changes"). */
export function botSays(s: MissionState, actor: string, text: string, link?: string): MissionState {
  const world = produce(s.world, (w) => {
    w.clock += CLOCK_STEP
    w.notices.push({ time: w.clock, actor, text, link })
  })
  return { ...s, world }
}
