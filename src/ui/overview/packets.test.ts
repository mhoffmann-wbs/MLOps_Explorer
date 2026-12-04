import { describe, expect, it } from 'vitest'
import { MAP_EDGES, JOURNEY } from '../../content/map'
import { missionById } from '../../sim/missions'
import { current, perform, sessionStepFor, startSession, type Session } from '../../sim/session'
import { eventsToPackets, type Packet } from './packets'

/** Plays a mission's reference solution as the workspace would, collecting the packets of every step. */
function packetsOf(missionId: string): Packet[][] {
  const mission = missionById(missionId)!
  let session: Session = startSession(mission.start())
  let machine = mission.machine
  const out: Packet[][] = []
  for (const step of mission.solution) {
    if (typeof step === 'object' && 'machine' in step && !('edit' in step)) {
      machine = step.machine
      continue
    }
    session = perform(session, sessionStepFor(current(session).state, machine, step, mission.student ?? 'ada')!, mission.bots)
    const snap = current(session)
    out.push(eventsToPackets(snap.state.world, snap.events))
  }
  return out
}

describe('overview map packets', () => {
  it('only uses edges that exist', () => {
    const ids = new Set(MAP_EDGES.map((e) => e.id))
    for (const group of JOURNEY) for (const id of group) expect(ids).toContain(id)
    for (const steps of [packetsOf('git-2-first-save-points'), packetsOf('cicd-2-full-pipeline'), packetsOf('docker-1-first-image')])
      for (const p of steps.flat()) expect(ids).toContain(p.edge)
  })

  it('follows a commit from the working directory into the repository', () => {
    const edges = packetsOf('git-2-first-save-points').flat().map((p) => p.edge)
    expect(edges).toContain('add')
    expect(edges).toContain('commit')
  })

  it('animates the full pipeline end to end, ending in the registry', () => {
    const steps = packetsOf('cicd-2-full-pipeline')
    const edges = steps.flat().map((p) => p.edge)
    for (const e of ['commit', 'push', 'open-pr', 'merge-pr', 'trigger', 'to-test', 'to-lint', 'test-gate', 'lint-gate', 'pull', 'docker-pull', 'run'])
      expect(edges).toContain(e)
    // The merge to main publishes the image; the PR run skips the job (it only publishes from main).
    const merge = steps.find((s) => s.some((p) => p.edge === 'merge-pr'))!
    expect(merge).toContainEqual(expect.objectContaining({ edge: 'publish', tone: 'ok' }))
    const opened = steps.find((s) => s.some((p) => p.edge === 'open-pr'))!
    expect(opened).toContainEqual(expect.objectContaining({ edge: 'publish', tone: 'skipped' }))
    // Within a step, the run's jobs start after the trigger.
    const trigger = merge.find((p) => p.edge === 'trigger')!
    expect(merge.find((p) => p.edge === 'publish')!.hop).toBeGreaterThan(trigger.hop)
  })
})
