import { describe, expect, it } from 'vitest'
import { CHAPTER1 } from './chapter1'
import { applyStep, goalStatus } from './runner'

describe.each(CHAPTER1.map((m) => [m.title, m] as const))('mission: %s', (_, mission) => {
  it('starts with every goal still open (no free ticks)', () => {
    const done = goalStatus(mission, mission.start()).filter((g) => g.done)
    expect(done.map((g) => g.goal.id)).toEqual([])
  })

  it('is solved by its reference solution, every command succeeding', () => {
    let state = mission.start()
    for (const step of mission.solution) {
      state = applyStep(state, mission.machine, step)
      const last = state.history[state.history.length - 1]
      // `git merge` stopping on the planned conflict is the only expected failure.
      if (typeof step === 'string' && last.exitCode !== 0 && !/CONFLICT/.test(last.output)) {
        throw new Error(`step failed: ${step}\n${last.output}`)
      }
    }
    const status = goalStatus(mission, state)
    expect(status.filter((g) => !g.done).map((g) => g.goal.id)).toEqual([])
  })
})
