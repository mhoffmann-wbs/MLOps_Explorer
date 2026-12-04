// Runtime values of the Python interpreter, and Python-faithful repr/str/equality.
import type { Expr, Param, Stmt } from './ast'

/** Floats are boxed so `3.0` stays a float (ints are plain JS numbers). */
export class PyFloat {
  readonly v: number
  constructor(v: number) {
    this.v = v
  }
}

export class PyList {
  items: PyValue[]
  constructor(items: PyValue[] = []) {
    this.items = items
  }
}

export class PyTuple {
  readonly items: PyValue[]
  constructor(items: PyValue[] = []) {
    this.items = items
  }
}

export class PyDict {
  readonly entries = new Map<string, [PyValue, PyValue]>()
  get(k: PyValue): PyValue | undefined {
    return this.entries.get(hashKey(k))?.[1]
  }
  set(k: PyValue, v: PyValue) {
    this.entries.set(hashKey(k), [k, v])
  }
  has(k: PyValue): boolean {
    return this.entries.has(hashKey(k))
  }
  keys(): PyValue[] {
    return [...this.entries.values()].map(([k]) => k)
  }
}

export class PySet {
  readonly entries = new Map<string, PyValue>()
  add(v: PyValue) {
    this.entries.set(hashKey(v), v)
  }
  has(v: PyValue) {
    return this.entries.has(hashKey(v))
  }
}

export interface Scope {
  vars: Map<string, PyValue>
  parent: Scope | null
  /** Names declared `global` in this (function) scope. */
  globalNames?: Set<string>
}

export interface Mark {
  name: string
  args: PyValue[]
  kwargs: Map<string, PyValue>
}

export class PyFunction {
  readonly name: string
  readonly params: Param[]
  readonly body: Stmt[] | Expr
  readonly closure: Scope
  readonly globals: Scope
  readonly file: string
  readonly line: number
  defaults = new Map<string, PyValue>()
  marks: Mark[] = []
  isFixture = false
  constructor(name: string, params: Param[], body: Stmt[] | Expr, closure: Scope, globals: Scope, file: string, line: number) {
    this.name = name
    this.params = params
    this.body = body
    this.closure = closure
    this.globals = globals
    this.file = file
    this.line = line
  }
}

export type NativeFn = (args: PyValue[], kwargs: Map<string, PyValue>) => PyValue

export class PyBuiltin {
  readonly name: string
  readonly fn: NativeFn
  constructor(name: string, fn: NativeFn) {
    this.name = name
    this.fn = fn
  }
}

export class PyModule {
  readonly name: string
  readonly attrs = new Map<string, PyValue>()
  readonly file?: string
  constructor(name: string, file?: string) {
    this.name = name
    this.file = file
  }
}

export class PyExcClass {
  readonly name: string
  readonly base: PyExcClass | null
  constructor(name: string, base: PyExcClass | null) {
    this.name = name
    this.base = base
  }
  isSubclassOf(other: PyExcClass): boolean {
    return this === other || (this.base?.isSubclassOf(other) ?? false)
  }
}

export class PyExc {
  readonly cls: PyExcClass
  readonly args: PyValue[]
  /** pytest-style assertion introspection lines (`assert 1 == 2`, `+  where …`). */
  detail?: string[]
  constructor(cls: PyExcClass, args: PyValue[]) {
    this.cls = cls
    this.args = args
  }
  get message(): string {
    if (!this.args.length) return ''
    if (this.args.length === 1) return this.cls.name === 'KeyError' ? repr(this.args[0]) : str(this.args[0])
    return repr(new PyTuple(this.args))
  }
}

/** pytest.approx(expected) */
export class PyApprox {
  readonly expected: PyValue
  readonly rel: number
  readonly abs: number
  constructor(expected: PyValue, rel = 1e-6, abs = 1e-12) {
    this.expected = expected
    this.rel = rel
    this.abs = abs
  }
}

/** Something from a library this simulation doesn't execute (pandas, numpy, argparse, …). */
export class Opaque {
  readonly name: string
  constructor(name: string) {
    this.name = name
  }
}

export class PyBound {
  readonly self: PyValue
  readonly fn: PyFunction | PyBuiltin
  constructor(self: PyValue, fn: PyFunction | PyBuiltin) {
    this.self = self
    this.fn = fn
  }
}

/** Value returned by a decorator factory like `pytest.mark.parametrize(...)` or `pytest.fixture(...)`. */
export class PyDecorator {
  readonly mark: Mark | 'fixture'
  constructor(mark: Mark | 'fixture') {
    this.mark = mark
  }
}

/** The context manager behind `with pytest.raises(ValueError, match=...)`. */
export class PyRaises {
  readonly expected: PyExcClass[]
  readonly match?: string
  constructor(expected: PyExcClass[], match?: string) {
    this.expected = expected
    this.match = match
  }
}

export type PyValue =
  | null
  | boolean
  | number
  | PyFloat
  | string
  | PyList
  | PyTuple
  | PyDict
  | PySet
  | PyFunction
  | PyBuiltin
  | PyModule
  | PyExcClass
  | PyExc
  | PyApprox
  | Opaque
  | PyBound
  | PyDecorator
  | PyRaises

// ---- helpers ----

export const isNum = (v: PyValue): v is number | PyFloat | boolean => typeof v === 'number' || v instanceof PyFloat || typeof v === 'boolean'
export const numVal = (v: number | PyFloat | boolean): number => (v instanceof PyFloat ? v.v : Number(v))

export function typeName(v: PyValue): string {
  if (v === null) return 'NoneType'
  if (typeof v === 'boolean') return 'bool'
  if (typeof v === 'number') return 'int'
  if (v instanceof PyFloat) return 'float'
  if (typeof v === 'string') return 'str'
  if (v instanceof PyList) return 'list'
  if (v instanceof PyTuple) return 'tuple'
  if (v instanceof PyDict) return 'dict'
  if (v instanceof PySet) return 'set'
  if (v instanceof PyFunction) return 'function'
  if (v instanceof PyBuiltin || v instanceof PyBound) return 'builtin_function_or_method'
  if (v instanceof PyModule) return 'module'
  if (v instanceof PyExcClass) return 'type'
  if (v instanceof PyExc) return v.cls.name
  if (v instanceof PyApprox) return 'ApproxScalar'
  if (v instanceof Opaque) return v.name
  return 'object'
}

export function hashKey(v: PyValue): string {
  if (v === null) return 'n'
  if (isNum(v)) return `#${numVal(v)}`
  if (typeof v === 'string') return `s${v}`
  if (v instanceof PyTuple) return `t(${v.items.map(hashKey).join(',')})`
  if (v instanceof PyList || v instanceof PyDict || v instanceof PySet) throw new TypeError(`unhashable type: '${typeName(v)}'`)
  return `o${typeName(v)}:${objectId(v)}`
}

const ids = new WeakMap<object, number>()
let nextId = 0x7f3a1c00
export function objectId(v: object): number {
  let id = ids.get(v)
  if (id === undefined) {
    id = nextId += 0x30
    ids.set(v, id)
  }
  return id
}

export function floatRepr(n: number): string {
  if (Number.isNaN(n)) return 'nan'
  if (!Number.isFinite(n)) return n > 0 ? 'inf' : '-inf'
  if (Number.isInteger(n) && Math.abs(n) < 1e16) return n.toFixed(1)
  const abs = Math.abs(n)
  if (abs >= 1e16 || (abs < 1e-4 && abs > 0)) {
    // Python: 1e-05, 1.5e+16
    return n.toExponential().replace(/e([+-])(\d)$/, 'e$10$2').replace(/\.0e/, 'e')
  }
  return String(n)
}

function strRepr(s: string): string {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'"
  let out = ''
  for (const ch of s) {
    if (ch === '\\') out += '\\\\'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\t') out += '\\t'
    else if (ch === '\r') out += '\\r'
    else if (ch === quote) out += '\\' + ch
    else out += ch
  }
  return quote + out + quote
}

export function repr(v: PyValue): string {
  if (v === null) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  if (typeof v === 'number') return String(v)
  if (v instanceof PyFloat) return floatRepr(v.v)
  if (typeof v === 'string') return strRepr(v)
  if (v instanceof PyList) return `[${v.items.map(repr).join(', ')}]`
  if (v instanceof PyTuple) return v.items.length === 1 ? `(${repr(v.items[0])},)` : `(${v.items.map(repr).join(', ')})`
  if (v instanceof PyDict) return `{${[...v.entries.values()].map(([k, x]) => `${repr(k)}: ${repr(x)}`).join(', ')}}`
  if (v instanceof PySet) return v.entries.size ? `{${[...v.entries.values()].map(repr).join(', ')}}` : 'set()'
  if (v instanceof PyFunction) return `<function ${v.name} at 0x${objectId(v).toString(16)}>`
  if (v instanceof PyBuiltin) return `<built-in function ${v.name}>`
  if (v instanceof PyBound) return `<bound method ${v.fn.name}>`
  if (v instanceof PyModule) return `<module '${v.name}'>`
  if (v instanceof PyExcClass) return `<class '${v.name}'>`
  if (v instanceof PyExc) return `${v.cls.name}(${v.args.map(repr).join(', ')})`
  if (v instanceof PyApprox) return approxRepr(v)
  if (v instanceof Opaque) return `<${v.name}>`
  return '<object>'
}

export function str(v: PyValue): string {
  if (typeof v === 'string') return v
  if (v instanceof PyExc) return v.message
  return repr(v)
}

function tolerance(expected: number, a: PyApprox): number {
  return Math.max(a.rel * Math.abs(expected), a.abs)
}

function approxRepr(a: PyApprox): string {
  const one = (e: PyValue): string => {
    if (!isNum(e)) return repr(e)
    const tol = tolerance(numVal(e), a)
    return `${repr(e)} ± ${tol.toExponential(1).replace(/e([+-])(\d)$/, 'e$10$2')}`
  }
  if (a.expected instanceof PyList || a.expected instanceof PyTuple) return `approx([${a.expected.items.map(one).join(', ')}])`
  return one(a.expected)
}

export function approxEquals(a: PyApprox, v: PyValue): boolean {
  const check = (e: PyValue, x: PyValue): boolean => {
    if (isNum(e) && isNum(x)) {
      const ev = numVal(e)
      const xv = numVal(x)
      return ev === xv || Math.abs(ev - xv) <= tolerance(ev, a)
    }
    if ((e instanceof PyList || e instanceof PyTuple) && (x instanceof PyList || x instanceof PyTuple)) {
      return e.items.length === x.items.length && e.items.every((ei, i) => check(ei, x.items[i]))
    }
    if (e instanceof PyDict && x instanceof PyDict) {
      return e.entries.size === x.entries.size && [...e.entries.values()].every(([k, ev]) => x.has(k) && check(ev, x.get(k)!))
    }
    return pyEquals(e, x)
  }
  return check(a.expected, v)
}

export function pyEquals(a: PyValue, b: PyValue): boolean {
  if (a instanceof PyApprox) return approxEquals(a, b)
  if (b instanceof PyApprox) return approxEquals(b, a)
  if (isNum(a) && isNum(b)) return numVal(a) === numVal(b)
  if (typeof a === 'string' || typeof b === 'string') return a === b
  if (a === null || b === null) return a === b
  if ((a instanceof PyList && b instanceof PyList) || (a instanceof PyTuple && b instanceof PyTuple)) {
    return a.items.length === b.items.length && a.items.every((x, i) => pyEquals(x, b.items[i]))
  }
  if (a instanceof PyDict && b instanceof PyDict) {
    return a.entries.size === b.entries.size && [...a.entries.values()].every(([k, v]) => b.has(k) && pyEquals(v, b.get(k)!))
  }
  if (a instanceof PySet && b instanceof PySet) return a.entries.size === b.entries.size && [...a.entries.keys()].every((k) => b.entries.has(k))
  if (a instanceof PyExc && b instanceof PyExc) return a === b
  return a === b
}

export function truthy(v: PyValue): boolean {
  if (v === null || v === false) return false
  if (typeof v === 'number') return v !== 0
  if (v instanceof PyFloat) return v.v !== 0
  if (typeof v === 'string') return v.length > 0
  if (v instanceof PyList || v instanceof PyTuple) return v.items.length > 0
  if (v instanceof PyDict) return v.entries.size > 0
  if (v instanceof PySet) return v.entries.size > 0
  return true
}
