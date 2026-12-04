// A tiny driver for tests and mission reference solutions: run commands on a machine and inspect the result.
import { findRepo } from './git/repo'
import { inProject, PROJECT_DIR, STARTER_FILES } from './project/files'
import type { CommandResult, Machine, Repo, World } from './types'
import { createMachine, createWorld, exec, saveFile } from './world'

export class Session {
  world: World
  last: CommandResult | null = null
  readonly machineId: string

  constructor(world: World, machineId = 'you') {
    this.world = world
    this.machineId = machineId
  }

  /** Runs a command line; returns its output as text. */
  run(line: string): string {
    this.last = exec(this.world, this.machineId, line)
    this.world = this.last.world
    return this.last.output.map((l) => l.text).join('\n')
  }

  /** Runs a command line and throws (with the output) if it fails. */
  ok(line: string): string {
    const text = this.run(line)
    if (this.last!.exitCode !== 0) throw new Error(`\`${line}\` failed (${this.last!.exitCode}):\n${text}`)
    return text
  }

  /** Runs a command line and throws if it unexpectedly succeeds. */
  fails(line: string): string {
    const text = this.run(line)
    if (this.last!.exitCode === 0) throw new Error(`\`${line}\` should have failed:\n${text}`)
    return text
  }

  /** Saves a file as the editor would (path relative to the current directory). */
  edit(path: string, content: string) {
    this.world = saveFile(this.world, this.machineId, path, content)
  }

  get machine(): Machine {
    return this.world.machines[this.machineId]
  }

  get repo(): Repo {
    const repo = findRepo(this.machine)
    if (!repo) throw new Error('no repository at the current directory')
    return repo
  }

  file(path: string): string | undefined {
    const m = this.machine
    return m.files[path.startsWith('/') ? path : `${m.cwd}/${path}`]
  }
}

/** A laptop with git configured and the starter project in ~/weather-cleaner (no repository yet). */
export function starterSession(opts: { configured?: boolean } = {}): Session {
  const machine = createMachine({
    id: 'you',
    label: 'Your laptop',
    files: inProject(STARTER_FILES),
    cwd: PROJECT_DIR,
    globalConfig: opts.configured === false ? {} : { 'user.name': 'Ada Lovelace', 'user.email': 'ada@example.com' },
  })
  return new Session(createWorld([machine]))
}
