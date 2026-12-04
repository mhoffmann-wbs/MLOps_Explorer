// .gitignore matching (root .gitignore only): globs, `dir/`, anchored `/path`, `**`, and `!` negation.

interface Rule {
  re: RegExp
  negate: boolean
  dirOnly: boolean
}

function globToRegex(glob: string): string {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]
    if (ch === '*' && glob[i + 1] === '*') {
      // `**/` matches zero or more directories; a trailing `**` matches everything inside.
      if (glob[i + 2] === '/') {
        re += '(?:.*/)?'
        i += 2
      } else {
        re += '.*'
        i++
      }
    } else if (ch === '*') re += '[^/]*'
    else if (ch === '?') re += '[^/]'
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return re
}

export function parseIgnore(text: string): Rule[] {
  const rules: Rule[] = []
  for (const raw of text.split('\n')) {
    let line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const negate = line.startsWith('!')
    if (negate) line = line.slice(1)
    const dirOnly = line.endsWith('/')
    if (dirOnly) line = line.slice(0, -1)
    // A slash at the start or in the middle anchors the pattern to the root.
    const anchored = line.includes('/')
    if (line.startsWith('/')) line = line.slice(1)
    const body = globToRegex(line)
    rules.push({ re: new RegExp(anchored ? `^${body}$` : `(?:^|/)${body}$`), negate, dirOnly })
  }
  return rules
}

function matches(rules: Rule[], path: string, isDir: boolean): boolean {
  let ignored = false
  for (const r of rules) if ((!r.dirOnly || isDir) && r.re.test(path)) ignored = !r.negate
  return ignored
}

/** Is a repo-relative file path ignored by the root .gitignore in `worktree`? */
export function isIgnored(worktree: Record<string, string>, path: string): boolean {
  const text = worktree['.gitignore']
  if (!text) return false
  const rules = parseIgnore(text)
  const parts = path.split('/')
  // Once a directory is ignored, nothing inside it can be re-included.
  for (let i = 1; i < parts.length; i++) if (matches(rules, parts.slice(0, i).join('/'), true)) return true
  return matches(rules, path, false)
}
