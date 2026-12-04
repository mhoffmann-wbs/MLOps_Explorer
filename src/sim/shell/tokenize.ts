// Splits a command line into segments joined by `&&`, `||` and `;`, with quoting and `>` / `>>` redirection.

export type Connector = '&&' | '||' | ';'

export interface Segment {
  argv: string[]
  redirect: { append: boolean; target: string } | null
  /** How this segment is joined to the previous one (null for the first). */
  connector: Connector | null
}

export class SyntaxError extends Error {}

export interface ExpandEnv {
  HOME: string
  PWD: string
  USER: string
  /** Further variables (a CI runner's `env:`). Unknown names are left as typed. */
  vars?: Record<string, string>
}

/** Expands `$(pwd)`, `$PWD`, `$HOME`, `$USER`, `$NAME` from `vars` (and `${…}` forms) in unquoted or double-quoted text. */
function expand(text: string, env: ExpandEnv): string {
  return text
    .replace(/\$\(\s*pwd\s*\)/g, env.PWD)
    .replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (whole, name: string) => {
      if (name === 'HOME' || name === 'PWD' || name === 'USER') return env[name]
      return env.vars && name in env.vars ? env.vars[name] : whole
    })
}

export function tokenize(line: string, env: ExpandEnv): Segment[] {
  const segments: Segment[] = []
  let argv: string[] = []
  let redirect: Segment['redirect'] = null
  let pendingRedirect: boolean | null = null // append flag while waiting for the target
  let connector: Connector | null = null
  let word = ''
  let inWord = false
  let i = 0

  const endWord = () => {
    if (!inWord) return
    if (pendingRedirect !== null) {
      redirect = { append: pendingRedirect, target: word }
      pendingRedirect = null
    } else {
      argv.push(word)
    }
    word = ''
    inWord = false
  }
  const endSegment = (next: Connector | null) => {
    endWord()
    if (pendingRedirect !== null) throw new SyntaxError('parse error near `\\n\'')
    if (argv.length) segments.push({ argv, redirect, connector })
    else if (next || redirect) throw new SyntaxError(`parse error near \`${next ?? '>'}'`)
    argv = []
    redirect = null
    connector = next
  }

  while (i < line.length) {
    const ch = line[i]
    if (ch === "'") {
      const close = line.indexOf("'", i + 1)
      if (close === -1) throw new SyntaxError('unmatched quote')
      word += line.slice(i + 1, close)
      inWord = true
      i = close + 1
    } else if (ch === '"') {
      let j = i + 1
      let text = ''
      while (j < line.length && line[j] !== '"') {
        if (line[j] === '\\' && j + 1 < line.length && '"\\$`'.includes(line[j + 1])) {
          text += line[j + 1]
          j += 2
        } else {
          text += line[j++]
        }
      }
      if (j >= line.length) throw new SyntaxError('unmatched quote')
      word += expand(text, env)
      inWord = true
      i = j + 1
    } else if (ch === '\\' && i + 1 < line.length) {
      word += line[i + 1]
      inWord = true
      i += 2
    } else if (ch === ' ' || ch === '\t') {
      endWord()
      i++
    } else if (ch === '#' && !inWord) {
      break
    } else if (line.startsWith('&&', i) || line.startsWith('||', i)) {
      endSegment(line.slice(i, i + 2) as Connector)
      i += 2
    } else if (ch === ';') {
      endSegment(';')
      i++
    } else if (ch === '>') {
      endWord()
      pendingRedirect = line[i + 1] === '>'
      i += pendingRedirect ? 2 : 1
    } else {
      // Unquoted text: read up to the next special character, expanding variables.
      let j = i
      while (j < line.length && !` \t'"\\;>#`.includes(line[j]) && !line.startsWith('&&', j) && !line.startsWith('||', j)) j++
      if (j === i) j++
      word += expand(line.slice(i, j), env)
      inWord = true
      i = j
    }
  }
  endSegment(null)
  if (connector && connector !== ';') throw new SyntaxError(`parse error near \`${connector}'`)
  return segments
}
