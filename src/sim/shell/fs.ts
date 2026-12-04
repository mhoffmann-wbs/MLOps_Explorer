// Helpers for a machine's simulated file system (absolute paths).
import type { Draft } from 'immer'
import type { Machine } from '../types'
import { ancestors, dirname, isInside, resolve } from '../util/path'

type M = Machine | Draft<Machine>

export const isFile = (m: M, path: string) => path in m.files
export const isDir = (m: M, path: string) => path in m.dirs

export const abs = (m: M, path: string) => resolve(m.cwd, path, m.home)

export function mkdirp(m: Draft<Machine>, dir: string) {
  for (const d of [...ancestors(dir), dir]) m.dirs[d] = true
}

/** Writes a file, creating parent directories. */
export function writeFile(m: Draft<Machine>, path: string, content: string) {
  mkdirp(m, dirname(path))
  m.files[path] = content
}

/** Removes a file or a whole directory tree. */
export function removePath(m: Draft<Machine>, path: string) {
  delete m.files[path]
  for (const f of Object.keys(m.files)) if (isInside(f, path)) delete m.files[f]
  for (const d of Object.keys(m.dirs)) if (isInside(d, path) && d !== '/') delete m.dirs[d]
  for (const r of Object.keys(m.repos)) if (isInside(r, path)) delete m.repos[r]
}

/** Direct children of a directory: names, with directories suffixed by `/`. */
export function listDir(m: M, dir: string): string[] {
  const prefix = dir === '/' ? '/' : dir + '/'
  const names = new Set<string>()
  for (const p of [...Object.keys(m.files), ...Object.keys(m.dirs)]) {
    if (!p.startsWith(prefix) || p === dir) continue
    const rest = p.slice(prefix.length)
    const slash = rest.indexOf('/')
    if (slash === -1) names.add(p in m.dirs ? rest + '/' : rest)
    else names.add(rest.slice(0, slash) + '/')
  }
  return [...names].sort((a, b) => a.replace(/\/$/, '').localeCompare(b.replace(/\/$/, '')))
}
