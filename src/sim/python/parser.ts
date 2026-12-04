// Recursive-descent parser for the Python subset in ast.ts. Errors use CPython's wording where practical.
import type { Alias, Comprehension, Expr, FStrPart, Handler, Module, Param, Stmt } from './ast'
import { PySyntaxError, tokenize, type Token } from './tokenize'

const KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
  'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try',
  'while', 'with', 'yield',
])
const AUG = new Set(['+=', '-=', '*=', '/=', '//=', '%=', '**=', '&=', '|=', '^=', '>>=', '<<=', '@='])
const COMPARE = new Set(['<', '>', '==', '>=', '<=', '!='])

export function parse(source: string): Module {
  return new Parser(tokenize(source).filter((t) => t.type !== 'comment' && t.type !== 'nl')).module()
}

/** Decodes a string literal token (prefix, quotes, escapes). */
export function stringValue(raw: string): { value: string; prefix: string } {
  const m = /^([rRbBuUfF]*)('''|"""|'|")/.exec(raw)!
  const prefix = m[1].toLowerCase()
  const body = raw.slice(m[0].length, raw.length - m[2].length)
  if (prefix.includes('r')) return { value: body, prefix }
  const value = body.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[0-7]{1,3}|\n|.)/g, (_, e: string) => {
    switch (e[0]) {
      case 'n':
        return '\n'
      case 't':
        return '\t'
      case 'r':
        return '\r'
      case '0':
        return e.length > 1 ? String.fromCharCode(parseInt(e, 8)) : '\0'
      case '\\':
        return '\\'
      case "'":
        return "'"
      case '"':
        return '"'
      case '\n':
        return ''
      case 'u':
      case 'x':
        return String.fromCharCode(parseInt(e.slice(1), 16))
      default:
        return '\\' + e
    }
  })
  return { value, prefix }
}

class Parser {
  private i = 0
  private readonly toks: Token[]

  constructor(toks: Token[]) {
    this.toks = toks
  }

  private get t(): Token {
    return this.toks[this.i]
  }
  /** The current token's type (a method, so TypeScript doesn't keep stale narrowings across `next()`). */
  private type(): Token['type'] {
    return this.toks[this.i].type
  }
  private peek(n = 1): Token {
    return this.toks[Math.min(this.i + n, this.toks.length - 1)]
  }
  private next(): Token {
    return this.toks[this.i++]
  }
  private is(value: string, type?: Token['type']): boolean {
    const t = this.t
    return t.value === value && (type ? t.type === type : t.type === 'op' || t.type === 'name')
  }
  private accept(value: string): boolean {
    if (this.is(value)) {
      this.i++
      return true
    }
    return false
  }
  private fail(message: string, t: Token = this.t): never {
    throw new PySyntaxError(message, t.line, t.col)
  }
  private expect(value: string): Token {
    if (!this.is(value)) {
      const t = this.t
      const found = t.type === 'newline' ? 'newline' : t.type === 'eof' ? 'end of file' : t.type === 'indent' ? 'indent' : `'${t.value}'`
      this.fail(value === ':' ? `expected ':'` : `expected '${value}', found ${found}`)
    }
    return this.next()
  }
  private name(): Token {
    const t = this.t
    if (t.type !== 'name' || KEYWORDS.has(t.value)) this.fail('invalid syntax')
    return this.next()
  }

  module(): Module {
    const body: Stmt[] = []
    while (this.type() !== 'eof') {
      if (this.type() === 'newline') {
        this.next()
        continue
      }
      if (this.type() === 'indent') this.fail('unexpected indent')
      body.push(...this.statement())
    }
    return { body }
  }

  private block(): Stmt[] {
    this.expect(':')
    if (this.type() !== 'newline') {
      // Simple statements on the same line: `if x: return y`
      return this.simpleLine()
    }
    this.next()
    const indent = this.t
    if (indent.type !== 'indent') this.fail('expected an indented block')
    this.next()
    const body: Stmt[] = []
    while (this.type() !== 'dedent' && this.type() !== 'eof') {
      if (this.type() === 'newline') {
        this.next()
        continue
      }
      body.push(...this.statement())
    }
    if (this.type() === 'dedent') this.next()
    return body
  }

  private statement(): Stmt[] {
    const t = this.t
    if (t.type === 'name') {
      switch (t.value) {
        case 'def':
          return [this.funcDef([])]
        case 'class':
          return [this.classDef([])]
        case 'if':
          return [this.ifStmt()]
        case 'for':
          return [this.forStmt()]
        case 'while':
          return [this.whileStmt()]
        case 'try':
          return [this.tryStmt()]
        case 'with':
          return [this.withStmt()]
        case 'async':
          this.fail('async code is not supported in this simulation')
      }
    }
    if (t.value === '@' && t.type === 'op') {
      const decorators: Expr[] = []
      while (this.accept('@')) {
        decorators.push(this.expr())
        this.expect_newline()
      }
      if (this.is('def')) return [this.funcDef(decorators)]
      if (this.is('class')) return [this.classDef(decorators)]
      this.fail('invalid syntax')
    }
    return this.simpleLine()
  }

  private expect_newline() {
    if (this.type() === 'newline') this.next()
    else if (this.type() !== 'eof') this.fail('invalid syntax')
  }

  private simpleLine(): Stmt[] {
    const out = [this.simple()]
    while (this.accept(';')) {
      if (this.type() === 'newline' || this.type() === 'eof') break
      out.push(this.simple())
    }
    this.expect_newline()
    return out
  }

  private at<T extends object>(t: Token, node: T): T & { line: number; col: number; endLine: number } {
    const prev = this.toks[Math.max(0, this.i - 1)]
    return { ...node, line: t.line, col: t.col, endLine: Math.max(t.line, prev.endLine) }
  }

  private simple(): Stmt {
    const t = this.t
    if (t.type === 'name') {
      switch (t.value) {
        case 'pass':
        case 'break':
        case 'continue':
          this.next()
          return this.at(t, { k: t.value as 'pass' })
        case 'return': {
          this.next()
          const value = this.endOfSimple() ? undefined : this.exprList()
          return this.at(t, { k: 'return' as const, value })
        }
        case 'raise': {
          this.next()
          if (this.endOfSimple()) return this.at(t, { k: 'raise' as const })
          const exc = this.expr()
          const cause = this.accept('from') ? this.expr() : undefined
          return this.at(t, { k: 'raise' as const, exc, cause })
        }
        case 'assert': {
          this.next()
          const test = this.expr()
          const msg = this.accept(',') ? this.expr() : undefined
          return this.at(t, { k: 'assert' as const, test, msg })
        }
        case 'import': {
          this.next()
          const names: Alias[] = []
          do {
            const n = this.t
            const name = this.dotted()
            const asname = this.accept('as') ? this.name().value : undefined
            names.push({ name, asname, line: n.line, col: n.col })
          } while (this.accept(','))
          return this.at(t, { k: 'import' as const, names })
        }
        case 'from': {
          this.next()
          let level = 0
          while (this.is('.') || this.is('...')) level += this.next().value.length
          const module = this.is('import') ? '' : this.dotted()
          this.expect('import')
          const names: Alias[] = []
          const paren = this.accept('(')
          if (!paren && this.accept('*')) {
            names.push({ name: '*', line: t.line, col: t.col })
          } else {
            do {
              if (paren && this.is(')')) break
              const n = this.t
              const name = this.name().value
              const asname = this.accept('as') ? this.name().value : undefined
              names.push({ name, asname, line: n.line, col: n.col })
            } while (this.accept(','))
          }
          if (paren) this.expect(')')
          return this.at(t, { k: 'from' as const, module, level, names })
        }
        case 'global':
        case 'nonlocal': {
          this.next()
          const names = [this.name().value]
          while (this.accept(',')) names.push(this.name().value)
          return this.at(t, { k: t.value as 'global', names })
        }
        case 'del': {
          this.next()
          const targets = [this.expr()]
          while (this.accept(',')) targets.push(this.expr())
          return this.at(t, { k: 'del' as const, targets })
        }
        case 'yield':
          this.fail('generators (yield) are not supported in this simulation')
      }
    }
    const first = this.exprList(true)
    if (this.is('=')) {
      const targets = [first]
      let value: Expr = first
      while (this.accept('=')) {
        value = this.exprList(true)
        targets.push(value)
      }
      targets.pop()
      for (const target of targets) this.checkTarget(target)
      return this.at(t, { k: 'assign' as const, targets, value })
    }
    if (this.type() === 'op' && AUG.has(this.t.value)) {
      const op = this.next().value.slice(0, -1)
      this.checkTarget(first)
      return this.at(t, { k: 'augassign' as const, target: first, op, value: this.exprList() })
    }
    if (this.accept(':')) {
      const annotation = this.expr()
      const value = this.accept('=') ? this.exprList() : undefined
      return this.at(t, { k: 'annassign' as const, target: first, annotation, value })
    }
    return this.at(t, { k: 'expr' as const, value: first })
  }

  private checkTarget(e: Expr) {
    if (e.k === 'name' || e.k === 'attr' || e.k === 'sub') return
    if (e.k === 'tuple' || e.k === 'list') return e.elts.forEach((x) => this.checkTarget(x.k === 'starred' ? x.value : x))
    throw new PySyntaxError(
      e.k === 'call' ? 'cannot assign to function call here. Maybe you meant \'==\' instead of \'=\'?' : 'cannot assign to expression here. Maybe you meant \'==\' instead of \'=\'?',
      e.line,
      e.col,
    )
  }

  private endOfSimple(): boolean {
    return this.type() === 'newline' || this.type() === 'eof' || this.is(';')
  }

  private dotted(): string {
    let name = this.name().value
    while (this.accept('.')) name += '.' + this.name().value
    return name
  }

  private funcDef(decorators: Expr[]): Stmt {
    const t = this.expect('def')
    const name = this.name().value
    this.expect('(')
    const params = this.params(')')
    this.expect(')')
    const returns = this.accept('->') ? this.expr() : undefined
    const body = this.block()
    return { k: 'def', name, params, body, decorators, returns, line: t.line, col: t.col, endLine: this.toks[this.i - 1].endLine }
  }

  private params(close: string): Param[] {
    const params: Param[] = []
    let kwonly = false
    while (!this.is(close)) {
      const t = this.t
      if (this.accept('**')) {
        params.push({ name: this.name().value, kind: 'kwargs', line: t.line, col: t.col })
      } else if (this.accept('*')) {
        if (this.is(',') || this.is(close)) kwonly = true
        else {
          params.push({ name: this.name().value, kind: 'varargs', line: t.line, col: t.col })
          kwonly = true
        }
      } else if (this.accept('/')) {
        // positional-only marker: ignore
      } else {
        const name = this.name().value
        const annotation = close === ')' && this.accept(':') ? this.expr() : undefined
        const def = this.accept('=') ? this.expr() : undefined
        if (!def && params.some((p) => p.default && p.kind === 'normal') && !kwonly) {
          this.fail('parameter without a default follows parameter with a default', t)
        }
        params.push({ name, default: def, annotation, kind: kwonly ? 'kwonly' : 'normal', line: t.line, col: t.col })
      }
      if (!this.accept(',')) break
    }
    return params
  }

  private classDef(decorators: Expr[]): Stmt {
    const t = this.expect('class')
    const name = this.name().value
    const bases: Expr[] = []
    if (this.accept('(')) {
      while (!this.is(')')) {
        bases.push(this.expr())
        if (!this.accept(',')) break
      }
      this.expect(')')
    }
    const body = this.block()
    return { k: 'class', name, bases, body, decorators, line: t.line, col: t.col, endLine: this.toks[this.i - 1].endLine }
  }

  private ifStmt(): Stmt {
    const t = this.next() // 'if' or 'elif'
    const test = this.namedExpr()
    const body = this.block()
    let orelse: Stmt[] = []
    if (this.is('elif')) orelse = [this.ifStmt()]
    else if (this.accept('else')) orelse = this.block()
    return { k: 'if', test, body, orelse, line: t.line, col: t.col, endLine: this.toks[this.i - 1].endLine }
  }

  private forStmt(): Stmt {
    const t = this.expect('for')
    const target = this.targetList()
    this.expect('in')
    const iter = this.exprList()
    const body = this.block()
    const orelse = this.accept('else') ? this.block() : []
    return { k: 'for', target, iter, body, orelse, line: t.line, col: t.col, endLine: this.toks[this.i - 1].endLine }
  }

  private whileStmt(): Stmt {
    const t = this.expect('while')
    const test = this.namedExpr()
    const body = this.block()
    const orelse = this.accept('else') ? this.block() : []
    return { k: 'while', test, body, orelse, line: t.line, col: t.col, endLine: this.toks[this.i - 1].endLine }
  }

  private tryStmt(): Stmt {
    const t = this.expect('try')
    const body = this.block()
    const handlers: Handler[] = []
    while (this.is('except')) {
      const h = this.next()
      let type: Expr | undefined
      let name: string | undefined
      if (!this.is(':')) {
        type = this.expr()
        if (this.accept('as')) name = this.name().value
      }
      handlers.push({ type, name, body: this.block(), line: h.line, col: h.col })
    }
    const orelse = this.accept('else') ? this.block() : []
    const finalbody = this.accept('finally') ? this.block() : []
    if (!handlers.length && !finalbody.length) this.fail("expected 'except' or 'finally' block")
    return { k: 'try', body, handlers, orelse, finalbody, line: t.line, col: t.col, endLine: this.toks[this.i - 1].endLine }
  }

  private withStmt(): Stmt {
    const t = this.expect('with')
    const items: { expr: Expr; target?: Expr }[] = []
    do {
      const expr = this.expr()
      const target = this.accept('as') ? this.targetAtom() : undefined
      items.push({ expr, target })
    } while (this.accept(','))
    const body = this.block()
    return { k: 'with', items, body, line: t.line, col: t.col, endLine: this.toks[this.i - 1].endLine }
  }

  // ---- expressions ----

  /** Comma-separated expressions; more than one (or a trailing comma) makes a tuple. */
  private exprList(allowStar = false): Expr {
    const t = this.t
    const first = allowStar && this.is('*') ? this.starred() : this.expr()
    if (!this.is(',')) return first
    const elts = [first]
    while (this.accept(',')) {
      if (this.endOfSimple() || this.is('=') || this.is(')') || (this.type() === 'op' && AUG.has(this.t.value))) break
      elts.push(allowStar && this.is('*') ? this.starred() : this.expr())
    }
    return { k: 'tuple', elts, line: t.line, col: t.col }
  }

  private targetList(): Expr {
    const t = this.t
    const first = this.targetAtom()
    if (!this.is(',')) return first
    const elts = [first]
    while (this.accept(',')) {
      if (this.is('in')) break
      elts.push(this.targetAtom())
    }
    return { k: 'tuple', elts, line: t.line, col: t.col }
  }

  private targetAtom(): Expr {
    if (this.is('*')) return this.starred()
    return this.bitOr()
  }

  private starred(): Expr {
    const t = this.expect('*')
    return { k: 'starred', value: this.bitOr(), line: t.line, col: t.col }
  }

  private namedExpr(): Expr {
    if (this.type() === 'name' && this.peek().value === ':=') {
      const t = this.next()
      this.next()
      return { k: 'walrus', target: t.value, value: this.expr(), line: t.line, col: t.col }
    }
    return this.expr()
  }

  expr(): Expr {
    const t = this.t
    if (this.is('lambda')) {
      this.next()
      const params = this.params(':')
      this.expect(':')
      return { k: 'lambda', params, body: this.expr(), line: t.line, col: t.col }
    }
    const body = this.orExpr()
    if (this.is('if') && this.type() === 'name') {
      this.next()
      const test = this.orExpr()
      this.expect('else')
      return { k: 'ifexp', test, body, orelse: this.expr(), line: t.line, col: t.col }
    }
    return body
  }

  private orExpr(): Expr {
    const t = this.t
    const first = this.andExpr()
    if (!this.is('or')) return first
    const values = [first]
    while (this.accept('or')) values.push(this.andExpr())
    return { k: 'bool', op: 'or', values, line: t.line, col: t.col }
  }

  private andExpr(): Expr {
    const t = this.t
    const first = this.notExpr()
    if (!this.is('and')) return first
    const values = [first]
    while (this.accept('and')) values.push(this.notExpr())
    return { k: 'bool', op: 'and', values, line: t.line, col: t.col }
  }

  private notExpr(): Expr {
    const t = this.t
    if (this.accept('not')) return { k: 'unary', op: 'not', operand: this.notExpr(), line: t.line, col: t.col }
    return this.comparison()
  }

  private comparison(): Expr {
    const t = this.t
    const left = this.bitOr()
    const ops: string[] = []
    const comparators: Expr[] = []
    for (;;) {
      if (this.type() === 'op' && COMPARE.has(this.t.value)) ops.push(this.next().value)
      else if (this.is('in')) ops.push(this.next().value)
      else if (this.is('not') && this.peek().value === 'in') {
        this.next()
        this.next()
        ops.push('not in')
      } else if (this.is('is')) {
        this.next()
        ops.push(this.accept('not') ? 'is not' : 'is')
      } else break
      comparators.push(this.bitOr())
    }
    return ops.length ? { k: 'cmp', left, ops, comparators, line: t.line, col: t.col } : left
  }

  private binary(next: () => Expr, ops: string[]): Expr {
    const t = this.t
    let left = next()
    while (this.type() === 'op' && ops.includes(this.t.value)) {
      const op = this.next().value
      left = { k: 'bin', op, left, right: next(), line: t.line, col: t.col }
    }
    return left
  }

  private bitOr = (): Expr => this.binary(this.bitXor, ['|'])
  private bitXor = (): Expr => this.binary(this.bitAnd, ['^'])
  private bitAnd = (): Expr => this.binary(this.shift, ['&'])
  private shift = (): Expr => this.binary(this.arith, ['<<', '>>'])
  private arith = (): Expr => this.binary(this.term, ['+', '-'])
  private term = (): Expr => this.binary(this.factor, ['*', '/', '//', '%', '@'])

  private factor = (): Expr => {
    const t = this.t
    if (t.type === 'op' && (t.value === '-' || t.value === '+' || t.value === '~')) {
      this.next()
      return { k: 'unary', op: t.value, operand: this.factor(), line: t.line, col: t.col }
    }
    return this.power()
  }

  private power(): Expr {
    const t = this.t
    if (this.is('await')) this.fail('await is not supported in this simulation')
    const base = this.trailers(this.atom())
    if (this.accept('**')) return { k: 'bin', op: '**', left: base, right: this.factor(), line: t.line, col: t.col }
    return base
  }

  private trailers(e: Expr): Expr {
    for (;;) {
      const t = this.t
      if (this.accept('.')) {
        const attr = this.t
        if (attr.type !== 'name') this.fail('invalid syntax')
        this.next()
        e = { k: 'attr', value: e, attr: attr.value, line: e.line, col: e.col }
      } else if (this.accept('(')) {
        const args: Expr[] = []
        const kwargs: { name: string | null; value: Expr }[] = []
        while (!this.is(')')) {
          if (this.accept('**')) kwargs.push({ name: null, value: this.expr() })
          else if (this.is('*')) args.push(this.starred())
          else if (this.type() === 'name' && this.peek().value === '=' && this.peek().type === 'op') {
            const name = this.next().value
            this.next()
            kwargs.push({ name, value: this.expr() })
          } else {
            if (kwargs.length) this.fail('positional argument follows keyword argument')
            const arg = this.namedExpr()
            if (this.is('for')) args.push(this.comprehension('gen', arg, t))
            else args.push(arg)
          }
          if (!this.accept(',')) break
        }
        this.expect(')')
        e = { k: 'call', func: e, args, kwargs, line: e.line, col: e.col }
      } else if (this.accept('[')) {
        const items: Expr[] = []
        do {
          if (this.is(']')) break
          items.push(this.sliceItem())
        } while (this.accept(','))
        this.expect(']')
        const index: Expr = items.length === 1 ? items[0] : { k: 'tuple', elts: items, line: t.line, col: t.col }
        e = { k: 'sub', value: e, index, line: e.line, col: e.col }
      } else return e
    }
  }

  private sliceItem(): Expr {
    const t = this.t
    const lower = this.is(':') ? undefined : this.expr()
    if (!this.accept(':')) return lower!
    const upper = this.is(':') || this.is(']') || this.is(',') ? undefined : this.expr()
    const step = this.accept(':') && !this.is(']') && !this.is(',') ? this.expr() : undefined
    return { k: 'slice', lower, upper, step, line: t.line, col: t.col }
  }

  private comprehension(kind: 'list' | 'set' | 'gen' | 'dict', elt: Expr, t: Token, value?: Expr): Expr {
    const gens: Comprehension[] = []
    while (this.accept('for')) {
      const target = this.targetList()
      this.expect('in')
      const iter = this.orExpr()
      const ifs: Expr[] = []
      while (this.is('if')) {
        this.next()
        ifs.push(this.orExpr())
      }
      gens.push({ target, iter, ifs })
    }
    return { k: 'comp', kind, elt, value, gens, line: t.line, col: t.col }
  }

  private atom(): Expr {
    const t = this.t
    switch (t.type) {
      case 'number': {
        this.next()
        const raw = t.value.replace(/_/g, '')
        if (/[jJ]$/.test(raw)) this.fail('complex numbers are not supported in this simulation', t)
        const isFloat = /[.eE]/.test(raw) && !/^0[xXoObB]/.test(raw)
        const value = /^0[xX]/.test(raw) ? parseInt(raw, 16) : /^0[oO]/.test(raw) ? parseInt(raw.slice(2), 8) : /^0[bB]/.test(raw) ? parseInt(raw.slice(2), 2) : Number(raw)
        return { k: 'num', value, isFloat, raw: t.value, line: t.line, col: t.col }
      }
      case 'string':
        return this.strings()
      case 'name': {
        if (t.value === 'None' || t.value === 'True' || t.value === 'False') {
          this.next()
          return { k: 'const', value: t.value === 'None' ? null : t.value === 'True', line: t.line, col: t.col }
        }
        if (KEYWORDS.has(t.value)) this.fail('invalid syntax')
        this.next()
        return { k: 'name', id: t.value, line: t.line, col: t.col }
      }
      case 'op': {
        if (t.value === '...') {
          this.next()
          return { k: 'const', value: 'ellipsis', line: t.line, col: t.col }
        }
        if (t.value === '(') {
          this.next()
          if (this.accept(')')) return { k: 'tuple', elts: [], line: t.line, col: t.col }
          const first = this.is('*') ? this.starred() : this.namedExpr()
          if (this.is('for')) {
            const g = this.comprehension('gen', first, t)
            this.expect(')')
            return g
          }
          if (this.accept(')')) return first
          const elts = [first]
          while (this.accept(',')) {
            if (this.is(')')) break
            elts.push(this.is('*') ? this.starred() : this.expr())
          }
          this.expect(')')
          return { k: 'tuple', elts, line: t.line, col: t.col }
        }
        if (t.value === '[') {
          this.next()
          if (this.accept(']')) return { k: 'list', elts: [], line: t.line, col: t.col }
          const first = this.is('*') ? this.starred() : this.namedExpr()
          if (this.is('for')) {
            const c = this.comprehension('list', first, t)
            this.expect(']')
            return c
          }
          const elts = [first]
          while (this.accept(',')) {
            if (this.is(']')) break
            elts.push(this.is('*') ? this.starred() : this.expr())
          }
          this.expect(']')
          return { k: 'list', elts, line: t.line, col: t.col }
        }
        if (t.value === '{') {
          this.next()
          if (this.accept('}')) return { k: 'dict', keys: [], values: [], line: t.line, col: t.col }
          if (this.accept('**')) return this.dictRest(t, null, this.expr())
          const first = this.expr()
          if (this.accept(':')) {
            const value = this.expr()
            if (this.is('for')) {
              const c = this.comprehension('dict', first, t, value)
              this.expect('}')
              return c
            }
            return this.dictRest(t, first, value)
          }
          if (this.is('for')) {
            const c = this.comprehension('set', first, t)
            this.expect('}')
            return c
          }
          const elts = [first]
          while (this.accept(',')) {
            if (this.is('}')) break
            elts.push(this.expr())
          }
          this.expect('}')
          return { k: 'set', elts, line: t.line, col: t.col }
        }
      }
    }
    if (t.type === 'newline' || t.type === 'eof') this.fail('invalid syntax')
    if (t.type === 'indent') this.fail('unexpected indent')
    this.fail(`invalid syntax`)
  }

  private dictRest(t: Token, firstKey: Expr | null, firstValue: Expr): Expr {
    const keys: (Expr | null)[] = [firstKey]
    const values = [firstValue]
    while (this.accept(',')) {
      if (this.is('}')) break
      if (this.accept('**')) {
        keys.push(null)
        values.push(this.expr())
        continue
      }
      keys.push(this.expr())
      this.expect(':')
      values.push(this.expr())
    }
    this.expect('}')
    return { k: 'dict', keys, values, line: t.line, col: t.col }
  }

  /** Adjacent string literals concatenate; f-strings become parts. */
  private strings(): Expr {
    const t = this.t
    const parts: FStrPart[] = []
    let isF = false
    let bytes = false
    while (this.type() === 'string') {
      const tok = this.next()
      const { value, prefix } = stringValue(tok.value)
      if (prefix.includes('b')) bytes = true
      if (prefix.includes('f')) {
        isF = true
        parts.push(...this.fstringParts(prefix.includes('r') ? value : value, tok))
      } else parts.push(value)
    }
    if (!isF) return { k: 'str', value: parts.join(''), bytes, line: t.line, col: t.col }
    return { k: 'fstr', parts, line: t.line, col: t.col }
  }

  private fstringParts(text: string, tok: Token): FStrPart[] {
    const parts: FStrPart[] = []
    let buf = ''
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]
      if (ch === '{' && text[i + 1] === '{') {
        buf += '{'
        i++
        continue
      }
      if (ch === '}' && text[i + 1] === '}') {
        buf += '}'
        i++
        continue
      }
      if (ch !== '{') {
        buf += ch
        continue
      }
      if (buf) parts.push(buf)
      buf = ''
      let depth = 1
      let j = i + 1
      let inner = ''
      while (j < text.length && depth > 0) {
        if (text[j] === '{') depth++
        if (text[j] === '}') depth--
        if (depth > 0) inner += text[j]
        j++
      }
      if (depth > 0) throw new PySyntaxError("f-string: expecting '}'", tok.line, tok.col)
      let spec: string | undefined
      let conv: string | undefined
      // Split off a format spec (`:.1f`) and conversion (`!r`) at the top level.
      let level = 0
      for (let k = 0; k < inner.length; k++) {
        const c = inner[k]
        if ('([{'.includes(c)) level++
        else if (')]}'.includes(c)) level--
        else if (level === 0 && c === '!' && inner[k + 1] !== '=' && /^![rsa]/.test(inner.slice(k))) {
          conv = inner[k + 1]
          spec = inner[k + 2] === ':' ? inner.slice(k + 3) : undefined
          inner = inner.slice(0, k)
          break
        } else if (level === 0 && c === ':') {
          spec = inner.slice(k + 1)
          inner = inner.slice(0, k)
          break
        }
      }
      const exprSrc = inner.trim().replace(/=$/, '')
      if (!exprSrc) throw new PySyntaxError('f-string: empty expression not allowed', tok.line, tok.col)
      const sub = new Parser(tokenize(exprSrc).filter((x) => x.type !== 'comment' && x.type !== 'nl' && x.type !== 'newline'))
      const expr = sub.expr()
      parts.push({ expr: { ...expr, line: tok.line, col: tok.col }, conv, spec })
      i = j - 1
    }
    if (buf) parts.push(buf)
    return parts
  }
}
