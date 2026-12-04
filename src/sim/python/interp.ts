// A small Python interpreter for the subset students write in this course: functions, arithmetic, strings,
// lists, dicts, loops, exceptions, asserts, imports of project files, and the bits of pytest tests use.
// Libraries it can't run (pandas, numpy, argparse, …) are "opaque": importing them works (if installed), but
// using them raises NotSimulated, which the tools report honestly instead of faking a result.
import type { Expr, FStrPart, Param, Stmt } from './ast'
import { parse } from './parser'
import {
  approxEquals,
  floatRepr,
  hashKey,
  isNum,
  Opaque,
  PyApprox,
  PyBound,
  PyBuiltin,
  PyDecorator,
  PyDict,
  PyExc,
  PyExcClass,
  PyFloat,
  PyFunction,
  PyList,
  PyModule,
  PyRaises,
  PySet,
  PyTuple,
  numVal,
  pyEquals,
  repr,
  str,
  truthy,
  typeName,
  type PyValue,
  type Scope,
} from './values'

// ---- exceptions ----

const BaseException = new PyExcClass('BaseException', null)
const Exception = new PyExcClass('Exception', BaseException)
const ArithmeticError = new PyExcClass('ArithmeticError', Exception)
const LookupError = new PyExcClass('LookupError', Exception)
const OSError = new PyExcClass('OSError', Exception)
const ImportError = new PyExcClass('ImportError', Exception)
export const EXC: Record<string, PyExcClass> = {
  BaseException,
  Exception,
  ArithmeticError,
  LookupError,
  OSError,
  ImportError,
  ValueError: new PyExcClass('ValueError', Exception),
  TypeError: new PyExcClass('TypeError', Exception),
  KeyError: new PyExcClass('KeyError', LookupError),
  IndexError: new PyExcClass('IndexError', LookupError),
  ZeroDivisionError: new PyExcClass('ZeroDivisionError', ArithmeticError),
  OverflowError: new PyExcClass('OverflowError', ArithmeticError),
  AssertionError: new PyExcClass('AssertionError', Exception),
  AttributeError: new PyExcClass('AttributeError', Exception),
  NameError: new PyExcClass('NameError', Exception),
  UnboundLocalError: new PyExcClass('UnboundLocalError', Exception),
  RuntimeError: new PyExcClass('RuntimeError', Exception),
  RecursionError: new PyExcClass('RecursionError', Exception),
  NotImplementedError: new PyExcClass('NotImplementedError', Exception),
  StopIteration: new PyExcClass('StopIteration', Exception),
  FileNotFoundError: new PyExcClass('FileNotFoundError', OSError),
  ConnectionError: new PyExcClass('ConnectionError', OSError),
  ModuleNotFoundError: new PyExcClass('ModuleNotFoundError', ImportError),
  KeyboardInterrupt: new PyExcClass('KeyboardInterrupt', BaseException),
  SystemExit: new PyExcClass('SystemExit', BaseException),
  // pytest's outcomes
  Skipped: new PyExcClass('Skipped', BaseException),
  Failed: new PyExcClass('Failed', BaseException),
  XFailed: new PyExcClass('XFailed', BaseException),
}

export interface Frame {
  file: string
  func: string
  line: number
}

/** A Python exception travelling through the JS stack. */
export class PyRaise extends Error {
  readonly exc: PyExc
  readonly frames: Frame[]
  constructor(exc: PyExc, frames: Frame[]) {
    super(`${exc.cls.name}: ${exc.message}`)
    this.exc = exc
    this.frames = frames
  }
}

/** Code reached something this simulation can't run (pandas, file I/O, an infinite loop, …). */
export class NotSimulated extends Error {
  readonly file: string
  readonly line: number
  constructor(reason: string, file: string, line: number) {
    super(reason)
    this.file = file
    this.line = line
  }
}

export interface ModuleSource {
  /** Path as shown to students, e.g. `src/clean.py`. */
  path: string
  source: string
}

export interface ImportHost {
  /** Finds a local module (dotted name) on the search path. */
  findModule(dotted: string): ModuleSource | null
  /** Is a third-party package installed in the active environment? */
  installed(pkg: string): boolean
}

const STDLIB = new Set([
  'argparse', 'os', 'sys', 'json', 'csv', 'pathlib', 're', 'random', 'datetime', 'collections', 'typing', 'logging', 'time', 'functools',
  'itertools', 'dataclasses', 'io', 'shutil', 'subprocess', 'unittest', 'copy', 'string', 'decimal', 'fractions', 'enum', 'abc', 'warnings',
  'tempfile', 'glob', 'pickle', 'urllib', 'uuid', 'hashlib',
])
/** Import names that differ from the pip package name. */
const PIP_NAME: Record<string, string> = { sklearn: 'scikit-learn', yaml: 'pyyaml', dotenv: 'python-dotenv', cv2: 'opencv-python', PIL: 'pillow' }

type Signal = undefined | 'break' | 'continue' | { ret: PyValue }

interface Ctx {
  file: string
  globals: Scope
}

export class Interpreter {
  /** Everything printed, as text (newlines included). */
  stdout = ''
  /** Executed statement lines per file (for coverage). */
  readonly executed = new Map<string, Set<number>>()
  readonly modules = new Map<string, PyModule>()
  readonly builtins: Scope
  maxSteps = 300_000
  private steps = 0
  private depth = 0
  private frames: Frame[] = []
  private readonly host: ImportHost

  constructor(host: ImportHost) {
    this.host = host
    this.builtins = { vars: new Map(), parent: null }
    this.installBuiltins()
  }

  // ---- public API ----

  /** Runs a file as a module (`__name__` = name). Syntax errors propagate as PySyntaxError. */
  runModule(file: ModuleSource, name: string): PyModule {
    const tree = parse(file.source)
    const mod = new PyModule(name, file.path)
    const globals: Scope = { vars: mod.attrs, parent: this.builtins }
    mod.attrs.set('__name__', name)
    mod.attrs.set('__file__', file.path)
    this.modules.set(name, mod)
    const ctx: Ctx = { file: file.path, globals }
    this.frames.push({ file: file.path, func: '<module>', line: 1 })
    try {
      this.execBlock(tree.body, globals, ctx)
    } finally {
      this.frames.pop()
    }
    return mod
  }

  call(fn: PyValue, args: PyValue[] = [], kwargs = new Map<string, PyValue>(), at?: { file: string; line: number }): PyValue {
    if (fn instanceof PyFunction) return this.callFunction(fn, args, kwargs)
    if (fn instanceof PyBuiltin) return fn.fn(args, kwargs)
    if (fn instanceof PyBound) {
      if (fn.fn instanceof PyBuiltin) return fn.fn.fn([fn.self, ...args], kwargs)
      return this.callFunction(fn.fn, [fn.self, ...args], kwargs)
    }
    if (fn instanceof PyExcClass) return new PyExc(fn, args)
    if (fn instanceof PyDecorator && fn.mark !== 'fixture') {
      // `@pytest.mark.slow` used directly, or `pytest.mark.parametrize(...)` called with arguments.
      if (args.length === 1 && args[0] instanceof PyFunction && !kwargs.size) {
        args[0].marks.push(fn.mark)
        return args[0]
      }
      return new PyDecorator({ name: fn.mark.name, args, kwargs })
    }
    if (fn instanceof Opaque) throw this.notSim(`${fn.name}() is not simulated in this app`, at)
    throw this.raise('TypeError', `'${typeName(fn)}' object is not callable`)
  }

  raise(cls: keyof typeof EXC | PyExcClass, message?: string): PyRaise {
    const c = cls instanceof PyExcClass ? cls : EXC[cls]
    return new PyRaise(new PyExc(c, message === undefined ? [] : [message]), this.frames.map((f) => ({ ...f })))
  }

  // ---- statements ----

  private notSim(reason: string, at?: { file: string; line: number }): NotSimulated {
    const f = this.frames[this.frames.length - 1]
    return new NotSimulated(reason, at?.file ?? f?.file ?? '?', at?.line ?? f?.line ?? 0)
  }

  private tick() {
    if (++this.steps > this.maxSteps) throw this.notSim('the code ran for too long (an infinite loop?), so the simulation stopped it')
  }

  private execBlock(body: Stmt[], scope: Scope, ctx: Ctx): Signal {
    for (const s of body) {
      const sig = this.exec(s, scope, ctx)
      if (sig) return sig
    }
    return undefined
  }

  private exec(s: Stmt, scope: Scope, ctx: Ctx): Signal {
    this.tick()
    const frame = this.frames[this.frames.length - 1]
    if (frame) frame.line = s.line
    let lines = this.executed.get(ctx.file)
    if (!lines) this.executed.set(ctx.file, (lines = new Set()))
    lines.add(s.line)

    switch (s.k) {
      case 'expr':
        this.ev(s.value, scope, ctx)
        return
      case 'assign': {
        const value = this.ev(s.value, scope, ctx)
        for (const t of s.targets) this.assign(t, value, scope, ctx)
        return
      }
      case 'augassign': {
        const current = this.ev(s.target, scope, ctx)
        const value = this.binop(s.op, current, this.ev(s.value, scope, ctx), s)
        // Lists are mutated in place by +=.
        if (s.op === '+' && current instanceof PyList && value instanceof PyList) {
          current.items = value.items
          return
        }
        this.assign(s.target, value, scope, ctx)
        return
      }
      case 'annassign':
        if (s.value) this.assign(s.target, this.ev(s.value, scope, ctx), scope, ctx)
        return
      case 'return':
        return { ret: s.value ? this.ev(s.value, scope, ctx) : null }
      case 'pass':
        return
      case 'break':
        return 'break'
      case 'continue':
        return 'continue'
      case 'if':
        return truthy(this.ev(s.test, scope, ctx)) ? this.execBlock(s.body, scope, ctx) : this.execBlock(s.orelse, scope, ctx)
      case 'while': {
        while (truthy(this.ev(s.test, scope, ctx))) {
          this.tick()
          const sig = this.execBlock(s.body, scope, ctx)
          if (sig === 'break') return
          if (sig && sig !== 'continue') return sig
        }
        return this.execBlock(s.orelse, scope, ctx)
      }
      case 'for': {
        for (const item of this.iterate(this.ev(s.iter, scope, ctx), s.iter)) {
          this.tick()
          this.assign(s.target, item, scope, ctx)
          const sig = this.execBlock(s.body, scope, ctx)
          if (sig === 'break') return
          if (sig && sig !== 'continue') return sig
        }
        return this.execBlock(s.orelse, scope, ctx)
      }
      case 'def': {
        const fn = new PyFunction(s.name, s.params, s.body, scope, ctx.globals, ctx.file, s.line)
        for (const p of s.params) if (p.default) fn.defaults.set(p.name, this.ev(p.default, scope, ctx))
        let value: PyValue = fn
        for (const d of [...s.decorators].reverse()) value = this.decorate(this.ev(d, scope, ctx), value)
        this.store(scope, s.name, value)
        return
      }
      case 'class':
        throw this.notSim(`classes (class ${s.name}) are not simulated in this app`, { file: ctx.file, line: s.line })
      case 'import':
        for (const a of s.names) {
          const mod = this.importModule(a.name)
          if (a.asname) this.store(scope, a.asname, mod)
          else {
            const top = a.name.split('.')[0]
            this.store(scope, top, this.modules.get(top) ?? mod)
          }
        }
        return
      case 'from': {
        if (s.level > 0) throw this.notSim('relative imports are not simulated in this app', { file: ctx.file, line: s.line })
        const mod = this.importModule(s.module)
        for (const a of s.names) {
          if (a.name === '*') {
            for (const [k, v] of mod instanceof PyModule ? mod.attrs : []) if (!k.startsWith('_')) this.store(scope, k, v)
            continue
          }
          let v: PyValue | undefined
          if (mod instanceof Opaque) v = new Opaque(`${mod.name}.${a.name}`)
          else {
            v = mod.attrs.get(a.name)
            if (v === undefined) {
              // `from package import submodule`
              const sub = this.host.findModule(`${s.module}.${a.name}`)
              if (sub) v = this.importModule(`${s.module}.${a.name}`)
            }
          }
          if (v === undefined) {
            throw this.raise('ImportError', `cannot import name '${a.name}' from '${s.module}' (${mod instanceof PyModule ? mod.file ?? 'built-in' : ''})`)
          }
          this.store(scope, a.asname ?? a.name, v)
        }
        return
      }
      case 'raise': {
        if (!s.exc) throw this.raise('RuntimeError', 'No active exception to reraise')
        let v = this.ev(s.exc, scope, ctx)
        if (v instanceof PyExcClass) v = new PyExc(v, [])
        if (!(v instanceof PyExc)) throw this.raise('TypeError', 'exceptions must derive from BaseException')
        throw new PyRaise(v, this.frames.map((f) => ({ ...f })))
      }
      case 'assert':
        this.assertStmt(s, scope, ctx)
        return
      case 'try':
        return this.tryStmt(s, scope, ctx)
      case 'with':
        return this.withStmt(s, scope, ctx)
      case 'global':
        scope.globalNames ??= new Set()
        for (const n of s.names) scope.globalNames.add(n)
        return
      case 'nonlocal':
        throw this.notSim('nonlocal is not simulated in this app', { file: ctx.file, line: s.line })
      case 'del':
        for (const t of s.targets) {
          if (t.k === 'name') scope.vars.delete(t.id)
          else if (t.k === 'sub') {
            const obj = this.ev(t.value, scope, ctx)
            const key = this.ev(t.index, scope, ctx)
            if (obj instanceof PyDict) {
              if (!obj.has(key)) throw this.raise('KeyError', undefined)
              obj.entries.delete(hashKey(key))
            } else if (obj instanceof PyList) obj.items.splice(this.index(obj.items.length, key), 1)
          }
        }
        return
    }
  }

  private decorate(dec: PyValue, target: PyValue): PyValue {
    if (dec instanceof PyDecorator) {
      if (!(target instanceof PyFunction)) return target
      if (dec.mark === 'fixture') target.isFixture = true
      else target.marks.push(dec.mark)
      return target
    }
    return this.call(dec, [target])
  }

  private assertStmt(s: Extract<Stmt, { k: 'assert' }>, scope: Scope, ctx: Ctx) {
    const detail: string[] = []
    const where: string[] = []
    // Evaluate a side; calls are evaluated piecewise so we can explain them ("where 381.6 = to_celsius(212, 'F')").
    const side = (e: Expr): PyValue => {
      if (e.k === 'call' && !e.kwargs.length && !e.args.some((a) => a.k === 'starred')) {
        const fn = this.ev(e.func, scope, ctx)
        const args = e.args.map((a) => this.ev(a, scope, ctx))
        const v = this.call(fn, args, new Map(), { file: ctx.file, line: e.line })
        if (!(fn instanceof PyExcClass) && !(fn instanceof PyBuiltin && ['approx', 'len', 'list', 'round'].includes(fn.name))) {
          const name = fn instanceof PyFunction ? fn.name : fn instanceof PyBound ? `${typeName(fn.self)}.${fn.fn.name}` : e.func.k === 'name' ? e.func.id : '…'
          where.push(`+  where ${repr(v)} = ${name}(${args.map(repr).join(', ')})`)
        }
        return v
      }
      return this.ev(e, scope, ctx)
    }
    let ok: boolean
    if (s.test.k === 'cmp' && s.test.ops.length === 1) {
      const left = side(s.test.left)
      const right = side(s.test.comparators[0])
      ok = this.compare(s.test.ops[0], left, right, s.test)
      detail.push(`assert ${repr(left)} ${s.test.ops[0]} ${repr(right)}`)
    } else if (s.test.k === 'unary' && s.test.op === 'not') {
      const v = side(s.test.operand)
      ok = !truthy(v)
      detail.push(`assert not ${repr(v)}`)
    } else {
      const v = side(s.test)
      ok = truthy(v)
      detail.push(`assert ${repr(v)}`)
    }
    if (ok) return
    const msg = s.msg ? this.ev(s.msg, scope, ctx) : undefined
    const exc = new PyExc(EXC.AssertionError, msg === undefined ? [] : [msg])
    exc.detail = [...detail, ...where]
    throw new PyRaise(exc, this.frames.map((f) => ({ ...f })))
  }

  private tryStmt(s: Extract<Stmt, { k: 'try' }>, scope: Scope, ctx: Ctx): Signal {
    let sig: Signal
    try {
      try {
        sig = this.execBlock(s.body, scope, ctx)
      } catch (e) {
        if (!(e instanceof PyRaise)) throw e
        for (const h of s.handlers) {
          if (h.type) {
            const t = this.ev(h.type, scope, ctx)
            const classes = t instanceof PyTuple ? t.items : [t]
            if (!classes.some((c) => c instanceof PyExcClass && e.exc.cls.isSubclassOf(c))) continue
          } else if (!e.exc.cls.isSubclassOf(Exception)) continue
          if (h.name) this.store(scope, h.name, e.exc)
          return this.execBlock(h.body, scope, ctx)
        }
        throw e
      }
      if (!sig) sig = this.execBlock(s.orelse, scope, ctx)
      return sig
    } finally {
      const fin = this.execBlock(s.finalbody, scope, ctx)
      if (fin) sig = fin
    }
  }

  private withStmt(s: Extract<Stmt, { k: 'with' }>, scope: Scope, ctx: Ctx): Signal {
    if (s.items.length !== 1) throw this.notSim('multiple context managers in one `with` are not simulated', { file: ctx.file, line: s.line })
    const cm = this.ev(s.items[0].expr, scope, ctx)
    if (!(cm instanceof PyRaises)) throw this.notSim(`\`with ${repr(cm)}\` is not simulated in this app (only pytest.raises is)`, { file: ctx.file, line: s.line })
    const info = new PyModule('ExceptionInfo')
    if (s.items[0].target) this.assign(s.items[0].target, info, scope, ctx)
    try {
      const sig = this.execBlock(s.body, scope, ctx)
      if (sig) return sig
    } catch (e) {
      if (!(e instanceof PyRaise) || !cm.expected.some((c) => e.exc.cls.isSubclassOf(c))) throw e
      if (cm.match !== undefined && !new RegExp(cm.match).test(str(e.exc))) {
        const fail = new PyExc(EXC.AssertionError, [`Regex pattern did not match.\n Regex: ${repr(cm.match)}\n Input: ${repr(str(e.exc))}`])
        throw new PyRaise(fail, this.frames.map((f) => ({ ...f })))
      }
      info.attrs.set('value', e.exc)
      info.attrs.set('type', e.exc.cls)
      return
    }
    const names = cm.expected.map((c) => `<class '${c.name}'>`).join(', ')
    throw new PyRaise(new PyExc(EXC.Failed, [`DID NOT RAISE ${cm.expected.length > 1 ? `any of (${names})` : names}`]), this.frames.map((f) => ({ ...f })))
  }

  private store(scope: Scope, name: string, value: PyValue) {
    if (scope.globalNames?.has(name)) {
      let g = scope
      while (g.parent && g.parent !== this.builtins) g = g.parent
      g.vars.set(name, value)
    } else scope.vars.set(name, value)
  }

  private assign(t: Expr, value: PyValue, scope: Scope, ctx: Ctx) {
    switch (t.k) {
      case 'name':
        this.store(scope, t.id, value)
        return
      case 'tuple':
      case 'list': {
        const items = [...this.iterate(value, t)]
        const star = t.elts.findIndex((e) => e.k === 'starred')
        if (star === -1) {
          if (items.length !== t.elts.length) {
            throw this.raise('ValueError', items.length > t.elts.length ? `too many values to unpack (expected ${t.elts.length})` : `not enough values to unpack (expected ${t.elts.length}, got ${items.length})`)
          }
          t.elts.forEach((e, i) => this.assign(e, items[i], scope, ctx))
        } else {
          const after = t.elts.length - star - 1
          t.elts.slice(0, star).forEach((e, i) => this.assign(e, items[i], scope, ctx))
          this.assign((t.elts[star] as Extract<Expr, { k: 'starred' }>).value, new PyList(items.slice(star, items.length - after)), scope, ctx)
          t.elts.slice(star + 1).forEach((e, i) => this.assign(e, items[items.length - after + i], scope, ctx))
        }
        return
      }
      case 'sub': {
        const obj = this.ev(t.value, scope, ctx)
        const key = this.ev(t.index, scope, ctx)
        if (obj instanceof PyDict) obj.set(key, value)
        else if (obj instanceof PyList) obj.items[this.index(obj.items.length, key)] = value
        else if (obj instanceof Opaque) throw this.notSim(`${obj.name}[...] = ... is not simulated in this app`, { file: ctx.file, line: t.line })
        else throw this.raise('TypeError', `'${typeName(obj)}' object does not support item assignment`)
        return
      }
      case 'attr': {
        const obj = this.ev(t.value, scope, ctx)
        if (obj instanceof PyModule) obj.attrs.set(t.attr, value)
        else if (obj instanceof Opaque) throw this.notSim(`${obj.name}.${t.attr} = ... is not simulated in this app`, { file: ctx.file, line: t.line })
        else throw this.raise('AttributeError', `'${typeName(obj)}' object attribute '${t.attr}' is read-only`)
        return
      }
      default:
        throw this.raise('TypeError', 'cannot assign to this expression')
    }
  }

  // ---- calling ----

  private callFunction(fn: PyFunction, args: PyValue[], kwargs: Map<string, PyValue>): PyValue {
    if (this.depth > 150) throw this.raise('RecursionError', 'maximum recursion depth exceeded')
    const scope: Scope = { vars: new Map(), parent: fn.closure }
    this.bindParams(fn.name, fn.params, fn.defaults, args, kwargs, scope)
    if (!Array.isArray(fn.body)) return this.ev(fn.body, scope, { file: fn.file, globals: fn.globals })
    this.depth++
    this.frames.push({ file: fn.file, func: fn.name, line: fn.line })
    try {
      const sig = this.execBlock(fn.body, scope, { file: fn.file, globals: fn.globals })
      return sig && typeof sig === 'object' ? sig.ret : null
    } finally {
      this.frames.pop()
      this.depth--
    }
  }

  private bindParams(name: string, params: Param[], defaults: Map<string, PyValue>, args: PyValue[], kwargs: Map<string, PyValue>, scope: Scope) {
    const positional = params.filter((p) => p.kind === 'normal')
    const varargs = params.find((p) => p.kind === 'varargs')
    const varkw = params.find((p) => p.kind === 'kwargs')
    const extraKw = new PyDict()
    if (args.length > positional.length && !varargs) {
      throw this.raise('TypeError', `${name}() takes ${positional.length} positional argument${positional.length === 1 ? '' : 's'} but ${args.length} ${args.length === 1 ? 'was' : 'were'} given`)
    }
    positional.forEach((p, i) => {
      if (i < args.length) scope.vars.set(p.name, args[i])
    })
    if (varargs) scope.vars.set(varargs.name, new PyTuple(args.slice(positional.length)))
    for (const [k, v] of kwargs) {
      const p = params.find((x) => x.name === k && (x.kind === 'normal' || x.kind === 'kwonly'))
      if (!p) {
        if (varkw) extraKw.set(k, v)
        else throw this.raise('TypeError', `${name}() got an unexpected keyword argument '${k}'`)
        continue
      }
      if (scope.vars.has(k)) throw this.raise('TypeError', `${name}() got multiple values for argument '${k}'`)
      scope.vars.set(k, v)
    }
    if (varkw) scope.vars.set(varkw.name, extraKw)
    const missing = params.filter((p) => (p.kind === 'normal' || p.kind === 'kwonly') && !scope.vars.has(p.name) && !defaults.has(p.name))
    if (missing.length) {
      const names = missing.map((p) => `'${p.name}'`)
      const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
      throw this.raise('TypeError', `${name}() missing ${missing.length} required positional argument${missing.length > 1 ? 's' : ''}: ${list}`)
    }
    for (const [k, v] of defaults) if (!scope.vars.has(k)) scope.vars.set(k, v)
  }

  // ---- expressions ----

  ev(e: Expr, scope: Scope, ctx: Ctx): PyValue {
    switch (e.k) {
      case 'num':
        return e.isFloat ? new PyFloat(e.value) : e.value
      case 'str':
        return e.value
      case 'const':
        return e.value === 'ellipsis' ? null : e.value
      case 'fstr':
        return e.parts.map((p: FStrPart) => (typeof p === 'string' ? p : this.formatValue(this.ev(p.expr, scope, ctx), p.spec, p.conv))).join('')
      case 'name':
        return this.lookup(e.id, scope)
      case 'list':
        return new PyList(this.evItems(e.elts, scope, ctx))
      case 'tuple':
        return new PyTuple(this.evItems(e.elts, scope, ctx))
      case 'set': {
        const s = new PySet()
        for (const v of this.evItems(e.elts, scope, ctx)) s.add(this.hashable(v))
        return s
      }
      case 'dict': {
        const d = new PyDict()
        e.keys.forEach((k, i) => {
          const v = this.ev(e.values[i], scope, ctx)
          if (k === null) {
            if (v instanceof PyDict) for (const [kk, vv] of v.entries.values()) d.set(kk, vv)
          } else d.set(this.hashable(this.ev(k, scope, ctx)), v)
        })
        return d
      }
      case 'attr':
        return this.getattr(this.ev(e.value, scope, ctx), e.attr)
      case 'sub':
        return this.subscript(this.ev(e.value, scope, ctx), e.index, scope, ctx)
      case 'slice':
        throw this.raise('TypeError', 'slices are only allowed inside [ ]')
      case 'call': {
        const fn = this.ev(e.func, scope, ctx)
        const args = this.evItems(e.args, scope, ctx)
        const kwargs = new Map<string, PyValue>()
        for (const k of e.kwargs) {
          const v = this.ev(k.value, scope, ctx)
          if (k.name === null) {
            if (v instanceof PyDict) for (const [kk, vv] of v.entries.values()) kwargs.set(str(kk), vv)
          } else kwargs.set(k.name, v)
        }
        return this.call(fn, args, kwargs, { file: ctx.file, line: e.line })
      }
      case 'starred':
        throw this.raise('TypeError', "can't use starred expression here")
      case 'bin':
        return this.binop(e.op, this.ev(e.left, scope, ctx), this.ev(e.right, scope, ctx), e)
      case 'unary': {
        const v = this.ev(e.operand, scope, ctx)
        if (e.op === 'not') return !truthy(this.plain(v, e))
        if (!isNum(v)) {
          if (v instanceof Opaque) throw this.notSim(`${e.op}${v.name} is not simulated in this app`)
          throw this.raise('TypeError', `bad operand type for unary ${e.op}: '${typeName(v)}'`)
        }
        const n = numVal(v)
        const r = e.op === '-' ? -n : e.op === '~' ? ~n : n
        return v instanceof PyFloat ? new PyFloat(r) : r
      }
      case 'bool': {
        let v: PyValue = null
        for (const x of e.values) {
          v = this.ev(x, scope, ctx)
          const t = truthy(this.plain(v, x))
          if (e.op === 'and' ? !t : t) return v
        }
        return v
      }
      case 'cmp': {
        let left = this.ev(e.left, scope, ctx)
        for (let i = 0; i < e.ops.length; i++) {
          const right = this.ev(e.comparators[i], scope, ctx)
          if (!this.compare(e.ops[i], left, right, e)) return false
          left = right
        }
        return true
      }
      case 'ifexp':
        return truthy(this.ev(e.test, scope, ctx)) ? this.ev(e.body, scope, ctx) : this.ev(e.orelse, scope, ctx)
      case 'lambda': {
        const fn = new PyFunction('<lambda>', e.params, e.body, scope, ctx.globals, ctx.file, e.line)
        for (const p of e.params) if (p.default) fn.defaults.set(p.name, this.ev(p.default, scope, ctx))
        return fn
      }
      case 'comp':
        return this.comprehension(e, scope, ctx)
      case 'walrus': {
        const v = this.ev(e.value, scope, ctx)
        this.store(scope, e.target, v)
        return v
      }
    }
  }

  private evItems(elts: Expr[], scope: Scope, ctx: Ctx): PyValue[] {
    const out: PyValue[] = []
    for (const x of elts) {
      if (x.k === 'starred') out.push(...this.iterate(this.ev(x.value, scope, ctx), x))
      else out.push(this.ev(x, scope, ctx))
    }
    return out
  }

  private comprehension(e: Extract<Expr, { k: 'comp' }>, scope: Scope, ctx: Ctx): PyValue {
    const inner: Scope = { vars: new Map(), parent: scope }
    const results: PyValue[] = []
    const dict = new PyDict()
    const loop = (g: number) => {
      if (g === e.gens.length) {
        if (e.kind === 'dict') dict.set(this.hashable(this.ev(e.elt, inner, ctx)), this.ev(e.value!, inner, ctx))
        else results.push(this.ev(e.elt, inner, ctx))
        return
      }
      const gen = e.gens[g]
      for (const item of this.iterate(this.ev(gen.iter, g === 0 ? scope : inner, ctx), gen.iter)) {
        this.tick()
        this.assign(gen.target, item, inner, ctx)
        if (gen.ifs.every((c) => truthy(this.ev(c, inner, ctx)))) loop(g + 1)
      }
    }
    loop(0)
    if (e.kind === 'dict') return dict
    if (e.kind === 'set') {
      const s = new PySet()
      for (const v of results) s.add(v)
      return s
    }
    // Generators are evaluated eagerly (enough for sum(x for x in …), any(…), list(…)).
    return new PyList(results)
  }

  private lookup(name: string, scope: Scope): PyValue {
    for (let s: Scope | null = scope; s; s = s.parent) if (s.vars.has(name)) return s.vars.get(name)!
    throw this.raise('NameError', `name '${name}' is not defined`)
  }

  private plain(v: PyValue, at: { line: number }): PyValue {
    if (v instanceof Opaque) throw this.notSim(`using ${v.name} in a condition is not simulated in this app`, { file: this.frames[this.frames.length - 1]?.file ?? '?', line: at.line })
    return v
  }

  private hashable(v: PyValue): PyValue {
    try {
      hashKey(v)
    } catch (err) {
      throw this.raise('TypeError', (err as Error).message)
    }
    return v
  }

  iterate(v: PyValue, at?: { line: number }): PyValue[] {
    if (v instanceof PyList || v instanceof PyTuple) return [...v.items]
    if (typeof v === 'string') return [...v]
    if (v instanceof PyDict) return v.keys()
    if (v instanceof PySet) return [...v.entries.values()]
    if (v instanceof Opaque) throw this.notSim(`looping over ${v.name} is not simulated in this app`, at && { file: this.frames[this.frames.length - 1]?.file ?? '?', line: at.line })
    throw this.raise('TypeError', `'${typeName(v)}' object is not iterable`)
  }

  private index(len: number, key: PyValue): number {
    if (!isNum(key) || key instanceof PyFloat) throw this.raise('TypeError', `list indices must be integers or slices, not ${typeName(key)}`)
    const i = numVal(key) < 0 ? len + numVal(key) : numVal(key)
    if (i < 0 || i >= len) throw this.raise('IndexError', 'list index out of range')
    return i
  }

  private subscript(obj: PyValue, idx: Expr, scope: Scope, ctx: Ctx): PyValue {
    if (obj instanceof Opaque) throw this.notSim(`${obj.name}[...] is not simulated in this app`, { file: ctx.file, line: idx.line })
    if (idx.k === 'slice') {
      const part = (x?: Expr) => (x ? this.ev(x, scope, ctx) : null)
      const [lo, hi, st] = [part(idx.lower), part(idx.upper), part(idx.step)]
      const items = typeof obj === 'string' ? [...obj] : obj instanceof PyList || obj instanceof PyTuple ? obj.items : null
      if (!items) throw this.raise('TypeError', `'${typeName(obj)}' object is not subscriptable`)
      const step = st === null ? 1 : numVal(st as number)
      if (step === 0) throw this.raise('ValueError', 'slice step cannot be zero')
      const n = items.length
      const norm = (v: PyValue, d: number) => {
        if (v === null) return d
        let x = numVal(v as number)
        if (x < 0) x += n
        return step > 0 ? Math.max(0, Math.min(n, x)) : Math.max(-1, Math.min(n - 1, x))
      }
      const out: PyValue[] = []
      if (step > 0) for (let i = norm(lo, 0); i < norm(hi, n); i += step) out.push(items[i])
      else for (let i = norm(lo, n - 1); i > norm(hi, -1); i += step) out.push(items[i])
      if (typeof obj === 'string') return out.join('')
      return obj instanceof PyTuple ? new PyTuple(out) : new PyList(out)
    }
    const key = this.ev(idx, scope, ctx)
    if (obj instanceof PyDict) {
      const v = obj.get(this.hashable(key))
      if (v === undefined) {
        const exc = new PyExc(EXC.KeyError, [key])
        throw new PyRaise(exc, this.frames.map((f) => ({ ...f })))
      }
      return v
    }
    if (obj instanceof PyList || obj instanceof PyTuple) {
      if (!isNum(key) || key instanceof PyFloat) throw this.raise('TypeError', `${typeName(obj)} indices must be integers or slices, not ${typeName(key)}`)
      const i = this.index(obj.items.length, key)
      if (obj instanceof PyTuple && i >= obj.items.length) throw this.raise('IndexError', 'tuple index out of range')
      return obj.items[i]
    }
    if (typeof obj === 'string') {
      if (!isNum(key)) throw this.raise('TypeError', `string indices must be integers, not '${typeName(key)}'`)
      let i = numVal(key)
      if (i < 0) i += obj.length
      if (i < 0 || i >= obj.length) throw this.raise('IndexError', 'string index out of range')
      return obj[i]
    }
    throw this.raise('TypeError', `'${typeName(obj)}' object is not subscriptable`)
  }

  // ---- operators ----

  binop(op: string, a: PyValue, b: PyValue, at: { line: number }): PyValue {
    if (a instanceof Opaque || b instanceof Opaque) {
      const o = (a instanceof Opaque ? a : b) as Opaque
      throw this.notSim(`arithmetic with ${o.name} is not simulated in this app`, { file: this.frames[this.frames.length - 1]?.file ?? '?', line: at.line })
    }
    const unsupported = () => this.raise('TypeError', `unsupported operand type(s) for ${op}: '${typeName(a)}' and '${typeName(b)}'`)
    if (isNum(a) && isNum(b)) {
      const x = numVal(a)
      const y = numVal(b)
      const float = a instanceof PyFloat || b instanceof PyFloat
      const num = (v: number) => (float ? new PyFloat(v) : v)
      switch (op) {
        case '+':
          return num(x + y)
        case '-':
          return num(x - y)
        case '*':
          return num(x * y)
        case '/':
          if (y === 0) throw this.raise('ZeroDivisionError', float ? 'float division by zero' : 'division by zero')
          return new PyFloat(x / y)
        case '//':
          if (y === 0) throw this.raise('ZeroDivisionError', 'integer division or modulo by zero')
          return num(Math.floor(x / y))
        case '%': {
          if (y === 0) throw this.raise('ZeroDivisionError', 'integer modulo by zero')
          return num(((x % y) + y) % y)
        }
        case '**': {
          const r = x ** y
          return !float && y >= 0 ? r : new PyFloat(r)
        }
        case '&':
          return x & y
        case '|':
          return x | y
        case '^':
          return x ^ y
        case '<<':
          return x << y
        case '>>':
          return x >> y
      }
      throw unsupported()
    }
    if (op === '+') {
      if (typeof a === 'string' && typeof b === 'string') return a + b
      if (a instanceof PyList && b instanceof PyList) return new PyList([...a.items, ...b.items])
      if (a instanceof PyTuple && b instanceof PyTuple) return new PyTuple([...a.items, ...b.items])
      if (typeof a === 'string') throw this.raise('TypeError', `can only concatenate str (not "${typeName(b)}") to str`)
      if (a instanceof PyList) throw this.raise('TypeError', `can only concatenate list (not "${typeName(b)}") to list`)
    }
    if (op === '*') {
      const seq = typeof a === 'string' || a instanceof PyList || a instanceof PyTuple ? a : b
      const n = seq === a ? b : a
      if (typeof n === 'number') {
        const k = Math.max(0, n)
        if (typeof seq === 'string') return seq.repeat(k)
        if (seq instanceof PyList) return new PyList(Array.from({ length: k }, () => seq.items).flat())
        if (seq instanceof PyTuple) return new PyTuple(Array.from({ length: k }, () => seq.items).flat())
      }
    }
    if (op === '%' && typeof a === 'string') return this.percentFormat(a, b)
    if (a instanceof PySet && b instanceof PySet) {
      const out = new PySet()
      if (op === '|') for (const v of [...a.entries.values(), ...b.entries.values()]) out.add(v)
      else if (op === '&') for (const v of a.entries.values()) {
        if (b.has(v)) out.add(v)
      }
      else if (op === '-') for (const v of a.entries.values()) {
        if (!b.has(v)) out.add(v)
      }
      else throw unsupported()
      return out
    }
    throw unsupported()
  }

  compare(op: string, a: PyValue, b: PyValue, at: { line: number }): boolean {
    switch (op) {
      case '==':
        return this.eq(a, b, at)
      case '!=':
        return !this.eq(a, b, at)
      case 'is':
        return a === b || (a === null && b === null)
      case 'is not':
        return !(a === b || (a === null && b === null))
      case 'in':
      case 'not in': {
        if (b instanceof Opaque) throw this.notSim(`'in' with ${b.name} is not simulated in this app`)
        let found: boolean
        if (typeof b === 'string') {
          if (typeof a !== 'string') throw this.raise('TypeError', `'in <string>' requires string as left operand, not ${typeName(a)}`)
          found = b.includes(a)
        } else if (b instanceof PyDict) found = b.has(this.hashable(a))
        else if (b instanceof PySet) found = b.has(this.hashable(a))
        else found = this.iterate(b).some((x) => pyEquals(x, a))
        return op === 'in' ? found : !found
      }
    }
    if (a instanceof Opaque || b instanceof Opaque) throw this.notSim(`comparing ${(a instanceof Opaque ? a : (b as Opaque)).name} is not simulated in this app`)
    const c = this.order(a, b, op)
    return op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0
  }

  private eq(a: PyValue, b: PyValue, at: { line: number }): boolean {
    if ((a instanceof Opaque && !(b instanceof PyApprox)) || b instanceof Opaque) {
      throw this.notSim(`comparing ${(a instanceof Opaque ? a : (b as Opaque)).name} is not simulated in this app`, { file: this.frames[this.frames.length - 1]?.file ?? '?', line: at.line })
    }
    if (a instanceof PyApprox) return approxEquals(a, b)
    if (b instanceof PyApprox) return approxEquals(b, a)
    return pyEquals(a, b)
  }

  private order(a: PyValue, b: PyValue, op: string): number {
    if (isNum(a) && isNum(b)) return numVal(a) - numVal(b)
    if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0
    if ((a instanceof PyList && b instanceof PyList) || (a instanceof PyTuple && b instanceof PyTuple)) {
      for (let i = 0; i < Math.min(a.items.length, b.items.length); i++) {
        if (!pyEquals(a.items[i], b.items[i])) return this.order(a.items[i], b.items[i], op)
      }
      return a.items.length - b.items.length
    }
    throw this.raise('TypeError', `'${op}' not supported between instances of '${typeName(a)}' and '${typeName(b)}'`)
  }

  // ---- formatting ----

  formatValue(v: PyValue, spec = '', conv?: string): string {
    if (conv === 'r') v = repr(v)
    else if (conv === 's') v = str(v)
    if (!spec) return str(v)
    const m = /^(?:(.)?([<>^=]))?([+\- ])?(#)?(0)?(\d+)?([,_])?(?:\.(\d+))?([bcdeEfFgGnosxX%])?$/.exec(spec)
    if (!m) throw this.raise('ValueError', `Invalid format specifier '${spec}' for object of type '${typeName(v)}'`)
    const [, fill = ' ', align, sign, , zero, width, group, precision, type] = m
    let out: string
    if (isNum(v)) {
      const n = numVal(v)
      const p = precision === undefined ? 6 : Number(precision)
      switch (type) {
        case 'f':
        case 'F':
          out = n.toFixed(p)
          break
        case '%':
          out = (n * 100).toFixed(p) + '%'
          break
        case 'e':
        case 'E':
          out = n.toExponential(p).replace(/e([+-])(\d)$/, 'e$10$2')
          break
        case 'd':
          if (v instanceof PyFloat) throw this.raise('ValueError', "Unknown format code 'd' for object of type 'float'")
          out = String(n)
          break
        case 'g':
        case undefined:
          out = precision !== undefined ? String(Number(n.toPrecision(Number(precision) || 1))) : v instanceof PyFloat ? floatRepr(n) : String(n)
          break
        default:
          out = String(n)
      }
      if (group) out = out.replace(/^(-?\d+)/, (d) => d.replace(/\B(?=(\d{3})+(?!\d))/g, group))
      if (sign === '+' && n >= 0) out = '+' + out
    } else {
      out = str(v)
      if (precision !== undefined) out = out.slice(0, Number(precision))
    }
    const w = width ? Number(width) : 0
    if (out.length >= w) return out
    const pad = (zero && !align ? '0' : fill).repeat(w - out.length)
    const a = align ?? (zero ? '=' : isNum(v) ? '>' : '<')
    if (a === '<') return out + pad
    if (a === '^') return pad.slice(0, Math.floor(pad.length / 2)) + out + pad.slice(Math.floor(pad.length / 2))
    if (a === '=' && /^[+-]/.test(out)) return out[0] + pad + out.slice(1)
    return pad + out
  }

  private percentFormat(fmt: string, arg: PyValue): string {
    const args = arg instanceof PyTuple ? [...arg.items] : [arg]
    return fmt.replace(/%(\.\d+)?([sdfr%])/g, (_, prec: string | undefined, t: string) => {
      if (t === '%') return '%'
      const v = args.shift()
      if (v === undefined) throw this.raise('TypeError', 'not enough arguments for format string')
      if (t === 's') return str(v)
      if (t === 'r') return repr(v)
      if (t === 'd') return String(Math.trunc(numVal(v as number)))
      return numVal(v as number).toFixed(prec ? Number(prec.slice(1)) : 6)
    })
  }

  // ---- imports ----

  importModule(name: string): PyModule | Opaque {
    const cached = this.modules.get(name)
    if (cached) return cached
    const top = name.split('.')[0]
    if (top === 'pytest') return this.modules.get('pytest')!
    if (top === 'math' || top === 'statistics') return this.modules.get(top)!
    if (STDLIB.has(top)) return new Opaque(name)
    const local = this.host.findModule(name)
    if (local) {
      const saved = this.frames.length
      try {
        return this.runModule(local, name)
      } finally {
        this.frames.length = saved
      }
    }
    if (this.host.installed(PIP_NAME[top] ?? top)) return new Opaque(name)
    throw this.raise('ModuleNotFoundError', `No module named '${name}'`)
  }

  // ---- attributes and methods ----

  getattr(obj: PyValue, name: string): PyValue {
    if (obj instanceof Opaque) return new Opaque(`${obj.name}.${name}`)
    if (obj instanceof PyModule) {
      const v = obj.attrs.get(name)
      if (v !== undefined) return v
      if (obj.name === 'pytest.mark') return new PyDecorator({ name, args: [], kwargs: new Map() })
      throw this.raise('AttributeError', `module '${obj.name}' has no attribute '${name}'`)
    }
    if (obj instanceof PyExc) {
      if (name === 'args') return new PyTuple(obj.args)
    }
    if (obj instanceof PyFunction && name === '__name__') return obj.name
    const method = METHODS[typeName(obj)]?.[name]
    if (method) return new PyBound(obj, new PyBuiltin(name, (args, kwargs) => method.call(this, args[0], args.slice(1), kwargs)))
    if (obj instanceof PyFloat && name === 'is_integer') return new PyBuiltin('is_integer', () => Number.isInteger(obj.v))
    throw this.raise('AttributeError', `'${typeName(obj)}' object has no attribute '${name}'`)
  }

  // ---- builtins ----

  private installBuiltins() {
    const b = this.builtins.vars
    const def = (name: string, fn: (args: PyValue[], kwargs: Map<string, PyValue>) => PyValue) => b.set(name, new PyBuiltin(name, fn))
    for (const [k, v] of Object.entries(EXC)) if (!['Skipped', 'Failed', 'XFailed'].includes(k)) b.set(k, v)

    def('print', (args, kw) => {
      const sep = kw.has('sep') ? str(kw.get('sep')!) : ' '
      const end = kw.has('end') ? str(kw.get('end')!) : '\n'
      this.stdout += args.map(str).join(sep) + end
      return null
    })
    def('len', ([v]) => {
      if (typeof v === 'string') return v.length
      if (v instanceof PyList || v instanceof PyTuple) return v.items.length
      if (v instanceof PyDict) return v.entries.size
      if (v instanceof PySet) return v.entries.size
      if (v instanceof Opaque) throw this.notSim(`len(${v.name}) is not simulated in this app`)
      throw this.raise('TypeError', `object of type '${typeName(v)}' has no len()`)
    })
    def('range', (args) => {
      const n = args.map((x) => numVal(x as number))
      const [start, stop, step] = n.length === 1 ? [0, n[0], 1] : [n[0], n[1], n[2] ?? 1]
      if (step === 0) throw this.raise('ValueError', 'range() arg 3 must not be zero')
      const out: number[] = []
      for (let i = start; step > 0 ? i < stop : i > stop; i += step) {
        out.push(i)
        if (out.length > 1_000_000) throw this.notSim('range() that large is not simulated in this app')
      }
      return new PyList(out)
    })
    def('int', ([v = 0]) => {
      if (typeof v === 'string') {
        if (!/^\s*[+-]?\d+\s*$/.test(v)) throw this.raise('ValueError', `invalid literal for int() with base 10: ${repr(v)}`)
        return parseInt(v, 10)
      }
      if (isNum(v)) return Math.trunc(numVal(v))
      throw this.raise('TypeError', `int() argument must be a string or a real number, not '${typeName(v)}'`)
    })
    def('float', ([v = 0]) => {
      if (typeof v === 'string') {
        const t = v.trim().toLowerCase()
        if (t === 'nan') return new PyFloat(NaN)
        if (t === 'inf' || t === '+inf' || t === 'infinity') return new PyFloat(Infinity)
        if (t === '-inf' || t === '-infinity') return new PyFloat(-Infinity)
        if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) throw this.raise('ValueError', `could not convert string to float: ${repr(v)}`)
        return new PyFloat(Number(t))
      }
      if (isNum(v)) return new PyFloat(numVal(v))
      throw this.raise('TypeError', `float() argument must be a string or a real number, not '${typeName(v)}'`)
    })
    def('str', ([v = '']) => str(v))
    def('repr', ([v]) => repr(v))
    def('bool', ([v = false]) => truthy(v))
    def('list', ([v]) => new PyList(v === undefined ? [] : this.iterate(v)))
    def('tuple', ([v]) => new PyTuple(v === undefined ? [] : this.iterate(v)))
    def('set', ([v]) => {
      const s = new PySet()
      if (v !== undefined) for (const x of this.iterate(v)) s.add(this.hashable(x))
      return s
    })
    def('dict', (args, kw) => {
      const d = new PyDict()
      if (args[0] instanceof PyDict) for (const [k, v] of args[0].entries.values()) d.set(k, v)
      else if (args[0] !== undefined) for (const pair of this.iterate(args[0])) {
        const [k, v] = this.iterate(pair)
        d.set(this.hashable(k), v)
      }
      for (const [k, v] of kw) d.set(k, v)
      return d
    })
    def('abs', ([v]) => {
      if (!isNum(v)) throw this.raise('TypeError', `bad operand type for abs(): '${typeName(v)}'`)
      return v instanceof PyFloat ? new PyFloat(Math.abs(v.v)) : Math.abs(numVal(v))
    })
    def('round', ([v, nd]) => {
      if (!isNum(v)) throw this.raise('TypeError', `type ${typeName(v)} doesn't define __round__ method`)
      const x = numVal(v)
      if (nd === undefined || nd === null) return roundHalfEven(x, 0)
      const r = roundHalfEven(x, numVal(nd as number))
      return v instanceof PyFloat ? new PyFloat(r) : r
    })
    const minmax = (which: 'min' | 'max') => (args: PyValue[], kw: Map<string, PyValue>) => {
      const items = args.length === 1 ? this.iterate(args[0]) : args
      if (!items.length) {
        if (kw.has('default')) return kw.get('default')!
        throw this.raise('ValueError', `${which}() iterable argument is empty`)
      }
      const key = kw.get('key')
      const k = (x: PyValue) => (key ? this.call(key, [x]) : x)
      return items.reduce((best, x) => (this.compare(which === 'min' ? '<' : '>', k(x), k(best), { line: 0 }) ? x : best))
    }
    def('min', minmax('min'))
    def('max', minmax('max'))
    def('sum', ([it, start = 0]) => this.iterate(it).reduce((acc, x) => this.binop('+', acc, x, { line: 0 }), start))
    def('sorted', ([it], kw) => {
      const items = this.iterate(it)
      const key = kw.get('key')
      const k = (x: PyValue) => (key ? this.call(key, [x]) : x)
      const sorted = items.map((x) => [k(x), x] as const).sort((a, b) => this.order(a[0], b[0], '<')).map(([, x]) => x)
      return new PyList(kw.get('reverse') && truthy(kw.get('reverse')!) ? sorted.reverse() : sorted)
    })
    def('reversed', ([it]) => new PyList(this.iterate(it).reverse()))
    def('enumerate', ([it, start = 0]) => new PyList(this.iterate(it).map((x, i) => new PyTuple([numVal(start as number) + i, x]))))
    def('zip', (args) => {
      const lists = args.map((a) => this.iterate(a))
      const n = Math.min(...lists.map((l) => l.length))
      return new PyList(Array.from({ length: n }, (_, i) => new PyTuple(lists.map((l) => l[i]))))
    })
    def('map', ([fn, ...its]) => {
      const lists = its.map((a) => this.iterate(a))
      const n = Math.min(...lists.map((l) => l.length))
      return new PyList(Array.from({ length: n }, (_, i) => this.call(fn, lists.map((l) => l[i]))))
    })
    def('filter', ([fn, it]) => new PyList(this.iterate(it).filter((x) => truthy(fn === null ? x : this.call(fn, [x])))))
    def('any', ([it]) => this.iterate(it).some(truthy))
    def('all', ([it]) => this.iterate(it).every(truthy))
    def('isinstance', ([v, cls]) => {
      const classes = cls instanceof PyTuple ? cls.items : [cls]
      return classes.some((c) => {
        if (c instanceof PyExcClass) return v instanceof PyExc && v.cls.isSubclassOf(c)
        if (c instanceof PyBuiltin) {
          const t = typeName(v)
          return t === c.name || (c.name === 'int' && t === 'bool')
        }
        return false
      })
    })
    def('type', ([v]) => b.get(typeName(v)) ?? typeName(v))
    def('open', () => {
      throw this.notSim('reading files with open() is not simulated in this app')
    })
    def('input', () => {
      throw this.notSim('input() is not simulated in this app (there is no keyboard input)')
    })

    this.installModules()
  }

  private installModules() {
    const math = new PyModule('math')
    const m = (name: string, fn: (...x: number[]) => number) =>
      math.attrs.set(name, new PyBuiltin(name, (args) => new PyFloat(fn(...args.map((a) => numVal(a as number))))))
    m('sqrt', (x) => {
      if (x < 0) throw this.raise('ValueError', 'math domain error')
      return Math.sqrt(x)
    })
    m('exp', Math.exp)
    m('log', (x, base) => (base ? Math.log(x) / Math.log(base) : Math.log(x)))
    m('fabs', Math.abs)
    m('pow', Math.pow)
    math.attrs.set('floor', new PyBuiltin('floor', ([x]) => Math.floor(numVal(x as number))))
    math.attrs.set('ceil', new PyBuiltin('ceil', ([x]) => Math.ceil(numVal(x as number))))
    math.attrs.set('isnan', new PyBuiltin('isnan', ([x]) => Number.isNaN(numVal(x as number))))
    math.attrs.set('isclose', new PyBuiltin('isclose', ([a, b], kw) => {
      const rel = kw.has('rel_tol') ? numVal(kw.get('rel_tol') as number) : 1e-9
      const abs = kw.has('abs_tol') ? numVal(kw.get('abs_tol') as number) : 0
      const x = numVal(a as number)
      const y = numVal(b as number)
      return Math.abs(x - y) <= Math.max(rel * Math.max(Math.abs(x), Math.abs(y)), abs)
    }))
    math.attrs.set('pi', new PyFloat(Math.PI))
    math.attrs.set('e', new PyFloat(Math.E))
    math.attrs.set('inf', new PyFloat(Infinity))
    math.attrs.set('nan', new PyFloat(NaN))
    this.modules.set('math', math)

    const stats = new PyModule('statistics')
    const nums = (it: PyValue) => this.iterate(it).map((x) => numVal(x as number))
    stats.attrs.set('mean', new PyBuiltin('mean', ([it]) => {
      const xs = nums(it)
      if (!xs.length) throw this.raise('ValueError', 'mean requires at least one data point')
      return new PyFloat(xs.reduce((a, b) => a + b, 0) / xs.length)
    }))
    stats.attrs.set('median', new PyBuiltin('median', ([it]) => {
      const xs = nums(it).sort((a, b) => a - b)
      if (!xs.length) throw this.raise('ValueError', 'no median for empty data')
      const mid = Math.floor(xs.length / 2)
      return new PyFloat(xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2)
    }))
    this.modules.set('statistics', stats)

    const pytest = new PyModule('pytest')
    pytest.attrs.set('approx', new PyBuiltin('approx', ([expected], kw) => {
      const rel = kw.get('rel')
      const abs = kw.get('abs')
      return new PyApprox(expected, rel != null ? numVal(rel as number) : abs != null ? 0 : 1e-6, abs != null ? numVal(abs as number) : 1e-12)
    }))
    pytest.attrs.set('raises', new PyBuiltin('raises', ([expected], kw) => {
      const classes = (expected instanceof PyTuple ? expected.items : [expected]).filter((c): c is PyExcClass => c instanceof PyExcClass)
      if (!classes.length) throw this.raise('TypeError', 'expected exception must be a BaseException type')
      const match = kw.get('match')
      return new PyRaises(classes, match == null ? undefined : str(match))
    }))
    pytest.attrs.set('fixture', new PyBuiltin('fixture', (args) => {
      if (args[0] instanceof PyFunction) {
        args[0].isFixture = true
        return args[0]
      }
      return new PyDecorator('fixture')
    }))
    pytest.attrs.set('skip', new PyBuiltin('skip', ([reason], kw) => {
      throw new PyRaise(new PyExc(EXC.Skipped, [str(reason ?? kw.get('reason') ?? '')]), [])
    }))
    pytest.attrs.set('fail', new PyBuiltin('fail', ([reason]) => {
      throw new PyRaise(new PyExc(EXC.Failed, [str(reason ?? '')]), this.frames.map((f) => ({ ...f })))
    }))
    pytest.attrs.set('mark', new PyModule('pytest.mark'))
    this.modules.set('pytest', pytest)
  }
}

/** Python's round(): decided on the float's exact decimal value; exact halves go to the even neighbour. */
function roundHalfEven(x: number, digits: number): number {
  if (!Number.isFinite(x)) return x
  if (digits < 0) {
    const f = 10 ** -digits
    return roundHalfEven(x / f, 0) * f
  }
  // toFixed works on the exact binary value, so 2.675 (really 2.67499…) rounds down, like Python.
  const exact = Math.abs(x).toFixed(Math.min(100, digits + 40))
  const [whole, frac = ''] = exact.split('.')
  if (/^50*$/.test(frac.slice(digits))) {
    const kept = Number(`${whole}.${frac.slice(0, digits) || '0'}`)
    const lastDigit = Number((whole + frac.slice(0, digits)).slice(-1))
    const r = lastDigit % 2 === 1 ? kept + 10 ** -digits : kept
    return Math.sign(x) * Number(r.toFixed(digits))
  }
  return Number(x.toFixed(digits))
}

// ---- methods of built-in types ----

type Method = (this: Interpreter, self: PyValue, args: PyValue[], kw: Map<string, PyValue>) => PyValue

const strMethods: Record<string, Method> = {
  lower: (s) => (s as string).toLowerCase(),
  upper: (s) => (s as string).toUpperCase(),
  title: (s) => (s as string).replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()),
  capitalize: (s) => ((s as string)[0] ?? '').toUpperCase() + (s as string).slice(1).toLowerCase(),
  strip: (s, [c]) => (c ? trimChars(s as string, str(c), true, true) : (s as string).trim()),
  lstrip: (s, [c]) => (c ? trimChars(s as string, str(c), true, false) : (s as string).trimStart()),
  rstrip: (s, [c]) => (c ? trimChars(s as string, str(c), false, true) : (s as string).trimEnd()),
  split(s, [sep, max]) {
    const text = s as string
    let parts = sep == null ? text.trim().split(/\s+/).filter((x) => x !== '') : text.split(str(sep))
    if (max != null && numVal(max as number) >= 0) {
      const n = numVal(max as number)
      const all = parts
      parts = [...all.slice(0, n), all.slice(n).join(sep == null ? ' ' : str(sep))].filter((_, i) => i <= n && i < all.length)
    }
    return new PyList(parts)
  },
  splitlines: (s) => new PyList((s as string).split(/\r?\n/).filter((x, i, a) => i < a.length - 1 || x !== '')),
  join(s, [it]) {
    const parts = this.iterate(it)
    const bad = parts.find((p) => typeof p !== 'string')
    if (bad !== undefined) throw this.raise('TypeError', `sequence item ${parts.indexOf(bad)}: expected str instance, ${typeName(bad)} found`)
    return parts.join(s as string)
  },
  replace: (s, [a, b]) => (s as string).split(str(a)).join(str(b)),
  startswith: (s, [p]) => (p instanceof PyTuple ? p.items.some((x) => (s as string).startsWith(str(x))) : (s as string).startsWith(str(p))),
  endswith: (s, [p]) => (p instanceof PyTuple ? p.items.some((x) => (s as string).endsWith(str(x))) : (s as string).endsWith(str(p))),
  count: (s, [p]) => (s as string).split(str(p)).length - 1,
  find: (s, [p]) => (s as string).indexOf(str(p)),
  isdigit: (s) => /^\d+$/.test(s as string),
  isalpha: (s) => /^[A-Za-z]+$/.test(s as string),
  isnumeric: (s) => /^\d+$/.test(s as string),
  format(s, args, kw) {
    let auto = 0
    return (s as string).replace(/\{\{|\}\}|\{([^{}]*)\}/g, (m, field: string | undefined) => {
      if (m === '{{') return '{'
      if (m === '}}') return '}'
      const [name, spec] = (field ?? '').split(':')
      const v = name === '' ? args[auto++] : /^\d+$/.test(name) ? args[Number(name)] : kw.get(name)
      if (v === undefined) throw this.raise('KeyError', name)
      return this.formatValue(v, spec)
    })
  },
}

function trimChars(s: string, chars: string, left: boolean, right: boolean): string {
  let a = 0
  let b = s.length
  while (left && a < b && chars.includes(s[a])) a++
  while (right && b > a && chars.includes(s[b - 1])) b--
  return s.slice(a, b)
}

const listMethods: Record<string, Method> = {
  append(l, [v]) {
    ;(l as PyList).items.push(v)
    return null
  },
  extend(l, [v]) {
    ;(l as PyList).items.push(...this.iterate(v))
    return null
  },
  insert(l, [i, v]) {
    ;(l as PyList).items.splice(numVal(i as number), 0, v)
    return null
  },
  pop(l, [i]) {
    const items = (l as PyList).items
    if (!items.length) throw this.raise('IndexError', 'pop from empty list')
    const idx = i === undefined ? items.length - 1 : (numVal(i as number) + items.length) % items.length
    return items.splice(idx, 1)[0]
  },
  remove(l, [v]) {
    const items = (l as PyList).items
    const i = items.findIndex((x) => pyEquals(x, v))
    if (i === -1) throw this.raise('ValueError', 'list.remove(x): x not in list')
    items.splice(i, 1)
    return null
  },
  index(l, [v]) {
    const i = (l as PyList).items.findIndex((x) => pyEquals(x, v))
    if (i === -1) throw this.raise('ValueError', `${repr(v)} is not in list`)
    return i
  },
  count: (l, [v]) => (l as PyList).items.filter((x) => pyEquals(x, v)).length,
  copy: (l) => new PyList([...(l as PyList).items]),
  reverse(l) {
    ;(l as PyList).items.reverse()
    return null
  },
  sort(l, _args, kw) {
    const sorted = this.call(this.builtins.vars.get('sorted')!, [l], kw) as PyList
    ;(l as PyList).items = sorted.items
    return null
  },
}

const dictMethods: Record<string, Method> = {
  get: (d, [k, def = null]) => (d as PyDict).get(k) ?? def,
  keys: (d) => new PyList((d as PyDict).keys()),
  values: (d) => new PyList([...(d as PyDict).entries.values()].map(([, v]) => v)),
  items: (d) => new PyList([...(d as PyDict).entries.values()].map(([k, v]) => new PyTuple([k, v]))),
  pop(d, [k, def]) {
    const dict = d as PyDict
    const v = dict.get(k)
    if (v === undefined) {
      if (def !== undefined) return def
      throw this.raise('KeyError', repr(k))
    }
    dict.entries.delete(hashKey(k))
    return v
  },
  update(d, [other], kw) {
    if (other instanceof PyDict) for (const [k, v] of other.entries.values()) (d as PyDict).set(k, v)
    for (const [k, v] of kw) (d as PyDict).set(k, v)
    return null
  },
  setdefault(d, [k, def = null]) {
    const dict = d as PyDict
    if (!dict.has(k)) dict.set(k, def)
    return dict.get(k)!
  },
  copy(d) {
    const out = new PyDict()
    for (const [k, v] of (d as PyDict).entries.values()) out.set(k, v)
    return out
  },
}

const setMethods: Record<string, Method> = {
  add(s, [v]) {
    ;(s as PySet).add(v)
    return null
  },
  discard(s, [v]) {
    ;(s as PySet).entries.delete(hashKey(v))
    return null
  },
  remove(s, [v]) {
    if (!(s as PySet).has(v)) throw this.raise('KeyError', repr(v))
    ;(s as PySet).entries.delete(hashKey(v))
    return null
  },
}

const METHODS: Record<string, Record<string, Method>> = { str: strMethods, list: listMethods, dict: dictMethods, set: setMethods }

