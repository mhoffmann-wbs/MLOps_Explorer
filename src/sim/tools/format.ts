// `ruff format`: a black-style formatter working on tokens. It normalises quotes, spacing, indentation and
// blank lines, and splits long bracketed lines. Lines with comments inside brackets are kept as written.
import { tokenize, type Token } from '../python/tokenize'

export interface FormatConfig {
  lineLength: number
  quoteStyle: 'double' | 'single' | 'preserve'
}

const KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from',
  'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
])
const BINARY = new Set([
  '+', '-', '*', '/', '//', '%', '**', '@', '&', '|', '^', '<<', '>>', '<', '>', '<=', '>=', '==', '!=', '=', '+=', '-=', '*=', '/=',
  '//=', '%=', '**=', '&=', '|=', '^=', '>>=', '<<=', '@=', '->', ':=',
])
const OPENERS = new Set(['(', '[', '{'])
const CLOSERS = new Set([')', ']', '}'])
const MATCH: Record<string, string> = { '(': ')', '[': ']', '{': '}' }

interface Logical {
  tokens: Token[]
  /** Comment at the end of the line (outside brackets). */
  trailing?: string
  indent: number
  blankBefore: number
  /** Original source lines, used verbatim when the line can't be reformatted safely. */
  raw: string[]
  verbatim: boolean
}

interface CommentLine {
  comment: string
  col: number
  blankBefore: number
}

type Item = { kind: 'code'; line: Logical } | { kind: 'comment'; c: CommentLine; indent: number }

export function format(source: string, cfg: FormatConfig): string {
  const toks = tokenize(source)
  const srcLines = source.replace(/\r\n/g, '\n').split('\n')
  const items: Item[] = []
  let indent = 0
  let blanks = 0
  let cur: Token[] = []
  let depth = 0
  let firstLine = 0

  for (const t of toks) {
    if (t.type === 'indent') {
      indent++
      continue
    }
    if (t.type === 'dedent') {
      indent--
      continue
    }
    if (t.type === 'eof') break
    if (!cur.length && t.type === 'nl') {
      blanks++
      continue
    }
    if (!cur.length && t.type === 'comment') {
      items.push({ kind: 'comment', c: { comment: t.value, col: t.col, blankBefore: blanks }, indent })
      blanks = 0
      continue
    }
    if (t.type === 'nl' && cur.length) continue // newline inside brackets
    if (t.type === 'newline') {
      const trailing = cur[cur.length - 1]?.type === 'comment' && depth === 0 ? cur.pop()!.value : undefined
      const verbatim = cur.some((x) => x.type === 'comment')
      const lastLine = Math.max(...cur.map((x) => x.endLine), firstLine)
      items.push({ kind: 'code', line: { tokens: cur, trailing, indent, blankBefore: blanks, raw: srcLines.slice(firstLine - 1, lastLine), verbatim } })
      cur = []
      blanks = 0
      depth = 0
      continue
    }
    if (!cur.length) firstLine = t.line
    if (t.type === 'op' && OPENERS.has(t.value)) depth++
    if (t.type === 'op' && CLOSERS.has(t.value)) depth--
    cur.push(t)
  }

  const out: string[] = []
  let prevCode: Logical | null = null
  let prevTopLevelWasDef = false
  let pendingComments: { c: CommentLine; indent: number }[] = []

  const isDefLike = (l: Logical) => l.tokens[0]?.value === 'def' || l.tokens[0]?.value === 'class' || l.tokens[0]?.value === '@' || (l.tokens[0]?.value === 'async' && l.tokens[1]?.value === 'def')
  const isDecorator = (l: Logical | null) => l?.tokens[0]?.value === '@'
  const opensBlock = (l: Logical | null) => !!l && l.tokens[l.tokens.length - 1]?.value === ':'

  const blankLinesFor = (l: Logical, original: number): number => {
    if (!prevCode) return 0
    if (opensBlock(prevCode) && l.indent > prevCode.indent) return 0
    if (isDecorator(prevCode)) return 0
    if (l.indent === 0) {
      if (isDefLike(l) || prevTopLevelWasDef) return 2
      return Math.min(original, 2)
    }
    if (isDefLike(l)) return 1
    return Math.min(original, 1)
  }

  for (const item of items) {
    if (item.kind === 'comment') {
      pendingComments.push(item)
      continue
    }
    const l = item.line
    // Comments directly above a statement belong to it: the statement's blank lines go before them.
    const firstBlank = pendingComments.length ? pendingComments[0].c.blankBefore : l.blankBefore
    const n = blankLinesFor(l, firstBlank)
    for (let i = 0; i < n; i++) out.push('')
    pendingComments.forEach((pc, i) => {
      if (i > 0) for (let k = 0; k < Math.min(pc.c.blankBefore, l.indent === 0 ? 2 : 1); k++) out.push('')
      out.push('    '.repeat(commentIndent(pc.c.col, l.indent, pc.indent)) + normaliseComment(pc.c.comment))
    })
    if (pendingComments.length && l.blankBefore) {
      for (let k = 0; k < Math.min(l.blankBefore, l.indent === 0 ? 2 : 1); k++) out.push('')
    }
    pendingComments = []

    out.push(...renderLogical(l, cfg))
    if (l.indent === 0) prevTopLevelWasDef = isDefLike(l)
    prevCode = l
  }
  // Trailing comments at the end of the file.
  for (const pc of pendingComments) {
    for (let k = 0; k < Math.min(pc.c.blankBefore, 2); k++) out.push('')
    out.push('    '.repeat(commentIndent(pc.c.col, 0, pc.indent)) + normaliseComment(pc.c.comment))
  }
  while (out.length && out[out.length - 1] === '') out.pop()
  return out.length ? out.join('\n') + '\n' : ''
}

function commentIndent(col: number, nextIndent: number, blockIndent: number): number {
  // A comment keeps the deepest open indentation level that fits where it was written.
  const written = Math.floor((col - 1) / 4)
  return Math.max(Math.min(written, Math.max(blockIndent, nextIndent)), Math.min(nextIndent, written))
}

function normaliseComment(c: string): string {
  if (c.startsWith('#!') || c.startsWith('#:') || /^#\s/.test(c) || c === '#') return c.trimEnd()
  return ('# ' + c.slice(1)).trimEnd()
}

// ---- rendering one logical line ----

function renderLogical(l: Logical, cfg: FormatConfig): string[] {
  const pad = '    '.repeat(l.indent)
  if (l.verbatim) {
    const base = /^\s*/.exec(l.raw[0])![0].length
    return l.raw.map((r, i) => (i === 0 ? pad + r.trimStart() : pad + r.slice(Math.min(base, /^\s*/.exec(r)![0].length))).trimEnd())
  }
  const toks = l.tokens.map((t) => (t.type === 'string' ? { ...t, value: normaliseString(t.value, cfg) } : t))
  const lines = split(toks, l.indent, cfg)
  if (l.trailing) lines[lines.length - 1] += '  ' + normaliseComment(l.trailing)
  return lines
}

function normaliseString(raw: string, cfg: FormatConfig): string {
  if (cfg.quoteStyle === 'preserve') return raw
  const m = /^([rRbBuUfF]*)('''|"""|'|")/.exec(raw)!
  const prefix = m[1]
  const q = m[2]
  const body = raw.slice(m[0].length, raw.length - q.length)
  const want = cfg.quoteStyle === 'double' ? '"' : "'"
  const other = want === '"' ? "'" : '"'
  if (q.length === 3) {
    if (q[0] === want) return raw
    if (body.includes(want.repeat(3)) || body.endsWith(want)) return raw
    return prefix + want.repeat(3) + body + want.repeat(3)
  }
  if (q === want) return raw
  // Switch quotes only if that doesn't add escapes (black's rule).
  const isRaw = /r/i.test(prefix)
  if (body.includes(want) && (isRaw || countUnescaped(body, want) > 0)) return raw
  if (/f/i.test(prefix) && /\{[^}]*["']/.test(body)) return raw
  const newBody = isRaw ? body : body.replace(new RegExp(`\\\\${other}`, 'g'), other)
  return prefix + want + newBody + want
}

function countUnescaped(body: string, ch: string): number {
  let n = 0
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\') i++
    else if (body[i] === ch) n++
  }
  return n
}

/** Renders tokens on one line with canonical spacing. */
function flat(toks: Token[]): string {
  let out = ''
  const stack: { open: string; call: boolean; kind: 'call' | 'def' | 'sub' | 'other' }[] = []
  let sawColonInArg = false
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    const prev = toks[i - 1]
    const next = toks[i + 1]
    const top = stack[stack.length - 1]
    let space = i > 0 && needSpace(prev, t, toks[i - 2], next, top, sawColonInArg)
    if (t.value === ':' && t.type === 'op' && top?.open === '(' && (top.kind === 'def' || top.kind === 'call')) sawColonInArg = true
    if (t.value === ',' && t.type === 'op') sawColonInArg = false
    if (out.endsWith(' ') && space) space = false
    out += (space ? ' ' : '') + t.value
    if (t.type === 'op' && OPENERS.has(t.value)) {
      const isCall = !!prev && (prev.type === 'name' && !KEYWORDS.has(prev.value) || (prev.type === 'op' && CLOSERS.has(prev.value)) || prev.type === 'string')
      const isDef = toks[0]?.value === 'def' && stack.length === 0 && t.value === '('
      stack.push({ open: t.value, call: isCall, kind: isDef ? 'def' : t.value === '(' && isCall ? 'call' : t.value === '[' && isCall ? 'sub' : 'other' })
      sawColonInArg = false
    }
    if (t.type === 'op' && CLOSERS.has(t.value)) stack.pop()
  }
  return out
}

function isUnaryContext(prev: Token | undefined): boolean {
  if (!prev) return true
  if (prev.type === 'op') return !CLOSERS.has(prev.value)
  if (prev.type === 'name') return KEYWORDS.has(prev.value) && !['True', 'False', 'None'].includes(prev.value)
  return false
}

function simpleOperand(t: Token | undefined): boolean {
  return !!t && (t.type === 'number' || (t.type === 'name' && !KEYWORDS.has(t.value)))
}

function needSpace(
  prev: Token,
  t: Token,
  prev2: Token | undefined,
  next: Token | undefined,
  top: { open: string; call: boolean; kind: string } | undefined,
  annotatedArg: boolean,
): boolean {
  const p = prev.value
  const v = t.value
  const pOp = prev.type === 'op'
  const tOp = t.type === 'op'
  if (pOp && OPENERS.has(p)) return false
  if (tOp && CLOSERS.has(v)) return false
  if (tOp && (v === ',' || v === ';')) return false
  if (pOp && p === '@' && !prev2) return false // decorator
  // Keyword arguments and defaults: `f(a=1)` but `def f(a: int = 1)` and `x = 1`.
  if ((tOp && v === '=') || (pOp && p === '=')) {
    return !(top && top.open === '(' && (top.kind === 'call' || top.kind === 'def') && !annotatedArg)
  }
  // Unary operators and unpacking (`-x`, `f(*args)`, `def f(**kw)`, `a, *rest = …`) hug their operand.
  if (pOp && (p === '-' || p === '+' || p === '~' || p === '*' || p === '**') && isUnaryContext(prev2)) return false
  if (tOp && v === '.') return prev.type === 'name' && (p === 'from' || p === 'import')
  if (pOp && p === '.') return false
  if (tOp && OPENERS.has(v)) {
    if (prev.type === 'name') return KEYWORDS.has(p)
    if (pOp) return !CLOSERS.has(p) && p !== '.' && p !== '@'
    return prev.type !== 'string' || v !== '['
  }
  if (tOp && v === ':') {
    return false
  }
  if (pOp && p === ':') {
    if (top?.kind === 'sub') return false
    return true
  }
  if (pOp && p === ',') return true
  if (tOp && (v === '*' || v === '**') && isUnaryContext(prev)) return true
  // Power hugs simple operands, like black: `x**2`, `2**-1`.
  if (tOp && v === '**' && simpleOperand(prev) && (simpleOperand(next) || next?.value === '-')) return false
  if (pOp && p === '**' && simpleOperand(prev2) && (simpleOperand(t) || v === '-')) return false
  if (tOp && BINARY.has(v)) return true
  if (pOp && BINARY.has(p)) return true
  if (tOp && (v === '-' || v === '+' || v === '~')) return true
  // Words next to words.
  return true
}

/** Splits a logical line that is too long at its last top-level bracket (black's "right hand split"). */
function split(toks: Token[], indent: number, cfg: FormatConfig): string[] {
  const pad = '    '.repeat(indent)
  const line = pad + flat(toks)
  const magic = hasMagicTrailingComma(toks)
  if ([...line].length <= cfg.lineLength && !magic) return [line]

  // Find the last opening bracket at depth 0 whose closer is followed only by a few tokens (e.g. `):`).
  let depth = 0
  let open = -1
  let close = -1
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (t.type !== 'op') continue
    if (OPENERS.has(t.value)) {
      if (depth === 0) open = i
      depth++
    } else if (CLOSERS.has(t.value)) {
      depth--
      if (depth === 0) close = i
    }
  }
  if (open === -1 || close < open || close === open + 1) return [line]
  // Prefer the bracket whose closing part is short (the last one at depth 0).
  const head = toks.slice(0, open + 1)
  const body = toks.slice(open + 1, close)
  const tail = toks.slice(close)
  const bodyFlat = '    '.repeat(indent + 1) + flat(body)
  const bodyMagic = hasMagicTrailingComma(toks.slice(open, close + 1)) && toks[close - 1]?.value === ','
  let middle: string[]
  if ([...bodyFlat].length <= cfg.lineLength && !bodyMagic && !hasMagicTrailingComma(body)) {
    middle = [bodyFlat]
  } else {
    const parts = splitOnCommas(body)
    // A single part (no commas at depth 0) that is still too long: split it recursively.
    if (parts.length === 1 && !bodyMagic) middle = split(parts[0], indent + 1, cfg)
    else middle = parts.filter((p) => p.length).flatMap((p) => {
      const rendered = split(p, indent + 1, cfg)
      rendered[rendered.length - 1] += ','
      return rendered
    })
  }
  const headLine = pad + flat(head)
  const tailLine = pad + flat(tail)
  return [headLine, ...middle, tailLine]
}

function splitOnCommas(toks: Token[]): Token[][] {
  const parts: Token[][] = [[]]
  let depth = 0
  for (const t of toks) {
    if (t.type === 'op' && OPENERS.has(t.value)) depth++
    if (t.type === 'op' && CLOSERS.has(t.value)) depth--
    if (t.type === 'op' && t.value === ',' && depth === 0) {
      parts.push([])
      continue
    }
    parts[parts.length - 1].push(t)
  }
  return parts
}

/** A comma right before a closing bracket (not a 1-tuple) asks to keep one item per line. */
function hasMagicTrailingComma(toks: Token[]): boolean {
  for (let i = 1; i < toks.length; i++) {
    const t = toks[i]
    if (t.type !== 'op' || !CLOSERS.has(t.value) || toks[i - 1].value !== ',') continue
    // `(x,)` is a tuple, not a magic comma.
    let depth = 0
    let commas = 0
    let j = i - 1
    for (; j >= 0; j--) {
      const u = toks[j]
      if (u.type === 'op' && CLOSERS.has(u.value)) depth++
      else if (u.type === 'op' && OPENERS.has(u.value)) {
        if (depth === 0) break
        depth--
      } else if (u.value === ',' && depth === 0) commas++
    }
    if (t.value === ')' && commas === 1 && toks[j]?.value === '(' && !(j > 0 && (toks[j - 1].type === 'name' || CLOSERS.has(toks[j - 1].value)))) continue
    if (MATCH[toks[j]?.value] === t.value) return true
  }
  return false
}
