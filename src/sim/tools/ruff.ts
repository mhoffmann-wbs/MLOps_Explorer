// The `ruff` command: `ruff check [--fix] [--select …]`, `ruff format [--check|--diff]`, `ruff rule`.
import type { Draft } from 'immer'
import { Fail, print, printLines, type Ctx } from '../context'
import { unifiedDiff } from '../diff/lines'
import { findRepo } from '../git/repo'
import { PySyntaxError } from '../python/tokenize'
import { abs, isDir, isFile, listDir } from '../shell/fs'
import type { Machine } from '../types'
import { dirname, relative } from '../util/path'
import { INDEX } from './env'
import { format, type FormatConfig } from './format'
import { applyFixes, DEFAULT_SELECT, lint, type LintConfig } from './lint'
import { parseToml, TomlError } from './pyproject'

const SKIP_DIRS = new Set(['.git', '.venv', 'venv', 'env', '__pycache__', '.pytest_cache', '.ruff_cache', 'build', 'dist', 'node_modules', '.mypy_cache'])

/** All .py files under the given paths (files or folders), sorted. */
export function pythonFiles(m: Machine | Draft<Machine>, paths: string[]): string[] {
  const out = new Set<string>()
  const walk = (dir: string) => {
    for (const name of listDir(m, dir)) {
      const full = `${dir === '/' ? '' : dir}/${name.replace(/\/$/, '')}`
      if (name.endsWith('/')) {
        if (!SKIP_DIRS.has(name.slice(0, -1)) && !name.startsWith('.')) walk(full)
      } else if (name.endsWith('.py')) out.add(full)
    }
  }
  for (const p of paths) {
    const a = abs(m, p)
    if (isFile(m, a)) out.add(a)
    else if (isDir(m, a)) walk(a)
    else throw new Fail(`error: Failed to read ${p}: No such file or directory (os error 2)`, 2)
  }
  return [...out].sort()
}

export interface RuffSettings {
  lint: LintConfig
  format: FormatConfig
  /** The pyproject.toml used, if any. */
  configFile?: string
}

/** Settings from the closest pyproject.toml at or above the current directory (inside the project). */
export function ruffSettings(m: Machine | Draft<Machine>): RuffSettings {
  const root = findRepo(m)?.root ?? m.cwd
  let dir = m.cwd
  let file: string | undefined
  for (;;) {
    if (isFile(m, `${dir}/pyproject.toml`)) {
      file = `${dir}/pyproject.toml`
      break
    }
    if (dir === root || dir === '/' || dir === m.home) break
    dir = dirname(dir)
  }
  const settings: RuffSettings = {
    lint: { select: [...DEFAULT_SELECT], ignore: [], lineLength: 88, firstParty: firstPartyModules(m, file ? dirname(file) : root) },
    format: { lineLength: 88, quoteStyle: 'double' },
    configFile: file,
  }
  if (!file) return settings
  let toml
  try {
    toml = parseToml(m.files[file])
  } catch (e) {
    if (e instanceof TomlError) throw new Fail(`ruff failed\n  Cause: Failed to parse ${relative(m.cwd, file)}\n  Cause: TOML parse error at ${e.message}`, 2)
    throw e
  }
  const top = toml['tool.ruff'] ?? {}
  const lintSec = { ...top, ...(toml['tool.ruff.lint'] ?? {}) }
  const fmt = toml['tool.ruff.format'] ?? {}
  if (typeof top['line-length'] === 'number') {
    settings.lint.lineLength = top['line-length']
    settings.format.lineLength = top['line-length']
  }
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined)
  settings.lint.select = list(lintSec.select) ?? settings.lint.select
  settings.lint.select.push(...(list(lintSec['extend-select']) ?? []))
  settings.lint.ignore = list(lintSec.ignore) ?? []
  if (fmt['quote-style'] === 'single' || fmt['quote-style'] === 'preserve') settings.format.quoteStyle = fmt['quote-style']
  return settings
}

/** Top-level folders and modules of the project count as first-party for import sorting. */
function firstPartyModules(m: Machine | Draft<Machine>, root: string): Set<string> {
  const out = new Set<string>()
  if (!isDir(m, root)) return out
  for (const name of listDir(m, root)) {
    if (name.endsWith('.py')) out.add(name.slice(0, -3))
    else if (name.endsWith('/') && !name.startsWith('.') && !SKIP_DIRS.has(name.slice(0, -1))) out.add(name.slice(0, -1))
  }
  return out
}

// ---- rule documentation ----

export const RULES: Record<string, { name: string; linter: string; fix: 'always' | 'sometimes' | 'never'; what: string; why: string; example?: string; use?: string }> = {
  F401: {
    name: 'unused-import',
    linter: 'Pyflakes',
    fix: 'sometimes',
    what: 'Checks for unused imports.',
    why: 'Unused imports add a performance overhead at runtime, and risk creating import cycles. They also increase the cognitive load of reading the code.',
    example: 'import numpy as np  # unused import\n\n\ndef area(radius):\n    return 3.14 * radius**2',
    use: 'def area(radius):\n    return 3.14 * radius**2',
  },
  F541: {
    name: 'f-string-missing-placeholders',
    linter: 'Pyflakes',
    fix: 'always',
    what: 'Checks for f-strings that do not contain any placeholder expressions.',
    why: 'f-strings are a convenient way to format strings, but they are not necessary if there are no placeholder expressions to format. In this case, a regular string should be used instead.',
    example: 'f"Hello, world!"',
    use: '"Hello, world!"',
  },
  F821: {
    name: 'undefined-name',
    linter: 'Pyflakes',
    fix: 'never',
    what: 'Checks for uses of undefined names.',
    why: 'An undefined name is likely to raise NameError at runtime.',
    example: 'def double():\n    return n * 2  # raises `NameError` if `n` is undefined when `double` is called',
    use: 'def double(n):\n    return n * 2',
  },
  F841: {
    name: 'unused-variable',
    linter: 'Pyflakes',
    fix: 'sometimes',
    what: 'Checks for the presence of unused variables in function scopes.',
    why: 'A variable that is defined but not used is likely a mistake, and should be removed to avoid confusion.',
    example: 'def foo():\n    x = 1\n    y = 2\n    return x',
    use: 'def foo():\n    x = 1\n    return x',
  },
  E401: {
    name: 'multiple-imports-on-one-line',
    linter: 'pycodestyle',
    fix: 'sometimes',
    what: 'Check for multiple imports on one line.',
    why: 'According to PEP 8, "imports should usually be on separate lines."',
    example: 'import sys, os',
    use: 'import os\nimport sys',
  },
  E501: {
    name: 'line-too-long',
    linter: 'pycodestyle',
    fix: 'never',
    what: 'Checks for lines that exceed the specified maximum character length (line-length, 88 by default).',
    why: 'Overlong lines can hurt readability. PEP 8, for example, recommends limiting lines to 79 characters. ruff format splits most long lines for you.',
  },
  E711: {
    name: 'none-comparison',
    linter: 'pycodestyle',
    fix: 'always',
    what: 'Checks for comparisons to `None` which are not using the `is` operator.',
    why: 'According to PEP 8, "Comparisons to singletons like None should always be done with is or is not, never the equality operators."',
    example: 'if arg != None:\n    pass',
    use: 'if arg is not None:\n    pass',
  },
  E712: {
    name: 'true-false-comparison',
    linter: 'pycodestyle',
    fix: 'always',
    what: 'Checks for equality comparisons to boolean literals.',
    why: 'PEP 8 recommends against using the equality operators == and != to compare values to True or False. Use `if cond:` or `if not cond:` instead.',
    example: 'if foo == True:\n    ...',
    use: 'if foo:\n    ...',
  },
  E722: {
    name: 'bare-except',
    linter: 'pycodestyle',
    fix: 'never',
    what: 'Checks for bare `except` catches in try-except statements.',
    why: 'A bare except catches BaseException which includes KeyboardInterrupt, SystemExit, Exception, and others. Catching BaseException can make it hard to interrupt the program and can disguise other problems.',
    example: 'try:\n    raise KeyboardInterrupt("You probably don\'t mean to break CTRL-C.")\nexcept:\n    print("But a bare `except` will ignore keyboard interrupts.")',
    use: 'try:\n    do_something_that_might_break()\nexcept MoreSpecificException as e:\n    handle_error(e)',
  },
  E741: {
    name: 'ambiguous-variable-name',
    linter: 'pycodestyle',
    fix: 'never',
    what: "Checks for the use of the characters 'l', 'O', or 'I' as variable names.",
    why: "In some fonts, these characters are indistinguishable from the numerals one and zero.",
  },
  I001: {
    name: 'unsorted-imports',
    linter: 'isort',
    fix: 'sometimes',
    what: 'De-duplicates, groups, and sorts imports based on the provided isort settings.',
    why: 'Consistency is good. Use a common convention for imports to make your code more readable and idiomatic: standard library, then third-party, then your own modules, each group sorted.',
    example: 'import pandas\nimport numpy as np',
    use: 'import numpy as np\nimport pandas',
  },
  T201: {
    name: 'print',
    linter: 'flake8-print',
    fix: 'sometimes',
    what: 'Checks for print statements.',
    why: 'print statements are useful in some situations (e.g., debugging), but should typically be omitted from production code. print statements can lead to the accidental inclusion of sensitive information in logs, and are not configurable by clients, unlike logging statements.',
    example: 'def sum_less_than_four(a, b):\n    print(f"Calling sum_less_than_four")\n    return a + b < 4',
    use: 'import logging\n\nlogging.basicConfig(level=logging.INFO)\n\n\ndef sum_less_than_four(a, b):\n    logging.debug("Calling sum_less_than_four")\n    return a + b < 4',
  },
}

function ruleDoc(ctx: Ctx, code: string) {
  const r = RULES[code]
  if (!r) throw new Fail(`error: invalid value '${code}' for '<RULE>'\n(this simulation knows: ${Object.keys(RULES).join(', ')})`, 2)
  const fix = r.fix === 'always' ? 'Fix is always available.' : r.fix === 'sometimes' ? 'Fix is sometimes available.' : 'Fix is not available.'
  const lines = [`# ${r.name} (${code})`, '', `Derived from the **${r.linter}** linter.`, '', fix, '', '## What it does', r.what, '', '## Why is this bad?', r.why]
  if (r.example) lines.push('', '## Example', '```python', r.example, '```')
  if (r.use) lines.push('', 'Use instead:', '```python', r.use, '```')
  print(ctx, lines.join('\n'))
}

// ---- the command ----

export function ruff(ctx: Ctx, args: string[]) {
  const [sub, ...rest] = args
  if (sub === '--version' || sub === 'version') {
    print(ctx, `ruff ${INDEX.ruff.version}`)
    return
  }
  if (sub === 'rule') {
    if (rest[0] === '--all') {
      for (const [code, r] of Object.entries(RULES)) print(ctx, `${code.padEnd(6)} ${r.name.padEnd(32)} (${r.linter})`)
      print(ctx, '(The real ruff has over 800 rules. This simulation implements the ones above.)', 'muted')
      return
    }
    ruleDoc(ctx, (rest[0] ?? '').toUpperCase())
    return
  }
  if (sub === 'check') return check(ctx, rest)
  if (sub === 'format') return formatCmd(ctx, rest)
  if (!sub || sub === '--help' || sub === 'help') {
    print(ctx, 'Ruff: An extremely fast Python linter and code formatter.\n\nUsage: ruff [OPTIONS] <COMMAND>\n\nCommands:\n  check   Run Ruff on the given files or directories\n  rule    Explain a rule (or all rules)\n  format  Run the Ruff formatter on the given files or directories\n  version Display Ruff\'s version')
    return
  }
  throw new Fail(`error: unrecognized subcommand '${sub}'\n\nUsage: ruff [OPTIONS] <COMMAND>\n\nFor more information, try '--help'.`, 2)
}

function check(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  const settings = ruffSettings(m)
  const paths: string[] = []
  let fix = false
  let unsafe = false
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    const value = () => (a.includes('=') ? a.slice(a.indexOf('=') + 1) : args[++i] ?? '')
    if (a === '--fix') fix = true
    else if (a === '--unsafe-fixes') unsafe = true
    else if (a === '--no-fix') fix = false
    else if (a.startsWith('--select')) settings.lint.select = value().split(',')
    else if (a.startsWith('--extend-select')) settings.lint.select.push(...value().split(','))
    else if (a.startsWith('--ignore')) settings.lint.ignore = value().split(',')
    else if (a.startsWith('--line-length')) settings.lint.lineLength = Number(value())
    else if (a.startsWith('-')) throw new Fail(`error: unexpected argument '${a}' found`, 2)
    else paths.push(a)
  }
  const files = pythonFiles(m, paths.length ? paths : ['.'])
  let found = 0
  let fixed = 0
  let fixableSafe = 0
  let hidden = 0
  const shown: string[] = []
  for (const path of files) {
    let source = m.files[path]
    const rel = relative(m.cwd, path)
    let result = lint(source, settings.lint)
    if (result.syntaxError) {
      const e = result.syntaxError
      shown.push(`${rel}:${e.line}:${e.col}: SyntaxError: ${e.message[0].toUpperCase()}${e.message.slice(1)}`)
      found++
      continue
    }
    if (fix) {
      // ruff applies fixes repeatedly until nothing more can be fixed.
      const before = result.diagnostics.length
      for (let round = 0; round < 5; round++) {
        const r = applyFixes(source, result.diagnostics, unsafe)
        if (!r.fixed || r.source === source) break
        source = r.source
        result = lint(source, settings.lint)
        if (result.syntaxError) break
      }
      if (source !== m.files[path]) {
        m.files[path] = source
        ctx.events.push({ type: 'file-written', machine: m.id, path })
      }
      const after = result.diagnostics.length
      fixed += Math.max(0, before - after)
      found += before
    } else found += result.diagnostics.length
    for (const d of result.diagnostics) {
      const marker = d.fix && (d.fix.safe || unsafe) ? '[*] ' : ''
      if (d.fix && d.fix.safe) fixableSafe++
      else if (d.fix && !unsafe) hidden++
      else if (d.fix && unsafe) fixableSafe++
      shown.push(`${rel}:${d.line}:${d.col}: ${d.code} ${marker}${d.message}`)
    }
  }
  for (const s of shown) print(ctx, s, 'err')
  const remaining = shown.length
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
  if (fix) {
    if (!found) print(ctx, 'All checks passed!', 'ok')
    else print(ctx, `Found ${plural(found, 'error')} (${fixed} fixed, ${remaining} remaining).`, remaining ? 'err' : 'ok')
  } else if (!found) print(ctx, 'All checks passed!', 'ok')
  else print(ctx, `Found ${plural(found, 'error')}.`, 'err')
  if (remaining && !fix) {
    const hiddenText = hidden ? ` (${hidden} hidden fix${hidden === 1 ? '' : 'es'} can be enabled with the \`--unsafe-fixes\` option)` : ''
    if (fixableSafe) print(ctx, `[*] ${fixableSafe} fixable with the \`--fix\` option${hiddenText}.`)
    else if (hidden) print(ctx, `No fixes available${hiddenText}.`)
  } else if (remaining && fix && hidden) {
    print(ctx, `No fixes available (${hidden} hidden fix${hidden === 1 ? '' : 'es'} can be enabled with the \`--unsafe-fixes\` option).`)
  }
  if (remaining) ctx.exitCode = 1
}

function formatCmd(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  const settings = ruffSettings(m)
  const check = args.includes('--check')
  const diff = args.includes('--diff')
  const unknown = args.find((a) => a.startsWith('-') && a !== '--check' && a !== '--diff')
  if (unknown) throw new Fail(`error: unexpected argument '${unknown}' found`, 2)
  const files = pythonFiles(m, args.filter((a) => !a.startsWith('-')).length ? args.filter((a) => !a.startsWith('-')) : ['.'])
  let changed = 0
  let errors = 0
  for (const path of files) {
    const rel = relative(m.cwd, path)
    let out: string
    try {
      out = format(m.files[path], settings.format)
    } catch (e) {
      if (!(e instanceof PySyntaxError)) throw e
      print(ctx, `error: Failed to parse ${rel}:${e.line}:${e.col}: ${e.message}`, 'err')
      errors++
      continue
    }
    if (out === m.files[path]) continue
    changed++
    if (diff) {
      const lines = unifiedDiff(rel, m.files[path], out).filter((l) => !l.text.startsWith('diff --git') && !l.text.startsWith('index '))
      printLines(
        ctx,
        lines.map((l) => (l.text.startsWith('--- a/') ? { ...l, text: `--- ${rel}` } : l.text.startsWith('+++ b/') ? { ...l, text: `+++ ${rel}` } : l)),
      )
      print(ctx)
    } else if (check) print(ctx, `Would reformat: ${rel}`)
    else {
      m.files[path] = out
      ctx.events.push({ type: 'file-written', machine: m.id, path })
    }
  }
  const unchanged = files.length - changed - errors
  const plural = (n: number) => `${n} file${n === 1 ? '' : 's'}`
  if (check || diff) {
    const parts = []
    if (changed) parts.push(`${plural(changed)} would be reformatted`)
    if (unchanged) parts.push(`${plural(unchanged)} already formatted`)
    print(ctx, parts.join(', ') || 'No Python files found', changed ? 'err' : 'ok')
    if (changed || errors) ctx.exitCode = 1
  } else {
    const parts = []
    if (changed) parts.push(`${plural(changed)} reformatted`)
    if (unchanged) parts.push(`${plural(unchanged)} left unchanged`)
    print(ctx, parts.join(', ') || 'No Python files found')
    if (errors) ctx.exitCode = 2
  }
}
