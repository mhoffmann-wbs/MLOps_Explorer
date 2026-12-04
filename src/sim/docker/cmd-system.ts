// Housekeeping and registry commands: `system prune`, `container/image/builder/volume prune`, `volume`, `system df`,
// `login`, `logout`, `push`, `pull`.
import { emit, Fail, print, type Ctx } from '../context'
import type { DockerEngine } from '../types'
import { requireRunning } from './daemon'
import { first, parseOptions, table } from './dockerargs'
import { formatSize, parseRef, refString, shortId } from './format'
import { ensureEngine, engineOf, resolveImage } from './images'
import { login, logout, plain, printPull, pullError, pullImage, pushImage } from './registry'
const confirm = (ctx: Ctx, force: boolean, warning: string) => {
  // The real command asks "Are you sure you want to continue? [y/N]"; the simulation has no keyboard prompt and answers y.
  if (!force) print(ctx, `WARNING! This will remove:\n${warning}\n\nAre you sure you want to continue? [y/N] y`)
}

const PRUNE_SPEC = { bool: ['force', 'all', 'volumes'], value: ['filter'], alias: { f: 'force', a: 'all' } }

/** Layer ids still needed by images that stay. */
const layersInUse = (engine: DockerEngine, keep: (id: string) => boolean) => new Set(Object.values(engine.images).filter((i) => keep(i.id)).flatMap((i) => i.layers.map((l) => l.id)))

interface Removal {
  containers: string[]
  untagged: string[]
  images: string[]
  cache: string[]
  bytes: number
}

/** Removes what a prune takes away and reports it. Containers first, so their images become unused. */
function prune(engine: DockerEngine, what: { containers?: boolean; images?: 'dangling' | 'all'; cache?: boolean; volumes?: boolean }): Removal {
  const out: Removal = { containers: [], untagged: [], images: [], cache: [], bytes: 0 }
  if (what.containers) {
    out.containers = engine.containers.filter((c) => c.status !== 'running').map((c) => c.id)
    engine.containers = engine.containers.filter((c) => c.status === 'running')
  }
  const sizes = new Map<string, number>()
  if (what.images) {
    const used = new Set(engine.containers.map((c) => c.image))
    const doomed = Object.values(engine.images).filter((i) => !used.has(i.id) && (what.images === 'all' || !i.tags.length))
    const remaining = layersInUse(engine, (id) => !doomed.some((d) => d.id === id))
    for (const image of doomed) {
      out.untagged.push(...image.tags)
      out.images.push(image.id)
      for (const l of image.layers) if (!remaining.has(l.id)) sizes.set(l.id, l.size)
      delete engine.images[image.id]
    }
  }
  if (what.cache) {
    const remaining = layersInUse(engine, () => true)
    for (const [key, layer] of Object.entries(engine.cache)) {
      out.cache.push(layer.id)
      if (!remaining.has(layer.id)) sizes.set(layer.id, layer.size)
      delete engine.cache[key]
    }
  }
  out.bytes = [...sizes.values()].reduce((a, b) => a + b, 0)
  return out
}

function report(ctx: Ctx, r: Removal) {
  if (r.containers.length) print(ctx, `Deleted Containers:\n${r.containers.join('\n')}\n`)
  if (r.images.length) {
    const lines = [...r.untagged.map((t) => `untagged: ${t}`), ...r.images.map((id) => `deleted: ${id}`)]
    print(ctx, `Deleted Images:\n${lines.join('\n')}\n`)
  }
  print(ctx, `Total reclaimed space: ${formatSize(r.bytes)}`)
}

export function systemPrune(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('system prune', args, PRUNE_SPEC)
  const all = p.flags.has('all')
  confirm(ctx, p.flags.has('force'), `  - all stopped containers\n  - all networks not used by at least one container\n${p.flags.has('volumes') ? '  - all anonymous volumes not used by at least one container\n' : ''}  - ${all ? 'all images without at least one container associated to them' : 'all dangling images'}${all ? '\n  - all build cache' : ''}`)
  const engine = ensureEngine(ctx.machine)
  const r = prune(engine, { containers: true, images: all ? 'all' : 'dangling', cache: all })
  if (p.flags.has('volumes')) pruneVolumes(ctx)
  report(ctx, r)
  emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'prune', ok: true })
}

export function containerPrune(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('container prune', args, PRUNE_SPEC)
  confirm(ctx, p.flags.has('force'), '  - all stopped containers')
  const r = prune(ensureEngine(ctx.machine), { containers: true })
  if (r.containers.length) print(ctx, `Deleted Containers:\n${r.containers.join('\n')}\n`)
  print(ctx, 'Total reclaimed space: 0B')
  emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'prune', ok: true })
}

export function imagePrune(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('image prune', args, PRUNE_SPEC)
  const all = p.flags.has('all')
  confirm(ctx, p.flags.has('force'), all ? '  - all images without at least one container associated to them' : '  - all dangling images')
  report(ctx, prune(ensureEngine(ctx.machine), { images: all ? 'all' : 'dangling' }))
  emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'prune', ok: true })
}

export function builderPrune(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('builder prune', args, PRUNE_SPEC)
  if (!p.flags.has('force')) print(ctx, 'WARNING! This will remove all dangling build cache. Are you sure you want to continue? [y/N] y')
  const r = prune(ensureEngine(ctx.machine), { cache: true })
  if (r.cache.length) print(ctx, `Deleted build cache objects:\n${r.cache.map(shortId).join('\n')}\n`)
  print(ctx, `Total:  ${formatSize(r.bytes)}`)
  emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'prune', ok: true })
}

export function systemDf(ctx: Ctx) {
  requireRunning(ctx)
  const e = engineOf(ctx.machine)
  const used = new Set(e.containers.map((c) => c.image))
  const images = Object.values(e.images)
  const size = images.reduce((s, i) => s + i.size, 0)
  const reclaim = images.filter((i) => !used.has(i.id)).reduce((s, i) => s + i.size, 0)
  const pct = (a: number, b: number) => (b ? ` (${Math.round((a / b) * 100)}%)` : '')
  const cache = Object.values(e.cache)
  const cacheSize = cache.reduce((s, l) => s + l.size, 0)
  const vols = Object.values(e.volumes)
  const volSize = vols.reduce((s, v) => s + Object.values(v.files).reduce((a, c) => a + c.length, 0), 0)
  const rows = [
    ['TYPE', 'TOTAL', 'ACTIVE', 'SIZE', 'RECLAIMABLE'],
    ['Images', String(images.length), String(used.size), formatSize(size), `${formatSize(reclaim)}${pct(reclaim, size)}`],
    ['Containers', String(e.containers.length), String(e.containers.filter((c) => c.status === 'running').length), '0B', '0B'],
    ['Local Volumes', String(vols.length), String(vols.filter((v) => e.containers.some((c) => c.mounts.some((m) => m.source === v.name))).length), formatSize(volSize), formatSize(volSize)],
    ['Build Cache', String(cache.length), '0', formatSize(cacheSize), formatSize(cacheSize)],
  ]
  for (const line of table(rows)) print(ctx, line)
}

// ---- volumes ----

const volumeInUse = (engine: DockerEngine, name: string) => engine.containers.filter((c) => c.mounts.some((m) => m.kind === 'volume' && m.source === name))

function pruneVolumes(ctx: Ctx) {
  const engine = ensureEngine(ctx.machine)
  const gone = Object.keys(engine.volumes).filter((n) => !volumeInUse(engine, n).length)
  for (const n of gone) delete engine.volumes[n]
  return gone
}

export function volume(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const [sub, ...rest] = args
  const engine = ensureEngine(ctx.machine)
  switch (sub) {
    case 'ls':
    case 'list': {
      const rows = [['DRIVER', 'VOLUME NAME'], ...Object.keys(engine.volumes).map((n) => ['local', n])]
      for (const line of table(rows)) print(ctx, line)
      return
    }
    case 'create': {
      const name = rest.find((a) => !a.startsWith('-'))
      if (!name) throw new Fail('"docker volume create" requires at most 1 argument... give a name, e.g. docker volume create weather-data', 1)
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name)) throw new Fail(`Error response from daemon: create ${name}: "${name}" includes invalid characters for a local volume name, only "[a-zA-Z0-9][a-zA-Z0-9_.-]" are allowed`, 1)
      engine.volumes[name] ??= { name, created: ctx.world.clock, files: {} }
      print(ctx, name)
      return
    }
    case 'rm':
    case 'remove': {
      const names = rest.filter((a) => !a.startsWith('-'))
      if (!names.length) throw new Fail(`"docker volume rm" requires at least 1 argument.\nSee 'docker volume rm --help'.`, 1)
      for (const n of names) {
        if (!engine.volumes[n]) {
          ctx.out.push({ text: `Error response from daemon: get ${n}: no such volume`, tone: 'err' })
          ctx.exitCode = 1
        } else if (volumeInUse(engine, n).length) {
          ctx.out.push({ text: `Error response from daemon: remove ${n}: volume is in use - [${volumeInUse(engine, n).map((c) => c.id).join(', ')}]`, tone: 'err' })
          ctx.exitCode = 1
        } else {
          delete engine.volumes[n]
          print(ctx, n)
        }
      }
      return
    }
    case 'inspect': {
      const docs = rest.filter((a) => !a.startsWith('-')).flatMap((n) => (engine.volumes[n] ? [{ CreatedAt: new Date(engine.volumes[n].created * 1000).toISOString(), Driver: 'local', Mountpoint: `/var/lib/docker/volumes/${n}/_data`, Name: n, Scope: 'local' }] : []))
      print(ctx, JSON.stringify(docs, null, 4))
      return
    }
    case 'prune': {
      const p = parseOptions('volume prune', rest, PRUNE_SPEC)
      confirm(ctx, p.flags.has('force'), '  - all local volumes not used by at least one container')
      const gone = pruneVolumes(ctx)
      if (gone.length) print(ctx, `Deleted Volumes:\n${gone.join('\n')}\n`)
      print(ctx, 'Total reclaimed space: 0B')
      return
    }
    default:
      throw new Fail(`docker volume: '${sub ?? ''}' is not supported in this simulation (try ls, create, rm, inspect, prune)`, 1)
  }
}

// ---- registry ----

export function dockerLogin(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('login', args, { bool: ['password-stdin'], value: ['username', 'password'], alias: { u: 'username', p: 'password' } })
  const server = p.rest[0]
  if (server && !/^(index\.)?docker\.io$|^registry-1\.docker\.io$/.test(server)) throw new Fail(`docker login: ${server} is not supported in this simulation (only Docker Hub)`, 1)
  if (p.flags.has('password-stdin')) throw new Fail('docker login: --password-stdin needs a pipe, which this simulation does not have. Use: docker login -u <username> -p <password-or-token>', 1)
  const username = first(p, 'username')
  const secret = first(p, 'password')
  if (!username || !secret) {
    throw new Fail('docker login would ask for your username and password now, but the simulation has no interactive prompt.\nGive them as options instead:\n  docker login -u <username> -p <password-or-access-token>', 1)
  }
  login(ctx, username, secret)
  print(ctx, 'WARNING! Using --password via the CLI is insecure. Use --password-stdin.', 'hint')
  print(ctx, 'Login Succeeded', 'ok')
}

export function dockerLogout(ctx: Ctx) {
  requireRunning(ctx)
  const was = logout(ctx)
  print(ctx, was ? 'Removing login credentials for https://index.docker.io/v1/' : 'Not logged in to https://index.docker.io/v1/')
}

export function push(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('push', args, { bool: ['all-tags', 'quiet', 'disable-content-trust'], alias: { a: 'all-tags', q: 'quiet' } })
  if (p.flags.has('all-tags')) throw new Fail('docker push: --all-tags is not supported in this simulation', 1)
  if (p.rest.length !== 1) throw new Fail(`"docker push" requires exactly 1 argument.\nSee 'docker push --help'.\n\nUsage:  docker push [OPTIONS] NAME[:TAG]\n\nUpload an image to a registry`, 1)
  const ref = p.rest[0]
  const image = resolveImage(ctx.machine, ref)
  pushImage(ctx, ref, image && image.tags.includes(refString(parseRef(ref))) ? plain(image) : undefined)
}

export function pull(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('pull', args, { bool: ['quiet', 'all-tags', 'disable-content-trust'], value: ['platform'], alias: { q: 'quiet', a: 'all-tags' } })
  if (p.rest.length !== 1) throw new Fail(`"docker pull" requires exactly 1 argument.\nSee 'docker pull --help'.\n\nUsage:  docker pull [OPTIONS] NAME[:TAG|@DIGEST]\n\nDownload an image from a registry`, 1)
  const ref = p.rest[0]
  const r = pullImage(ctx, ref)
  if (!r.ok) throw new Fail(pullError(ref, r.kind), 1)
  printPull(ctx, ref, r)
}
