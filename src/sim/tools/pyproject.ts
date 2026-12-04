// A tiny TOML reader for pyproject.toml: [sections], strings, numbers, booleans and arrays of those.

export type TomlValue = string | number | boolean | TomlValue[]
export type Toml = Record<string, Record<string, TomlValue>>

export class TomlError extends Error {}

export function parseToml(text: string): Toml {
  const out: Toml = { '': {} }
  let section = ''
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    let line = stripComment(lines[i]).trim()
    if (!line) continue
    const sec = /^\[([^\]]+)\]$/.exec(line)
    if (sec) {
      section = sec[1].trim()
      out[section] ??= {}
      continue
    }
    const eq = line.indexOf('=')
    if (eq === -1) throw new TomlError(`line ${i + 1}: expected key = value`)
    const key = line.slice(0, eq).trim().replace(/^"|"$/g, '')
    let raw = line.slice(eq + 1).trim()
    // Arrays may span lines.
    while (raw.startsWith('[') && !balanced(raw) && i + 1 < lines.length) {
      line = stripComment(lines[++i]).trim()
      raw += ' ' + line
    }
    out[section][key] = value(raw, i + 1)
  }
  return out
}

function stripComment(line: string): string {
  let inStr: string | null = null
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (inStr) {
      if (c === inStr) inStr = null
    } else if (c === '"' || c === "'") inStr = c
    else if (c === '#') return line.slice(0, i)
  }
  return line
}

function balanced(s: string): boolean {
  let depth = 0
  for (const c of s) {
    if (c === '[') depth++
    if (c === ']') depth--
  }
  return depth === 0
}

function value(raw: string, line: number): TomlValue {
  if (/^".*"$/.test(raw) || /^'.*'$/.test(raw)) return raw.slice(1, -1)
  if (raw === 'true' || raw === 'false') return raw === 'true'
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw)
  if (raw.startsWith('[') && raw.endsWith(']')) {
    const inner = raw.slice(1, -1).trim()
    if (!inner) return []
    return splitTop(inner).filter((x) => x.trim()).map((x) => value(x.trim(), line))
  }
  throw new TomlError(`line ${line}: invalid value ${raw}`)
}

function splitTop(s: string): string[] {
  const parts: string[] = []
  let depth = 0
  let inStr: string | null = null
  let cur = ''
  for (const c of s) {
    if (inStr) {
      if (c === inStr) inStr = null
    } else if (c === '"' || c === "'") inStr = c
    else if (c === '[') depth++
    else if (c === ']') depth--
    else if (c === ',' && depth === 0) {
      parts.push(cur)
      cur = ''
      continue
    }
    cur += c
  }
  parts.push(cur)
  return parts
}
