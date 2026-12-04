// Small formatting and naming helpers shared by the Docker commands: sizes, ages, image references, ids.
import { hashText } from '../util/hash'

/** Human size as Docker prints it: `155MB`, `1.02GB`, `4.21kB` (three significant digits, decimal units). */
export function formatSize(bytes: number): string {
  const units = ['B', 'kB', 'MB', 'GB', 'TB']
  let value = bytes
  let i = 0
  while (value >= 1000 && i < units.length - 1) {
    value /= 1000
    i++
  }
  if (i === 0) return `${Math.round(value)}B`
  // 999.7 kB rounds to 1000: show it as 1MB instead.
  if (Number(value.toPrecision(3)) >= 1000 && i < units.length - 1) return `1${units[i + 1]}`
  return `${Number(value.toPrecision(3))}${units[i]}`
}

/** The short id Docker shows (12 hex). */
export const shortId = (id: string) => id.replace(/^sha256:/, '').slice(0, 12)

/** Docker's "2 minutes ago" wording (`Less than a second`, `About an hour`, …), without the ` ago`. */
export function humanDuration(seconds: number): string {
  if (seconds < 1) return 'Less than a second'
  if (seconds === 1) return '1 second'
  if (seconds < 60) return `${seconds} seconds`
  const minutes = Math.floor(seconds / 60)
  if (minutes === 1) return 'About a minute'
  if (minutes < 60) return `${minutes} minutes`
  const hours = Math.round(seconds / 3600)
  if (hours === 1) return 'About an hour'
  if (hours < 48) return `${hours} hours`
  if (hours < 24 * 7 * 2) return `${Math.floor(hours / 24)} days`
  if (hours < 24 * 30 * 2) return `${Math.floor(hours / 24 / 7)} weeks`
  if (hours < 24 * 365 * 2) return `${Math.floor(hours / 24 / 30)} months`
  return `${Math.floor(hours / 24 / 365)} years`
}

export const ago = (then: number, now: number) => `${humanDuration(Math.max(0, now - then))} ago`

/** 64 hex characters derived from a text (two seeds of the 40-hex hash). */
export const sha64 = (text: string) => (hashText(text) + hashText(`${text}\u0000`)).slice(0, 64)

export interface ImageRef {
  /** `weather-cleaner`, `ada/weather-cleaner`, `python` (the `docker.io/` and `library/` prefixes are dropped). */
  repo: string
  tag: string
  /** The tag was not typed (`Using default tag: latest`). */
  implicitTag: boolean
}

/** Splits `ada/weather-cleaner:1.0` into repository and tag (default `latest`). */
export function parseRef(ref: string): ImageRef {
  const stripped = ref.replace(/^(index\.)?docker\.io\//, '').replace(/^library\//, '')
  const colon = stripped.lastIndexOf(':')
  const hasTag = colon > stripped.lastIndexOf('/')
  return { repo: hasTag ? stripped.slice(0, colon) : stripped, tag: hasTag ? stripped.slice(colon + 1) : 'latest', implicitTag: !hasTag }
}

export const refString = (r: { repo: string; tag: string }) => `${r.repo}:${r.tag}`

/** Docker's repository name rules: lower case letters, digits and `._-`, with `/` between components. */
export const validRepo = (repo: string) => /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/.test(repo)

/** Joins an argv for display, as Docker shows a command: `python src/clean.py --input x`. */
export const commandText = (argv: string[]) => argv.join(' ')
