// An attached shell (`docker run -it … sh`, `docker exec -it … sh`): while `Machine.attached` is set, every command
// line runs inside the container until `exit`. `exec()` hands lines to `execAttached`.
import { produce } from 'immer'
import { emit } from '../context'
import type { CommandResult, Machine, World } from '../types'
import { CLOCK_STEP } from '../util/time'
import { execInside } from './containers'
import { runWithCtx } from './ctxrun'
import { shortId } from './format'
import { ensureEngine } from './images'

/** The prompt inside a container, `root@3f2a1b9c4d5e:/app#`; null when the machine isn't attached. */
export function attachedPrompt(m: Machine): string | null {
  const c = m.attached ? m.docker?.containers.find((x) => x.id === m.attached) : undefined
  if (!c) return null
  const home = c.fs.home
  const dir = c.fs.cwd === home ? '~' : c.fs.cwd
  return `root@${shortId(c.id)}:${dir}#`
}

/** Runs one line inside the container the machine is attached to (or detaches on `exit`). */
export function execAttached(world: World, machineId: string, line: string): CommandResult {
  const trimmed = line.trim()
  const r = runWithCtx(world, machineId, (ctx) => {
    const m = ctx.machine
    const engine = ensureEngine(m)
    const c = engine.containers.find((x) => x.id === m.attached)
    if (!c) {
      delete m.attached
      delete m.attachedMain
      // Not a Fail: a refusal would discard the detach.
      ctx.out.push({ text: 'the container is gone; you are back on your laptop', tone: 'err' })
      ctx.exitCode = 1
      return
    }
    const leave = /^(exit|logout)(?:\s+(\d+))?$/.exec(trimmed)
    if (leave) {
      const code = Number(leave[2] ?? 0)
      if (m.attachedMain) {
        c.status = 'exited'
        c.exitCode = code
        c.finished = ctx.world.clock
        if (c.autoRemove) engine.containers = engine.containers.filter((x) => x.id !== c.id)
        emit(ctx, { type: 'docker', machine: m.id, action: 'stop', container: c.name, ok: true })
      }
      delete m.attached
      delete m.attachedMain
      return
    }
    if (trimmed === 'clear') emit(ctx, { type: 'clear', machine: m.id })
    if (!trimmed) return
    const result = execInside(ctx, c, trimmed, { keepCwd: true })
    ctx.out.push(...result.lines)
    ctx.exitCode = result.exit
  })
  const world2 = produce(r.world, (d) => {
    d.clock += CLOCK_STEP
  })
  return { world: world2, output: r.output, events: [...r.events, { type: 'command', machine: machineId, command: line, exitCode: r.exitCode }], exitCode: r.exitCode }
}
