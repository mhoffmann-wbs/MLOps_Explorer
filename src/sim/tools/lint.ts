// ruff's linter for the rules this course uses. Works on the real source text via the Python parser.
import type { Alias, Expr, Param, Stmt } from '../python/ast'
import { childBlocks, walkExprs } from '../python/ast'
import { parse } from '../python/parser'
import { PySyntaxError, tokenize } from '../python/tokenize'

export interface LintConfig {
  select: string[]
  ignore: string[]
  lineLength: number
  /** Top-level module names that belong to the project (for import sorting). */
  firstParty: Set<string>
}

export const DEFAULT_SELECT = ['E4', 'E7', 'E9', 'F']

export interface Edit {
  /** 1-based inclusive line range to replace. */
  start: number
  end: number
  lines: string[]
}

export interface Diagnostic {
  code: string
  line: number
  col: number
  message: string
  fix?: { safe: boolean; edits: Edit[]; title: string }
}

export const STDLIB = new Set([
  '__future__', 'abc', 'argparse', 'array', 'ast', 'asyncio', 'base64', 'bisect', 'calendar', 'collections', 'contextlib', 'copy', 'csv',
  'dataclasses', 'datetime', 'decimal', 'enum', 'fractions', 'functools', 'glob', 'gzip', 'hashlib', 'heapq', 'html', 'http', 'importlib',
  'inspect', 'io', 'itertools', 'json', 'logging', 'math', 'operator', 'os', 'pathlib', 'pickle', 'platform', 'pprint', 'queue', 'random',
  're', 'shutil', 'signal', 'socket', 'sqlite3', 'statistics', 'string', 'struct', 'subprocess', 'sys', 'tempfile', 'textwrap', 'threading',
  'time', 'timeit', 'traceback', 'types', 'typing', 'unittest', 'urllib', 'uuid', 'warnings', 'weakref', 'zipfile',
])

const BUILTINS = new Set([
  'abs', 'all', 'any', 'bool', 'breakpoint', 'bytes', 'callable', 'chr', 'dict', 'dir', 'divmod', 'enumerate', 'eval', 'exec', 'filter',
  'float', 'format', 'frozenset', 'getattr', 'globals', 'hasattr', 'hash', 'help', 'hex', 'id', 'input', 'int', 'isinstance', 'issubclass',
  'iter', 'len', 'list', 'locals', 'map', 'max', 'min', 'next', 'object', 'oct', 'open', 'ord', 'pow', 'print', 'property', 'range', 'repr',
  'reversed', 'round', 'set', 'setattr', 'slice', 'sorted', 'staticmethod', 'classmethod', 'str', 'sum', 'super', 'tuple', 'type', 'vars',
  'zip', '__name__', '__file__', '__doc__', '__builtins__', 'NotImplemented', 'Ellipsis', 'BaseException', 'Exception', 'ValueError',
  'TypeError', 'KeyError', 'IndexError', 'ZeroDivisionError', 'AssertionError', 'AttributeError', 'NameError', 'RuntimeError',
  'NotImplementedError', 'StopIteration', 'FileNotFoundError', 'ImportError', 'ModuleNotFoundError', 'OSError', 'IOError', 'LookupError',
  'ArithmeticError', 'OverflowError', 'RecursionError', 'KeyboardInterrupt', 'SystemExit', 'UnicodeDecodeError', 'ConnectionError',
  'PermissionError', 'TimeoutError', 'Warning', 'UserWarning', 'DeprecationWarning', 'EnvironmentError',
])

export const isSelected = (code: string, cfg: Pick<LintConfig, 'select' | 'ignore'>) =>
  cfg.select.some((p) => p === 'ALL' || code.startsWith(p)) && !cfg.ignore.some((p) => code.startsWith(p))

/** Reads `# noqa` / `# noqa: F841, E501` comments by line ('*' = all codes). */
function noqaLines(source: string): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>()
  let toks
  try {
    toks = tokenize(source)
  } catch {
    return out
  }
  for (const t of toks) {
    if (t.type !== 'comment') continue
    const m = /#\s*noqa(?::\s*([A-Z]+[0-9]+(?:[\s,]+[A-Z]+[0-9]+)*))?/i.exec(t.value)
    if (!m) continue
    out.set(t.line, new Set(m[1] ? m[1].split(/[\s,]+/).map((c) => c.toUpperCase()) : ['*']))
  }
  return out
}

export interface LintResult {
  diagnostics: Diagnostic[]
  syntaxError?: { line: number; col: number; message: string }
}

export function lint(source: string, cfg: LintConfig): LintResult {
  let tree
  try {
    tree = parse(source)
  } catch (e) {
    if (e instanceof PySyntaxError) return { diagnostics: [], syntaxError: { line: e.line, col: e.col, message: e.message } }
    throw e
  }
  const lines = source.split('\n')
  const diags: Diagnostic[] = []
  const add = (d: Diagnostic) => {
    if (isSelected(d.code, cfg)) diags.push(d)
  }

  unusedImports(tree.body, lines, add)
  importsPerLine(tree.body, lines, add)
  unusedLocals(tree.body, lines, add)
  undefinedNames(tree.body, add)
  exprRules(tree.body, lines, add)
  if (isSelected('I001', cfg)) importOrder(tree.body, lines, cfg, add)
  if (isSelected('E501', cfg)) {
    lines.forEach((l, i) => {
      const len = [...l].length
      // Like ruff: a trailing pragma comment (`# noqa…`, `# type:…`) doesn't count, and lines that can't be
      // split (a single long word such as a URL, possibly in a comment) are ignored.
      const withoutPragma = l.replace(/\s*#\s*(noqa|type:|pyright:|pylint:)[^#]*$/i, '')
      if ([...withoutPragma].length > cfg.lineLength && /\s\S/.test(l.trim().replace(/^#\s*/, ''))) {
        add({ code: 'E501', line: i + 1, col: cfg.lineLength + 1, message: `Line too long (${len} > ${cfg.lineLength})` })
      }
    })
  }

  const noqa = noqaLines(source)
  const kept = diags.filter((d) => {
    const codes = noqa.get(d.line)
    return !codes || !(codes.has('*') || codes.has(d.code))
  })
  kept.sort((a, b) => a.line - b.line || a.col - b.col || a.code.localeCompare(b.code))
  return { diagnostics: kept }
}

// ---- F401 / E401: imports ----

function importedName(s: Extract<Stmt, { k: 'import' | 'from' }>, a: Alias): { bound: string; full: string } {
  if (s.k === 'import') return { bound: a.asname ?? a.name.split('.')[0], full: a.name }
  return { bound: a.asname ?? a.name, full: `${s.module}.${a.name}` }
}

function renderImport(s: Extract<Stmt, { k: 'import' | 'from' }>, names: Alias[], indent: string): string {
  const list = names.map((a) => (a.asname ? `${a.name} as ${a.asname}` : a.name)).join(', ')
  return s.k === 'import' ? `${indent}import ${list}` : `${indent}from ${'.'.repeat(s.level)}${s.module} import ${list}`
}

function allImports(body: Stmt[]): Extract<Stmt, { k: 'import' | 'from' }>[] {
  const out: Extract<Stmt, { k: 'import' | 'from' }>[] = []
  const visit = (stmts: Stmt[]) => {
    for (const s of stmts) {
      if (s.k === 'import' || s.k === 'from') out.push(s)
      childBlocks(s).forEach(visit)
    }
  }
  visit(body)
  return out
}

function unusedImports(body: Stmt[], lines: string[], add: (d: Diagnostic) => void) {
  const used = new Set<string>()
  walkExprs(body, (e) => {
    if (e.k === 'name') used.add(e.id)
    if (e.k === 'attr' && e.value.k === 'name') used.add(e.value.id)
  })
  // Names listed in __all__ count as used.
  for (const s of body) {
    if (s.k === 'assign' && s.targets.some((t) => t.k === 'name' && t.id === '__all__') && (s.value.k === 'list' || s.value.k === 'tuple')) {
      for (const el of s.value.elts) if (el.k === 'str') used.add(el.value)
    }
  }
  for (const s of allImports(body)) {
    if (s.k === 'from' && s.module === '__future__') continue
    const unused = s.names.filter((a) => a.name !== '*' && !used.has(importedName(s, a).bound))
    if (!unused.length) continue
    const keep = s.names.filter((a) => !unused.includes(a))
    const indent = /^\s*/.exec(lines[s.line - 1])![0]
    const edits: Edit[] = [{ start: s.line, end: s.endLine, lines: keep.length ? [renderImport(s, keep, indent)] : [] }]
    for (const a of unused) {
      const { full, bound } = importedName(s, a)
      const shown = a.asname ? full : full
      add({
        code: 'F401',
        line: a.line,
        col: a.col,
        message: `\`${shown}\` imported but unused`,
        fix: { safe: true, edits, title: `Remove unused import: \`${bound === full ? full : shown}\`` },
      })
    }
  }
}

function importsPerLine(body: Stmt[], lines: string[], add: (d: Diagnostic) => void) {
  for (const s of allImports(body)) {
    if (s.k !== 'import' || s.names.length < 2) continue
    const indent = /^\s*/.exec(lines[s.line - 1])![0]
    add({
      code: 'E401',
      line: s.line,
      col: s.col,
      message: 'Multiple imports on one line',
      fix: { safe: true, edits: [{ start: s.line, end: s.endLine, lines: s.names.map((a) => renderImport(s, [a], indent)) }], title: 'Split imports' },
    })
  }
}

// ---- F841: unused local variables ----

function containsCall(e: Expr): boolean {
  let found = false
  walkExprs(e, (x) => {
    if (x.k === 'call') found = true
  })
  return found
}

function unusedLocals(body: Stmt[], lines: string[], add: (d: Diagnostic) => void) {
  const checkFunction = (fn: Extract<Stmt, { k: 'def' }>) => {
    const declared = new Set<string>()
    const assigns: { name: string; stmt: Extract<Stmt, { k: 'assign' | 'annassign' }>; target: Expr }[] = []
    const collect = (stmts: Stmt[]) => {
      for (const s of stmts) {
        if (s.k === 'global' || s.k === 'nonlocal') s.names.forEach((n) => declared.add(n))
        if (s.k === 'assign') for (const t of s.targets) if (t.k === 'name') assigns.push({ name: t.id, stmt: s, target: t })
        if (s.k === 'annassign' && s.value && s.target.k === 'name') assigns.push({ name: s.target.id, stmt: s, target: s.target })
        if (s.k !== 'def') childBlocks(s).forEach(collect) // nested functions are checked on their own
      }
    }
    collect(fn.body)
    // Every occurrence of the name in the function (nested functions included: closures may read it),
    // minus the occurrences that are the assignment targets themselves.
    const occurrences = new Map<string, number>()
    walkExprs(fn.body, (e) => e.k === 'name' && occurrences.set(e.id, (occurrences.get(e.id) ?? 0) + 1))
    const asTarget = new Map<string, number>()
    for (const a of assigns) asTarget.set(a.name, (asTarget.get(a.name) ?? 0) + 1)
    for (const a of assigns) {
      if (a.name.startsWith('_') || declared.has(a.name)) continue
      if ((occurrences.get(a.name) ?? 0) > (asTarget.get(a.name) ?? 0)) continue
      const s = a.stmt
      const value = s.k === 'assign' ? s.value : s.value!
      const indent = /^\s*/.exec(lines[s.line - 1])![0]
      const rhs = lines
        .slice(s.line - 1, s.endLine)
        .join('\n')
        .replace(/^\s*[A-Za-z_]\w*\s*(:[^=]*)?=\s*/, '')
      add({
        code: 'F841',
        line: a.target.line,
        col: a.target.col,
        message: `Local variable \`${a.name}\` is assigned to but never used`,
        fix: {
          safe: false,
          title: `Remove assignment to unused variable \`${a.name}\``,
          // Keep the right-hand side if it might have side effects (a call).
          edits: [{ start: s.line, end: s.endLine, lines: containsCall(value) ? (indent + rhs).split('\n') : [] }],
        },
      })
    }
  }
  const visit = (stmts: Stmt[]) => {
    for (const s of stmts) {
      if (s.k === 'def') checkFunction(s)
      childBlocks(s).forEach(visit)
    }
  }
  visit(body)
}

// ---- F821: undefined names ----

function bindingsOf(stmts: Stmt[], into: Set<string>) {
  const bindTarget = (t: Expr) => {
    if (t.k === 'name') into.add(t.id)
    else if (t.k === 'tuple' || t.k === 'list') t.elts.forEach(bindTarget)
    else if (t.k === 'starred') bindTarget(t.value)
  }
  for (const s of stmts) {
    switch (s.k) {
      case 'assign':
        s.targets.forEach(bindTarget)
        break
      case 'augassign':
      case 'annassign':
        bindTarget(s.target)
        break
      case 'for':
        bindTarget(s.target)
        break
      case 'def':
      case 'class':
        into.add(s.name)
        continue
      case 'import':
      case 'from':
        for (const a of s.names) into.add(a.asname ?? (s.k === 'import' ? a.name.split('.')[0] : a.name))
        break
      case 'with':
        s.items.forEach((it) => it.target && bindTarget(it.target))
        break
      case 'try':
        s.handlers.forEach((h) => {
          if (h.name) into.add(h.name)
          bindingsOf(h.body, into)
        })
        break
      case 'global':
      case 'nonlocal':
        s.names.forEach((n) => into.add(n))
        break
    }
    // Walrus targets anywhere in the statement.
    walkExprs([s], (e) => e.k === 'walrus' && into.add(e.target))
    if (s.k !== 'try') childBlocks(s).forEach((b) => bindingsOf(b, into))
    else [s.body, s.orelse, s.finalbody].forEach((b) => bindingsOf(b, into))
  }
}

function undefinedNames(body: Stmt[], add: (d: Diagnostic) => void) {
  const moduleNames = new Set<string>()
  bindingsOf(body, moduleNames)
  const reported = new Set<string>()
  const check = (e: Expr, scopes: Set<string>[]) => {
    const visit = (x: Expr | undefined, local: Set<string>[]) => {
      if (!x) return
      if (x.k === 'name') {
        if (!local.some((s) => s.has(x.id)) && !BUILTINS.has(x.id) && !reported.has(`${x.line}:${x.col}`)) {
          reported.add(`${x.line}:${x.col}`)
          add({ code: 'F821', line: x.line, col: x.col, message: `Undefined name \`${x.id}\`` })
        }
        return
      }
      if (x.k === 'lambda') {
        const params = new Set(x.params.map((p) => p.name))
        x.params.forEach((p) => visit(p.default, local))
        visit(x.body, [params, ...local])
        return
      }
      if (x.k === 'comp') {
        const inner = new Set<string>()
        const bind = (t: Expr) => {
          if (t.k === 'name') inner.add(t.id)
          else if (t.k === 'tuple' || t.k === 'list') t.elts.forEach(bind)
        }
        x.gens.forEach((g) => bind(g.target))
        x.gens.forEach((g, i) => {
          visit(g.iter, i === 0 ? local : [inner, ...local])
          g.ifs.forEach((c) => visit(c, [inner, ...local]))
        })
        visit(x.elt, [inner, ...local])
        visit(x.value, [inner, ...local])
        return
      }
      // Recurse into direct children only (walkExprs would descend into lambdas/comprehensions without scopes).
      for (const child of children(x)) visit(child, local)
    }
    visit(e, scopes)
  }
  const visitStmts = (stmts: Stmt[], scopes: Set<string>[]) => {
    for (const s of stmts) {
      if (s.k === 'def') {
        s.decorators.forEach((d) => check(d, scopes))
        s.params.forEach((p: Param) => p.default && check(p.default, scopes))
        const locals = new Set(s.params.map((p) => p.name))
        bindingsOf(s.body, locals)
        visitStmts(s.body, [locals, ...scopes])
        continue
      }
      if (s.k === 'class') {
        s.bases.forEach((b) => check(b, scopes))
        const locals = new Set<string>()
        bindingsOf(s.body, locals)
        visitStmts(s.body, [locals, ...scopes])
        continue
      }
      const exprs: Expr[] = []
      switch (s.k) {
        case 'expr':
          exprs.push(s.value)
          break
        case 'assign':
          exprs.push(s.value, ...s.targets.filter((t) => t.k !== 'name'))
          break
        case 'augassign':
          exprs.push(s.target, s.value)
          break
        case 'annassign':
          if (s.value) exprs.push(s.value)
          break
        case 'return':
          if (s.value) exprs.push(s.value)
          break
        case 'if':
        case 'while':
          exprs.push(s.test)
          break
        case 'for':
          exprs.push(s.iter)
          break
        case 'raise':
          if (s.exc) exprs.push(s.exc)
          break
        case 'assert':
          exprs.push(s.test)
          if (s.msg) exprs.push(s.msg)
          break
        case 'with':
          s.items.forEach((it) => exprs.push(it.expr))
          break
        case 'try':
          s.handlers.forEach((h) => h.type && exprs.push(h.type))
          break
        case 'del':
          exprs.push(...s.targets)
          break
      }
      for (const e of exprs) check(e, scopes)
      childBlocks(s).forEach((b) => visitStmts(b, scopes))
    }
  }
  visitStmts(body, [moduleNames])
}

function children(e: Expr): (Expr | undefined)[] {
  switch (e.k) {
    case 'list':
    case 'tuple':
    case 'set':
      return e.elts
    case 'dict':
      return [...e.keys.map((k) => k ?? undefined), ...e.values]
    case 'attr':
    case 'starred':
      return [e.value]
    case 'sub':
      return [e.value, e.index]
    case 'slice':
      return [e.lower, e.upper, e.step]
    case 'call':
      return [e.func, ...e.args, ...e.kwargs.map((k) => k.value)]
    case 'bin':
      return [e.left, e.right]
    case 'unary':
      return [e.operand]
    case 'bool':
      return e.values
    case 'cmp':
      return [e.left, ...e.comparators]
    case 'ifexp':
      return [e.test, e.body, e.orelse]
    case 'fstr':
      return e.parts.flatMap((p) => (typeof p === 'string' ? [] : [p.expr]))
    case 'walrus':
      return [e.value]
    default:
      return []
  }
}

// ---- expression-level rules: F541, E711, E712, E741, E722, T201 ----

function exprRules(body: Stmt[], lines: string[], add: (d: Diagnostic) => void) {
  walkExprs(body, (e) => {
    if (e.k === 'fstr' && e.parts.every((p) => typeof p === 'string')) {
      const line = lines[e.line - 1]
      const fixed = line.slice(0, e.col - 1) + line.slice(e.col - 1).replace(/^([rR]?)[fF]/, '$1')
      add({
        code: 'F541',
        line: e.line,
        col: e.col,
        message: 'f-string without any placeholders',
        fix: { safe: true, title: 'Remove extraneous `f` prefix', edits: [{ start: e.line, end: e.line, lines: [fixed] }] },
      })
    }
    if (e.k === 'cmp') {
      e.ops.forEach((op, i) => {
        if (op !== '==' && op !== '!=') return
        const right = e.comparators[i]
        const left = i === 0 ? e.left : e.comparators[i - 1]
        const constant = right.k === 'const' ? right : left.k === 'const' ? left : null
        if (!constant) return
        if (constant.value === null) {
          add({ code: 'E711', line: constant.line, col: constant.col, message: `Comparison to \`None\` should be \`cond ${op === '==' ? 'is' : 'is not'} None\`` })
        } else if (constant.value === true || constant.value === false) {
          const truth = (constant.value === true) === (op === '==')
          add({
            code: 'E712',
            line: constant.line,
            col: constant.col,
            message: truth
              ? `Avoid equality comparisons to \`${constant.value ? 'True' : 'False'}\`; use \`cond:\` for truth checks`
              : `Avoid equality comparisons to \`${constant.value ? 'True' : 'False'}\`; use \`not cond:\` for false checks`,
          })
        }
      })
    }
    if (e.k === 'call' && e.func.k === 'name' && e.func.id === 'print') {
      add({ code: 'T201', line: e.func.line, col: e.func.col, message: '`print` found' })
    }
  })
  const visit = (stmts: Stmt[]) => {
    for (const s of stmts) {
      const targets: Expr[] = s.k === 'assign' ? s.targets : s.k === 'for' ? [s.target] : []
      const names = (t: Expr): Expr[] => (t.k === 'name' ? [t] : t.k === 'tuple' || t.k === 'list' ? t.elts.flatMap(names) : [])
      for (const n of targets.flatMap(names)) {
        if (n.k === 'name' && ['l', 'O', 'I'].includes(n.id)) add({ code: 'E741', line: n.line, col: n.col, message: `Ambiguous variable name: \`${n.id}\`` })
      }
      if (s.k === 'def') for (const p of s.params) if (['l', 'O', 'I'].includes(p.name)) add({ code: 'E741', line: p.line, col: p.col, message: `Ambiguous variable name: \`${p.name}\`` })
      if (s.k === 'try') for (const h of s.handlers) if (!h.type) add({ code: 'E722', line: h.line, col: h.col, message: 'Do not use bare `except`' })
      childBlocks(s).forEach(visit)
    }
  }
  visit(body)
}

// ---- I001: import sorting (isort rules as ruff applies them) ----

type ImportStmt = Extract<Stmt, { k: 'import' | 'from' }>

function section(module: string, cfg: LintConfig, level: number): number {
  const top = module.split('.')[0]
  if (level > 0) return 4
  if (top === '__future__') return 0
  if (STDLIB.has(top)) return 1
  if (cfg.firstParty.has(top)) return 3
  return 2
}

/** isort's "order by type": CONSTANTS, then Classes, then everything else; case-insensitive within. */
function memberKey(name: string): string {
  const kind = /^[A-Z0-9_]+$/.test(name) && name.length > 1 ? 0 : /^[A-Z]/.test(name) ? 1 : 2
  return `${kind}${name.toLowerCase()}`
}

export function sortedImportBlock(stmts: ImportStmt[], cfg: LintConfig, indent = ''): string[] {
  const entries: { section: number; isFrom: boolean; module: string; text: string }[] = []
  const froms = new Map<string, { section: number; module: string; level: number; names: Map<string, Alias> }>()
  for (const s of stmts) {
    if (s.k === 'import') {
      for (const a of s.names) {
        entries.push({ section: section(a.name, cfg, 0), isFrom: false, module: a.name, text: `${indent}import ${a.name}${a.asname ? ` as ${a.asname}` : ''}` })
      }
    } else {
      const key = `${'.'.repeat(s.level)}${s.module}`
      const f = froms.get(key) ?? { section: section(s.module, cfg, s.level), module: key, level: s.level, names: new Map() }
      for (const a of s.names) f.names.set(`${a.name} as ${a.asname ?? ''}`, a)
      froms.set(key, f)
    }
  }
  for (const f of froms.values()) {
    const names = [...f.names.values()].sort((a, b) => memberKey(a.name).localeCompare(memberKey(b.name)) || (a.asname ?? '').localeCompare(b.asname ?? ''))
    const list = names.map((a) => (a.asname ? `${a.name} as ${a.asname}` : a.name))
    let text = `${indent}from ${f.module} import ${list.join(', ')}`
    if (text.length > cfg.lineLength) text = [`${indent}from ${f.module} import (`, ...list.map((n) => `${indent}    ${n},`), `${indent})`].join('\n')
    entries.push({ section: f.section, isFrom: true, module: f.module, text })
  }
  entries.sort(
    (a, b) => a.section - b.section || Number(a.isFrom) - Number(b.isFrom) || a.module.toLowerCase().localeCompare(b.module.toLowerCase()) || a.text.localeCompare(b.text),
  )
  const out: string[] = []
  entries.forEach((e, i) => {
    if (i > 0 && e.section !== entries[i - 1].section) out.push('')
    out.push(...e.text.split('\n'))
  })
  return out
}

function importOrder(body: Stmt[], lines: string[], cfg: LintConfig, add: (d: Diagnostic) => void) {
  // The first run of consecutive top-level import statements (after a module docstring).
  let i = 0
  if (body[0]?.k === 'expr' && body[0].value.k === 'str') i = 1
  const block: ImportStmt[] = []
  while (i < body.length && (body[i].k === 'import' || body[i].k === 'from')) block.push(body[i++] as ImportStmt)
  if (!block.length) return
  const start = block[0].line
  const end = block[block.length - 1].endLine
  const actual = lines.slice(start - 1, end)
  // Comments inside the block: leave it alone (ruff would keep them attached; we don't try).
  if (actual.some((l) => /^\s*#/.test(l))) return
  const expected = sortedImportBlock(block, cfg)
  if (expected.join('\n') === actual.join('\n')) return
  add({
    code: 'I001',
    line: start,
    col: 1,
    message: 'Import block is un-sorted or un-formatted',
    fix: { safe: true, title: 'Organize imports', edits: [{ start, end, lines: expected }] },
  })
}

// ---- applying fixes ----

/** Applies non-overlapping edits (later ones first). Returns the new source and how many diagnostics were fixed. */
export function applyFixes(source: string, diags: Diagnostic[], unsafe: boolean): { source: string; fixed: number } {
  const lines = source.split('\n')
  const chosen: Edit[] = []
  let fixed = 0
  const used: [number, number][] = []
  for (const d of diags) {
    if (!d.fix || (!d.fix.safe && !unsafe)) continue
    // Several diagnostics can share one edit (e.g. two unused names in one import).
    const edits = d.fix.edits
    if (edits.every((e) => chosen.includes(e))) {
      fixed++
      continue
    }
    if (edits.some((e) => used.some(([a, b]) => e.start <= b && a <= e.end))) continue
    for (const e of edits) {
      chosen.push(e)
      used.push([e.start, e.end])
    }
    fixed++
  }
  for (const e of [...chosen].sort((a, b) => b.start - a.start)) lines.splice(e.start - 1, e.end - e.start + 1, ...e.lines)
  return { source: lines.join('\n'), fixed }
}
