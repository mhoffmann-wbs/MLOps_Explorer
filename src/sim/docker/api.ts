// Docker as a library: the same build, login and push the CLI uses, callable on any machine of a world (a CI runner
// in `docker/build-push-action`, for instance) without going through a command line. Each returns the new world, the
// log lines the real tool would print, and whether it worked; a refusal leaves the world unchanged.
import type { OutputLine, SimEvent, World } from '../types'
import { buildImage, type BuildOptions } from './build'
import { runWithCtx } from './ctxrun'
import { ensureEngine, resolveImage } from './images'
import { login, plain, pushImage } from './registry'
import { parseRef, refString } from './format'

export interface DockerOutcome {
  world: World
  ok: boolean
  log: OutputLine[]
  events: SimEvent[]
  /** `buildImage`: the new image's id. */
  image?: string
}

/** Starts the Docker engine on a machine (CI runners have it running; laptops need `open -a Docker`). */
export function startEngine(world: World, machineId: string): World {
  return runWithCtx(world, machineId, (ctx) => {
    ensureEngine(ctx.machine).running = true
  }).world
}

/** `docker build` with the given options, as a build step would run it. The engine must be running. */
export function runBuild(world: World, machineId: string, opts: BuildOptions): DockerOutcome {
  let image: string | undefined
  const r = runWithCtx(world, machineId, (ctx) => {
    image = buildImage(ctx, opts).image
  })
  // A failed build still records the attempt (layers cached, `lastBuild`): its world is kept, `ok` tells the outcome.
  return { world: r.world, ok: r.exitCode === 0 && image !== undefined, log: r.output, events: r.events, image }
}

/** `docker login -u username -p secret` against the registry in `world.registry`. */
export function runLogin(world: World, machineId: string, username: string, secret: string): DockerOutcome {
  const r = runWithCtx(world, machineId, (ctx) => login(ctx, username, secret))
  return { world: r.world, ok: r.exitCode === 0, log: r.output, events: r.events }
}

/** `docker push ref` of an image that is on the machine's engine. */
export function runPush(world: World, machineId: string, ref: string): DockerOutcome {
  const r = runWithCtx(world, machineId, (ctx) => {
    const image = resolveImage(ctx.machine, ref)
    pushImage(ctx, ref, image && image.tags.includes(refString(parseRef(ref))) ? plain(image) : undefined)
  })
  return { world: r.world, ok: r.exitCode === 0, log: r.output, events: r.events }
}
