// A Python tokenizer (enough of the real one for the project's code, tests, ruff and the formatter).
// Comments are kept as tokens so ruff can read `# noqa` and the formatter can keep them.

export type TokType = 'name' | 'number' | 'string' | 'op' | 'comment' | 'newline' | 'nl' | 'indent' | 'dedent' | 'eof'

export interface Token {
  type: TokType
  value: string
  /** 1-based line and column of the first character. */
  line: number
  col: number
  /** Line of the last character (strings can span lines). */
  endLine: number
}

export class PySyntaxError extends Error {
  readonly line: number
  readonly col: number
  constructor(message: string, line: number, col: number) {
    super(message)
    this.line = line
    this.col = col
  }
}

const OPS = [
  '**=', '//=', '>>=', '<<=', '...', '->', ':=',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '@=', '**', '//', '==', '!=', '<=', '>=', '<<', '>>',
  '+', '-', '*', '/', '%', '@', '&', '|', '^', '~', '<', '>', '(', ')', '[', ']', '{', '}', ',', ':', '.', ';', '=', '!',
]

const STRING_START = /^([rRbBuUfF]{0,2})('''|"""|'|")/
const NAME = /^[A-Za-z_À-￿][\wÀ-￿]*/
const NUMBER = /^(0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(\d[\d_]*(\.[\d_]*)?|\.\d[\d_]*)([eE][+-]?\d+)?[jJ]?)/

export function tokenize(source: string): Token[] {
  const src = source.replace(/\r\n/g, '\n')
  const toks: Token[] = []
  const lineStarts = [0]
  for (let k = 0; k < src.length; k++) if (src[k] === '\n') lineStarts.push(k + 1)
  const where = (p: number) => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid] <= p) lo = mid
      else hi = mid - 1
    }
    return { line: lo + 1, col: p - lineStarts[lo] + 1 }
  }
  const push = (type: TokType, value: string, start: number) => {
    const a = where(start)
    const b = where(start + Math.max(0, value.length - 1))
    toks.push({ type, value, line: a.line, col: a.col, endLine: b.line })
  }

  const indents = [0]
  let depth = 0
  let pos = 0
  let atLineStart = true

  while (pos < src.length) {
    if (atLineStart && depth === 0) {
      let p = pos
      let width = 0
      while (src[p] === ' ' || src[p] === '\t') {
        width += src[p] === '\t' ? 4 - (width % 4) : 1
        p++
      }
      // Blank and comment-only lines don't affect indentation.
      if (p >= src.length || src[p] === '\n' || src[p] === '#') {
        if (src[p] === '#') {
          const end = src.indexOf('\n', p)
          const stop = end === -1 ? src.length : end
          push('comment', src.slice(p, stop), p)
          p = stop
        }
        if (p < src.length) push('nl', '\n', p)
        pos = p + 1
        continue
      }
      if (width > indents[indents.length - 1]) {
        indents.push(width)
        push('indent', src.slice(pos, p), pos)
      } else {
        while (width < indents[indents.length - 1]) {
          indents.pop()
          push('dedent', '', p)
        }
        if (width !== indents[indents.length - 1]) {
          const w = where(p)
          throw new PySyntaxError('unindent does not match any outer indentation level', w.line, 1)
        }
      }
      pos = p
      atLineStart = false
    }

    const ch = src[pos]
    if (ch === '\n') {
      push(depth === 0 ? 'newline' : 'nl', '\n', pos)
      pos++
      atLineStart = depth === 0
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\f') {
      pos++
      continue
    }
    if (ch === '\\' && src[pos + 1] === '\n') {
      pos += 2
      continue
    }
    if (ch === '#') {
      const end = src.indexOf('\n', pos)
      const stop = end === -1 ? src.length : end
      push('comment', src.slice(pos, stop), pos)
      pos = stop
      continue
    }
    const rest = src.slice(pos, pos + 4)
    const sm = STRING_START.exec(rest) ?? STRING_START.exec(src.slice(pos, pos + 5))
    if (sm && (sm[1] === '' || /^[rRbBuUfF]+$/.test(sm[1]))) {
      const quote = sm[2]
      const raw = /r/i.test(sm[1])
      let j = pos + sm[0].length
      for (;;) {
        if (j >= src.length || (quote.length === 1 && src[j] === '\n')) {
          const w = where(pos)
          throw new PySyntaxError(quote.length === 3 ? 'unterminated triple-quoted string literal' : 'unterminated string literal', w.line, w.col)
        }
        if (src[j] === '\\' && !raw) {
          j += 2
          continue
        }
        if (src.startsWith(quote, j)) {
          j += quote.length
          break
        }
        j++
      }
      push('string', src.slice(pos, j), pos)
      pos = j
      continue
    }
    const nm = NAME.exec(src.slice(pos, pos + 200))
    if (nm) {
      push('name', nm[0], pos)
      pos += nm[0].length
      continue
    }
    const num = NUMBER.exec(src.slice(pos, pos + 100))
    if (num && num[0] && num[0] !== '.') {
      push('number', num[0], pos)
      pos += num[0].length
      continue
    }
    const op = OPS.find((o) => src.startsWith(o, pos))
    if (op) {
      if ('([{'.includes(op)) depth++
      if (')]}'.includes(op)) depth = Math.max(0, depth - 1)
      push('op', op, pos)
      pos += op.length
      continue
    }
    const w = where(pos)
    throw new PySyntaxError(`invalid character '${ch}' (U+${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')})`, w.line, w.col)
  }

  const last = toks[toks.length - 1]
  if (last && last.type !== 'newline' && last.type !== 'nl' && last.type !== 'dedent') {
    toks.push({ type: 'newline', value: '\n', line: last.endLine, col: last.col + last.value.length, endLine: last.endLine })
  }
  const endLine = lineStarts.length
  while (indents.length > 1) {
    indents.pop()
    toks.push({ type: 'dedent', value: '', line: endLine, col: 1, endLine })
  }
  toks.push({ type: 'eof', value: '', line: endLine + 1, col: 1, endLine: endLine + 1 })
  return toks
}
