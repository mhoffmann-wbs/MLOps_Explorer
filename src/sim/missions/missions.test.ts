import { describe, expect, it } from 'vitest'
import { MISSIONS } from '.'
import { applyStep, goalStatus } from './runner'

const EXPECTED_FAILURE =
  /CONFLICT|successfully authenticated|\[rejected\]|Need to specify how to reconcile|protected branch hook declined|\.ssh: No such file or directory|Permission denied \(publickey\)|\d+ failed|Found \d+ errors?|would be reformatted|Merging is blocked|Cannot connect to the Docker daemon|unable to remove repository reference/

describe.each(MISSIONS.map((m) => [m.title, m] as const))('mission: %s', (_, mission) => {
  it('starts with every goal still open (no free ticks)', () => {
    const done = goalStatus(mission, mission.start()).filter((g) => g.done)
    expect(done.map((g) => g.goal.id)).toEqual([])
  })

  it('is solved by its reference solution, every command succeeding', () => {
    let state = mission.start()
    let active = mission.machine
    for (const step of mission.solution) {
      if (typeof step === 'object' && 'machine' in step && !('edit' in step)) {
        active = step.machine
        continue
      }
      state = applyStep(state, active, step, mission.bots, mission.student)
      const last = state.history[state.history.length - 1]
      if (typeof step !== 'object' || 'github' in step || 'hub' in step || 'command' in step) {
        // Planned "failures" are part of the lesson: a merge conflict, a rejected push, ssh -T's exit code 1, …
        if (last.exitCode !== 0 && !EXPECTED_FAILURE.test(last.output)) throw new Error(`step failed: ${last.line}\n${last.output}`)
      }
    }
    const status = goalStatus(mission, state)
    expect(status.filter((g) => !g.done).map((g) => g.goal.id)).toEqual([])
  })
})
