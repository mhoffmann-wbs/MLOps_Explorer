import { describe, expect, it } from 'vitest'
import { MISSIONS } from '../sim/missions'
import { MAP_NODES } from './map'
import { CHAPTERS, MISSION_INDEX } from './chapters'
import { PREDICTIONS, playPrediction } from './quizPredictions'
import { QUIZZES } from './quizzes'

describe('quizzes', () => {
  it('are well formed', () => {
    const missions = new Set(MISSIONS.map((m) => m.id))
    const nodes = new Set(MAP_NODES.map((n) => n.id))
    expect(new Set(QUIZZES.map((q) => q.id)).size).toBe(QUIZZES.length)
    for (const q of QUIZZES) {
      expect(q.answer, q.id).toBeLessThan(q.choices.length)
      for (const m of q.missions) expect(missions, q.id).toContain(m)
      for (const n of q.nodes) expect(nodes, q.id).toContain(n)
      if (q.checkpoint && q.checkpoint !== 'start') {
        const goals = MISSIONS.find((m) => m.id === q.missions[0])!.goals.map((g) => g.id)
        expect(goals, q.id).toContain(q.checkpoint)
      }
    }
  })

  it('cover every mission', () => {
    for (const m of MISSIONS) expect(QUIZZES.some((q) => q.missions.includes(m.id)), m.id).toBe(true)
  })

  it('have a replayable scenario exactly when marked verified', () => {
    expect(Object.keys(PREDICTIONS).sort()).toEqual(QUIZZES.filter((q) => q.verified).map((q) => q.id).sort())
  })

  it.each(Object.entries(PREDICTIONS))('the engine agrees with the answer key: %s', (id, p) => {
    const r = playPrediction(p)
    expect(p.judge(r), r.output).toBe(QUIZZES.find((q) => q.id === id)!.answer)
  })
})

describe('mission index', () => {
  it('matches the missions in the engine, in order', () => {
    expect(MISSION_INDEX).toEqual(MISSIONS.map((m) => ({ id: m.id, title: m.title, chapter: m.chapter })))
    expect(CHAPTERS.map((c) => c.id)).toEqual([...new Set(MISSIONS.map((m) => m.chapter))])
  })
})
