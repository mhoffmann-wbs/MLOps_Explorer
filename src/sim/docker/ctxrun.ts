// Runs a function with a handler context outside the normal command path (attached shells, CI actions): the same
// immer draft + `Fail` handling `exec()` uses, so a refusal leaves the world untouched.
import { produce } from 'immer'
import { Fail, type Ctx } from '../context'
import type { CommandResult, SimEvent, World } from '../types'

export function runWithCtx(world: World, machineId: string, fn: (ctx: Ctx) => void): CommandResult {
  const out: Ctx['out'] = []
  const events: SimEvent[] = []
  let exitCode = 0
  try {
    const next = produce(world, (draft) => {
      const ctx: Ctx = { world: draft, machine: draft.machines[machineId], out, events, exitCode: 0 }
      fn(ctx)
      exitCode = ctx.exitCode
    })
    return { world: next, output: out, events, exitCode }
  } catch (e) {
    if (!(e instanceof Fail)) throw e
    return { world, output: [...out, ...e.lines], events: [], exitCode: e.code }
  }
}
