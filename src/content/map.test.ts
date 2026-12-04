import { describe, expect, it } from 'vitest'
import { MISSIONS } from '../sim/missions'
import { COMMAND_DOCS } from './commands'
import { MAP_EDGES, MAP_NODES, TOUR } from './map'

describe('overview map', () => {
  const nodes = new Set(MAP_NODES.map((n) => n.id))

  it('links only to commands, missions and nodes that exist', () => {
    const docs = new Set(COMMAND_DOCS.map((d) => d.id))
    const missions = new Set(MISSIONS.map((m) => m.id))
    for (const n of MAP_NODES) {
      for (const c of n.commands) expect(docs, `${n.id} → ${c}`).toContain(c)
      for (const m of n.missions) expect(missions, `${n.id} → ${m}`).toContain(m)
    }
    for (const e of MAP_EDGES) expect([nodes.has(e.from), nodes.has(e.to)], e.id).toEqual([true, true])
    expect([...TOUR].sort()).toEqual([...nodes].sort())
  })

  it('gives every mission a place on the map', () => {
    for (const m of MISSIONS) expect(MAP_NODES.some((n) => n.missions.includes(m.id)), m.id).toBe(true)
  })
})
