// pre-commit: `pre-commit install` adds a git hook; `git commit` then runs ruff on the staged Python files.
import type { Draft } from 'immer'
import { Fail, print, type Ctx } from '../context'
import { requireRepo } from '../git/repo'
import { PySyntaxError } from '../python/tokenize'
import type { Repo } from '../types'
import { isInstalled } from './env'
import { format } from './format'
import { lint } from './lint'
import { ruffSettings } from './ruff'

const CONFIG = '.pre-commit-config.yaml'

/** Hook ids configured in .pre-commit-config.yaml (ruff, ruff-format). */
function hookIds(text: string): string[] {
  return [...text.matchAll(/-\s*id:\s*([\w-]+)/g)].map((m) => m[1])
}

export function precommit(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  const repo = requireRepo(ctx)
  const config = m.files[`${repo.root}/${CONFIG}`]
  const [sub, ...rest] = args
  if (sub === 'install') {
    if (!config) throw new Fail(`An error has occurred: InvalidConfigError: \n=====> ${CONFIG} is not a file\nCheck the log at ~/.cache/pre-commit/pre-commit.log`, 1)
    repo.config['hooks.pre-commit'] = 'installed'
    print(ctx, `pre-commit installed at .git/hooks/pre-commit`)
    return
  }
  if (sub === 'uninstall') {
    delete repo.config['hooks.pre-commit']
    print(ctx, '.git/hooks/pre-commit uninstalled')
    return
  }
  if (sub === 'run') {
    if (!config) throw new Fail(`An error has occurred: InvalidConfigError: \n=====> ${CONFIG} is not a file`, 1)
    const all = rest.includes('--all-files') || rest.includes('-a')
    const paths = all ? Object.keys(repo.index).filter((p) => p.endsWith('.py')) : stagedPython(repo)
    if (!runHooks(ctx, repo, config, paths, all ? 'worktree' : 'index')) ctx.exitCode = 1
    return
  }
  if (sub === '--version') {
    print(ctx, 'pre-commit 4.0.1')
    return
  }
  throw new Fail(`usage: pre-commit [-h] [-V] {install,uninstall,run} ...\npre-commit: error: argument command: invalid choice: '${sub ?? ''}'`, 2)
}

function stagedPython(repo: Draft<Repo>): string[] {
  return Object.keys(repo.index).filter((p) => p.endsWith('.py'))
}

const dots = (name: string, result: string) => `${name}${'.'.repeat(Math.max(3, 79 - name.length - result.length))}${result}`

/** Runs the configured ruff hooks; returns false if any failed (the commit is then aborted). */
export function runHooks(ctx: Ctx, repo: Draft<Repo>, config: string, paths: string[], source: 'index' | 'worktree'): boolean {
  const m = ctx.machine
  const settings = ruffSettings(m)
  let ok = true
  for (const id of hookIds(config)) {
    if (id !== 'ruff' && id !== 'ruff-check' && id !== 'ruff-format') {
      print(ctx, dots(id, '(not simulated)Skipped'), 'muted')
      continue
    }
    if (!paths.length) {
      print(ctx, dots(id, '(no files to check)Skipped'), 'muted')
      continue
    }
    const text = (p: string) => (source === 'index' ? repo.index[p] : m.files[`${repo.root}/${p}`]) ?? ''
    if (id === 'ruff-format') {
      const changed = paths.filter((p) => {
        try {
          return format(text(p), settings.format) !== text(p)
        } catch (e) {
          if (e instanceof PySyntaxError) return false
          throw e
        }
      })
      if (!changed.length) {
        print(ctx, dots('ruff-format', 'Passed'), 'ok')
        continue
      }
      ok = false
      for (const p of changed) m.files[`${repo.root}/${p}`] = format(text(p), settings.format)
      print(ctx, dots('ruff-format', 'Failed'), 'err')
      print(ctx, '- hook id: ruff-format\n- files were modified by this hook\n')
      print(ctx, `${changed.length} file${changed.length > 1 ? 's' : ''} reformatted\n`)
      continue
    }
    const problems: string[] = []
    for (const p of paths) {
      const r = lint(text(p), settings.lint)
      if (r.syntaxError) problems.push(`${p}:${r.syntaxError.line}:${r.syntaxError.col}: SyntaxError: ${r.syntaxError.message}`)
      for (const d of r.diagnostics) problems.push(`${p}:${d.line}:${d.col}: ${d.code} ${d.fix?.safe ? '[*] ' : ''}${d.message}`)
    }
    if (!problems.length) {
      print(ctx, dots('ruff', 'Passed'), 'ok')
      continue
    }
    ok = false
    print(ctx, dots('ruff', 'Failed'), 'err')
    print(ctx, '- hook id: ruff\n- exit code: 1\n')
    for (const p of problems) print(ctx, p, 'err')
    print(ctx, `Found ${problems.length} error${problems.length > 1 ? 's' : ''}.\n`)
  }
  return ok
}

/** Called by `git commit`: runs the hooks if installed. */
export function preCommitGate(ctx: Ctx, repo: Draft<Repo>): boolean {
  if (repo.config['hooks.pre-commit'] !== 'installed') return true
  const config = ctx.machine.files[`${repo.root}/${CONFIG}`]
  if (!config) return true
  if (!isInstalled(ctx.machine, 'pre-commit')) {
    print(ctx, '`pre-commit` not found.  Did you forget to activate your virtualenv?', 'err')
    return false
  }
  return runHooks(ctx, repo, config, stagedPython(repo).filter((p) => !(p in headOf(repo)) || headOf(repo)[p] !== repo.index[p]), 'index')
}

function headOf(repo: Draft<Repo>): Record<string, string> {
  const h = repo.head.type === 'branch' ? repo.branches[repo.head.name] : repo.head.hash
  return h ? repo.commits[h].tree : {}
}
