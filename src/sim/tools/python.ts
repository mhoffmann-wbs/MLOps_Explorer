// `python`: run files and snippets in the interpreter, `-m pytest|pip|venv|ruff`, and the project's own CLIs.
import type { Draft } from 'immer'
import { emit, Fail, print, type Ctx } from '../context'
import { findRepo } from '../git/repo'
import { Interpreter, NotSimulated, PyRaise, type Frame } from '../python/interp'
import { PySyntaxError } from '../python/tokenize'
import { PyFloat, PyFunction, PyList, numVal, repr, type PyValue } from '../python/values'
import { abs, isDir, isFile, writeFile } from '../shell/fs'
import type { Machine } from '../types'
import { basename, dirname, relative } from '../util/path'
import { createVenv, isInstalled, pip, PYTHON_VERSION } from './env'
import { projectHost, pytest } from './pytest'
import { ruff } from './ruff'

function traceback(ctx: Ctx, root: string, frames: Frame[], sources: (file: string) => string | undefined, last: string) {
  print(ctx, 'Traceback (most recent call last):', 'err')
  for (const f of frames) {
    print(ctx, `  File "${f.file.startsWith('/') ? f.file : `${root}/${f.file}`}", line ${f.line}, in ${f.func}`, 'err')
    const line = sources(f.file)?.split('\n')[f.line - 1]?.trim()
    if (line) print(ctx, `    ${line}`, 'err')
  }
  print(ctx, last, 'err')
}

function runPython(ctx: Ctx, file: string, source: string) {
  const m = ctx.machine
  const root = findRepo(m)?.root ?? dirname(file)
  const interp = new Interpreter(projectHost(m, root, [dirname(file)]))
  const rel = relative(root, file)
  const sources = (f: string) => (f === rel ? source : m.files[`${root}/${f}`])
  try {
    interp.runModule({ path: rel, source }, '__main__')
    flush(ctx, interp)
  } catch (e) {
    flush(ctx, interp)
    if (e instanceof PySyntaxError) {
      const line = source.split('\n')[e.line - 1] ?? ''
      print(ctx, `  File "${file}", line ${e.line}`, 'err')
      print(ctx, `    ${line.trim()}`, 'err')
      print(ctx, `    ${' '.repeat(Math.max(0, e.col - 1 - (line.length - line.trimStart().length)))}^`, 'err')
      print(ctx, `SyntaxError: ${e.message}`, 'err')
      ctx.exitCode = 1
    } else if (e instanceof PyRaise) {
      traceback(ctx, root, e.frames, sources, `${e.exc.cls.name}${e.exc.message ? `: ${e.exc.message}` : ''}`)
      ctx.exitCode = 1
    } else if (e instanceof NotSimulated) {
      print(ctx, `⚠ The simulation can't run this part: ${e.message} (${e.file}:${e.line}).`, 'hint')
      ctx.exitCode = 1
    } else throw e
  }
}

function flush(ctx: Ctx, interp: Interpreter) {
  if (!interp.stdout) return
  for (const line of interp.stdout.replace(/\n$/, '').split('\n')) print(ctx, line)
  interp.stdout = ''
}

export function python(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  if (!args.length) {
    throw new Fail(`Python ${PYTHON_VERSION} (main, Jul 23 2024, 07:18:39) [GCC 12.2.0] on linux\nThe interactive interpreter isn't available in this simulation. Run a file instead, e.g. python src/clean.py`, 1)
  }
  const [first, ...rest] = args
  if (first === '--version' || first === '-V') {
    print(ctx, `Python ${PYTHON_VERSION}`)
    return
  }
  if (first === '-m') {
    const [mod, ...modArgs] = rest
    switch (mod) {
      case 'pytest':
        if (!isInstalled(m, 'pytest')) throw new Fail(`${pythonPath(m)}: No module named pytest`, 1)
        return pytest(ctx, modArgs)
      case 'pip':
        return pip(ctx, modArgs)
      case 'ruff':
        if (!isInstalled(m, 'ruff')) throw new Fail(`${pythonPath(m)}: No module named ruff`, 1)
        return ruff(ctx, modArgs)
      case 'venv': {
        const dir = modArgs.find((a) => !a.startsWith('-'))
        if (!dir) throw new Fail('usage: venv [-h] ENV_DIR [ENV_DIR ...]\nvenv: error: the following arguments are required: ENV_DIR', 2)
        createVenv(ctx, dir)
        return
      }
      default:
        throw new Fail(`${pythonPath(m)}: No module named ${mod ?? ''}`, 1)
    }
  }
  if (first === '-c') {
    runPython(ctx, `${m.cwd}/<string>`, rest[0] ?? '')
    return
  }
  const file = abs(m, first)
  if (isDir(m, file)) throw new Fail(`${pythonPath(m)}: can't find '__main__' module in '${first}'`, 1)
  if (!isFile(m, file)) throw new Fail(`${pythonPath(m)}: can't open file '${file}': [Errno 2] No such file or directory`, 2)
  const project = projectCli(file)
  if (project) return runProjectCli(ctx, file, project, rest)
  runPython(ctx, file, m.files[file])
}

const pythonPath = (m: Machine | Draft<Machine>) => {
  if (m.isContainer) return '/usr/local/bin/python'
  const st = m.python
  const env = st?.envs[st.active]
  return env?.kind === 'venv' ? `${env.path}/bin/python` : st && st.active !== 'base' ? `${m.home}/miniconda3/envs/${st.active}/bin/python` : '/usr/bin/python'
}

// ---- the project's own command-line scripts ----

type Cli = 'clean' | 'forecast'

function projectCli(file: string): Cli | null {
  if (/\/src\/clean\.py$/.test(file)) return 'clean'
  if (/\/src\/forecast\.py$/.test(file)) return 'forecast'
  return null
}

function parseFlags(args: string[], allowed: string[]): Map<string, string> | string {
  const out = new Map<string, string>()
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    const eq = a.indexOf('=')
    const name = eq === -1 ? a : a.slice(0, eq)
    if (!allowed.includes(name)) return `unrecognized arguments: ${a}`
    const value = eq === -1 ? args[++i] : a.slice(eq + 1)
    if (value === undefined) return `argument ${name}: expected one argument`
    out.set(name, value)
  }
  return out
}

interface Row {
  [col: string]: string
}

interface CleanRow {
  cells: Row
  temperature: number
  humidity: number
}

function readCsv(text: string): { header: string[]; rows: Row[] } {
  const lines = text.trim().split('\n')
  const header = lines[0].split(',').map((h) => h.trim())
  const rows = lines.slice(1).map((l) => {
    const cells = l.split(',')
    return Object.fromEntries(header.map((h, i) => [h, (cells[i] ?? '').trim()]))
  })
  return { header, rows }
}

/** pandas writes floats with Python's repr. */
const num = (v: number) => (Number.isNaN(v) ? '' : Number.isInteger(v) ? v.toFixed(1) : String(v))

function runProjectCli(ctx: Ctx, file: string, cli: Cli, args: string[]) {
  const m = ctx.machine
  const root = findRepo(m)?.root ?? dirname(dirname(file))
  const rel = relative(root, file)
  const script = basename(file)
  const interp = new Interpreter(projectHost(m, root, [dirname(file)]))
  const sources = (f: string) => m.files[`${root}/${f}`]
  // Import the module the way `python` would (without running main): missing packages fail here, realistically.
  let fns: Map<string, PyValue>
  try {
    fns = interp.runModule({ path: rel, source: m.files[file] }, '__cli__').attrs
    flush(ctx, interp)
  } catch (e) {
    flush(ctx, interp)
    if (e instanceof PyRaise) {
      traceback(ctx, root, e.frames, sources, `${e.exc.cls.name}: ${e.exc.message}`)
      ctx.exitCode = 1
      return
    }
    if (e instanceof PySyntaxError) return runPython(ctx, file, m.files[file])
    if (e instanceof NotSimulated) {
      print(ctx, `⚠ The simulation can't run this part: ${e.message}.`, 'hint')
      ctx.exitCode = 1
      return
    }
    throw e
  }

  /** Calls one of the student's functions; null if it can't be simulated (the caller falls back). */
  const callFn = (name: string, fnArgs: PyValue[]): PyValue | 'notsim' | 'missing' => {
    const fn = fns.get(name)
    if (!(fn instanceof PyFunction)) return 'missing'
    try {
      return interp.call(fn, fnArgs)
    } catch (e) {
      if (e instanceof NotSimulated) return 'notsim'
      throw e
    }
  }

  const usage =
    cli === 'clean'
      ? `usage: ${script} [-h] [--input INPUT] [--output OUTPUT]`
      : `usage: ${script} [-h] [--data DATA] --station STATION`
  if (args.includes('-h') || args.includes('--help')) {
    print(ctx, usage)
    print(ctx, `\n${cli === 'clean' ? 'Clean raw weather readings.' : "Forecast tomorrow's temperature."}\n\noptions:\n  -h, --help         show this help message and exit`)
    print(ctx, cli === 'clean' ? '  --input INPUT\n  --output OUTPUT' : '  --data DATA\n  --station STATION')
    return
  }
  const flags = parseFlags(args, cli === 'clean' ? ['--input', '--output'] : ['--data', '--station'])
  if (typeof flags === 'string') throw new Fail(`${usage}\n${script}: error: ${flags}`, 2)

  try {
    if (cli === 'clean') {
      const input = flags.get('--input') ?? 'data/raw_readings.csv'
      const output = flags.get('--output') ?? 'data/clean_readings.csv'
      const inPath = abs(m, input)
      if (!isFile(m, inPath)) throw pyError(interp, 'FileNotFoundError', `[Errno 2] No such file or directory: '${input}'`)
      const { header, rows } = readCsv(m.files[inPath])
      const missing = ['station_id', 'timestamp', 'temperature', 'unit', 'humidity'].filter((c) => !header.includes(c))
      if (missing.length) throw pyError(interp, 'ValueError', `Missing columns: {${missing.map((c) => `'${c}'`).join(', ')}}`)
      let fallback = false
      const temps = rows.map((r) => {
        const value = r.temperature === '' ? new PyFloat(NaN) : new PyFloat(Number(r.temperature))
        const out = callFn('to_celsius', [value, r.unit])
        if (out === 'notsim' || out === 'missing') {
          fallback = true
          const v = numVal(value)
          return r.unit === 'F' ? ((v - 32) * 5) / 9 : v
        }
        return numVal(out as PyFloat)
      })
      // fill_missing (station mean) and drop_duplicates, as the pandas code does.
      const cleaned: CleanRow[] = rows.map((r, i) => ({ cells: { ...r, unit: 'C' }, temperature: temps[i], humidity: r.humidity === '' ? NaN : Number(r.humidity) }))
      for (const col of ['temperature', 'humidity'] as const) {
        const byStation = new Map<string, number[]>()
        for (const r of cleaned) if (!Number.isNaN(r[col])) byStation.set(r.cells.station_id, [...(byStation.get(r.cells.station_id) ?? []), r[col]])
        for (const r of cleaned) {
          if (Number.isNaN(r[col])) {
            const vals = byStation.get(r.cells.station_id) ?? []
            r[col] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN
          }
        }
      }
      const seen = new Set<string>()
      const unique = cleaned.filter((r) => {
        const key = `${r.cells.station_id}|${r.cells.timestamp}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      const cell = (r: CleanRow, h: string) => (h === 'temperature' || h === 'humidity' ? num(r[h]) : r.cells[h])
      const outText = [header.join(','), ...unique.map((r) => header.map((h) => cell(r, h)).join(','))].join('\n') + '\n'
      const outPath = abs(m, output)
      if (!isDir(m, dirname(outPath))) throw pyError(interp, 'OSError', `Cannot save file into a non-existent directory: '${dirname(output)}'`)
      writeFile(m, outPath, outText)
      emit(ctx, { type: 'file-written', machine: m.id, path: outPath })
      print(ctx, `(simulated run: read ${rows.length} readings, wrote ${unique.length} rows to ${output})`, 'muted')
      if (fallback) print(ctx, '(to_celsius could not be simulated as written; the built-in conversion was used instead)', 'muted')
    } else {
      const station = flags.get('--station')
      if (!station) throw new Fail(`${usage}\n${script}: error: the following arguments are required: --station`, 2)
      const data = flags.get('--data') ?? 'data/clean_readings.csv'
      const path = abs(m, data)
      if (!isFile(m, path)) throw pyError(interp, 'FileNotFoundError', `[Errno 2] No such file or directory: '${data}'`)
      const { rows } = readCsv(m.files[path])
      const temps = rows.filter((r) => r.station_id === station).map((r) => new PyFloat(Number(r.temperature)))
      if (!temps.length) throw pyError(interp, 'ValueError', `No readings for station ${station}`)
      const out = callFn('moving_average', [new PyList(temps), 3])
      const value = out === 'notsim' || out === 'missing' ? Math.round((temps.slice(-3).reduce((a, b) => a + b.v, 0) / Math.min(3, temps.length)) * 10) / 10 : out
      print(ctx, `Tomorrow at ${station}: ${typeof value === 'number' ? value : repr(value as PyValue)} °C`)
    }
  } catch (e) {
    if (!(e instanceof PyRaise)) throw e
    traceback(ctx, root, [{ file: rel, func: '<module>', line: (m.files[file].split('\n').findIndex((l) => /^\s+main\(\)/.test(l)) + 1) || 1 }, ...e.frames], sources, `${e.exc.cls.name}: ${e.exc.message}`)
    ctx.exitCode = 1
  }
}

function pyError(interp: Interpreter, cls: 'FileNotFoundError' | 'ValueError' | 'OSError', message: string): PyRaise {
  return interp.raise(cls, message)
}
