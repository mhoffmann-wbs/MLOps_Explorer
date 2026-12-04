// The engine's entry points: build a world, run a command line on a machine, edit files from the editor.
import { produce } from 'immer'
import { Fail, type Ctx } from './context'
import { attachedPrompt, containerMissing, execAttached } from './docker'
import { git } from './git'
import { SHELL, notFound } from './shell/commands'
import { findDotGit } from './shell/dotgit'
import { abs, isDir, mkdirp, writeFile } from './shell/fs'
import { SyntaxError, tokenize, type Segment } from './shell/tokenize'
import { envPrefix } from './tools/env'
import type { CommandResult, Machine, OutputLine, SimEvent, World } from './types'
import { dirname, join } from './util/path'
import { CLOCK_STEP, START_CLOCK } from './util/time'

export interface MachineSetup {
  id: string
  label: string
  user?: string
  host?: string
  /** Files relative to the home directory. */
  files?: Record<string, string>
  /** Starting directory relative to home ('' = home). */
  cwd?: string
  globalConfig?: Record<string, string>
}

export function createMachine(setup: MachineSetup): Machine {
  const user = setup.user ?? 'you'
  const home = `/home/${user}`
  const draft: Machine = {
    id: setup.id,
    label: setup.label,
    user,
    host: setup.host ?? 'laptop',
    home,
    cwd: home,
    oldCwd: home,
    files: {},
    dirs: { '/': true, '/home': true, [home]: true },
    repos: {},
    globalConfig: { ...setup.globalConfig },
  }
  const built = produce(draft, (m) => {
    for (const [rel, content] of Object.entries(setup.files ?? {})) writeFile(m, join(home, rel), content)
    if (setup.cwd) {
      m.cwd = join(home, setup.cwd)
      mkdirp(m, m.cwd)
    }
  })
  return built
}

export function createWorld(machines: Machine[]): World {
  return produce({ clock: START_CLOCK, seq: 1, machines: {}, github: { users: {}, repos: {}, pulls: [], runs: [] }, registry: { users: {}, repos: {} }, notices: [] } as World, (w) => {
    for (const m of machines) w.machines[m.id] = m
  })
}

/** The prompt shown before commands, e.g. `you@laptop weather-cleaner %`. */
export function prompt(m: Machine): string {
  const inside = attachedPrompt(m)
  if (inside) return inside
  const dir = m.cwd === m.home ? '~' : m.cwd.slice(m.cwd.lastIndexOf('/') + 1) || '/'
  return `${envPrefix(m)}${m.user}@${m.host} ${dir} %`
}

function runSegment(world: World, machineId: string, seg: Segment): CommandResult {
  const out: OutputLine[] = []
  const events: SimEvent[] = []
  let exitCode = 0
  try {
    const next = produce(world, (draft) => {
      const machine = draft.machines[machineId]
      const ctx: Ctx = { world: draft, machine, out, events, exitCode: 0 }
      const [name, ...args] = seg.argv
      // Inside a container only its own tools exist: no git, no docker.
      const missing = machine.isContainer ? containerMissing(machine, name) : null
      if (missing) throw new Fail(missing, 127)
      if (name === 'git') git(ctx, args)
      else if (name in SHELL) SHELL[name](ctx, args)
      else throw notFound(name)

      if (seg.redirect) {
        // `cmd > file`: everything except errors goes to the file instead of the terminal.
        const target = abs(machine, seg.redirect.target)
        if (findDotGit(machine, target)) throw new Fail(`no permission: ${seg.redirect.target} (the .git folder is read-only)`, 1)
        if (isDir(machine, target)) throw new Fail(`is a directory: ${seg.redirect.target}`, 1)
        if (!isDir(machine, dirname(target))) throw new Fail(`no such file or directory: ${seg.redirect.target}`, 1)
        const keep = out.filter((l) => l.tone === 'err' || l.tone === 'hint')
        const text = out.filter((l) => l.tone !== 'err' && l.tone !== 'hint').map((l) => l.text + '\n').join('')
        writeFile(machine, target, (seg.redirect.append ? (machine.files[target] ?? '') : '') + text)
        out.splice(0, out.length, ...keep)
        events.push({ type: 'file-written', machine: machineId, path: target })
      }
      exitCode = ctx.exitCode
    })
    return { world: next, output: out, events, exitCode }
  } catch (e) {
    if (!(e instanceof Fail)) throw e
    // A failed command leaves the world unchanged; only its messages remain.
    return { world, output: [...out, ...e.lines], events: [], exitCode: e.code }
  }
}

/**
 * Runs one command line (possibly `a && b; c`) on a machine. Never throws for user errors: they come back
 * as error output with a non-zero exit code and an unchanged world.
 */
export function exec(world: World, machineId: string, line: string): CommandResult {
  const machine = world.machines[machineId]
  if (!machine) throw new Error(`unknown machine ${machineId}`)
  if (machine.attached) return execAttached(world, machineId, line)
  let segments: Segment[]
  try {
    segments = tokenize(line, { HOME: machine.home, PWD: machine.cwd, USER: machine.user, vars: machine.env })
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e
    return { world, output: [{ text: `parse error: ${e.message}`, tone: 'err' }], events: [], exitCode: 1 }
  }

  let current = world
  const output: OutputLine[] = []
  const events: SimEvent[] = []
  let exitCode = 0
  for (const seg of segments) {
    if (seg.connector === '&&' && exitCode !== 0) continue
    if (seg.connector === '||' && exitCode === 0) continue
    const r = runSegment(current, machineId, seg)
    current = r.world
    output.push(...r.output)
    events.push(...r.events)
    exitCode = r.exitCode
  }
  current = produce(current, (d) => {
    d.clock += CLOCK_STEP
  })
  events.push({ type: 'command', machine: machineId, command: line, exitCode })
  return { world: current, output, events, exitCode }
}

/** Runs several command lines in order, failing loudly on unexpected errors. Handy for tests and mission setups. */
export function run(world: World, machineId: string, lines: string[]): CommandResult {
  let result: CommandResult = { world, output: [], events: [], exitCode: 0 }
  for (const line of lines) result = exec(result.world, machineId, line)
  return result
}

/** The editor saving a file (absolute path or relative to the machine's cwd). Creates parent folders. */
export function saveFile(world: World, machineId: string, path: string, content: string): World {
  return produce(world, (d) => {
    const m = d.machines[machineId]
    writeFile(m, abs(m, path), content)
  })
}

