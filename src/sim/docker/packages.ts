// Installed sizes of Python packages: what a `pip install` layer weighs. Derived from the fake index's download sizes.
import { INDEX, normalisePkg } from '../tools/env'

/** Wheels unpack to several times their download size (compiled code, tests, metadata). */
const UNPACK_FACTOR = 4

/** Download size of a package in bytes, parsed from the index's `12.7 MB` / `229 kB` strings. */
export function downloadBytes(name: string): number {
  const info = INDEX[normalisePkg(name)]
  const m = info ? /^([\d.]+)\s*(kB|MB)$/.exec(info.size) : null
  if (!m) return 0
  return Math.round(Number(m[1]) * (m[2] === 'MB' ? 1_000_000 : 1_000))
}

/** Bytes a package takes once installed. */
export const installedBytes = (name: string) => downloadBytes(name) * UNPACK_FACTOR
