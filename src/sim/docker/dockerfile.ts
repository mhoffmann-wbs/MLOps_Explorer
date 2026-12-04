// The Dockerfile parser: logical lines (comments, `\` continuations), instructions with their flags, stages, and
// BuildKit's parse errors. Variable and word helpers used by the build live here too.

export interface Instruction {
  /** Upper-case instruction name (`RUN`). */
  cmd: string
  /** Dockerfile line (1-based) where the instruction starts. */
  line: number
  /** Everything after the name and its `--flags`, continuations joined by a space. */
  args: string
  /** `--from=builder` → { from: 'builder' }. */
  flags: Record<string, string>
  /** Exec form (`["python", "x.py"]`), or null for shell form. */
  json: string[] | null
  /** The instruction as written on one line (`RUN pip install -r requirements.txt`), for build output and layers. */
  text: string
}

export interface Stage {
  index: number
  /** `AS builder`, else null. */
  name: string | null
  /** Image reference or an earlier stage's name. */
  from: string
  fromLine: number
  /** Instructions after FROM that the simulation supports. */
  instructions: Instruction[]
}

export interface Dockerfile {
  stages: Stage[]
  /** ARGs declared before the first FROM: name → default. */
  globalArgs: Record<string, string>
  /** Instructions that are real but not simulated, skipped with a notice. */
  unsupported: { line: number; cmd: string }[]
  /** Size of the file in bytes, for `transferring dockerfile`. */
  bytes: number
}

export class DockerfileError extends Error {
  readonly line: number
  constructor(line: number, message: string) {
    super(line ? `dockerfile parse error on line ${line}: ${message}` : message)
    this.line = line
  }
}

const SUPPORTED = new Set(['FROM', 'RUN', 'CMD', 'LABEL', 'EXPOSE', 'ENV', 'ADD', 'COPY', 'ENTRYPOINT', 'USER', 'WORKDIR', 'ARG', 'MAINTAINER'])
const NOT_SIMULATED = new Set(['HEALTHCHECK', 'ONBUILD', 'VOLUME', 'SHELL', 'STOPSIGNAL'])

/** Joins `\` continuations and drops comments and blank lines; keeps the line each instruction starts on. */
function logicalLines(text: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = []
  let current = null as { line: number; text: string } | null
  const physical = text.split('\n')
  for (let i = 0; i < physical.length; i++) {
    const trimmed = physical[i].trim()
    if (trimmed.startsWith('#') || !trimmed) continue // comments and blanks, also inside a continued instruction
    const joined = current ? `${current.text} ${trimmed}` : trimmed
    const start = current?.line ?? i + 1
    if (trimmed.endsWith('\\')) current = { line: start, text: joined.slice(0, -1).trimEnd() }
    else {
      out.push({ line: start, text: joined })
      current = null
    }
  }
  if (current) out.push(current)
  return out
}

/** Splits on whitespace, honouring single and double quotes (which are removed). */
export function splitWords(text: string): string[] {
  const words: string[] = []
  let word = ''
  let inWord = false
  let quote: string | null = null
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null
      else word += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      inWord = true
    } else if (/\s/.test(ch)) {
      if (inWord) words.push(word)
      word = ''
      inWord = false
    } else {
      word += ch
      inWord = true
    }
  }
  if (inWord) words.push(word)
  return words
}

/** `$NAME`, `${NAME}` and `${NAME:-default}` replaced from `vars`; unknown names become empty, like BuildKit. */
export function expandVars(text: string, vars: Record<string, string>): string {
  return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, braced: string | undefined, fallback: string | undefined, bare: string | undefined) => {
    const name = (braced ?? bare)!
    return vars[name] || fallback || ''
  })
}

/** `ENV A=1 B="two words"` or the legacy `ENV A one two`. */
export function parseKeyValues(args: string): Record<string, string> {
  const words = splitWords(args)
  const out: Record<string, string> = {}
  if (words.length && !words[0].includes('=')) {
    out[words[0]] = args.trim().slice(words[0].length).trim().replace(/^(["'])(.*)\1$/, '$2')
    return out
  }
  for (const w of words) {
    const eq = w.indexOf('=')
    if (eq > 0) out[w.slice(0, eq)] = w.slice(eq + 1)
  }
  return out
}

function parseJsonArray(args: string): string[] | null {
  if (!args.startsWith('[')) return null
  try {
    const value: unknown = JSON.parse(args)
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? (value as string[]) : null
  } catch {
    return null
  }
}

/** Strips leading `--name=value` flags (`COPY --from=builder`), returning them and the rest. */
function takeFlags(rest: string): { flags: Record<string, string>; args: string } {
  const flags: Record<string, string> = {}
  let args = rest
  for (;;) {
    const m = /^--([A-Za-z-]+)(?:=(\S+))?\s*/.exec(args)
    if (!m) break
    flags[m[1]] = m[2] ?? 'true'
    args = args.slice(m[0].length)
  }
  return { flags, args }
}

export function parseDockerfile(text: string): Dockerfile {
  const df: Dockerfile = { stages: [], globalArgs: {}, unsupported: [], bytes: text.length }
  let stage: Stage | null = null
  const lines = logicalLines(text)
  if (!lines.length) throw new DockerfileError(0, 'the Dockerfile cannot be empty')
  for (const { line, text: raw } of lines) {
    const space = raw.search(/\s/)
    const cmd = (space === -1 ? raw : raw.slice(0, space)).toUpperCase()
    const rest = space === -1 ? '' : raw.slice(space).trim()
    if (NOT_SIMULATED.has(cmd)) {
      df.unsupported.push({ line, cmd })
      continue
    }
    if (!SUPPORTED.has(cmd)) throw new DockerfileError(line, `unknown instruction: ${cmd}`)
    const { flags, args } = takeFlags(rest)
    if (cmd === 'FROM') {
      const words = args.split(/\s+/).filter(Boolean)
      const isAs = words.length === 3 && words[1].toLowerCase() === 'as'
      if (words.length !== 1 && !isAs) throw new DockerfileError(line, 'FROM requires either one or three arguments')
      if (isAs && df.stages.some((s) => s.name === words[2].toLowerCase())) throw new DockerfileError(line, `duplicate name ${words[2]}`)
      stage = { index: df.stages.length, name: isAs ? words[2].toLowerCase() : null, from: words[0], fromLine: line, instructions: [] }
      df.stages.push(stage)
      continue
    }
    if (cmd === 'ARG' && !stage) {
      const [name, value] = args.split('=')
      df.globalArgs[name.trim()] = value?.replace(/^(["'])(.*)\1$/, '$2') ?? ''
      continue
    }
    if (!stage) throw new DockerfileError(line, `no build stage in current context`)
    if (!args && cmd !== 'MAINTAINER') throw new DockerfileError(line, `${cmd} requires at least one argument`)
    const json = parseJsonArray(args)
    if ((cmd === 'COPY' || cmd === 'ADD') && (json ?? splitWords(args)).length < 2) {
      throw new DockerfileError(line, `${cmd} requires at least two arguments, but only one was provided. Destination could not be determined.`)
    }
    if (cmd === 'RUN' && flags.mount) {
      df.unsupported.push({ line, cmd: 'RUN --mount' })
      continue
    }
    stage.instructions.push({ cmd, line, args, flags, json, text: rest ? `${cmd} ${rest}` : cmd })
  }
  if (!df.stages.length) throw new DockerfileError(0, 'no build stage in current context')
  return df
}
