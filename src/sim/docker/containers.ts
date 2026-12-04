// Containers: creating one from an image, running its process through `exec()` on its own filesystem, and keeping
// bind mounts and volumes in sync with the host (files written under a mount appear on the laptop).
import { produce, type Draft } from 'immer'
import { emit, Fail, type Ctx } from '../context'
import { mkdirp, writeFile } from '../shell/fs'
import type { Container, Image, ImageConfig, Machine, Mount, OutputLine } from '../types'
import { sha64, shortId } from './format'
import { ensureEngine, filesUnder, imageMachine } from './images'
import { resolveUser, unknownUser } from './users'
import { plain } from './registry'
import { containerMissing } from './shellrules'
import { createWorld, exec } from '../world'
import { isInside } from '../util/path'

const ADJECTIVES = ['admiring', 'brave', 'clever', 'dazzling', 'eager', 'focused', 'gifted', 'happy', 'jolly', 'keen', 'laughing', 'modest', 'nifty', 'optimistic', 'peaceful', 'quirky', 'relaxed', 'serene', 'trusting', 'vibrant']
const SCIENTISTS = ['curie', 'turing', 'lovelace', 'hopper', 'franklin', 'noether', 'darwin', 'goodall', 'bohr', 'ride', 'johnson', 'meitner', 'tesla', 'hawking', 'kepler', 'mirzakhani', 'sagan', 'payne', 'ramanujan', 'liskov']

/** A deterministic `adjective_scientist` name that no container uses yet. */
export function randomName(seed: string, taken: Set<string>): string {
  for (let i = 0; ; i++) {
    const h = sha64(`${seed} ${i}`)
    const name = `${ADJECTIVES[parseInt(h.slice(0, 4), 16) % ADJECTIVES.length]}_${SCIENTISTS[parseInt(h.slice(4, 8), 16) % SCIENTISTS.length]}`
    if (!taken.has(name)) return name
  }
}

export interface ContainerSpec {
  image: Image
  /** The reference as the user typed it. */
  imageRef: string
  argv: string[]
  name?: string
  mounts: Mount[]
  env: Record<string, string>
  ports: Record<string, number>
  autoRemove: boolean
  workdir?: string
  /** `-u`: overrides the image's USER. */
  user?: string
  compose?: Container['compose']
}

/** The command a container runs: the entrypoint followed by the command (an override, else the image's CMD). */
export function resolveCommand(config: ImageConfig, override: string[]): string[] {
  const cmd = override.length ? override : (config.cmd ?? [])
  return [...(config.entrypoint ?? []), ...cmd]
}

/** Creates a container (status `created`) with its own copy of the image's filesystem. Mount sources must already be validated. */
export function createContainer(ctx: Ctx, spec: ContainerSpec): Draft<Container> {
  const engine = ensureEngine(ctx.machine)
  const taken = new Set(engine.containers.map((c) => c.name))
  if (spec.name && taken.has(spec.name)) {
    const other = engine.containers.find((c) => c.name === spec.name)!
    throw new Fail(`docker: Error response from daemon: Conflict. The container name "/${spec.name}" is already in use by container "${other.id}". You have to remove (or rename) that container to be able to reuse that name.`, 125)
  }
  const id = sha64(`container ${ctx.world.clock} ${engine.containers.length} ${spec.image.id} ${spec.name ?? ''} ${spec.argv.join(' ')}`)
  const name = spec.name ?? randomName(id, taken)
  const user = spec.user ?? spec.image.config.user
  const config: ImageConfig = {
    ...plain(spec.image.config),
    workdir: spec.workdir ?? spec.image.config.workdir,
    env: { ...spec.image.config.env, ...spec.env },
    ...(user !== undefined ? { user } : {}),
  }
  const fs = imageMachine(plain(spec.image.layers), config, { id: 'ctr', host: shortId(id), label: name })
  if (user !== undefined && !resolveUser(user, fs.files)) throw new Fail(`docker: Error response from daemon: ${unknownUser(user)}`, 126)
  engine.containers.push({
    id,
    name,
    image: spec.image.id,
    imageRef: spec.imageRef,
    command: spec.argv,
    status: 'created',
    exitCode: 0,
    created: ctx.world.clock,
    logs: [],
    mounts: spec.mounts,
    ports: spec.ports,
    autoRemove: spec.autoRemove,
    ...(spec.compose ? { compose: spec.compose } : {}),
    fs,
  })
  // A named volume that doesn't exist yet starts out with whatever the image has at the mount target.
  for (const mount of spec.mounts) {
    if (mount.kind !== 'volume' || engine.volumes[mount.source]) continue
    const files = Object.fromEntries(filesUnder(fs.files, mount.target).map((p) => [p.slice(mount.target.length + 1), fs.files[p]]))
    engine.volumes[mount.source] = { name: mount.source, created: ctx.world.clock, files }
  }
  return engine.containers[engine.containers.length - 1]
}

// ---- bind mounts and volumes ----

/** What a mount shows inside the container: folder files relative to the source. */
function mountContent(ctx: Ctx, mount: Mount): { files: Record<string, string>; dirs: string[] } {
  if (mount.kind === 'volume') return { files: plain(ensureEngine(ctx.machine).volumes[mount.source]?.files ?? {}), dirs: [] }
  const m = plain(ctx.machine)
  const prefix = `${mount.source}/`
  const files = Object.fromEntries(Object.entries(m.files).filter(([p]) => p.startsWith(prefix)).map(([p, c]) => [p.slice(prefix.length), c]))
  const dirs = Object.keys(m.dirs).filter((d) => d.startsWith(prefix)).map((d) => d.slice(prefix.length))
  return { files, dirs }
}

/** Host (or volume) → container: the mount target shows the source's files and hides what the image had there. */
function syncIn(ctx: Ctx, mounts: Mount[], fs: Machine): Machine {
  if (!mounts.length) return fs
  return produce(fs, (d) => {
    for (const mount of mounts) {
      const { files, dirs } = mountContent(ctx, mount)
      for (const p of filesUnder(d.files, mount.target)) delete d.files[p]
      for (const dir of Object.keys(d.dirs)) if (isInside(dir, mount.target) && dir !== mount.target) delete d.dirs[dir]
      mkdirp(d, mount.target)
      for (const dir of dirs) mkdirp(d, `${mount.target}/${dir}`)
      for (const [rel, content] of Object.entries(files)) writeFile(d, `${mount.target}/${rel}`, content)
    }
  })
}

/** Container → host (or volume): what the process left under a mount target is written back. */
function syncOut(ctx: Ctx, mounts: Mount[], fs: Machine) {
  const engine = ensureEngine(ctx.machine)
  for (const mount of mounts) {
    if (mount.readOnly) continue
    const inside = Object.fromEntries(filesUnder(fs.files, mount.target).map((p) => [p.slice(mount.target.length + 1), fs.files[p]]))
    if (mount.kind === 'volume') {
      if (engine.volumes[mount.source]) engine.volumes[mount.source].files = inside
      continue
    }
    const host = ctx.machine
    for (const path of Object.keys(host.files)) if (path.startsWith(`${mount.source}/`) && !(path.slice(mount.source.length + 1) in inside)) delete host.files[path]
    for (const [rel, content] of Object.entries(inside)) {
      const path = `${mount.source}/${rel}`
      if (host.files[path] === content) continue
      writeFile(host, path, content)
      emit(ctx, { type: 'file-written', machine: host.id, path })
    }
  }
}

// ---- running a process ----

export interface ProcessResult {
  exit: number
  lines: OutputLine[]
  /** The process is a shell that should stay open (`-it … sh`). */
  interactive: boolean
  /** The process keeps running (`sleep infinity`, `python -m http.server`): the container stays `running`. */
  longRunning: boolean
  /** The executable doesn't exist in the image. */
  missing?: string
}

const SHELLS = new Set(['sh', 'bash', 'ash', '/bin/sh', '/bin/bash', '/bin/ash'])
const quote = (arg: string) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`)

/** Does the process run forever, like a server or `sleep infinity`? */
function isLongRunning(argv: string[]): boolean {
  const [cmd, ...rest] = argv
  if (cmd === 'sleep') return true
  if (cmd === 'tail') return rest.includes('-f')
  return (cmd === 'python' || cmd === 'python3') && rest[0] === '-m' && rest[1] === 'http.server'
}

export type Plan =
  | { kind: 'none' }
  | { kind: 'line'; line: string }
  | { kind: 'shell' }
  | { kind: 'long'; log: OutputLine[] }
  | { kind: 'missing'; cmd: string }

/** Decides what an argv means in a container: a shell line to execute, an interactive shell, a server, or a missing executable. */
export function planArgv(fs: Machine, argv: string[]): Plan {
  const [cmd, ...rest] = argv
  if (!cmd) return { kind: 'none' }
  if (SHELLS.has(cmd)) return rest[0] === '-c' ? { kind: 'line', line: rest[1] ?? '' } : { kind: 'shell' }
  if (isLongRunning(argv)) {
    const port = rest[2] ?? '8000'
    return { kind: 'long', log: cmd.startsWith('python') ? [{ text: `Serving HTTP on 0.0.0.0 port ${port} (http://0.0.0.0:${port}/) ...` }] : [] }
  }
  const name = cmd.includes('/') ? cmd.slice(cmd.lastIndexOf('/') + 1) : cmd
  if (containerMissing(fs, name)) return { kind: 'missing', cmd }
  return { kind: 'line', line: [name, ...rest].map(quote).join(' ') }
}

/** Runs one argv on a container machine; returns the new machine. A bare shell is interactive only with a terminal. */
export function runArgv(fs: Machine, argv: string[], tty: boolean): ProcessResult & { fs: Machine } {
  const plan = planArgv(fs, argv)
  const none = { exit: 0, lines: [] as OutputLine[], interactive: false, longRunning: false, fs }
  switch (plan.kind) {
    case 'line':
      return runLine(fs, plan.line)
    case 'shell':
      return { ...none, interactive: tty }
    case 'long':
      return { ...none, lines: plan.log, longRunning: true }
    case 'missing':
      return { ...none, exit: 127, missing: plan.cmd }
    default:
      return none
  }
}

/** Executes a shell line on the container machine through the real `exec()`. */
function runLine(fs: Machine, line: string): ProcessResult & { fs: Machine } {
  const result = exec(createWorld([fs]), fs.id, line)
  return { exit: result.exitCode, lines: result.output, interactive: false, longRunning: false, fs: result.world.machines[fs.id] }
}

/** The OCI error Docker reports when the executable isn't in the image. */
export const missingExecutable = (cmd: string) =>
  `docker: Error response from daemon: failed to create task for container: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: exec: "${cmd}": executable file not found in $PATH: unknown.`

/**
 * Starts (or restarts) a container's main process: mounts in, process, mounts out, status and logs.
 * Output goes to the container's logs; the caller decides whether to show it.
 */
export function startProcess(ctx: Ctx, c: Draft<Container>, tty: boolean): ProcessResult {
  const clock = ctx.world.clock
  const fs = syncIn(ctx, plain(c.mounts), plain(c.fs))
  const r = runArgv(fs, plain(c.command), tty)
  syncOut(ctx, plain(c.mounts), r.fs)
  c.fs = r.fs
  c.logs.push(...r.lines)
  if (r.missing) {
    c.status = 'created'
    c.exitCode = 127
  } else if (r.longRunning || r.interactive) {
    c.status = 'running'
    c.started = clock
    delete c.finished
  } else {
    c.status = 'exited'
    c.exitCode = r.exit
    c.started = clock
    c.finished = clock
  }
  return r
}

/**
 * Runs a command inside a running container (`docker exec`, attached shells): mounts in, command, mounts out.
 * An attached shell keeps its working directory between lines; a one-off `docker exec` does not.
 */
export function execInside(ctx: Ctx, c: Draft<Container>, line: string, opts: { workdir?: string; env?: Record<string, string>; keepCwd: boolean }): { lines: OutputLine[]; exit: number } {
  const synced = syncIn(ctx, plain(c.mounts), plain(c.fs))
  const prepared = produce(synced, (d) => {
    if (opts.workdir) d.cwd = opts.workdir
    d.env = { ...d.env, ...opts.env }
  })
  const r = runLine(prepared, line)
  syncOut(ctx, plain(c.mounts), r.fs)
  c.fs = opts.keepCwd ? r.fs : produce(r.fs, (d) => {
    d.cwd = synced.cwd
    d.env = synced.env
  })
  return { lines: r.lines, exit: r.exit }
}

/** Removes a container; its mounts' data stays where it is (volumes persist). */
export function removeContainer(ctx: Ctx, id: string) {
  const engine = ensureEngine(ctx.machine)
  engine.containers = engine.containers.filter((c) => c.id !== id)
}
