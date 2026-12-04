// Deterministic 40-hex "SHA-1 look-alike": five FNV-1a passes with different seeds. Not cryptographic, just stable.

export function hashText(text: string): string {
  let out = ''
  for (let seed = 0; seed < 5; seed++) {
    let h = (0x811c9dc5 ^ Math.imul(seed + 1, 0x9e3779b1)) >>> 0
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i)
      h = Math.imul(h, 0x01000193) >>> 0
    }
    // Final avalanche so similar inputs don't produce similar prefixes.
    h ^= h >>> 16
    h = Math.imul(h, 0x85ebca6b) >>> 0
    h ^= h >>> 13
    out += (h >>> 0).toString(16).padStart(8, '0')
  }
  return out
}

export const short = (hash: string) => hash.slice(0, 7)
