// The Python AST used by the interpreter, ruff and pytest. Positions are 1-based.

export interface Pos {
  line: number
  col: number
}

export interface Param {
  name: string
  default?: Expr
  kind: 'normal' | 'varargs' | 'kwargs' | 'kwonly'
  annotation?: Expr
  line: number
  col: number
}

export interface Comprehension {
  target: Expr
  iter: Expr
  ifs: Expr[]
}

export type FStrPart = string | { expr: Expr; conv?: string; spec?: string }

export type Expr = Pos &
  (
    | { k: 'name'; id: string }
    | { k: 'num'; value: number; isFloat: boolean; raw: string }
    | { k: 'str'; value: string; bytes: boolean }
    | { k: 'fstr'; parts: FStrPart[] }
    | { k: 'const'; value: null | boolean | 'ellipsis' }
    | { k: 'list' | 'tuple' | 'set'; elts: Expr[] }
    | { k: 'dict'; keys: (Expr | null)[]; values: Expr[] }
    | { k: 'attr'; value: Expr; attr: string }
    | { k: 'sub'; value: Expr; index: Expr }
    | { k: 'slice'; lower?: Expr; upper?: Expr; step?: Expr }
    | { k: 'call'; func: Expr; args: Expr[]; kwargs: { name: string | null; value: Expr }[] }
    | { k: 'starred'; value: Expr }
    | { k: 'bin'; op: string; left: Expr; right: Expr }
    | { k: 'unary'; op: string; operand: Expr }
    | { k: 'bool'; op: 'and' | 'or'; values: Expr[] }
    | { k: 'cmp'; left: Expr; ops: string[]; comparators: Expr[] }
    | { k: 'ifexp'; test: Expr; body: Expr; orelse: Expr }
    | { k: 'lambda'; params: Param[]; body: Expr }
    | { k: 'comp'; kind: 'list' | 'set' | 'gen' | 'dict'; elt: Expr; value?: Expr; gens: Comprehension[] }
    | { k: 'walrus'; target: string; value: Expr }
  )

export interface Alias {
  name: string
  asname?: string
  line: number
  col: number
}

export interface Handler {
  type?: Expr
  name?: string
  body: Stmt[]
  line: number
  col: number
}

export type Stmt = Pos & { endLine: number } & (
    | { k: 'expr'; value: Expr }
    | { k: 'assign'; targets: Expr[]; value: Expr }
    | { k: 'augassign'; target: Expr; op: string; value: Expr }
    | { k: 'annassign'; target: Expr; annotation: Expr; value?: Expr }
    | { k: 'return'; value?: Expr }
    | { k: 'if'; test: Expr; body: Stmt[]; orelse: Stmt[] }
    | { k: 'for'; target: Expr; iter: Expr; body: Stmt[]; orelse: Stmt[] }
    | { k: 'while'; test: Expr; body: Stmt[]; orelse: Stmt[] }
    | { k: 'break' | 'continue' | 'pass' }
    | { k: 'def'; name: string; params: Param[]; body: Stmt[]; decorators: Expr[]; returns?: Expr }
    | { k: 'class'; name: string; bases: Expr[]; body: Stmt[]; decorators: Expr[] }
    | { k: 'import'; names: Alias[] }
    | { k: 'from'; module: string; level: number; names: Alias[] }
    | { k: 'raise'; exc?: Expr; cause?: Expr }
    | { k: 'assert'; test: Expr; msg?: Expr }
    | { k: 'try'; body: Stmt[]; handlers: Handler[]; orelse: Stmt[]; finalbody: Stmt[] }
    | { k: 'with'; items: { expr: Expr; target?: Expr }[]; body: Stmt[] }
    | { k: 'global' | 'nonlocal'; names: string[] }
    | { k: 'del'; targets: Expr[] }
  )

export interface Module {
  body: Stmt[]
}

/** The nested statement lists of a compound statement (bodies, else branches, handlers, finally). */
export function childBlocks(s: Stmt): Stmt[][] {
  switch (s.k) {
    case 'if':
    case 'while':
    case 'for':
      return [s.body, s.orelse]
    case 'def':
    case 'class':
    case 'with':
      return [s.body]
    case 'try':
      return [s.body, ...s.handlers.map((h) => h.body), s.orelse, s.finalbody]
    default:
      return []
  }
}

/** Calls `fn` on every expression inside `node` (recursively), including nested statements' expressions. */
export function walkExprs(node: Stmt[] | Stmt | Expr, fn: (e: Expr) => void): void {
  const visitExpr = (e: Expr | null | undefined) => {
    if (!e) return
    fn(e)
    switch (e.k) {
      case 'list':
      case 'tuple':
      case 'set':
        e.elts.forEach(visitExpr)
        break
      case 'dict':
        e.keys.forEach(visitExpr)
        e.values.forEach(visitExpr)
        break
      case 'attr':
      case 'starred':
        visitExpr(e.value)
        break
      case 'sub':
        visitExpr(e.value)
        visitExpr(e.index)
        break
      case 'slice':
        visitExpr(e.lower)
        visitExpr(e.upper)
        visitExpr(e.step)
        break
      case 'call':
        visitExpr(e.func)
        e.args.forEach(visitExpr)
        e.kwargs.forEach((k) => visitExpr(k.value))
        break
      case 'bin':
        visitExpr(e.left)
        visitExpr(e.right)
        break
      case 'unary':
        visitExpr(e.operand)
        break
      case 'bool':
        e.values.forEach(visitExpr)
        break
      case 'cmp':
        visitExpr(e.left)
        e.comparators.forEach(visitExpr)
        break
      case 'ifexp':
        visitExpr(e.test)
        visitExpr(e.body)
        visitExpr(e.orelse)
        break
      case 'lambda':
        e.params.forEach((p) => visitExpr(p.default))
        visitExpr(e.body)
        break
      case 'comp':
        visitExpr(e.elt)
        visitExpr(e.value)
        for (const g of e.gens) {
          visitExpr(g.target)
          visitExpr(g.iter)
          g.ifs.forEach(visitExpr)
        }
        break
      case 'fstr':
        for (const p of e.parts) if (typeof p !== 'string') visitExpr(p.expr)
        break
      case 'walrus':
        visitExpr(e.value)
        break
    }
  }
  const visitStmt = (s: Stmt) => {
    switch (s.k) {
      case 'expr':
        visitExpr(s.value)
        break
      case 'assign':
        s.targets.forEach(visitExpr)
        visitExpr(s.value)
        break
      case 'augassign':
        visitExpr(s.target)
        visitExpr(s.value)
        break
      case 'annassign':
        visitExpr(s.target)
        visitExpr(s.annotation)
        visitExpr(s.value)
        break
      case 'return':
        visitExpr(s.value)
        break
      case 'if':
      case 'while':
        visitExpr(s.test)
        s.body.forEach(visitStmt)
        s.orelse.forEach(visitStmt)
        break
      case 'for':
        visitExpr(s.target)
        visitExpr(s.iter)
        s.body.forEach(visitStmt)
        s.orelse.forEach(visitStmt)
        break
      case 'def':
        s.decorators.forEach(visitExpr)
        s.params.forEach((p) => {
          visitExpr(p.default)
          visitExpr(p.annotation)
        })
        visitExpr(s.returns)
        s.body.forEach(visitStmt)
        break
      case 'class':
        s.decorators.forEach(visitExpr)
        s.bases.forEach(visitExpr)
        s.body.forEach(visitStmt)
        break
      case 'raise':
        visitExpr(s.exc)
        visitExpr(s.cause)
        break
      case 'assert':
        visitExpr(s.test)
        visitExpr(s.msg)
        break
      case 'try':
        s.body.forEach(visitStmt)
        for (const h of s.handlers) {
          visitExpr(h.type)
          h.body.forEach(visitStmt)
        }
        s.orelse.forEach(visitStmt)
        s.finalbody.forEach(visitStmt)
        break
      case 'with':
        for (const it of s.items) {
          visitExpr(it.expr)
          visitExpr(it.target)
        }
        s.body.forEach(visitStmt)
        break
      case 'del':
        s.targets.forEach(visitExpr)
        break
    }
  }
  if (Array.isArray(node)) node.forEach(visitStmt)
  else if ('endLine' in node) visitStmt(node)
  else visitExpr(node)
}
