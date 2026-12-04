// Docker: the public API the rest of the engine and the UI use.
// STUB: signatures agreed between engine and UI; the implementation replaces the bodies.
import type { Container, DockerEngine, Image, Machine, World } from '../types'

/** The machine's engine, or a fresh stopped one when Docker is not set up there. */
export function engineOf(m: Machine): DockerEngine {
  return m.docker ?? { running: false, images: {}, containers: [], volumes: {}, cache: {}, auths: {} }
}

/** `docker images` rows: one per tag (untagged images show `<none>`), newest first. */
export function imageRows(m: Machine): { repository: string; tag: string; image: Image }[] {
  void m
  return []
}

/** Human size as Docker prints it: `155MB`, `1.02GB`, `4.21kB`. */
export function formatSize(bytes: number): string {
  void bytes
  return ''
}

/** The short id Docker shows (12 hex). */
export const shortId = (id: string) => id.replace(/^sha256:/, '').slice(0, 12)

/** Which image a reference (`weather-cleaner`, `weather-cleaner:1.0`, an id prefix) resolves to on this machine. */
export function resolveImage(m: Machine, ref: string): Image | undefined {
  void m, ref
  return undefined
}

export const containerById = (m: Machine, id: string): Container | undefined => m.docker?.containers.find((c) => c.id === id)

/** Registry repositories visible to `viewer` (public ones, plus their own private ones). */
export function hubRepos(world: World, viewer: string | null) {
  return Object.values(world.registry.repos).filter((r) => !r.private || r.namespace === viewer)
}
