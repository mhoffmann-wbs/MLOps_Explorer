// The `${{ … }}` expression language, as far as the simulation supports it: contexts (github, env, secrets, runner),
// string literals, `==` `!=` `&&` `||` `!`, and the functions success() failure() always() cancelled() contains()
// startsWith() endsWith(). Anything else is a clear error instead of a silent guess.

export interface ExprContext {
  github: Record<string, string>
  env: Record<string, string>
  secrets: Record<string, string>
  runner: Record<string, string>
  /** What `success()` / `failure()` report at this point of the job. */
  status: 'success' | 'failure'
}

export class ExprError extends Error {}

type Value = string | number | boolean | null

const TOKEN = /\s*(?:('(?:[^']|'')*')|(\d+(?:\.\d+)?)|(==|!=|&&|\|\||[!(),])|([A-Za-z_][\w-]*(?:\.[\w-]+)*))/y

function tokenize(src: string): string[] {
  const tokens: string[] = []
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < src.length) {
    const rest = src.slice(TOKEN.lastIndex)
    if (!rest.trim()) break
    const m = TOKEN.exec(src)
    if (!m) throw new ExprError(`Unexpected symbol: '${rest.trim().split(/\s/)[0]}'`)
    tokens.push(m[0].trim())
  }
  return tokens
}

const truthy = (v: Value) => !(v === null || v === '' || v === false || v === 0)
const str = (v: Value) => (v === null ? '' : String(v))

class Parser {
  private pos = 0
  private readonly tokens: string[]
  private readonly ctx: ExprContext

  constructor(tokens: string[], ctx: ExprContext) {
    this.tokens = tokens
    this.ctx = ctx
  }

  parse(): Value {
    const v = this.or()
    if (this.pos < this.tokens.length) throw new ExprError(`Unexpected symbol: '${this.tokens[this.pos]}'`)
    return v
  }

  private peek = () => this.tokens[this.pos]
  private take = () => this.tokens[this.pos++]

  private or(): Value {
    let left = this.and()
    while (this.peek() === '||') {
      this.take()
      const right = this.and()
      left = truthy(left) ? left : right
    }
    return left
  }

  private and(): Value {
    let left = this.equality()
    while (this.peek() === '&&') {
      this.take()
      const right = this.equality()
      left = truthy(left) ? right : left
    }
    return left
  }

  private equality(): Value {
    let left = this.unary()
    while (this.peek() === '==' || this.peek() === '!=') {
      const op = this.take()
      const same = str(left).toLowerCase() === str(this.unary()).toLowerCase()
      left = op === '==' ? same : !same
    }
    return left
  }

  private unary(): Value {
    if (this.peek() === '!') {
      this.take()
      return !truthy(this.unary())
    }
    return this.primary()
  }

  private primary(): Value {
    const t = this.take()
    if (t === undefined) throw new ExprError('Unexpected end of expression')
    if (t === '(') {
      const v = this.or()
      if (this.take() !== ')') throw new ExprError("Expected ')'")
      return v
    }
    if (t.startsWith("'")) return t.slice(1, -1).replace(/''/g, "'")
    if (/^\d/.test(t)) return Number(t)
    if (t === 'true' || t === 'false') return t === 'true'
    if (t === 'null') return null
    if (this.peek() === '(') return this.call(t)
    return this.lookup(t)
  }

  private call(name: string): Value {
    this.take() // (
    const args: Value[] = []
    while (this.peek() !== ')') {
      if (this.peek() === undefined) throw new ExprError("Expected ')'")
      args.push(this.or())
      if (this.peek() === ',') this.take()
    }
    this.take()
    const [a, b] = args.map((x) => str(x).toLowerCase())
    switch (name.toLowerCase()) {
      case 'success':
        return this.ctx.status === 'success'
      case 'failure':
        return this.ctx.status === 'failure'
      case 'always':
        return true
      case 'cancelled':
        return false
      case 'contains':
        return a.includes(b ?? '')
      case 'startswith':
        return a.startsWith(b ?? '')
      case 'endswith':
        return a.endsWith(b ?? '')
      default:
        throw new ExprError(`Unrecognized function: '${name}'. Located at position 1 within expression: ${name}()`)
    }
  }

  private lookup(path: string): Value {
    const [root, ...rest] = path.split('.')
    const scope = { github: this.ctx.github, env: this.ctx.env, secrets: this.ctx.secrets, runner: this.ctx.runner }[root]
    if (!scope) {
      if (root === 'job' && rest[0] === 'status') return this.ctx.status
      throw new ExprError(`Unrecognized named-value: '${root}'. Located at position 1 within expression: ${path}`)
    }
    // Missing keys (an unset secret, an unknown env var) are the empty string, like GitHub.
    return rest.length === 1 ? scope[rest[0]] ?? '' : ''
  }
}

export function evaluate(expr: string, ctx: ExprContext): Value {
  return new Parser(tokenize(expr), ctx).parse()
}

/** Replaces every `${{ … }}` in `text` with its value. */
export function interpolate(text: string, ctx: ExprContext): string {
  return text.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, expr: string) => str(evaluate(expr, ctx)))
}

/**
 * Whether a job or step with this `if:` runs. Without a status function GitHub adds an implicit `success() &&`;
 * no `if:` at all means "run only while everything so far succeeded".
 */
export function shouldRun(cond: string | undefined, ctx: ExprContext): boolean {
  if (cond === undefined || cond.trim() === '') return ctx.status === 'success'
  const inner = /^\s*\$\{\{([\s\S]*)\}\}\s*$/.exec(cond)?.[1] ?? cond
  const result = truthy(evaluate(inner, ctx))
  return /\b(success|failure|always|cancelled)\s*\(/i.test(inner) ? result : ctx.status === 'success' && result
}
