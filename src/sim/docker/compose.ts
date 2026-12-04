// `docker compose` (a subset): parse `docker-compose.yml` / `compose.yaml`, then `up`, `down`, `ps`, `logs`, `build`,
// `start`, `stop`, `run`. Services are built, created and started in `depends_on` order; names follow Compose v2
// (`<project>-<service>-1`).
import type { Draft } from 'immer'
import { isMap, isScalar, LineCounter, parseDocument } from 'yaml'
import { emit, Fail, print, type Ctx } from '../context'
import { abs, isDir, isFile, mkdirp } from '../shell/fs'
import type { Container, Mount } from '../types'
import { basename, join } from '../util/path'
import { buildImage } from './build'
import { createContainer, resolveCommand, startProcess } from './containers'
import { findContainer, statusText, stopContainer } from './cmd-containers'
import { requireRunning } from './daemon'
import { first, parseOptions, table } from './dockerargs'
import { ago, parseRef, sha64, shortId } from './format'
import { ensureEngine, engineOf, resolveImage } from './images'
import { plain, pullImage } from './registry'
import { splitWords } from './dockerfile'

interface Service {
  name: string
  build?: { context: string; dockerfile?: string; args: Record<string, string> }
  image?: string
  command?: string[]
  volumes: string[]
  environment: Record<string, string>
  ports: string[]
  dependsOn: { name: string; condition: string }[]
  workingDir?: string
  containerName?: string
}

interface Project {
  name: string
  /** Folder of the compose file: relative paths in it start here. */
  dir: string
  file: string
  services: Service[]
  volumes: string[]
}

const FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']
const toPlain = (node: unknown): unknown => (node && typeof (node as { toJSON?: unknown }).toJSON === 'function' ? (node as { toJSON: () => unknown }).toJSON() : node)

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v))
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(str) : [])

/** `KEY: value` or `- KEY=value` forms of `environment:`. */
function envOf(v: unknown): Record<string, string> {
  if (Array.isArray(v)) return Object.fromEntries(v.map(str).map((e) => (e.includes('=') ? [e.slice(0, e.indexOf('=')), e.slice(e.indexOf('=') + 1)] : [e, ''])))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, str(x)]))
  return {}
}

function parseProject(ctx: Ctx, fileArg: string | undefined): Project {
  const m = ctx.machine
  const file = fileArg ? abs(m, fileArg) : FILES.map((f) => join(m.cwd, f)).find((p) => isFile(m, p))
  if (!file || !isFile(m, file)) throw new Fail(fileArg ? `open ${abs(m, fileArg)}: no such file or directory` : 'no configuration file provided: not found', 1)
  const text = m.files[file]
  const lines = new LineCounter()
  const doc = parseDocument(text, { lineCounter: lines })
  if (doc.errors.length) {
    const e = doc.errors[0]
    throw new Fail(`parsing ${file}: yaml: line ${lines.linePos(e.pos[0]).line}: ${e.message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '')}`, 1)
  }
  const root = doc.contents
  if (!isMap(root)) throw new Fail(`${file}: top-level object must be a mapping`, 1)
  const servicesNode = root.get('services', true)
  if (!isMap(servicesNode)) throw new Fail(`validating ${file}: services must be a mapping`, 1)
  const topName = root.get('name')
  const dir = file.slice(0, file.lastIndexOf('/')) || '/'
  const name = (isScalar(root.get('name', true)) ? str(topName) : basename(dir)).toLowerCase().replace(/[^a-z0-9_-]/g, '')
  const services: Service[] = []
  for (const pair of servicesNode.items) {
    const sname = str(isScalar(pair.key) ? pair.key.value : pair.key)
    const def = (toPlain(pair.value) ?? {}) as Record<string, unknown>
    const build = def.build
    const service: Service = {
      name: sname,
      image: def.image === undefined ? undefined : str(def.image),
      command: typeof def.command === 'string' ? splitWords(def.command) : Array.isArray(def.command) ? list(def.command) : undefined,
      volumes: list(def.volumes),
      environment: envOf(def.environment),
      ports: list(def.ports),
      dependsOn: Array.isArray(def.depends_on)
        ? list(def.depends_on).map((n) => ({ name: n, condition: 'service_started' }))
        : Object.entries((def.depends_on ?? {}) as Record<string, { condition?: string }>).map(([n, v]) => ({ name: n, condition: v?.condition ?? 'service_started' })),
      workingDir: def.working_dir === undefined ? undefined : str(def.working_dir),
      containerName: def.container_name === undefined ? undefined : str(def.container_name),
    }
    if (typeof build === 'string') service.build = { context: build, args: {} }
    else if (build && typeof build === 'object') {
      const b = build as { context?: unknown; dockerfile?: unknown; args?: unknown }
      service.build = { context: str(b.context ?? '.'), dockerfile: b.dockerfile === undefined ? undefined : str(b.dockerfile), args: envOf(b.args) }
    }
    if (!service.image && !service.build) throw new Fail(`service "${sname}" has neither an image nor a build context specified: invalid compose project`, 1)
    services.push(service)
  }
  for (const s of services) for (const d of s.dependsOn) if (!services.some((x) => x.name === d.name)) throw new Fail(`service "${s.name}" depends on undefined service "${d.name}": invalid compose project`, 1)
  const volumesNode = root.get('volumes')
  const volumes = volumesNode && typeof (volumesNode as { items?: unknown }).items !== 'undefined' ? Object.keys((toPlain(volumesNode) ?? {}) as object) : []
  return { name, dir, file, services, volumes }
}

/** Services in dependency order; asks for `wanted` (with what they depend on), or all of them. */
function ordered(project: Project, wanted: string[]): Service[] {
  for (const w of wanted) if (!project.services.some((s) => s.name === w)) throw new Fail(`no such service: ${w}`, 1)
  const out: Service[] = []
  const visiting: string[] = []
  const visit = (s: Service) => {
    if (out.includes(s)) return
    if (visiting.includes(s.name)) throw new Fail(`dependency cycle detected: ${[...visiting.slice(visiting.indexOf(s.name)), s.name].join(' -> ')}`, 1)
    visiting.push(s.name)
    for (const d of s.dependsOn) visit(project.services.find((x) => x.name === d.name)!)
    visiting.pop()
    out.push(s)
  }
  for (const s of project.services) if (!wanted.length || wanted.includes(s.name)) visit(s)
  return out
}

const containerName = (project: Project, s: Service) => s.containerName ?? `${project.name}-${s.name}-1`
const imageName = (project: Project, s: Service) => s.image ?? `${project.name}-${s.name}`
const network = (project: Project) => `${project.name}_default`

function mountsOf(ctx: Ctx, project: Project, s: Service): Mount[] {
  return s.volumes.map((spec) => {
    const [source, target, mode] = spec.split(':')
    const readOnly = mode === 'ro' ? { readOnly: true } : {}
    if (source.startsWith('.') || source.startsWith('/') || source.startsWith('~')) {
      const path = source.startsWith('/') ? source : abs({ ...ctx.machine, cwd: project.dir } as typeof ctx.machine, source)
      if (!isDir(ctx.machine, path)) mkdirp(ctx.machine, path)
      return { kind: 'bind' as const, source: path, target, ...readOnly }
    }
    return { kind: 'volume' as const, source: `${project.name}_${source}`, target, ...readOnly }
  })
}

function parsePorts(specs: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const spec of specs) {
    const parts = spec.split('/')[0].split(':')
    out[`${parts[parts.length - 1]}/${spec.split('/')[1] ?? 'tcp'}`] = Number(parts.length > 1 ? parts[parts.length - 2] : parts[0])
  }
  return out
}

/** Builds the service's image when it has `build:` (always with `force`, else only when the image doesn't exist yet). Returns false on failure. */
function ensureImage(ctx: Ctx, project: Project, s: Service, force: boolean): boolean {
  const name = imageName(project, s)
  if (s.build) {
    if (!force && resolveImage(ctx.machine, name)) return true
    const context = abs({ ...ctx.machine, cwd: project.dir } as typeof ctx.machine, s.build.context)
    const r = buildImage(ctx, {
      context,
      dockerfile: s.build.dockerfile ? join(context, s.build.dockerfile) : join(context, 'Dockerfile'),
      dockerfileLabel: s.build.dockerfile ?? 'Dockerfile',
      tags: [name],
      noCache: false,
      buildArgs: s.build.args,
    })
    return r.ok
  }
  if (resolveImage(ctx.machine, name)) return true
  const pulled = pullImage(ctx, name)
  if (!pulled.ok) {
    ctx.out.push({ text: `Error response from daemon: pull access denied for ${parseRef(name).repo}, repository does not exist or may require 'docker login'`, tone: 'err' })
    return false
  }
  return true
}

const row = (kind: string, name: string, state: string, secs: number) => ` ✔ ${kind} ${name}`.padEnd(48) + `${state}`.padEnd(11) + `${secs.toFixed(1)}s`

function runningHeader(ctx: Ctx, lines: string[]) {
  print(ctx, `[+] Running ${lines.length}/${lines.length}`)
  for (const l of lines) print(ctx, l)
}

// ---- up ----

function up(ctx: Ctx, project: Project, args: string[]) {
  const p = parseOptions('compose up', args, { bool: ['detach', 'build', 'no-build', 'force-recreate', 'abort-on-container-exit', 'remove-orphans', 'wait', 'quiet-pull', 'no-color', 'no-recreate'], value: ['scale', 'timeout'], alias: { d: 'detach' } })
  const services = ordered(project, p.rest)
  const engine = ensureEngine(ctx.machine)
  const status: string[] = []
  const exists = engine.containers.some((c) => c.compose?.project === project.name)
  if (!exists) status.push(row('Network', network(project), 'Created', 0.1))
  for (const v of project.volumes) {
    const full = `${project.name}_${v}`
    if (!engine.volumes[full]) {
      engine.volumes[full] = { name: full, created: ctx.world.clock, files: {} }
      status.push(row('Volume', `"${full}"`, 'Created', 0))
    }
  }
  const started: Draft<Container>[] = []
  for (const s of services) {
    if (!ensureImage(ctx, project, s, p.flags.has('build') && !!s.build)) {
      ctx.exitCode = 1
      return
    }
    const image = plain(resolveImage(ctx.machine, imageName(project, s))!)
    const name = containerName(project, s)
    const old = engine.containers.find((c) => c.name === name)
    let state = 'Started'
    if (old && old.image === image.id && !p.flags.has('force-recreate')) {
      if (old.status === 'running') {
        status.push(row('Container', name, 'Running', 0))
        started.push(old)
        continue
      }
    } else if (old) {
      engine.containers = engine.containers.filter((c) => c.id !== old.id)
      state = 'Recreated'
    }
    const c =
      old && state === 'Started'
        ? findContainer(ctx, name)!
        : createContainer(ctx, {
            image,
            imageRef: imageName(project, s),
            argv: resolveCommand(image.config, s.command ?? []),
            name,
            mounts: mountsOf(ctx, project, s),
            env: s.environment,
            ports: parsePorts(s.ports),
            autoRemove: false,
            workdir: s.workingDir,
            compose: { project: project.name, service: s.name },
          })
    const r = startProcess(ctx, c, false)
    started.push(c)
    status.push(row('Container', name, state, 0.2 + (parseInt(c.id.slice(0, 2), 16) % 8) / 10))
    emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'compose', ref: s.name, container: name, ok: r.exit === 0 })
    for (const later of services) {
      const dep = later.dependsOn.find((d) => d.name === s.name)
      if (dep?.condition === 'service_completed_successfully' && r.exit !== 0) {
        runningHeader(ctx, status)
        ctx.out.push({ text: `dependency failed to start: container ${name} exited (${r.exit})`, tone: 'err' })
        ctx.exitCode = 1
        return
      }
    }
  }
  runningHeader(ctx, status)
  if (p.flags.has('detach')) return
  // Without -d, Compose stays attached and streams the services' logs.
  const width = Math.max(...started.map((c) => c.name.length))
  print(ctx, `Attaching to ${started.map((c) => c.name).join(', ')}`)
  for (const c of started) for (const l of plain(c.logs)) ctx.out.push({ ...l, text: `${c.name.padEnd(width)}  | ${l.text}` })
  for (const c of started) if (c.status === 'exited') print(ctx, `${c.name} exited with code ${c.exitCode}`)
}

// ---- down / ps / logs / build / start / stop / run ----

function down(ctx: Ctx, project: Project, args: string[]) {
  const p = parseOptions('compose down', args, { bool: ['volumes', 'remove-orphans'], value: ['rmi', 'timeout'], alias: { v: 'volumes', t: 'timeout' } })
  const engine = ensureEngine(ctx.machine)
  const mine = engine.containers.filter((c) => c.compose?.project === project.name)
  const status: string[] = []
  for (const c of [...mine].reverse()) {
    if (c.status === 'running') {
      stopContainer(ctx, findContainer(ctx, c.id)!)
      status.push(row('Container', c.name, 'Stopped', 0.2))
    }
    status.push(row('Container', c.name, 'Removed', 0))
  }
  engine.containers = engine.containers.filter((c) => c.compose?.project !== project.name)
  if (p.flags.has('volumes')) {
    for (const v of project.volumes) {
      if (engine.volumes[`${project.name}_${v}`]) {
        delete engine.volumes[`${project.name}_${v}`]
        status.push(row('Volume', `${project.name}_${v}`, 'Removed', 0))
      }
    }
  }
  if (mine.length) status.push(row('Network', network(project), 'Removed', 0.1))
  if (status.length) runningHeader(ctx, status)
}

function composePs(ctx: Ctx, project: Project, args: string[]) {
  const p = parseOptions('compose ps', args, { bool: ['all', 'quiet', 'services'], value: ['format', 'filter', 'status'], alias: { a: 'all', q: 'quiet' } })
  let list = engineOf(ctx.machine).containers.filter((c) => c.compose?.project === project.name)
  if (!p.flags.has('all')) list = list.filter((c) => c.status === 'running')
  if (p.flags.has('quiet')) {
    for (const c of list) print(ctx, shortId(c.id))
    return
  }
  const now = ctx.world.clock
  const rows = [['NAME', 'IMAGE', 'COMMAND', 'SERVICE', 'CREATED', 'STATUS', 'PORTS']]
  for (const c of list) {
    const ports = c.status === 'running' ? Object.entries(c.ports).map(([cp, hp]) => `0.0.0.0:${hp}->${cp}`).join(', ') : ''
    const cmd = c.command.join(' ')
    rows.push([c.name, c.imageRef, `"${cmd.length > 20 ? `${cmd.slice(0, 19)}…` : cmd}"`, c.compose!.service, ago(c.created, now), statusText(c, now), ports])
  }
  for (const line of table(rows)) print(ctx, line)
}

function composeLogs(ctx: Ctx, project: Project, args: string[]) {
  const p = parseOptions('compose logs', args, { bool: ['follow', 'timestamps', 'no-color', 'no-log-prefix'], value: ['tail'], alias: { f: 'follow', t: 'timestamps' } })
  const list = engineOf(ctx.machine).containers.filter((c) => c.compose?.project === project.name && (!p.rest.length || p.rest.includes(c.compose.service)))
  const width = Math.max(0, ...list.map((c) => c.name.length))
  for (const c of list) for (const l of c.logs) ctx.out.push({ ...l, text: `${c.name.padEnd(width)}  | ${l.text}` })
}

function composeBuild(ctx: Ctx, project: Project, args: string[]) {
  const p = parseOptions('compose build', args, { bool: ['no-cache', 'pull', 'quiet'], value: ['build-arg'] })
  const todo = ordered(project, p.rest).filter((s) => s.build)
  if (!todo.length) throw new Fail('no services with a build section: nothing to build', 1)
  for (const s of todo) {
    const context = abs({ ...ctx.machine, cwd: project.dir } as typeof ctx.machine, s.build!.context)
    const r = buildImage(ctx, { context, dockerfile: s.build!.dockerfile ? join(context, s.build!.dockerfile) : join(context, 'Dockerfile'), dockerfileLabel: s.build!.dockerfile ?? 'Dockerfile', tags: [imageName(project, s)], noCache: p.flags.has('no-cache'), buildArgs: s.build!.args })
    if (!r.ok) return
  }
}

function composeStartStop(ctx: Ctx, project: Project, args: string[], action: 'start' | 'stop') {
  const services = ordered(project, args.filter((a) => !a.startsWith('-')))
  const status: string[] = []
  for (const s of services) {
    const c = engineOf(ctx.machine).containers.find((x) => x.compose?.project === project.name && x.compose.service === s.name)
    if (!c) continue
    const draft = findContainer(ctx, c.id)!
    if (action === 'stop') stopContainer(ctx, draft)
    else if (draft.status !== 'running') startProcess(ctx, draft, false)
    status.push(row('Container', c.name, action === 'stop' ? 'Stopped' : 'Started', 0.2))
  }
  if (status.length) runningHeader(ctx, status)
}

function composeRun(ctx: Ctx, project: Project, args: string[]) {
  const p = parseOptions('compose run', args, { bool: ['rm', 'detach', 'no-deps', 'interactive', 'tty', 'T'], value: ['name', 'entrypoint', 'user', 'workdir', 'env', 'volume', 'publish'], alias: { d: 'detach', e: 'env', v: 'volume', p: 'publish', w: 'workdir', u: 'user' } }, true)
  const [sname, ...override] = p.rest
  const service = project.services.find((s) => s.name === sname)
  if (!service) throw new Fail(sname ? `no such service: ${sname}` : `"docker compose run" requires at least 1 argument.`, 1)
  if (!ensureImage(ctx, project, service, false)) {
    ctx.exitCode = 1
    return
  }
  const image = plain(resolveImage(ctx.machine, imageName(project, service))!)
  const id = sha64(`run ${ctx.world.clock} ${service.name}`).slice(0, 12)
  const c = createContainer(ctx, {
    image,
    imageRef: imageName(project, service),
    argv: resolveCommand(image.config, override.length ? override : service.command ?? []),
    name: first(p, 'name') ?? `${project.name}-${service.name}-run-${id}`,
    mounts: mountsOf(ctx, project, service),
    env: service.environment,
    ports: {},
    autoRemove: p.flags.has('rm'),
    compose: { project: project.name, service: service.name },
  })
  const r = startProcess(ctx, c, false)
  ctx.out.push(...r.lines)
  ctx.exitCode = r.exit
  if (c.autoRemove && c.status === 'exited') ensureEngine(ctx.machine).containers = ensureEngine(ctx.machine).containers.filter((x) => x.id !== c.id)
  emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'compose', ref: service.name, container: c.name, ok: r.exit === 0 })
}

/** `docker compose <sub> …` and the old `docker-compose <sub> …`. */
export function compose(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  // Global options before the subcommand: -f file, -p name.
  let file: string | undefined
  let name: string | undefined
  const rest = [...args]
  while (rest.length && rest[0].startsWith('-')) {
    const flag = rest.shift()!
    if (flag === '-f' || flag === '--file') file = rest.shift()
    else if (flag === '-p' || flag === '--project-name') name = rest.shift()
    else if (flag === '--help' || flag === '-h') break
    else throw new Fail(`unknown flag: ${flag}\nSee 'docker compose --help'.`, 125)
  }
  const [sub, ...subArgs] = rest
  if (!sub) throw new Fail('Usage:  docker compose [OPTIONS] COMMAND\n\nDefine and run multi-container applications with Docker.\n\nCommands: up, down, ps, logs, build, start, stop, run', 1)
  const supported = ['up', 'down', 'ps', 'logs', 'build', 'start', 'stop', 'run']
  if (!supported.includes(sub)) throw new Fail(`docker compose ${sub}: not supported in this simulation (try ${supported.join(', ')})`, 1)
  const project = parseProject(ctx, file)
  if (name) project.name = name
  switch (sub) {
    case 'up':
      return up(ctx, project, subArgs)
    case 'down':
      return down(ctx, project, subArgs)
    case 'ps':
      return composePs(ctx, project, subArgs)
    case 'logs':
      return composeLogs(ctx, project, subArgs)
    case 'build':
      return composeBuild(ctx, project, subArgs)
    case 'start':
    case 'stop':
      return composeStartStop(ctx, project, subArgs, sub)
    default:
      return composeRun(ctx, project, subArgs)
  }
}
