// `pytest`: collects test files, runs them in the Python interpreter, and reports like the real thing
// (progress dots, FAILURES with source excerpts, short summary, coverage table with --cov).
import type { Draft } from 'immer'
import { Fail, type Ctx } from '../context'
import { findRepo } from '../git/repo'
import type { Stmt } from '../python/ast'
import { childBlocks } from '../python/ast'
import { EXC, Interpreter, NotSimulated, PyRaise, type Frame } from '../python/interp'
import { parse } from '../python/parser'
import { PySyntaxError } from '../python/tokenize'
import { PyExcClass, PyFloat, PyFunction, PyList, PyModule, PyTuple, repr, str, truthy, type Mark, type PyValue } from '../python/values'
import { isFile } from '../shell/fs'
import type { Machine, OutputLine } from '../types'
import { relative } from '../util/path'
import { INDEX, isInstalled, PYTHON_VERSION } from './env'
import { pythonFiles } from './ruff'

/** pytest sizes its output to the terminal; the workspace terminal is about 64 columns wide. */
export const WIDTH = 64

type Outcome = 'passed' | 'failed' | 'error' | 'skipped' | 'xfailed' | 'xpassed' | 'notsim'
const CHAR: Record<Outcome, string> = { passed: '.', failed: 'F', error: 'E', skipped: 's', xfailed: 'x', xpassed: 'X', notsim: '?' }
const WORD: Record<Outcome, string> = { passed: 'PASSED', failed: 'FAILED', error: 'ERROR', skipped: 'SKIPPED', xfailed: 'XFAIL', xpassed: 'XPASS', notsim: 'NOT SIMULATED' }

interface TestItem {
  file: string
  name: string
  id: string
  fn: PyFunction
  params: Map<string, PyValue>
  marks: Mark[]
}

interface Result {
  item: TestItem
  outcome: Outcome
  /** Failure report lines (the body of a FAILURES section). */
  report?: string[]
  /** One-line reason for the short summary. */
  summary?: string
}

/** A section separator like `===== title =====` centred in 80 columns. */
export function rule(title: string, ch = '='): string {
  if (!title) return ch.repeat(WIDTH)
  const t = ` ${title} `
  const left = Math.floor((WIDTH - t.length) / 2)
  return ch.repeat(Math.max(1, left)) + t + ch.repeat(Math.max(1, WIDTH - t.length - left))
}

/** The interpreter host for a project: modules resolve from the project root and the importing file's folder. */
export function projectHost(m: Machine | Draft<Machine>, root: string, extraDirs: string[] = []) {
  return {
    findModule(dotted: string) {
      const rel = dotted.replace(/\./g, '/')
      for (const dir of [root, ...extraDirs]) {
        for (const candidate of [`${dir}/${rel}.py`, `${dir}/${rel}/__init__.py`]) {
          if (isFile(m, candidate)) return { path: relative(root, candidate), source: m.files[candidate] }
        }
      }
      return null
    },
    installed: (pkg: string) => isInstalled(m, pkg),
  }
}

// ---- argument parsing ----

interface Options {
  verbose: boolean
  quiet: boolean
  keyword?: string
  exitFirst: boolean
  cov: string[]
  covMissing: boolean
  paths: string[]
}

function parseOptions(args: string[], m: Machine | Draft<Machine>): Options {
  const o: Options = { verbose: false, quiet: false, exitFirst: false, cov: [], covMissing: false, paths: [] }
  const usage = (msg: string) => new Fail(`ERROR: usage: pytest [options] [file_or_dir] [file_or_dir] [...]\npytest: error: ${msg}`, 4)
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '-v' || a === '--verbose' || a === '-vv') o.verbose = true
    else if (a === '-q' || a === '--quiet') o.quiet = true
    else if (a === '-x' || a === '--exitfirst') o.exitFirst = true
    else if (a === '-k') o.keyword = args[++i] ?? ''
    else if (a.startsWith('-k')) o.keyword = a.slice(2)
    else if (a === '-s' || a === '--capture=no' || a.startsWith('--tb') || a === '-ra' || a === '-rA') continue
    else if (a.startsWith('--cov')) {
      if (!isInstalled(m, 'pytest-cov')) throw usage(`unrecognized arguments: ${a}`)
      if (a.startsWith('--cov-report')) o.covMissing = a.includes('missing')
      else o.cov.push(a.includes('=') ? a.slice(a.indexOf('=') + 1) : '.')
    } else if (a.startsWith('-')) throw usage(`unrecognized arguments: ${a}`)
    else o.paths.push(a)
  }
  return o
}

/** `-k` expressions: words (substring match), `and`, `or`, `not`, parentheses. */
function keywordMatcher(expr: string): (name: string) => boolean {
  const tokens = expr.match(/\(|\)|[^\s()]+/g) ?? []
  return (name) => {
    let i = 0
    const n = name.toLowerCase()
    const orExpr = (): boolean => {
      let v = andExpr()
      while (tokens[i] === 'or') {
        i++
        v = andExpr() || v
      }
      return v
    }
    const andExpr = (): boolean => {
      let v = notExpr()
      while (tokens[i] === 'and') {
        i++
        v = notExpr() && v
      }
      return v
    }
    const notExpr = (): boolean => {
      if (tokens[i] === 'not') {
        i++
        return !notExpr()
      }
      if (tokens[i] === '(') {
        i++
        const v = orExpr()
        i++
        return v
      }
      return n.includes((tokens[i++] ?? '').toLowerCase())
    }
    return tokens.length ? orExpr() : true
  }
}

// ---- collection ----

function paramId(v: PyValue, name: string, index: number): string {
  if (typeof v === 'number' || v instanceof PyFloat || typeof v === 'boolean' || v === null) return repr(v)
  if (typeof v === 'string') return v
  return `${name}${index}`
}

function expand(fn: PyFunction, file: string): TestItem[] {
  const parametrize = fn.marks.filter((m) => m.name === 'parametrize')
  const others = fn.marks.filter((m) => m.name !== 'parametrize')
  let combos: { params: Map<string, PyValue>; id: string; marks: Mark[] }[] = [{ params: new Map(), id: '', marks: [] }]
  for (const p of parametrize) {
    const namesArg = p.args[0]
    const names = typeof namesArg === 'string' ? namesArg.split(',').map((x) => x.trim()).filter(Boolean) : namesArg instanceof PyList || namesArg instanceof PyTuple ? namesArg.items.map(str) : []
    const values = p.args[1] instanceof PyList || p.args[1] instanceof PyTuple ? p.args[1].items : []
    const ids = p.kwargs.get('ids')
    const next: typeof combos = []
    values.forEach((row, ri) => {
      const cells = names.length === 1 ? [row] : row instanceof PyTuple || row instanceof PyList ? row.items : [row]
      const params = new Map<string, PyValue>()
      names.forEach((n, i) => params.set(n, cells[i] ?? null))
      const explicit = ids instanceof PyList ? ids.items[ri] : undefined
      const id = explicit !== undefined ? str(explicit) : names.map((n, i) => paramId(cells[i] ?? null, n, ri)).join('-')
      for (const c of combos) next.push({ params: new Map([...c.params, ...params]), id: c.id ? `${id}-${c.id}` : id, marks: c.marks })
    })
    combos = next
  }
  return combos.map((c) => ({ file, name: fn.name, id: `${file}::${fn.name}${c.id ? `[${c.id}]` : ''}`, fn, params: c.params, marks: [...others, ...c.marks] }))
}

// ---- source excerpts ----

function excerpt(sources: Map<string, string>, frame: Frame, funcName: string): string[] {
  const lines = (sources.get(frame.file) ?? '').split('\n')
  let start = frame.line - 1
  while (start > 0 && !new RegExp(`^\\s*def ${funcName}\\(`).test(lines[start])) start--
  while (start > 0 && /^\s*@/.test(lines[start - 1])) start--
  const out: string[] = []
  for (let i = start; i < frame.line && i < lines.length; i++) {
    const text = lines[i]
    out.push((i === frame.line - 1 ? '>   ' : '    ') + text)
  }
  return out
}

function excLines(e: PyRaise): string[] {
  const name = e.exc.cls.name
  const out: string[] = []
  if (name === 'AssertionError') {
    if (e.exc.args.length) out.push(`E       AssertionError: ${e.exc.message}`)
    for (const d of e.exc.detail ?? []) out.push(d.startsWith('+') ? `E        ${d}` : `E       ${d}`)
  } else if (name === 'Failed') out.push(`E       Failed: ${e.exc.message}`)
  else out.push(`E       ${name}${e.exc.message ? `: ${e.exc.message}` : ''}`)
  return out
}

function failureReport(sources: Map<string, string>, item: TestItem, e: PyRaise): string[] {
  const frames = e.frames.filter((f) => f.func !== '<module>')
  const testFrame = frames.find((f) => f.func === item.name && f.file === item.file) ?? { file: item.file, func: item.name, line: item.fn.line }
  const inner = frames[frames.length - 1]
  const out: string[] = []
  out.push(...excerpt(sources, testFrame, item.name))
  if (inner && inner !== testFrame && (inner.file !== testFrame.file || inner.func !== testFrame.func)) {
    out.push('', `${testFrame.file}:${testFrame.line}: `, '_ '.repeat(WIDTH / 2).trimEnd(), '')
    out.push(...excerpt(sources, inner, inner.func))
    out.push(...excLines(e))
    out.push('', `${inner.file}:${inner.line}: ${e.exc.cls.name}`)
  } else {
    out.push(...excLines(e))
    out.push('', `${testFrame.file}:${testFrame.line}: ${e.exc.cls.name}`)
  }
  return out
}

function summaryLine(e: PyRaise): string {
  if (e.exc.cls.name === 'AssertionError') return e.exc.args.length ? `AssertionError: ${e.exc.message}` : (e.exc.detail?.[0] ?? 'AssertionError')
  return `${e.exc.cls.name}${e.exc.message ? `: ${e.exc.message.split('\n')[0]}` : ''}`
}

// ---- coverage ----

/** Executable statement lines (like coverage.py: docstrings don't count). */
export function statementLines(source: string): number[] {
  const lines = new Set<number>()
  const visit = (stmts: Stmt[]) => {
    stmts.forEach((s, i) => {
      const docstring = i === 0 && s.k === 'expr' && s.value.k === 'str'
      if (!docstring) lines.add(s.line)
      if (s.k === 'def' || s.k === 'class') {
        const body = s.body
        visit(body)
      } else childBlocks(s).forEach(visit)
    })
  }
  visit(parse(source).body)
  return [...lines].sort((a, b) => a - b)
}

function ranges(missing: number[], all: number[]): string {
  const out: string[] = []
  let i = 0
  while (i < all.length) {
    if (!missing.includes(all[i])) {
      i++
      continue
    }
    let j = i
    while (j + 1 < all.length && missing.includes(all[j + 1])) j++
    out.push(all[i] === all[j] ? `${all[i]}` : `${all[i]}-${all[j]}`)
    i = j + 1
  }
  return out.join(', ')
}

function coverageReport(m: Machine | Draft<Machine>, root: string, interp: Interpreter, opts: Options): string[] {
  const files = pythonFiles(m, opts.cov.map((p) => (p === '.' ? root : p))).filter((f) => !/\/(tests?|test_[^/]*)\b|\/test_[^/]*\.py$|conftest\.py$/.test(f.slice(root.length)))
  const rows: [string, number, number, string][] = []
  for (const f of files) {
    const rel = relative(root, f)
    let stmts: number[]
    try {
      stmts = statementLines(m.files[f])
    } catch {
      continue
    }
    const hit = interp.executed.get(rel) ?? new Set<number>()
    const missing = stmts.filter((l) => !hit.has(l))
    rows.push([rel, stmts.length, missing.length, ranges(missing, stmts)])
  }
  const pct = (s: number, miss: number) => {
    if (!s) return '100%'
    const p = ((s - miss) / s) * 100
    return `${miss ? Math.min(99, Math.round(p)) : 100}%`
  }
  const w = Math.max(10, ...rows.map((r) => r[0].length)) + 3
  const header = `${'Name'.padEnd(w)}Stmts   Miss  Cover${opts.covMissing ? '   Missing' : ''}`
  const line = '-'.repeat(Math.max(header.length, 40))
  const out = [`---------- coverage: platform linux, python ${PYTHON_VERSION}-final-0 -----------`, header, line]
  for (const [name, s, miss, missing] of rows) {
    out.push(`${name.padEnd(w)}${String(s).padStart(5)}  ${String(miss).padStart(5)}  ${pct(s, miss).padStart(5)}${opts.covMissing && missing ? `   ${missing}` : ''}`.trimEnd())
  }
  const total = rows.reduce((a, r) => [a[0] + r[1], a[1] + r[2]], [0, 0])
  out.push(line, `${'TOTAL'.padEnd(w)}${String(total[0]).padStart(5)}  ${String(total[1]).padStart(5)}  ${pct(total[0], total[1]).padStart(5)}`)
  return out
}

// ---- running ----

export function pytest(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  const opts = parseOptions(args, m)
  const root = findRepo(m)?.root ?? m.cwd
  const out: OutputLine[] = []
  const say = (text: string, tone?: OutputLine['tone']) => out.push(tone ? { text, tone } : { text })

  const sources = new Map<string, string>()
  const files = pythonFiles(m, opts.paths.length ? opts.paths : ['.']).filter((f) => /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(f))
  const interp = new Interpreter(projectHost(m, root, [...new Set(files.map((f) => f.slice(0, f.lastIndexOf('/'))))]))

  if (!opts.quiet) {
    say(rule('test session starts'), 'meta')
    say(`platform linux -- Python ${PYTHON_VERSION}, pytest-${INDEX.pytest.version}, pluggy-${INDEX.pluggy.version}`)
    say(`rootdir: ${root}`)
    if (isFile(m, `${root}/pyproject.toml`) && /\[tool\.pytest/.test(m.files[`${root}/pyproject.toml`])) say('configfile: pyproject.toml')
    if (isInstalled(m, 'pytest-cov')) say(`plugins: cov-${INDEX['pytest-cov'].version}`)
  }

  // conftest.py fixtures (project root and test folders)
  const fixtures = new Map<string, PyFunction>()
  const collectErrors: { file: string; lines: string[] }[] = []
  const conftests = [...new Set([`${root}/conftest.py`, ...files.map((f) => `${f.slice(0, f.lastIndexOf('/'))}/conftest.py`)])].filter((p) => isFile(m, p))
  const loadModule = (path: string, name: string): PyModule | null => {
    const rel = relative(root, path)
    sources.set(rel, m.files[path])
    try {
      return interp.runModule({ path: rel, source: m.files[path] }, name)
    } catch (e) {
      if (e instanceof PySyntaxError) {
        const src = m.files[path].split('\n')[e.line - 1] ?? ''
        collectErrors.push({ file: rel, lines: [`E     File "${path}", line ${e.line}`, `E       ${src.trim()}`, `E       ${' '.repeat(Math.max(0, e.col - 1 - (src.length - src.trimStart().length)))}^`, `E   SyntaxError: ${e.message}`] })
      } else if (e instanceof PyRaise) {
        const lines = [`ImportError while importing test module '${path}'.`, 'Hint: make sure your test modules/packages have valid Python names.', 'Traceback:']
        for (const f of e.frames) lines.push(`${f.file}:${f.line}: in ${f.func}`, `    ${(sources.get(f.file) ?? m.files[`${root}/${f.file}`] ?? '').split('\n')[f.line - 1]?.trim() ?? ''}`)
        lines.push(`E   ${e.exc.cls.name}: ${e.exc.message}`)
        collectErrors.push({ file: rel, lines })
      } else if (e instanceof NotSimulated) {
        collectErrors.push({ file: rel, lines: [`E   Not simulated: ${e.message} (${e.file}:${e.line})`] })
      } else throw e
      return null
    }
  }
  for (const c of conftests) {
    const mod = loadModule(c, relative(root, c).replace(/\.py$/, '').replace(/\//g, '.'))
    if (mod) for (const v of mod.attrs.values()) if (v instanceof PyFunction && v.isFixture) fixtures.set(v.name, v)
  }

  let items: TestItem[] = []
  const moduleFixtures = new Map<string, Map<string, PyFunction>>()
  for (const f of files) {
    const rel = relative(root, f)
    const mod = loadModule(f, rel.replace(/\.py$/, '').replace(/\//g, '.'))
    if (!mod) continue
    const local = new Map<string, PyFunction>()
    for (const v of mod.attrs.values()) {
      if (!(v instanceof PyFunction) || v.file !== rel) continue
      if (v.isFixture) local.set(v.name, v)
    }
    moduleFixtures.set(rel, local)
    for (const [name, v] of mod.attrs) {
      if (v instanceof PyFunction && v.file === rel && name.startsWith('test') && !v.isFixture) items.push(...expand(v, rel))
    }
  }
  const total = items.length
  if (opts.keyword !== undefined) {
    const match = keywordMatcher(opts.keyword)
    items = items.filter((i) => match(i.id))
  }
  const deselected = total - items.length

  if (!opts.quiet) {
    const errs = collectErrors.length ? ` / ${collectErrors.length} error${collectErrors.length > 1 ? 's' : ''}` : ''
    say(`collected ${total} item${total === 1 ? '' : 's'}${errs}${deselected ? ` / ${deselected} deselected / ${items.length} selected` : ''}`)
    say('')
  }

  const finish = (code: number) => {
    ctx.out.push(...out)
    ctx.exitCode = code
  }

  if (collectErrors.length) {
    say(rule('ERRORS'), 'err')
    for (const ce of collectErrors) {
      say(rule(`ERROR collecting ${ce.file}`, '_'), 'err')
      for (const l of ce.lines) say(l, l.startsWith('E') ? 'err' : undefined)
    }
    say(rule('short test summary info'))
    for (const ce of collectErrors) say(`ERROR ${ce.file}`, 'err')
    say('!!!!!!!!!!!!!!!!!!!! Interrupted: 1 error during collection !!!!!!!!!!!!!!!!!!!!', 'err')
    say(rule(`${collectErrors.length} error${collectErrors.length > 1 ? 's' : ''} in 0.12s`), 'err')
    return finish(2)
  }
  if (!items.length) {
    say(rule(`${deselected ? `${deselected} deselected` : 'no tests ran'} in 0.01s`), 'hint')
    return finish(5)
  }

  // Run
  const results: Result[] = []
  let stopped = false
  for (const item of items) {
    if (stopped) break
    interp.stdout = ''
    const r = runItem(interp, item, fixtures, moduleFixtures.get(item.file) ?? new Map(), sources)
    results.push(r)
    if (opts.exitFirst && (r.outcome === 'failed' || r.outcome === 'error')) stopped = true
  }

  // Progress
  if (opts.verbose) {
    results.forEach((r, i) => {
      const pct = `[${String(Math.round(((i + 1) / items.length) * 100)).padStart(3)}%]`
      const left = `${r.item.id} ${WORD[r.outcome]}`
      say(left.padEnd(WIDTH - pct.length) + pct, r.outcome === 'passed' || r.outcome === 'xfailed' ? 'ok' : r.outcome === 'failed' || r.outcome === 'error' ? 'err' : 'hint')
    })
  } else if (!opts.quiet) {
    const byFile = new Map<string, Result[]>()
    for (const r of results) byFile.set(r.item.file, [...(byFile.get(r.item.file) ?? []), r])
    let done = 0
    for (const [file, rs] of byFile) {
      done += rs.length
      const pct = `[${String(Math.round((done / items.length) * 100)).padStart(3)}%]`
      const left = `${file} ${rs.map((r) => CHAR[r.outcome]).join('')}`
      const bad = rs.some((r) => r.outcome === 'failed' || r.outcome === 'error')
      say(left.padEnd(WIDTH - pct.length) + pct, bad ? 'err' : 'ok')
    }
  }

  const failures = results.filter((r) => r.outcome === 'failed' || r.outcome === 'error')
  if (failures.length) {
    say('')
    say(rule('FAILURES'), 'err')
    for (const r of failures) {
      say(rule(r.item.id.split('::')[1], '_'), 'err')
      say('')
      for (const l of r.report ?? []) say(l, l.startsWith('E ') || l.startsWith('E\t') || /^E {2,}/.test(l) ? 'err' : undefined)
    }
  }
  const notsim = results.filter((r) => r.outcome === 'notsim')
  if (notsim.length) {
    say('')
    say(rule('NOT SIMULATED'), 'hint')
    say('These tests reached code this app cannot run (e.g. pandas). They are neither passed nor failed here.', 'hint')
    for (const r of notsim) say(`${r.item.id}: ${r.summary}`, 'hint')
  }
  if (opts.cov.length) {
    say('')
    for (const l of coverageReport(m, root, interp, opts)) say(l)
  }
  if (failures.length || notsim.length) {
    say(rule('short test summary info'))
    for (const r of failures) say(`${r.outcome === 'error' ? 'ERROR' : 'FAILED'} ${r.item.id} - ${r.summary}`, 'err')
    for (const r of notsim) say(`NOT SIMULATED ${r.item.id} - ${r.summary}`, 'hint')
  }
  if (stopped) say('!!!!!!!!!!!!!!!!!!!!!!!!!! stopping after 1 failures !!!!!!!!!!!!!!!!!!!!!!!!!!!', 'err')

  const count = (o: Outcome) => results.filter((r) => r.outcome === o).length
  const parts: string[] = []
  const add = (o: Outcome, word: string) => count(o) && parts.push(`${count(o)} ${word}`)
  add('failed', 'failed')
  add('passed', 'passed')
  add('skipped', 'skipped')
  if (deselected) parts.push(`${deselected} deselected`)
  add('xfailed', 'xfailed')
  add('xpassed', 'xpassed')
  if (count('error')) parts.push(`${count('error')} error${count('error') > 1 ? 's' : ''}`)
  add('notsim', 'not simulated')
  const seconds = (0.02 + results.length * 0.01).toFixed(2)
  const tone = failures.length ? 'err' : notsim.length ? 'hint' : 'ok'
  if (opts.quiet) say(`${parts.join(', ')} in ${seconds}s`, tone)
  else say(rule(`${parts.join(', ')} in ${seconds}s`), tone)
  finish(failures.length ? 1 : 0)
}

function runItem(
  interp: Interpreter,
  item: TestItem,
  shared: Map<string, PyFunction>,
  local: Map<string, PyFunction>,
  sources: Map<string, string>,
): Result {
  const mark = (name: string) => item.marks.find((m) => m.name === name)
  const skip = mark('skip')
  if (skip) return { item, outcome: 'skipped', summary: str(skip.kwargs.get('reason') ?? skip.args[0] ?? 'unconditional skip') }
  const skipif = mark('skipif')
  if (skipif && truthy(skipif.args[0] ?? false)) return { item, outcome: 'skipped', summary: str(skipif.kwargs.get('reason') ?? '') }
  const xfail = mark('xfail')

  // Fixtures: resolved by parameter name, recursively, once per test.
  const cache = new Map<string, PyValue>()
  const resolve = (name: string, chain: string[]): PyValue => {
    if (item.params.has(name)) return item.params.get(name)!
    if (cache.has(name)) return cache.get(name)!
    const fx = local.get(name) ?? shared.get(name)
    if (!fx) {
      if (['tmp_path', 'capsys', 'monkeypatch', 'request', 'tmpdir', 'caplog'].includes(name)) {
        throw new NotSimulated(`the built-in fixture '${name}' is not simulated in this app`, item.file, item.fn.line)
      }
      const available = [...new Set([...local.keys(), ...shared.keys()])].sort().join(', ')
      throw new FixtureError(`fixture '${name}' not found\n>       available fixtures: ${available || '(none defined)'}\n>       use 'pytest --fixtures [testpath]' for help on them.`)
    }
    if (chain.includes(name)) throw new FixtureError(`recursive dependency involving fixture '${name}' detected`)
    const args = fx.params.filter((p) => p.kind === 'normal' && !fx.defaults.has(p.name)).map((p) => resolve(p.name, [...chain, name]))
    const v = interp.call(fx, args)
    cache.set(name, v)
    return v
  }

  let args: PyValue[]
  try {
    args = item.fn.params.filter((p) => p.kind === 'normal' && !item.fn.defaults.has(p.name)).map((p) => resolve(p.name, []))
  } catch (e) {
    if (e instanceof FixtureError) {
      return { item, outcome: 'error', report: [`file ${item.file}, line ${item.fn.line}`, `  def ${item.name}(...)`, `E       ${e.message}`], summary: e.message.split('\n')[0] }
    }
    if (e instanceof NotSimulated) return { item, outcome: 'notsim', summary: `${e.message} (${e.file}:${e.line})` }
    if (e instanceof PyRaise) return { item, outcome: 'error', report: failureReport(sources, item, e), summary: summaryLine(e) }
    throw e
  }

  try {
    interp.call(item.fn, args)
    if (xfail) return { item, outcome: truthy(xfail.kwargs.get('strict') ?? false) ? 'failed' : 'xpassed', summary: '[XPASS(strict)]' }
    return { item, outcome: 'passed' }
  } catch (e) {
    if (e instanceof NotSimulated) return { item, outcome: 'notsim', summary: `${e.message} (${e.file}:${e.line})` }
    if (!(e instanceof PyRaise)) throw e
    if (e.exc.cls === EXC.Skipped) return { item, outcome: 'skipped', summary: e.exc.message }
    if (xfail) {
      const raises = xfail.kwargs.get('raises')
      if (!(raises instanceof PyExcClass) || e.exc.cls.isSubclassOf(raises)) return { item, outcome: 'xfailed', summary: str(xfail.kwargs.get('reason') ?? '') }
    }
    const report = failureReport(sources, item, e)
    if (interp.stdout) report.push(rule('Captured stdout call', '-'), ...interp.stdout.replace(/\n$/, '').split('\n'))
    return { item, outcome: 'failed', report, summary: summaryLine(e) }
  }
}

class FixtureError extends Error {}

