// The registry side of the CLI: `docker login`, `push` and `pull` against `world.registry` (the Docker Hub look-alike).
import { current, isDraft } from 'immer'
import { emit, Fail, print, type Ctx } from '../context'
import type { HubRepo, Image, OutputLine } from '../types'
import { baseDigest, baseImage, findBase, pullLayerCount } from './bases'
import { sha64, parseRef, refString, shortId } from './format'
import { ensureEngine, tagImage } from './images'

export const REGISTRY_HOST = 'docker.io'

/** Library images were published a while ago: a fresh pull shows `12 days ago`, not `1 minute ago`. */
const PULLED_AGE = 12 * 86400

/** A plain (non-draft) copy of a value that may be an immer draft. */
export const plain = <T>(value: T): T => (isDraft(value) ? (current(value as never) as T) : value)

const denied = 'denied: requested access to the resource is denied'

// ---- login ----

/** `docker login`: checks the password or an access token against the registry and remembers who is logged in. */
export function login(ctx: Ctx, username: string, secret: string) {
  const user = ctx.world.registry.users[username]
  const token = user?.tokens.find((t) => t.value === secret)
  if (!user || (user.password !== secret && !token)) {
    throw new Fail('Error response from daemon: Get "https://registry-1.docker.io/v2/": unauthorized: incorrect username or password', 1)
  }
  if (token) token.lastUsed = ctx.world.clock
  const engine = ensureEngine(ctx.machine)
  engine.auths[REGISTRY_HOST] = username
  engine.authTokens ??= {}
  if (token) engine.authTokens[REGISTRY_HOST] = token.value
  else delete engine.authTokens[REGISTRY_HOST]
  emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'login', ok: true })
}

export function logout(ctx: Ctx): boolean {
  const engine = ensureEngine(ctx.machine)
  const was = REGISTRY_HOST in engine.auths
  delete engine.auths[REGISTRY_HOST]
  if (engine.authTokens) delete engine.authTokens[REGISTRY_HOST]
  emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'login', ok: false })
  return was
}

/** Who may push: the logged-in user, unless their token was revoked or is read-only. */
function pushingUser(ctx: Ctx): string | null {
  const engine = ensureEngine(ctx.machine)
  const user = engine.auths[REGISTRY_HOST]
  if (!user) return null
  const tokenValue = engine.authTokens?.[REGISTRY_HOST]
  if (!tokenValue) return user
  const token = ctx.world.registry.users[user]?.tokens.find((t) => t.value === tokenValue)
  if (!token || token.scope === 'read') return null
  token.lastUsed = ctx.world.clock
  return user
}

// ---- push ----

const manifestSize = (image: Image) => 700 + 241 * image.layers.length + (parseInt(image.id.slice(7, 11), 16) % 97)
export const manifestDigest = (image: Image) => `sha256:${sha64(`manifest ${image.id}`)}`

/** Layers a push uploads: the ones with content. Empty (metadata) layers are not part of the upload. */
const uploaded = (image: Image) => image.layers.filter((l) => l.size > 0)

/** `docker push user/name[:tag]` */
export function pushImage(ctx: Ctx, ref: string, ownLocal: Image | undefined) {
  const parsed = parseRef(ref)
  const lines: OutputLine[] = []
  if (parsed.implicitTag) lines.push({ text: 'Using default tag: latest' })
  if (!ownLocal) {
    throw new Fail(`The push refers to repository [${REGISTRY_HOST}/${parsed.repo.includes('/') ? parsed.repo : `library/${parsed.repo}`}]\nAn image does not exist locally with the tag: ${parsed.repo}`, 1)
  }
  const image = plain(ownLocal)
  const namespace = parsed.repo.includes('/') ? parsed.repo.split('/')[0] : 'library'
  const name = parsed.repo.includes('/') ? parsed.repo.split('/').slice(1).join('/') : parsed.repo
  lines.push({ text: `The push refers to repository [${REGISTRY_HOST}/${namespace}/${name}]` })
  const user = pushingUser(ctx)
  if (!user || user !== namespace) {
    for (const l of uploaded(image)) lines.push({ text: `${shortId(l.id)}: Preparing` })
    lines.push({ text: denied, tone: 'err' })
    throw new Fail(lines, 1)
  }
  const key = `${namespace}/${name}`
  const repos = ctx.world.registry.repos
  const repo: HubRepo = (repos[key] ??= { namespace, name, private: false, description: '', tags: {}, pulls: 0 })
  const known = new Set(Object.values(repo.tags).flatMap((t) => t.image.layers.map((l) => l.id)))
  for (const l of uploaded(image)) {
    const exists = known.has(l.id) || l === image.layers[0]
    lines.push({ text: `${shortId(l.id)}: ${exists ? 'Layer already exists' : 'Pushed'}` })
  }
  const digest = manifestDigest(image)
  repo.tags[parsed.tag] = { digest, size: image.size, pushed: ctx.world.clock, pusher: user, image: { ...image, tags: [] } }
  lines.push({ text: `${parsed.tag}: digest: ${digest} size: ${manifestSize(image)}` })
  ctx.out.push(...lines)
  emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'push', ref: `${key}:${parsed.tag}`, ok: true })
}

// ---- pull ----

export type PullResult =
  | { ok: true; image: Image; fresh: boolean; digest: string; from: string; layers: string[] }
  | { ok: false; kind: 'repo' | 'tag' | 'denied' }

/** Fetches an image from the library or the registry into the local engine (and tags it). Prints nothing. */
export function pullImage(ctx: Ctx, ref: string): PullResult {
  const parsed = parseRef(ref)
  const engine = ensureEngine(ctx.machine)
  const norm = refString(parsed)
  let image: Image
  let digest: string
  let from: string
  let layers: string[]
  if (!parsed.repo.includes('/')) {
    const base = findBase(norm)
    if (!base.ok) return { ok: false, kind: base.reason === 'unknown-tag' ? 'tag' : 'repo' }
    const existing = Object.values(engine.images).find((i) => i.id === baseImage(base, 0).id)
    image = existing ? plain(existing) : baseImage(base, ctx.world.clock - PULLED_AGE)
    digest = baseDigest(base.ref)
    from = `library/${parsed.repo}`
    layers = Array.from({ length: pullLayerCount(base.ref) }, (_, i) => sha64(`pull ${base.ref} ${i}`).slice(0, 12))
  } else {
    const repo = ctx.world.registry.repos[parsed.repo]
    const viewer = engine.auths[REGISTRY_HOST]
    if (!repo || (repo.private && repo.namespace !== viewer)) return { ok: false, kind: repo ? 'denied' : 'repo' }
    const tag = repo.tags[parsed.tag]
    if (!tag) return { ok: false, kind: 'tag' }
    repo.pulls++
    image = plain(tag.image)
    digest = tag.digest
    from = parsed.repo
    layers = uploaded(image).map((l) => shortId(l.id))
  }
  const fresh = !engine.images[image.id]
  if (fresh) engine.images[image.id] = { ...image, tags: [] }
  tagImage(engine, image.id, norm)
  return { ok: true, image: plain(engine.images[image.id]), fresh, digest, from, layers }
}

/** The message `docker pull` / `docker run` print when a pull fails. */
export function pullError(ref: string, kind: 'repo' | 'tag' | 'denied'): string {
  const parsed = parseRef(ref)
  if (kind === 'tag') return `Error response from daemon: manifest for ${refString(parsed)} not found: manifest unknown: manifest unknown`
  return `Error response from daemon: pull access denied for ${parsed.repo}, repository does not exist or may require 'docker login': ${denied}`
}

/** `docker pull` output; `quiet` only prints the "Unable to find image" lead-in `docker run` shows. */
export function printPull(ctx: Ctx, ref: string, r: Extract<PullResult, { ok: true }>, opts: { lead?: boolean } = {}) {
  const parsed = parseRef(ref)
  if (opts.lead) print(ctx, `Unable to find image '${refString(parsed)}' locally`)
  else if (parsed.implicitTag) print(ctx, 'Using default tag: latest')
  print(ctx, `${parsed.tag}: Pulling from ${r.from}`)
  if (r.fresh) for (const id of r.layers) print(ctx, `${id}: Pull complete`)
  print(ctx, `Digest: ${r.digest}`)
  print(ctx, `Status: ${r.fresh ? 'Downloaded newer image' : 'Image is up to date'} for ${refString(parsed)}`)
  if (!opts.lead) print(ctx, `${REGISTRY_HOST}/${parsed.repo.includes('/') ? parsed.repo : `library/${parsed.repo}`}:${parsed.tag}`)
  emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'pull', ref: refString(parsed), ok: true })
}
