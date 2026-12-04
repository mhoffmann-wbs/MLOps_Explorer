// A small getopt: short flag clusters (`-am "msg"`), `--flag=value`, `--flag value`, and `--` to end options.

export interface ArgSpec {
  /** Flags without a value, by canonical name. */
  bool?: string[]
  /** Flags that take a value. Repeated values are collected (`-m a -m b`). */
  value?: string[]
  /** Short/alternative name → canonical name, e.g. `{ m: 'message', a: 'all' }`. */
  alias?: Record<string, string>
}

export interface ParsedArgs {
  flags: Record<string, true>
  values: Record<string, string[]>
  positional: string[]
  /** Everything after `--`. */
  rest: string[]
  /** True if a `--` separator was present. */
  dashdash: boolean
}

export class ArgError extends Error {}

export function parseArgs(args: string[], spec: ArgSpec): ParsedArgs {
  const bool = new Set(spec.bool ?? [])
  const value = new Set(spec.value ?? [])
  const alias = spec.alias ?? {}
  const out: ParsedArgs = { flags: {}, values: {}, positional: [], rest: [], dashdash: false }
  const canon = (name: string) => alias[name] ?? name
  const setValue = (name: string, v: string) => (out.values[name] ??= []).push(v)

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--') {
      out.dashdash = true
      out.rest = args.slice(i + 1)
      break
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      const name = canon(eq === -1 ? arg.slice(2) : arg.slice(2, eq))
      if (value.has(name)) {
        if (eq !== -1) setValue(name, arg.slice(eq + 1))
        else if (i + 1 < args.length) setValue(name, args[++i])
        else throw new ArgError(`option '--${name}' requires a value`)
      } else if (bool.has(name)) {
        out.flags[name] = true
      } else {
        throw new ArgError(`unknown option '${arg.slice(2)}'`)
      }
    } else if (arg.startsWith('-') && arg.length > 1 && !/^-\d+$/.test(arg)) {
      // Short cluster: each letter is a flag until one takes a value; the rest of the cluster (or next arg) is that value.
      for (let j = 1; j < arg.length; j++) {
        const name = canon(arg[j])
        if (value.has(name)) {
          const attached = arg.slice(j + 1)
          if (attached) setValue(name, attached)
          else if (i + 1 < args.length) setValue(name, args[++i])
          else throw new ArgError(`switch '${arg[j]}' requires a value`)
          break
        }
        if (bool.has(name)) out.flags[name] = true
        else throw new ArgError(`unknown switch '${arg[j]}'`)
      }
    } else {
      out.positional.push(arg)
    }
  }
  return out
}

export const last = (values: string[] | undefined) => values?.[values.length - 1]
