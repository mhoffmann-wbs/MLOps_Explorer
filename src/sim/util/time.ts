// World clock helpers. All dates are shown in UTC (+0000) so output doesn't depend on the viewer's time zone.

/** Monday 2 March 2026, 09:00 UTC. */
export const START_CLOCK = Date.UTC(2026, 2, 2, 9, 0, 0) / 1000
/** Each command advances the clock by one minute. */
export const CLOCK_STEP = 60

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number) => String(n).padStart(2, '0')

/** git's default date format: `Mon Mar 2 09:00:00 2026 +0000`. */
export function formatGitDate(seconds: number): string {
  const d = new Date(seconds * 1000)
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  return `${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${time} ${d.getUTCFullYear()} +0000`
}

/** `2 hours ago`, as in `git log --format=%ar` and the UI. */
export function formatRelative(seconds: number, now: number): string {
  const diff = Math.max(0, now - seconds)
  const units: [number, string][] = [
    [365 * 86400, 'year'],
    [30 * 86400, 'month'],
    [7 * 86400, 'week'],
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ]
  for (const [size, name] of units) {
    const n = Math.floor(diff / size)
    if (n >= 1) return `${n} ${name}${n > 1 ? 's' : ''} ago`
  }
  return `${diff} seconds ago`
}

const UNIT_SECONDS: Record<string, number> = {
  second: 1,
  minute: 60,
  hour: 3600,
  day: 86400,
  week: 7 * 86400,
  month: 30 * 86400,
  year: 365 * 86400,
}

/** Parses `--since` / `--until` values: `10 minutes ago`, `1 day ago`, `yesterday`, `2026-03-02`. Null if unknown. */
export function parseApproxDate(text: string, now: number): number | null {
  const t = text.trim().toLowerCase()
  const rel = /^(\d+)[ .]*(second|minute|hour|day|week|month|year)s?([ .]+ago)?$/.exec(t)
  if (rel) return now - Number(rel[1]) * UNIT_SECONDS[rel[2]]
  if (t === 'now') return now
  if (t === 'yesterday') return now - 86400
  if (t === 'today') return now - (now % 86400)
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(t) ? `${t}T00:00:00Z` : t)
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000)
}
