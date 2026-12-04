// Runs the cheat sheet's mini demos on the real engine: a start world, some setup steps ("before"), then the command ("after").
// Nothing here is hand-drawn, so a demo can never disagree with what the terminal would print.
import { connected, publishedProject } from '../sim/missions/chapter2'
import { QUALITY_DONE } from '../sim/missions/chapter4'
import { COMMITTED_BASE } from '../sim/missions/chapter1'
import { laptop, prepare } from '../sim/missions/runner'
import type { MissionState } from '../sim/missions/types'
import { DOCKERFILE } from '../sim/project/docker'
import type { OutputLine, SimEvent, World } from '../sim/types'
import { exec } from '../sim/world'
import type { Demo, DemoStart } from './commands'

export interface DemoResult {
  before: MissionState
  after: MissionState
  output: OutputLine[]
  exitCode: number
  events: SimEvent[]
}

/** Start worlds are built once; worlds are immutable, so sharing them is safe. */
const STARTS: Record<DemoStart, () => World> = {
  fresh: () => laptop({ configured: false }),
  starter: () => laptop(),
  project: () => prepare(laptop(), 'you', COMMITTED_BASE).world,
  quality: () => prepare(laptop(), 'you', QUALITY_DONE).world,
  connected,
  published: publishedProject,
  docker: () => prepare(laptop(), 'you', [...QUALITY_DONE, { edit: 'Dockerfile', content: DOCKERFILE }, 'open -a Docker']).world,
}

const startCache = new Map<DemoStart, World>()
const startWorld = (start: DemoStart): World => {
  let world = startCache.get(start)
  if (!world) startCache.set(start, (world = STARTS[start]()))
  return world
}

const results = new WeakMap<Demo, DemoResult>()

/** Runs a demo (memoised per demo object). Throws if a setup step fails, which would be a bug in the demo. */
export function runDemo(demo: Demo): DemoResult {
  const cached = results.get(demo)
  if (cached) return cached
  const before = prepare(startWorld(demo.start), 'you', demo.setup)
  const r = exec(before.world, 'you', demo.run)
  const result: DemoResult = {
    before,
    after: { world: r.world, history: [{ machine: 'you', line: demo.run, exitCode: r.exitCode, output: r.output.map((l) => l.text).join('\n') }] },
    output: r.output,
    exitCode: r.exitCode,
    events: r.events,
  }
  results.set(demo, result)
  return result
}
