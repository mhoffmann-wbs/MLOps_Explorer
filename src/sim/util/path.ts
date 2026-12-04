// POSIX path helpers for the simulated file systems.

export function normalize(path: string): string {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return '/' + parts.join('/')
}

/** Resolves `path` (absolute, relative or `~`-prefixed) against `cwd`. */
export function resolve(cwd: string, path: string, home: string): string {
  if (path === '~' || path.startsWith('~/')) return normalize(home + path.slice(1))
  return normalize(path.startsWith('/') ? path : `${cwd}/${path}`)
}

export function dirname(path: string): string {
  const i = path.lastIndexOf('/')
  return i <= 0 ? '/' : path.slice(0, i)
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

export function join(...parts: string[]): string {
  return normalize(parts.join('/'))
}

/** True if `path` is `dir` itself or inside it. */
export function isInside(path: string, dir: string): boolean {
  return dir === '/' || path === dir || path.startsWith(dir + '/')
}

/** `path` relative to `from` (both absolute), using `..` where needed. */
export function relative(from: string, path: string): string {
  const a = from.split('/').filter(Boolean)
  const b = path.split('/').filter(Boolean)
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const rel = [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/')
  return rel || '.'
}

/** Every ancestor directory of an absolute path, excluding the path itself (`/a/b/c` → `/`, `/a`, `/a/b`). */
export function ancestors(path: string): string[] {
  const out = ['/']
  const parts = path.split('/').filter(Boolean)
  for (let i = 1; i < parts.length; i++) out.push('/' + parts.slice(0, i).join('/'))
  return out
}
