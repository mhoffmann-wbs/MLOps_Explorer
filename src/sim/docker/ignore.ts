// `.dockerignore` and COPY wildcards: Docker's glob semantics (`*`, `?`, `**`, `[a-z]`) and `!` exceptions.

/** Turns a glob into an anchored regular expression: `*` stays inside a path segment, `**` crosses them. */
export function globToRegExp(glob: string): RegExp {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        i++
        if (glob[i + 1] === '/') {
          i++
          re += '(?:.*/)?' // `**/x` also matches `x` at the top
        } else re += '.*'
      } else re += '[^/]*'
    } else if (ch === '?') re += '[^/]'
    else if (ch === '[') {
      const close = glob.indexOf(']', i + 1)
      if (close === -1) re += '\\['
      else {
        re += `[${glob.slice(i + 1, close).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`
        i = close
      }
    } else re += ch.replace(/[.+^${}()|\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`)
}

interface Pattern {
  negated: boolean
  regex: RegExp
}

/** Parses the file's lines (`#` comments and blanks dropped, a leading `/` meaning "context root" is ignored). */
export function parseDockerignore(text: string): Pattern[] {
  const patterns: Pattern[] = []
  for (const raw of text.split('\n')) {
    let line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const negated = line.startsWith('!')
    if (negated) line = line.slice(1).trim()
    line = line.replace(/^\/+/, '').replace(/\/+$/, '').replace(/^\.\//, '')
    if (line) patterns.push({ negated, regex: globToRegExp(line) })
  }
  return patterns
}

/** True if the path is left out of the build context: the last pattern matching it (or a parent folder) decides. */
export function isIgnored(patterns: Pattern[], path: string): boolean {
  const parts = path.split('/')
  const candidates = parts.map((_, i) => parts.slice(0, i + 1).join('/'))
  let ignored = false
  for (const p of patterns) if (candidates.some((c) => p.regex.test(c))) ignored = !p.negated
  return ignored
}
