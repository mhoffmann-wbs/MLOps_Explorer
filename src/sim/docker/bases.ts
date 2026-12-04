// The base images the simulated Docker Hub "library" offers. Each one is a single layer holding a small filesystem
// skeleton (shell, Python, os-release), with the size the real image has so `docker images` looks right.
import type { Image, ImageConfig, Layer } from '../types'
import { PYTHON_VERSION } from '../tools/env'
import { parseRef, refString, sha64 } from './format'
import { basePasswd, PASSWD_PATH } from './users'

interface BaseDef {
  size: number
  os: 'debian' | 'alpine' | 'ubuntu'
  python: boolean
  /** How many layer lines a pull prints (decorative; the image itself has one base layer). */
  pullLayers: number
}

const MB = 1_000_000

/** Keyed by `repo:tag`. */
const CATALOGUE: Record<string, BaseDef> = {
  'python:3.11-slim': { size: 131 * MB, os: 'debian', python: true, pullLayers: 4 },
  'python:3.11': { size: 1010 * MB, os: 'debian', python: true, pullLayers: 7 },
  'python:3.11-alpine': { size: 52 * MB, os: 'alpine', python: true, pullLayers: 4 },
  'ubuntu:24.04': { size: 78.1 * MB, os: 'ubuntu', python: false, pullLayers: 1 },
  'alpine:3.20': { size: 8.83 * MB, os: 'alpine', python: false, pullLayers: 1 },
}

/** Tags that point at another entry (`alpine` is `alpine:latest` is `alpine:3.20`). */
const ALIASES: Record<string, string> = { 'alpine:latest': 'alpine:3.20', 'ubuntu:latest': 'ubuntu:24.04' }

/** Repositories that exist on the hub's library even though not every tag is simulated. */
const KNOWN_REPOS = new Set(['python', 'ubuntu', 'alpine'])

const OS_RELEASE: Record<BaseDef['os'], string> = {
  debian: 'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nNAME="Debian GNU/Linux"\nVERSION_ID="12"\nVERSION="12 (bookworm)"\nVERSION_CODENAME=bookworm\nID=debian\n',
  ubuntu: 'PRETTY_NAME="Ubuntu 24.04.1 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nVERSION="24.04.1 LTS (Noble Numbat)"\nVERSION_CODENAME=noble\nID=ubuntu\n',
  alpine: 'NAME="Alpine Linux"\nID=alpine\nVERSION_ID=3.20.3\nPRETTY_NAME="Alpine Linux v3.20"\n',
}

const TOP_DIRS = ['bin', 'boot', 'dev', 'etc', 'home', 'lib', 'media', 'mnt', 'opt', 'proc', 'root', 'run', 'sbin', 'srv', 'sys', 'tmp', 'usr', 'var']

export const SITE_PACKAGES = '/usr/local/lib/python3.11/site-packages'

function skeleton(def: BaseDef): Record<string, string> {
  const files: Record<string, string> = { '/etc/os-release': OS_RELEASE[def.os], [PASSWD_PATH]: basePasswd(def.os), '/bin/sh': '', '/usr/bin/env': '' }
  for (const d of TOP_DIRS) files[`/${d}/`] = ''
  files['/usr/local/bin/'] = ''
  if (def.os !== 'alpine') files['/bin/bash'] = ''
  if (def.python) {
    files['/usr/local/bin/python'] = ''
    files['/usr/local/bin/python3'] = ''
    files['/usr/local/bin/pip'] = ''
    files[`${SITE_PACKAGES}/pip/__init__.py`] = ''
  }
  return files
}

export type BaseLookup = { ok: true; ref: string; def: BaseDef } | { ok: false; reason: 'unknown-repo' | 'unknown-tag' }

/** Finds a catalogue entry by reference (`python:3.11-slim`, `alpine`). */
export function findBase(ref: string): BaseLookup {
  const parsed = parseRef(ref)
  const key = ALIASES[refString(parsed)] ?? refString(parsed)
  const def = CATALOGUE[key]
  if (def) return { ok: true, ref: refString(parsed), def }
  return { ok: false, reason: KNOWN_REPOS.has(parsed.repo) ? 'unknown-tag' : 'unknown-repo' }
}

/** The config a base image brings: PATH, and the default command (`python3`, `/bin/bash`, `/bin/sh`). */
function baseConfig(def: BaseDef): ImageConfig {
  const env: Record<string, string> = { PATH: '/usr/local/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin' }
  if (def.python) Object.assign(env, { LANG: 'C.UTF-8', PYTHON_VERSION })
  const cmd = def.python ? ['python3'] : def.os === 'alpine' ? ['/bin/sh'] : ['/bin/bash']
  return { workdir: '/', env, cmd, entrypoint: null, exposed: [] }
}

/** Builds the image a pull of `ref` delivers. `created` is when it was pulled. */
export function baseImage(lookup: Extract<BaseLookup, { ok: true }>, created: number): Image {
  const { ref, def } = lookup
  const layer: Layer = { id: `sha256:${sha64(`layer base ${ref}`)}`, instruction: `FROM ${ref}`, size: def.size, files: skeleton(def) }
  return { id: `sha256:${sha64(`image base ${ref}`)}`, tags: [ref], layers: [layer], config: baseConfig(def), created, size: def.size }
}

/** Digest a pull or `FROM` line shows for a catalogue image. */
export const baseDigest = (ref: string) => `sha256:${sha64(`digest ${ref}`)}`

export const pullLayerCount = (ref: string): number => {
  const found = findBase(ref)
  return found.ok ? found.def.pullLayers : 1
}

/** Shell a base provides for `docker run -it … bash`: alpine has no bash. */
export const hasBash = (m: { files: Record<string, string> }) => '/bin/bash' in m.files
