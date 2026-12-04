// Docker: the public API the rest of the engine and the UI use. The implementation lives in sibling files:
// `build.ts` (Dockerfile → image), `containers.ts` / `attach.ts` (running and attached shells), `compose.ts`,
// `registry.ts` (login, push, pull), `cli.ts` (the `docker` command) and `api.ts` (helpers for CI actions).
import type { Container, Machine, World } from '../types'

export { engineOf, ensureEngine, freshEngine, imageRows, resolveImage } from './images'
export { formatSize, shortId } from './format'
export { docker } from './cli'
export { compose } from './compose'
export { openApp } from './daemon'
export { attachedPrompt, execAttached } from './attach'
export { containerMissing } from './shellrules'
export { buildImage, type BuildOptions, type BuildResult } from './build'
export { runBuild, runLogin, runPush, startEngine, type DockerOutcome } from './api'
export { pullImage, pushImage, login } from './registry'

export const containerById = (m: Machine, id: string): Container | undefined => m.docker?.containers.find((c) => c.id === id)

/** Registry repositories visible to `viewer` (public ones, plus their own private ones). */
export function hubRepos(world: World, viewer: string | null) {
  return Object.values(world.registry.repos).filter((r) => !r.private || r.namespace === viewer)
}
