// Shell built-ins: cd, pwd, ls, cat, mkdir, touch, rm, mv, echo, clear, editors.
import { emit, Fail, print, type Ctx } from '../context'
import type { Machine } from '../types'
import { basename, dirname, isInside, join } from '../util/path'
import { dotGitFiles, findDotGit, listDotGit } from './dotgit'
import { abs, isDir, isFile, listDir, mkdirp, removePath, writeFile } from './fs'
import { ssh, sshKeygen } from '../github/transport'
import { conda, deactivate, isInstalled, pip, source } from '../tools/env'
import { docker, compose, openApp } from '../docker'
import { adduser, useradd } from '../docker/users'
import { precommit } from '../tools/precommit'
import { pytest } from '../tools/pytest'
import { python } from '../tools/python'
import { ruff } from '../tools/ruff'

type Handler = (ctx: Ctx, args: string[]) => void

/** Splits `-la` style flags from operands. */
function flagsAndArgs(args: string[]): { flags: Set<string>; operands: string[] } {
  const flags = new Set<string>()
  const operands: string[] = []
  let done = false
  for (const a of args) {
    if (!done && a === '--') done = true
    else if (!done && a.startsWith('-') && a.length > 1) for (const ch of a.slice(1)) flags.add(ch)
    else operands.push(a)
  }
  return { flags, operands }
}

const dirExists = (m: Machine, path: string) => isDir(m, path) || (findDotGit(m, path) !== null && listDotGit(findDotGit(m, path)!.repo, findDotGit(m, path)!.rel) !== null)

function cd(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  const target = args[0] === '-' ? m.oldCwd : abs(m, args[0] ?? '~')
  if (isFile(m, target)) throw new Fail(`cd: not a directory: ${args[0]}`, 1)
  if (!dirExists(m, target)) throw new Fail(`cd: no such file or directory: ${args[0]}`, 1)
  if (args[0] === '-') print(ctx, target)
  m.oldCwd = m.cwd
  m.cwd = target
}

function ls(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  const { flags, operands } = flagsAndArgs(args)
  const all = flags.has('a') || flags.has('A')
  const long = flags.has('l')
  const targets = operands.length ? operands : ['.']
  targets.forEach((arg, i) => {
    const path = abs(m, arg)
    const virtual = findDotGit(m, path)
    let names: string[] | null
    if (virtual) {
      names = listDotGit(virtual.repo, virtual.rel)
      if (names === null) {
        if (virtual.rel in dotGitFiles(virtual.repo)) names = [basename(path)]
        else throw new Fail(`ls: ${arg}: No such file or directory`, 1)
      }
    } else if (isFile(m, path)) {
      names = [arg]
    } else if (isDir(m, path)) {
      names = listDir(m, path)
      if (m.repos[path]) names = ['.git/', ...names]
      if (!all) names = names.filter((n) => !n.startsWith('.'))
      else if (flags.has('a')) names = ['./', '../', ...names]
    } else {
      throw new Fail(`ls: ${arg}: No such file or directory`, 1)
    }
    if (targets.length > 1) print(ctx, `${i ? '\n' : ''}${arg}:`)
    if (long) {
      for (const n of names) {
        const dir = n.endsWith('/')
        const size = dir ? 64 : (m.files[join(path, n)]?.length ?? 0)
        print(ctx, `${dir ? 'drwxr-xr-x' : '-rw-r--r--'}  ${m.user}  ${String(size).padStart(5)}  ${n}`)
      }
    } else if (names.length) {
      print(ctx, names.join('  '))
    }
  })
}

function cat(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  if (!args.length) throw new Fail('cat: reading from the keyboard is not supported here; give a file name', 1)
  for (const arg of args) {
    const path = abs(m, arg)
    const virtual = findDotGit(m, path)
    if (virtual) {
      const files = dotGitFiles(virtual.repo)
      if (virtual.rel in files) {
        ctx.out.push(...files[virtual.rel].replace(/\n$/, '').split('\n').map((text) => ({ text })))
        continue
      }
      throw new Fail(`cat: ${arg}: ${listDotGit(virtual.repo, virtual.rel) ? 'Is a directory' : 'No such file or directory'}`, 1)
    }
    if (isDir(m, path)) throw new Fail(`cat: ${arg}: Is a directory`, 1)
    if (!isFile(m, path)) throw new Fail(`cat: ${arg}: No such file or directory`, 1)
    const text = m.files[path]
    if (text) ctx.out.push(...text.replace(/\n$/, '').split('\n').map((t) => ({ text: t })))
  }
}

function requireParent(m: Machine, path: string, cmd: string, arg: string) {
  if (!isDir(m, dirname(path))) throw new Fail(`${cmd}: ${arg}: No such file or directory`, 1)
}

function readOnlyGit(m: Machine, path: string, cmd: string) {
  const hit = findDotGit(m, path)
  if (hit && hit.rel) throw new Fail(`${cmd}: ${path}: the .git folder is read-only in this simulation (use git commands instead)`, 1)
}

function mkdir(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  const { flags, operands } = flagsAndArgs(args)
  if (!operands.length) throw new Fail('usage: mkdir [-p] directory ...', 64)
  for (const arg of operands) {
    const path = abs(m, arg)
    readOnlyGit(m, path, 'mkdir')
    if (isDir(m, path) || isFile(m, path)) {
      if (flags.has('p') && isDir(m, path)) continue
      throw new Fail(`mkdir: ${arg}: File exists`, 1)
    }
    if (!flags.has('p')) requireParent(m, path, 'mkdir', arg)
    mkdirp(m, path)
  }
}

function touch(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  if (!args.length) throw new Fail('usage: touch file ...', 1)
  for (const arg of args) {
    const path = abs(m, arg)
    readOnlyGit(m, path, 'touch')
    if (isFile(m, path) || isDir(m, path)) continue
    requireParent(m, path, 'touch', arg)
    writeFile(m, path, '')
    emit(ctx, { type: 'file-written', machine: m.id, path })
  }
}

function rm(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  const { flags, operands } = flagsAndArgs(args)
  const recursive = flags.has('r') || flags.has('R')
  if (!operands.length) throw new Fail('usage: rm [-rf] file ...', 64)
  for (const arg of operands) {
    const path = abs(m, arg)
    const hit = findDotGit(m, path)
    if (hit) {
      if (hit.rel) throw new Fail(`rm: ${arg}: the .git folder is read-only in this simulation`, 1)
      if (!recursive) throw new Fail(`rm: ${arg}: is a directory`, 1)
      delete m.repos[hit.repo.root] // `rm -rf .git` deletes the repository (history and all).
      continue
    }
    if (isFile(m, path)) {
      delete m.files[path]
      emit(ctx, { type: 'file-deleted', machine: m.id, path })
    } else if (isDir(m, path)) {
      if (!recursive) throw new Fail(`rm: ${arg}: is a directory`, 1)
      if (isInside(m.cwd, path)) throw new Fail(`rm: ${arg}: refusing to remove the current directory or one of its parents`, 1)
      removePath(m, path)
      emit(ctx, { type: 'file-deleted', machine: m.id, path })
    } else if (!flags.has('f')) {
      throw new Fail(`rm: ${arg}: No such file or directory`, 1)
    }
  }
}

function mv(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  const { operands } = flagsAndArgs(args)
  if (operands.length !== 2) throw new Fail('usage: mv source target', 64)
  const [srcArg, dstArg] = operands
  const src = abs(m, srcArg)
  let dst = abs(m, dstArg)
  readOnlyGit(m, src, 'mv')
  readOnlyGit(m, dst, 'mv')
  if (!isFile(m, src) && !isDir(m, src)) throw new Fail(`mv: ${srcArg}: No such file or directory`, 1)
  if (isDir(m, dst)) dst = join(dst, basename(src))
  else requireParent(m, dst, 'mv', dstArg)
  if (isFile(m, src)) {
    writeFile(m, dst, m.files[src])
    delete m.files[src]
  } else {
    for (const f of Object.keys(m.files)) if (isInside(f, src)) writeFile(m, dst + f.slice(src.length), m.files[f])
    for (const d of Object.keys(m.dirs)) if (isInside(d, src)) mkdirp(m, dst + d.slice(src.length))
    if (m.repos[src]) m.repos[dst] = { ...m.repos[src], root: dst }
    removePath(m, src)
  }
  emit(ctx, { type: 'file-written', machine: m.id, path: dst })
}

function echo(ctx: Ctx, args: string[]) {
  // `-n` (no trailing newline) is accepted but makes no difference in the simulation.
  print(ctx, (args[0] === '-n' ? args.slice(1) : args).join(' '))
}

function openEditor(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  const target = args.find((a) => !a.startsWith('-'))
  if (!target) return
  const path = abs(m, target)
  if (!isFile(m, path)) {
    if (isDir(m, path)) throw new Fail(`${target} is a directory: open a file instead`, 1)
    requireParent(m, path, 'code', target)
    writeFile(m, path, '')
    emit(ctx, { type: 'file-written', machine: m.id, path })
  }
  emit(ctx, { type: 'open-editor', machine: m.id, path })
  print(ctx, `(opened ${target} in the editor)`, 'muted')
}

const LATER: Record<string, string> = {}

/** Tools that exist only once installed into the active Python environment. */
function installed(pkg: string, handler: Handler): Handler {
  return (ctx, args) => {
    if (!isInstalled(ctx.machine, pkg)) throw new Fail(`command not found: ${pkg}`, 127)
    handler(ctx, args)
  }
}

export const SHELL: Record<string, Handler> = {
  cd,
  pwd: (ctx) => print(ctx, ctx.machine.cwd),
  ls,
  cat,
  mkdir,
  touch,
  rm,
  mv,
  echo,
  clear: (ctx) => emit(ctx, { type: 'clear', machine: ctx.machine.id }),
  // A container running as a numeric uid with no /etc/passwd entry has no user name.
  whoami: (ctx) => {
    if (/^\d+$/.test(ctx.machine.user)) throw new Fail(`whoami: cannot find name for user ID ${ctx.machine.user}`, 1)
    print(ctx, ctx.machine.user)
  },
  useradd,
  adduser,
  code: openEditor,
  nano: openEditor,
  vim: openEditor,
  vi: openEditor,
  // `open -a Docker` starts Docker Desktop; `open file` opens the editor. Wrapped so the Docker modules (which import the
  // world) are only touched when called.
  open: (ctx, args) => (args[0] === '-a' ? openApp(ctx, args.slice(1)) : openEditor(ctx, args)),
  docker: (ctx, args) => docker(ctx, args),
  'docker-compose': (ctx, args) => compose(ctx, args),
  ssh,
  'ssh-keygen': sshKeygen,
  python,
  python3: python,
  pip,
  pip3: pip,
  conda,
  source,
  '.': source,
  deactivate,
  pytest: installed('pytest', pytest),
  ruff: installed('ruff', ruff),
  'pre-commit': installed('pre-commit', precommit),
}

export function notFound(name: string): Fail {
  if (name in LATER) return new Fail(`${name}: not available yet in this simulation (it arrives with ${LATER[name]}).`, 127)
  return new Fail(`command not found: ${name}`, 127)
}
