// Image commands: `build`, `images`, `rmi`, `tag`, `history`, `inspect`.
import type { Draft } from 'immer'
import { emit, Fail, print, type Ctx } from '../context'
import { abs } from '../shell/fs'
import type { Container, DockerEngine, Image } from '../types'
import { join } from '../util/path'
import { buildImage } from './build'
import { requireRunning } from './daemon'
import { first, parseOptions, table } from './dockerargs'
import { ago, formatSize, parseRef, refString, shortId, validRepo } from './format'
import { ensureEngine, engineOf, imageRows, resolveImage, tagImage } from './images'
import { plain } from './registry'

// ---- build ----

const BUILD_SPEC = {
  bool: ['no-cache', 'pull', 'quiet', 'rm', 'load', 'push'],
  value: ['tag', 'file', 'target', 'build-arg', 'progress', 'platform', 'cache-from', 'cache-to', 'label', 'network', 'output', 'iidfile'],
  alias: { t: 'tag', f: 'file', q: 'quiet' },
}

/** `docker build` / `docker buildx build` */
export function build(ctx: Ctx, args: string[]) {
  requireRunning(ctx, 'ERROR: ')
  const p = parseOptions('buildx build', args, BUILD_SPEC)
  if (p.flags.has('push') || p.values.output) throw new Fail('ERROR: --push and --output are not supported in this simulation (use docker push after the build)', 1)
  if (p.rest.length !== 1) throw new Fail(`ERROR: "docker buildx build" requires exactly 1 argument.\nSee 'docker buildx build --help'.\n\nUsage:  docker buildx build [OPTIONS] PATH | URL | -\n\nStart a build`, 1)
  const [contextArg] = p.rest
  if (contextArg === '-' || /^(https?|git):\/\//.test(contextArg)) throw new Fail('ERROR: only a local build context folder is supported in this simulation', 1)
  const m = ctx.machine
  const context = abs(m, contextArg)
  const file = first(p, 'file')
  const tags = p.values.tag ?? []
  for (const t of tags) if (!validRepo(parseRef(t).repo)) throw new Fail(`ERROR: invalid tag "${t}": invalid reference format`, 1)
  const buildArgs = Object.fromEntries((p.values['build-arg'] ?? []).map((a) => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]))
  buildImage(ctx, {
    context,
    dockerfile: file ? abs(m, file) : join(context, 'Dockerfile'),
    dockerfileLabel: file ?? 'Dockerfile',
    tags,
    noCache: p.flags.has('no-cache'),
    target: first(p, 'target'),
    buildArgs,
  })
}

// ---- images ----

export function images(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('images', args, { bool: ['all', 'quiet', 'no-trunc', 'digests'], value: ['filter', 'format'], alias: { a: 'all', q: 'quiet', f: 'filter' } })
  if (p.values.format || p.values.filter || p.flags.has('digests')) throw new Fail('docker images: --format, --filter and --digests are not supported in this simulation', 125)
  const want = p.rest[0] ? parseRef(p.rest[0]) : null
  const rows = imageRows(ctx.machine).filter((r) => !want || (r.repository === want.repo && (want.implicitTag || r.tag === want.tag)))
  if (p.flags.has('quiet')) {
    for (const r of rows) print(ctx, p.flags.has('no-trunc') ? r.image.id : shortId(r.image.id))
    return
  }
  const now = ctx.world.clock
  const out = [['REPOSITORY', 'TAG', 'IMAGE ID', 'CREATED', 'SIZE']]
  for (const r of rows) out.push([r.repository, r.tag, shortId(r.image.id), ago(r.image.created, now), formatSize(r.image.size)])
  for (const line of table(out)) print(ctx, line)
}

// ---- rmi / tag ----

const usedBy = (engine: Draft<DockerEngine> | DockerEngine, image: Image) => (engine.containers as readonly Container[]).filter((c) => c.image === image.id)

export function rmi(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('rmi', args, { bool: ['force', 'no-prune'], alias: { f: 'force' } })
  const engine = ensureEngine(ctx.machine)
  if (!p.rest.length) throw new Fail(`"docker rmi" requires at least 1 argument.\nSee 'docker rmi --help'.`, 1)
  const force = p.flags.has('force')
  const err = (text: string) => {
    ctx.out.push({ text, tone: 'err' })
    ctx.exitCode = 1
  }
  for (const ref of p.rest) {
    const found = resolveImage(ctx.machine, ref)
    if (!found) {
      err(`Error response from daemon: No such image: ${ref}`)
      continue
    }
    const image = engine.images[found.id]
    const users = usedBy(engine, image)
    const norm = refString(parseRef(ref))
    const byTag = image.tags.includes(norm)
    if (!byTag) {
      // Removing by id: every tag goes with the image.
      if (image.tags.length > 1 && !force) {
        err(`Error response from daemon: conflict: unable to delete ${shortId(image.id)} (must be forced) - image is referenced in multiple repositories`)
        continue
      }
      if (users.length && !force) {
        err(`Error response from daemon: conflict: unable to delete ${shortId(image.id)} (cannot be forced) - image is being used by ${users[0].status === 'running' ? 'running' : 'stopped'} container ${shortId(users[0].id)}`)
        continue
      }
      for (const t of image.tags) print(ctx, `Untagged: ${t}`)
      image.tags = []
    } else {
      if (users.length && image.tags.length === 1 && !force) {
        err(`Error response from daemon: conflict: unable to remove repository reference "${ref}" (must force) - container ${shortId(users[0].id)} is using its referenced image ${shortId(image.id)}`)
        continue
      }
      image.tags = image.tags.filter((t) => t !== norm)
      print(ctx, `Untagged: ${norm}`)
    }
    if (!image.tags.length && !users.length) {
      print(ctx, `Deleted: ${image.id}`)
      delete engine.images[image.id]
    }
    emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'rmi', ref, ok: true })
  }
}

export function tag(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  if (args.length !== 2) throw new Fail(`"docker tag" requires exactly 2 arguments.\nSee 'docker tag --help'.\n\nUsage:  docker tag SOURCE_IMAGE[:TAG] TARGET_IMAGE[:TAG]\n\nCreate a tag TARGET_IMAGE that refers to SOURCE_IMAGE`, 1)
  const [src, dst] = args
  const image = resolveImage(ctx.machine, src)
  if (!image) throw new Fail(`Error response from daemon: No such image: ${refString(parseRef(src))}`, 1)
  if (!validRepo(parseRef(dst).repo)) throw new Fail(`Error parsing reference: "${dst}" is not a valid repository/tag: invalid reference format`, 1)
  tagImage(ensureEngine(ctx.machine), image.id, dst)
  emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'tag', ref: refString(parseRef(dst)), ok: true })
}

// ---- history / inspect ----

const createdBy = (instruction: string) => (instruction.startsWith('RUN ') ? `RUN /bin/sh -c ${instruction.slice(4)} # buildkit` : /^(COPY|ADD) /.test(instruction) ? `${instruction} # buildkit` : instruction)

export function history(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('history', args, { bool: ['no-trunc', 'quiet', 'human'], alias: { q: 'quiet', H: 'human' } })
  const ref = p.rest[0]
  if (!ref) throw new Fail(`"docker history" requires exactly 1 argument.\nSee 'docker history --help'.`, 1)
  const image = resolveImage(ctx.machine, ref)
  if (!image) throw new Fail(`Error response from daemon: No such image: ${ref}`, 1)
  const now = ctx.world.clock
  const rows = [['IMAGE', 'CREATED', 'CREATED BY', 'SIZE', 'COMMENT']]
  plain(image).layers.slice().reverse().forEach((l, i) => {
    const text = createdBy(l.instruction)
    rows.push([i === 0 ? shortId(image.id) : '<missing>', ago(image.created, now), p.flags.has('no-trunc') || text.length <= 45 ? text : `${text.slice(0, 44)}…`, formatSize(l.size), l.instruction.startsWith('RUN ') || l.instruction.startsWith('COPY ') ? 'buildkit.dockerfile.v0' : ''])
  })
  for (const line of table(rows)) print(ctx, line)
}

const iso = (seconds: number) => new Date(seconds * 1000).toISOString()

export function inspect(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('inspect', args, { bool: ['size'], value: ['format', 'type'], alias: { f: 'format' } })
  if (p.values.format) throw new Fail('docker inspect: --format is not supported in this simulation (the full JSON is shown)', 1)
  if (!p.rest.length) throw new Fail(`"docker inspect" requires at least 1 argument.\nSee 'docker inspect --help'.`, 1)
  const engine = engineOf(ctx.machine)
  const docs: unknown[] = []
  for (const ref of p.rest) {
    const image = resolveImage(ctx.machine, ref)
    const c = engine.containers.find((x) => x.name === ref.replace(/^\//, '') || x.id.startsWith(ref))
    if (c && !(image && ref.includes(':'))) {
      docs.push({
        Id: c.id,
        Created: iso(c.created),
        Path: c.command[0],
        Args: c.command.slice(1),
        State: { Status: c.status, Running: c.status === 'running', ExitCode: c.exitCode },
        Image: c.image,
        Name: `/${c.name}`,
        Mounts: c.mounts.map((mo) => ({ Type: mo.kind, Source: mo.source, Destination: mo.target, RW: !mo.readOnly })),
        Config: { Hostname: shortId(c.id), User: c.fs.user === 'root' ? '' : c.fs.user, WorkingDir: c.fs.cwd, Cmd: c.command, Image: c.imageRef },
        NetworkSettings: { Ports: Object.fromEntries(Object.entries(c.ports).map(([k, v]) => [k, [{ HostIp: '0.0.0.0', HostPort: String(v) }]])) },
      })
    } else if (image) {
      docs.push({
        Id: image.id,
        RepoTags: image.tags,
        Created: iso(image.created),
        Architecture: 'arm64',
        Os: 'linux',
        Size: image.size,
        Config: {
          User: image.config.user ?? '',
          Cmd: image.config.cmd,
          Entrypoint: image.config.entrypoint,
          WorkingDir: image.config.workdir,
          Env: Object.entries(image.config.env).map(([k, v]) => `${k}=${v}`),
          ExposedPorts: Object.fromEntries(image.config.exposed.map((e) => [e, {}])),
          Labels: image.config.labels ?? null,
        },
        RootFS: { Type: 'layers', Layers: image.layers.filter((l) => l.size > 0).map((l) => l.id) },
      })
    } else {
      ctx.out.push({ text: `Error: No such object: ${ref}`, tone: 'err' })
      ctx.exitCode = 1
    }
  }
  print(ctx, JSON.stringify(docs, null, 4))
}
