import { describe, expect, it } from 'vitest'
import { MISSIONS } from '../sim/missions'
import { MAP_NODES } from './map'
import { playPrediction, QUIZZES } from './quizzes'

describe('quizzes', () => {
  it('are well formed', () => {
    const missions = new Set(MISSIONS.map((m) => m.id))
    const nodes = new Set(MAP_NODES.map((n) => n.id))
    expect(new Set(QUIZZES.map((q) => q.id)).size).toBe(QUIZZES.length)
    for (const q of QUIZZES) {
      expect(q.answer, q.id).toBeLessThan(q.choices.length)
      for (const m of q.missions) expect(missions, q.id).toContain(m)
      for (const n of q.nodes) expect(nodes, q.id).toContain(n)
    }
  })

  it('cover every mission', () => {
    for (const m of MISSIONS) expect(QUIZZES.some((q) => q.missions.includes(m.id)), m.id).toBe(true)
  })

  it.each(QUIZZES.filter((q) => q.predict).map((q) => [q.id, q] as const))('the engine agrees with the answer key: %s', (_, q) => {
    const r = playPrediction(q.predict!)
    expect(q.predict!.judge(r), r.output).toBe(q.answer)
  })
})
