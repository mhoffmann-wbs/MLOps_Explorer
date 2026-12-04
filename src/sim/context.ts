// The context a command handler runs in: a draft of the world (immer), the machine it runs on, and its output.
import type { Draft } from 'immer'
import type { Machine, OutputLine, SimEvent, Tone, World } from './types'

export interface Ctx {
  world: Draft<World>
  machine: Draft<Machine>
  out: OutputLine[]
  events: SimEvent[]
  exitCode: number
}

export function print(ctx: Ctx, text = '', tone?: Tone) {
  for (const line of text.split('\n')) ctx.out.push(tone ? { text: line, tone } : { text: line })
}

export function printLines(ctx: Ctx, lines: OutputLine[]) {
  ctx.out.push(...lines)
}

/**
 * Aborts the command: its world changes are discarded and `message` is printed as an error.
 * Use for anything that leaves the world untouched (bad arguments, refusals). Partial results like
 * merge conflicts are not failures: print and set `ctx.exitCode` instead.
 */
export class Fail extends Error {
  readonly code: number
  readonly lines: OutputLine[]

  constructor(message: string | OutputLine[], code = 128) {
    super(typeof message === 'string' ? message : message.map((l) => l.text).join('\n'))
    this.code = code
    this.lines =
      typeof message !== 'string' ? message : message === '' ? [] : message.split('\n').map((text) => ({ text, tone: 'err' as const }))
  }
}

export const fatal = (message: string, code = 128) => new Fail(`fatal: ${message}`, code)
export const error = (message: string, code = 1) => new Fail(`error: ${message}`, code)

/** Error text followed by `hint:` lines, as git prints them. */
export function failWithHints(message: string, hints: string[], code = 1): Fail {
  return new Fail(
    [...message.split('\n').map((text) => ({ text, tone: 'err' as const })), ...hints.map((h) => ({ text: `hint: ${h}`, tone: 'hint' as const }))],
    code,
  )
}

export function emit(ctx: Ctx, event: SimEvent) {
  ctx.events.push(event)
}
