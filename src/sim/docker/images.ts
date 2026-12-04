// Images and the engine's bookkeeping: tags, image lookup, layer application and turning an image into a filesystem.
import { produce, type Draft } from 'immer'
import { normalisePkg } from '../tools/env'
import { isInside, ancestors } from '../util/path'
import { removePath, writeFile, mkdirp } from '../shell/fs'
import type { DockerEngine, Image, ImageConfig, Layer, Machine } from '../types'
import { refString, parseRef, sha64 } from './format'

type M = Machine | Draft<Machine>

/** A fresh engine: no images, no containers. Docker Desktop starts stopped on laptops, CI runners start it running. */
export function freshEngine(running = false): DockerEngine {
  return { running, images: {}, containers: [], volumes: {}, cache: {}, auths: {} }
}

/** The machine's engine, or a fresh stopped one when Docker is not set up there. */
export function engineOf(m: M): DockerEngine {
  return m.docker ?? freshEngine()
}

/** The machine's engine for writing: created (stopped) when missing. */
export function ensureEngine(m: Draft<Machine>): Draft<DockerEngine> {
  m.docker ??= freshEngine()
  return m.docker
}

// ---- layers and filesystems ----

const isDirMarker = (path: string) => path.endsWith('/')

/** Applies a layer's changes to a machine's files and directories. */
export function applyLayer(m: Draft<Machine>, layer: Layer) {
  for (const [path, content] of Object.entries(layer.files)) {
    if (isDirMarker(path)) {
      const dir = path.slice(0, -1) || '/'
      if (content === null) removePath(m, dir)
      else mkdirp(m, dir)
    } else if (content === null) delete m.files[path]
    else writeFile(m, path, content)
  }
}

/** `<site>/<name>-<version>.dist-info/METADATA` marks an installed package; this finds them all. */
export function packagesFromFiles(files: Readonly<Record<string, string>>): Record<string, string> {
  const packages: Record<string, string> = {}
  for (const path of Object.keys(files)) {
    const hit = /\/site-packages\/([^/]+?)-(\d[^/]*)\.dist-info\/METADATA$/.exec(path)
    if (hit) packages[normalisePkg(hit[1])] = hit[2]
  }
  return packages
}

export interface MachineIdent {
  id: string
  /** Container short id, the shell's host name. */
  host: string
  label: string
}

/** The filesystem and Python environment of an image, as a machine a command can run on. */
/** The accounts in the simulated base images' /etc/passwd (Debian): name → [uid, home]. `useradd` is not simulated. */
const PASSWD: Record<string, [number, string]> = { root: [0, '/root'], daemon: [1, '/usr/sbin'], bin: [2, '/bin'], sys: [3, '/dev'], nobody: [65534, '/nonexistent'] }

/**
 * Resolves `USER` / `-u` (`name`, `uid`, `name:group`) against /etc/passwd. A numeric uid without an entry is allowed
 * (as in Docker) and has no name; an unknown name is `null`.
 */
export function resolveUser(spec: string | undefined): { name: string; home: string } | null {
  const user = (spec ?? 'root').split(':')[0]
  if (user in PASSWD) return { name: user, home: PASSWD[user][1] }
  if (/^\d+$/.test(user)) {
    const known = Object.entries(PASSWD).find(([, [uid]]) => String(uid) === user)
    return known ? { name: known[0], home: known[1][1] } : { name: user, home: '/' }
  }
  return null
}

export const unknownUser = (spec: string) => `unable to find user ${spec.split(':')[0]}: no matching entries in passwd file`

export function imageMachine(layers: readonly Layer[], config: ImageConfig, ident: MachineIdent): Machine {
  const account = resolveUser(config.user) ?? { name: config.user!, home: '/' }
  const blank: Machine = {
    id: ident.id,
    label: ident.label,
    user: account.name,
    host: ident.host,
    home: account.home,
    cwd: config.workdir,
    oldCwd: config.workdir,
    files: {},
    dirs: { '/': true },
    repos: {},
    globalConfig: {},
    isContainer: true,
    env: { ...config.env, HOME: account.home, HOSTNAME: ident.host },
  }
  return produce(blank, (m) => {
    for (const layer of layers) applyLayer(m, layer)
    mkdirp(m, config.workdir)
    m.python = { envs: { base: { kind: 'base', packages: packagesFromFiles(m.files) } }, active: 'base' }
  })
}

/** What a step changed between two states of a machine: the files of the new layer. */
export function diffMachines(before: Machine, after: Machine): Layer['files'] {
  const files: Layer['files'] = {}
  for (const [path, content] of Object.entries(after.files)) if (before.files[path] !== content) files[path] = content
  for (const path of Object.keys(before.files)) if (!(path in after.files)) files[path] = null
  const covered = new Set(Object.keys(files).flatMap((p) => ancestors(p)))
  for (const dir of Object.keys(after.dirs)) if (!(dir in before.dirs) && !covered.has(dir)) files[`${dir}/`] = ''
  for (const dir of Object.keys(before.dirs)) if (!(dir in after.dirs) && dir !== '/') files[`${dir}/`] = null
  return files
}

/** Bytes a layer's file changes add (deletions add nothing). */
export const filesSize = (files: Layer['files']) => Object.values(files).reduce((sum, c) => sum + (c?.length ?? 0), 0)

export const imageSize = (layers: readonly Layer[]) => layers.reduce((sum, l) => sum + l.size, 0)

/** An image's id from what it is made of, so identical builds give identical ids. */
export const imageId = (layers: readonly Layer[], config: ImageConfig) => `sha256:${sha64(`image ${layers.map((l) => l.id).join(' ')} ${JSON.stringify(config)}`)}`

// ---- tags and lookup ----

/** Points `ref` at an image; an image that loses its last tag stays behind as `<none>`. */
export function tagImage(engine: Draft<DockerEngine>, id: string, ref: string) {
  const norm = refString(parseRef(ref))
  for (const image of Object.values(engine.images)) if (image.id !== id) image.tags = image.tags.filter((t) => t !== norm)
  const target = engine.images[id]
  if (target && !target.tags.includes(norm)) target.tags.push(norm)
}

/** `docker images` rows: one per tag (untagged images show `<none>`), newest first. */
export function imageRows(m: M): { repository: string; tag: string; image: Image }[] {
  const images = Object.values(engine(m).images)
  const rows = images.flatMap((image) => {
    if (!image.tags.length) return [{ repository: '<none>', tag: '<none>', image }]
    return image.tags.map((t) => {
      const { repo, tag } = parseRef(t)
      return { repository: repo, tag, image }
    })
  })
  // Stable sort on the reversed list: the newest created, and among equals the latest added, comes first.
  return rows.reverse().sort((a, b) => b.image.created - a.image.created)
}

const engine = (m: M): DockerEngine => m.docker ?? freshEngine()

/** Which image a reference (`weather-cleaner`, `weather-cleaner:1.0`, an id prefix) resolves to on this machine. */
export function resolveImage(m: M, ref: string): Image | undefined {
  const images = Object.values(engine(m).images)
  const parsed = parseRef(ref)
  const byTag = images.find((i) => i.tags.includes(refString(parsed)))
  if (byTag) return byTag
  const hex = ref.replace(/^sha256:/, '')
  if (/^[0-9a-f]{3,64}$/.test(hex)) {
    const matches = images.filter((i) => i.id.slice(7).startsWith(hex))
    if (matches.length === 1) return matches[0]
  }
  return undefined
}

/** Files below `dir` (absolute paths), for copying a folder out of a filesystem. */
export const filesUnder = (files: Readonly<Record<string, string>>, dir: string) => Object.keys(files).filter((p) => isInside(p, dir) && p !== dir)

/** Applies a layer to a machine and refreshes its package list. */
export function applyLayerToMachine(m: Machine, layer: Layer): Machine {
  return produce(m, (d) => {
    applyLayer(d, layer)
    if (d.python) d.python.envs.base.packages = packagesFromFiles(d.files)
  })
}
