import { describe, expect, it } from 'vitest'
import { CHAPTERS } from './chapters'
import { COMMAND_DOCS } from './commands'
import { LEARN } from './learn'
import { MAP_NODES } from './map'

describe('learn chapters', () => {
  it('has one chapter per course chapter, in the same order', () => {
    expect(LEARN.map((c) => c.id)).toEqual(CHAPTERS.map((c) => c.id))
  })

  it('links only to commands and map nodes that exist', () => {
    const docs = new Set(COMMAND_DOCS.map((d) => d.id))
    const nodes = new Set(MAP_NODES.map((n) => n.id))
    for (const c of LEARN) {
      for (const cmd of c.commands) expect(docs, `${c.id} → ${cmd}`).toContain(cmd)
      for (const n of c.nodes) expect(nodes, `${c.id} → ${n}`).toContain(n)
    }
  })

  it('explains every map node in exactly one chapter, so the map can link to it', () => {
    for (const n of MAP_NODES) expect(LEARN.filter((c) => c.nodes.includes(n.id)).length, n.id).toBe(1)
  })

  it('gives every section a unique id within its chapter', () => {
    for (const c of LEARN) expect(new Set(c.sections.map((s) => s.id)).size, c.id).toBe(c.sections.length)
  })
})
