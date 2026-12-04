// Option parsing for `docker <command>`: short clusters (`-it`, `-dit`), `--flag=value`, and (for `run`/`exec`) options
// that stop at the first operand, so everything after the image name belongs to the container's command.
import { Fail } from '../context'

export interface OptSpec {
  /** Flags without a value, by canonical name. */
  bool?: string[]
  /** Flags with a value; repeated ones are collected. */
  value?: string[]
  /** Short or alternative name → canonical name. */
  alias?: Record<string, string>
}

export interface Parsed {
  flags: Set<string>
  values: Record<string, string[]>
  /** Operands (for stop-at-first parsing: the first operand and everything after it). */
  rest: string[]
}

export const first = (p: Parsed, name: string) => p.values[name]?.[0]

export function parseOptions(command: string, args: string[], spec: OptSpec, stopAtFirst = false): Parsed {
  const bool = new Set(spec.bool ?? [])
  const value = new Set(spec.value ?? [])
  const alias = spec.alias ?? {}
  const out: Parsed = { flags: new Set(), values: {}, rest: [] }
  const unknown = (flag: string, short: boolean) => new Fail(`unknown ${short ? 'shorthand ' : ''}flag: ${short ? `'${flag}' in -${flag}` : `--${flag}`}\nSee 'docker ${command} --help'.`, 125)
  const addValue = (name: string, v: string) => (out.values[name] ??= []).push(v)
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--') {
      out.rest.push(...args.slice(i + 1))
      break
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      const name = alias[eq === -1 ? arg.slice(2) : arg.slice(2, eq)] ?? (eq === -1 ? arg.slice(2) : arg.slice(2, eq))
      if (value.has(name)) {
        if (eq !== -1) addValue(name, arg.slice(eq + 1))
        else if (i + 1 < args.length) addValue(name, args[++i])
        else throw new Fail(`flag needs an argument: --${name}\nSee 'docker ${command} --help'.`, 125)
      } else if (bool.has(name)) out.flags.add(name)
      else throw unknown(arg.slice(2), false)
    } else if (arg.startsWith('-') && arg.length > 1) {
      for (let j = 1; j < arg.length; j++) {
        const name = alias[arg[j]] ?? arg[j]
        if (value.has(name)) {
          const attached = arg.slice(j + 1)
          if (attached) addValue(name, attached.replace(/^=/, ''))
          else if (i + 1 < args.length) addValue(name, args[++i])
          else throw new Fail(`flag needs an argument: '${arg[j]}' in -${arg[j]}\nSee 'docker ${command} --help'.`, 125)
          break
        }
        if (bool.has(name)) out.flags.add(name)
        else throw unknown(arg[j], true)
      }
    } else if (stopAtFirst) {
      out.rest.push(...args.slice(i))
      break
    } else out.rest.push(arg)
  }
  return out
}

/** Left-aligned table, columns padded to their widest cell plus three spaces (the last column is not padded). */
export function table(rows: string[][]): string[] {
  const widths = rows[0].map((_, c) => Math.max(...rows.map((r) => r[c].length)))
  return rows.map((r) => r.map((cell, c) => (c === r.length - 1 ? cell : cell.padEnd(widths[c] + 3))).join('').trimEnd())
}
