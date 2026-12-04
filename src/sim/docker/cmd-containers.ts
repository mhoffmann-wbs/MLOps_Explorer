// `docker run`, `ps`, `logs`, `start`, `stop`, `rm`, `exec`: everything about containers.
import type { Draft } from 'immer'
import { emit, Fail, print, type Ctx } from '../context'
import { abs, isDir, isFile, mkdirp } from '../shell/fs'
import type { Container, Mount } from '../types'
import { createContainer, execInside, missingExecutable, planArgv, resolveCommand, startProcess } from './containers'
import { first, parseOptions, table, type Parsed } from './dockerargs'
import { ago, parseRef, refString, shortId, sha64 } from './format'
import { ensureEngine, engineOf, resolveImage } from './images'
import { plain, pullError, pullImage, printPull } from './registry'
import { requireRunning } from './daemon'

type C = Draft<Container>

/** A container by name, full id or unambiguous id prefix. */
export function findContainer(ctx: Ctx, ref: string): C | undefined {
  const containers = ensureEngine(ctx.machine).containers
  const name = ref.replace(/^\//, '')
  return containers.find((c) => c.name === name || c.id === ref) ?? (containers.filter((c) => c.id.startsWith(ref) && ref.length >= 3).length === 1 ? containers.find((c) => c.id.startsWith(ref)) : undefined)
}

const noContainer = (ref: string) => `Error response from daemon: No such container: ${ref}`

// ---- run ----

const RUN_SPEC = {
  bool: ['rm', 'detach', 'interactive', 'tty', 'init', 'privileged'],
  value: ['name', 'volume', 'env', 'publish', 'workdir', 'entrypoint', 'user', 'network', 'restart', 'platform', 'hostname', 'env-file', 'mount', 'memory', 'cpus', 'label', 'pull'],
  alias: { d: 'detach', i: 'interactive', t: 'tty', v: 'volume', e: 'env', p: 'publish', w: 'workdir', u: 'user', h: 'hostname', m: 'memory', l: 'label' },
}

/** `-v host:container[:ro]` or `-v volume:container`. Bind mount folders are created on the host when missing, like Docker does. */
function parseMount(ctx: Ctx, spec: string): Mount {
  const [source, target, mode] = spec.split(':')
  if (target === undefined) return { kind: 'volume', source: sha64(`anonymous ${spec} ${ctx.world.clock}`), target: source }
  if (!target.startsWith('/')) throw new Fail(`docker: Error response from daemon: invalid mount config for type "volume": invalid mount path: '${target}' mount path must be absolute.`, 125)
  const readOnly = mode?.split(',').includes('ro') ? { readOnly: true } : {}
  if (source.startsWith('/') || source.startsWith('~')) {
    const path = abs(ctx.machine, source)
    if (isFile(ctx.machine, path)) throw new Fail(`docker: Error response from daemon: invalid mount config for type "bind": ${path} is a file; mounting single files is not supported in this simulation (mount its folder)`, 125)
    if (!isDir(ctx.machine, path)) mkdirp(ctx.machine, path)
    return { kind: 'bind', source: path, target, ...readOnly }
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(source)) {
    throw new Fail(`docker: Error response from daemon: create ${source}: "${source}" includes invalid characters for a local volume name, only "[a-zA-Z0-9][a-zA-Z0-9_.-]" are allowed. If you intended to pass a host directory, use absolute path.`, 125)
  }
  return { kind: 'volume', source, target, ...readOnly }
}

/** `-p 8000:8000` → { '8000/tcp': 8000 } (container port → host port). */
function parsePorts(specs: string[]): Record<string, number> {
  const ports: Record<string, number> = {}
  for (const s of specs) {
    const [body, proto = 'tcp'] = s.split('/')
    const parts = body.split(':')
    const container = parts[parts.length - 1]
    const host = parts.length > 1 ? parts[parts.length - 2] : container
    ports[`${container}/${proto}`] = Number(host)
  }
  return ports
}

function parseEnv(ctx: Ctx, specs: string[]): Record<string, string> {
  const env: Record<string, string> = {}
  for (const s of specs) {
    const eq = s.indexOf('=')
    if (eq > 0) env[s.slice(0, eq)] = s.slice(eq + 1)
    else if (ctx.machine.env && s in ctx.machine.env) env[s] = ctx.machine.env[s]
  }
  return env
}

/** Local image or a pull (printing the "Unable to find image" lead-in). Throws docker's error when it can't be pulled. */
function imageForRun(ctx: Ctx, ref: string, command: string) {
  const local = resolveImage(ctx.machine, ref)
  if (local) return plain(local)
  const parsed = parseRef(ref)
  const pulled = pullImage(ctx, ref)
  if (!pulled.ok) {
    throw new Fail([{ text: `Unable to find image '${refString(parsed)}' locally` }, { text: `docker: ${pullError(ref, pulled.kind)}.`, tone: 'err' }, { text: `See 'docker ${command} --help'.`, tone: 'err' }], 125)
  }
  printPull(ctx, ref, pulled, { lead: true })
  return pulled.image
}

export function run(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('run', args, RUN_SPEC, true)
  for (const unsupported of ['env-file', 'mount', 'network']) if (p.values[unsupported]) throw new Fail(`docker: --${unsupported} is not supported in this simulation`, 125)
  const [ref, ...override] = p.rest
  if (!ref) throw new Fail(`docker: "docker run" requires at least 1 argument.\nSee 'docker run --help'.`, 125)
  const name = first(p, 'name')
  if (name !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(name)) throw new Fail(`docker: Error response from daemon: Invalid container name (${name}), only [a-zA-Z0-9][a-zA-Z0-9_.-] are allowed.`, 125)
  const mounts = (p.values.volume ?? []).map((v) => parseMount(ctx, v))
  const image = imageForRun(ctx, ref, 'run')
  const entrypoint = first(p, 'entrypoint')
  const config = entrypoint === undefined ? image.config : { ...image.config, entrypoint: [entrypoint] }
  const argv = resolveCommand(config, override)
  if (!argv.length) throw new Fail('docker: Error response from daemon: no command specified.', 125)
  const c = createContainer(ctx, {
    image,
    imageRef: ref,
    argv,
    name,
    mounts,
    env: parseEnv(ctx, p.values.env ?? []),
    ports: parsePorts(p.values.publish ?? []),
    autoRemove: p.flags.has('rm'),
    workdir: first(p, 'workdir'),
    user: first(p, 'user'),
  })
  const detach = p.flags.has('detach')
  const tty = p.flags.has('tty') || p.flags.has('interactive')
  const r = startProcess(ctx, c, tty)
  const note = (ok: boolean) => emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'run', ref: refString(parseRef(ref)), container: c.name, ok })
  if (r.missing) {
    ctx.out.push({ text: missingExecutable(r.missing), tone: 'err' }, { text: "See 'docker run --help'.", tone: 'err' })
    ctx.exitCode = 127
    note(false)
    return
  }
  if (detach) {
    print(ctx, c.id)
    note(true)
    return finishRun(ctx, c)
  }
  if (r.interactive) {
    ctx.machine.attached = c.id
    ctx.machine.attachedMain = true
    note(true)
    return
  }
  ctx.out.push(...r.lines)
  if (r.longRunning) print(ctx, `(the process keeps running; in this simulation the terminal returns at once. See it with docker ps, stop it with docker stop ${c.name})`, 'muted')
  ctx.exitCode = r.exit
  note(r.exit === 0)
  finishRun(ctx, c)
}

/** `--rm` containers disappear as soon as their process has exited. */
function finishRun(ctx: Ctx, c: C) {
  if (c.autoRemove && c.status === 'exited') {
    const engine = ensureEngine(ctx.machine)
    engine.containers = engine.containers.filter((x) => x.id !== c.id)
  }
}

// ---- ps ----

const PS_SPEC = { bool: ['all', 'quiet', 'no-trunc', 'latest', 'size'], value: ['filter', 'format', 'last'], alias: { a: 'all', q: 'quiet', l: 'latest', s: 'size', f: 'filter', n: 'last' } }

const truncate = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** `Up 2 minutes`, `Exited (0) 2 minutes ago`, `Created`. */
export function statusText(c: Container, now: number): string {
  if (c.status === 'created') return 'Created'
  if (c.status === 'running') return `Up ${ago(c.started ?? c.created, now).replace(/ ago$/, '')}`
  return `Exited (${c.exitCode}) ${ago(c.finished ?? c.created, now)}`
}

const portsText = (c: Container) =>
  c.status === 'running'
    ? Object.entries(c.ports)
        .flatMap(([container, host]) => [`0.0.0.0:${host}->${container}`, `:::${host}->${container}`])
        .join(', ')
    : ''

export function ps(ctx: Ctx, args: string[], psAlias = false) {
  requireRunning(ctx)
  const p = parseOptions(psAlias ? 'container ls' : 'ps', args, PS_SPEC)
  if (p.values.format || p.flags.has('size')) throw new Fail("docker: --format and --size are not supported in this simulation", 125)
  const engine = engineOf(ctx.machine)
  let list = [...engine.containers].reverse()
  if (!p.flags.has('all')) list = list.filter((c) => c.status === 'running')
  for (const f of p.values.filter ?? []) {
    const [key, value] = f.split('=')
    if (key === 'name') list = list.filter((c) => c.name.includes(value))
    else if (key === 'status') list = list.filter((c) => c.status === value)
    else throw new Fail(`docker: --filter ${key}=… is not supported in this simulation (use name= or status=)`, 125)
  }
  if (p.flags.has('latest')) list = list.slice(0, 1)
  if (p.values.last) list = list.slice(0, Number(p.values.last[0]))
  if (p.flags.has('quiet')) {
    for (const c of list) print(ctx, p.flags.has('no-trunc') ? c.id : shortId(c.id))
    return
  }
  const now = ctx.world.clock
  const rows = [['CONTAINER ID', 'IMAGE', 'COMMAND', 'CREATED', 'STATUS', 'PORTS', 'NAMES']]
  for (const c of list) rows.push([shortId(c.id), c.imageRef, `"${truncate(c.command.join(' '), 20)}"`, ago(c.created, now), statusText(c, now), portsText(c), c.name])
  for (const line of table(rows)) print(ctx, line)
}

// ---- logs ----

export function logs(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('logs', args, { bool: ['follow', 'timestamps', 'details'], value: ['tail', 'since', 'until'], alias: { f: 'follow', t: 'timestamps', n: 'tail' } })
  const ref = p.rest[0]
  if (!ref) throw new Fail(`"docker logs" requires exactly 1 argument.\nSee 'docker logs --help'.`, 1)
  const c = findContainer(ctx, ref)
  if (!c) throw new Fail(noContainer(ref), 1)
  const lines = plain(c.logs)
  const tail = p.values.tail?.[0]
  ctx.out.push(...(tail && tail !== 'all' ? lines.slice(-Number(tail)) : lines))
}

// ---- start / stop / rm ----

/** Runs `fn` for every container named in `refs`; unknown ones print an error and make the exit code 1 (the rest still happen). */
function eachContainer(ctx: Ctx, refs: string[], fn: (c: C, ref: string) => void) {
  if (!refs.length) throw new Fail('"docker" requires at least 1 argument.', 1)
  for (const ref of refs) {
    const c = findContainer(ctx, ref)
    if (!c) {
      ctx.out.push({ text: noContainer(ref), tone: 'err' })
      ctx.exitCode = 1
    } else fn(c, ref)
  }
}

export function start(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('start', args, { bool: ['attach', 'interactive'], alias: { a: 'attach', i: 'interactive' } })
  eachContainer(ctx, p.rest, (c, ref) => {
    if (c.status === 'running') return print(ctx, ref)
    const r = startProcess(ctx, c, p.flags.has('interactive'))
    emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'run', container: c.name, ok: r.exit === 0 })
    if (r.interactive && p.flags.has('interactive')) {
      ctx.machine.attached = c.id
      ctx.machine.attachedMain = true
      return
    }
    if (p.flags.has('attach')) ctx.out.push(...r.lines)
    else print(ctx, ref)
    finishRun(ctx, c)
  })
}

/** Stops a running container: exit code 137 (killed), like a process that ignores SIGTERM as PID 1. */
export function stopContainer(ctx: Ctx, c: C) {
  if (c.status !== 'running') return
  c.status = 'exited'
  c.exitCode = 137
  c.finished = ctx.world.clock
  if (ctx.machine.attached === c.id) {
    delete ctx.machine.attached
    delete ctx.machine.attachedMain
  }
  emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'stop', container: c.name, ok: true })
}

export function stop(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('stop', args, { value: ['time', 'signal'], alias: { t: 'time', s: 'signal' } })
  eachContainer(ctx, p.rest, (c, ref) => {
    stopContainer(ctx, c)
    finishRun(ctx, c)
    print(ctx, ref)
  })
}

export function restart(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('restart', args, { value: ['time'], alias: { t: 'time' } })
  eachContainer(ctx, p.rest, (c, ref) => {
    stopContainer(ctx, c)
    startProcess(ctx, c, false)
    print(ctx, ref)
  })
}

export function rm(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p = parseOptions('rm', args, { bool: ['force', 'volumes', 'link'], alias: { f: 'force', v: 'volumes', l: 'link' } })
  const engine = ensureEngine(ctx.machine)
  if (!p.rest.length) throw new Fail(`"docker rm" requires at least 1 argument.\nSee 'docker rm --help'.`, 1)
  for (const ref of p.rest) {
    const c = findContainer(ctx, ref)
    if (!c) {
      if (!p.flags.has('force')) {
        ctx.out.push({ text: noContainer(ref), tone: 'err' })
        ctx.exitCode = 1
      }
      continue
    }
    if (c.status === 'running' && !p.flags.has('force')) {
      ctx.out.push({ text: `Error response from daemon: cannot remove container "/${c.name}": container is running: stop the container before removing or force remove`, tone: 'err' })
      ctx.exitCode = 1
      continue
    }
    stopContainer(ctx, c)
    const id = c.id
    engine.containers = engine.containers.filter((x) => x.id !== id)
    emit(ctx, { type: 'docker', machine: ctx.machine.id, action: 'rm', container: c.name, ok: true })
    print(ctx, ref)
  }
}

// ---- exec ----

export function dockerExec(ctx: Ctx, args: string[]) {
  requireRunning(ctx)
  const p: Parsed = parseOptions('exec', args, { bool: ['interactive', 'tty', 'detach', 'privileged'], value: ['workdir', 'env', 'user'], alias: { i: 'interactive', t: 'tty', d: 'detach', w: 'workdir', e: 'env', u: 'user' } }, true)
  const [ref, ...argv] = p.rest
  if (!ref || !argv.length) throw new Fail(`"docker exec" requires at least 2 arguments.\nSee 'docker exec --help'.`, 1)
  if (p.flags.has('detach')) throw new Fail('docker exec: --detach is not supported in this simulation', 125)
  const c = findContainer(ctx, ref)
  if (!c) throw new Fail(noContainer(ref), 1)
  if (c.status !== 'running') throw new Fail(`Error response from daemon: container ${c.id} is not running`, 1)
  const plan = planArgv(plain(c.fs), argv)
  const tty = p.flags.has('tty') || p.flags.has('interactive')
  if (plan.kind === 'missing') throw new Fail(`OCI runtime exec failed: exec failed: unable to start container process: exec: "${plan.cmd}": executable file not found in $PATH: unknown`, 126)
  if (plan.kind === 'shell') {
    if (!tty) return
    ctx.machine.attached = c.id
    delete ctx.machine.attachedMain
    return
  }
  if (plan.kind !== 'line') return
  const env: Record<string, string> = {}
  for (const e of p.values.env ?? []) env[e.slice(0, e.indexOf('='))] = e.slice(e.indexOf('=') + 1)
  const r = execInside(ctx, c, plan.line, { workdir: first(p, 'workdir'), env, keepCwd: false })
  ctx.out.push(...r.lines)
  ctx.exitCode = r.exit
}
