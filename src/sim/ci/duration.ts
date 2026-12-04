// Deterministic step durations: a number between `lo` and `hi` seconds derived from the content, never from a clock.
import { hashText } from '../util/hash'

export function span(key: string, lo: number, hi: number): number {
  return lo + (parseInt(hashText(key).slice(0, 8), 16) % (hi - lo + 1))
}
