// User accounts inside images and containers: /etc/passwd is a real file of the image, read by USER, `docker run -u`
// and `whoami`, and appended to by `useradd` (Debian/Ubuntu) and busybox `adduser -D` (Alpine). File permissions are
// not modelled: a non-root user may write anywhere.
import { Fail, type Ctx } from '../context'
import { mkdirp, writeFile } from '../shell/fs'
import type { Machine } from '../types'

export const PASSWD_PATH = '/etc/passwd'

const DEBIAN_PASSWD = `root:x:0:0:root:/root:/bin/bash
daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin
bin:x:2:2:bin:/bin:/usr/sbin/nologin
sys:x:3:3:sys:/dev:/usr/sbin/nologin
www-data:x:33:33:www-data:/var/www:/usr/sbin/nologin
nobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin
`

const ALPINE_PASSWD = `root:x:0:0:root:/root:/bin/sh
bin:x:1:1:bin:/bin:/sbin/nologin
daemon:x:2:2:daemon:/sbin:/sbin/nologin
nobody:x:65534:65534:nobody:/:/sbin/nologin
`

/** The /etc/passwd a base image ships with. */
export const basePasswd = (os: 'debian' | 'ubuntu' | 'alpine') => (os === 'alpine' ? ALPINE_PASSWD : DEBIAN_PASSWD)

interface Account {
  name: string
  uid: number
  home: string
}

function accounts(files: Record<string, string>): Account[] {
  return (files[PASSWD_PATH] ?? '')
    .split('\n')
    .map((line) => line.split(':'))
    .filter((f) => f.length >= 7)
    .map((f) => ({ name: f[0], uid: Number(f[2]), home: f[5] }))
}

/**
 * Resolves `USER` / `-u` (`name`, `uid`, `name:group`) against the image's /etc/passwd. A numeric uid without an entry
 * is allowed (as in Docker) and has no name; an unknown name is `null`.
 */
export function resolveUser(spec: string | undefined, files: Record<string, string>): { name: string; home: string } | null {
  const user = (spec ?? 'root').split(':')[0]
  const all = accounts(files)
  const found = /^\d+$/.test(user) ? all.find((a) => a.uid === Number(user)) : all.find((a) => a.name === user)
  if (found) return { name: found.name, home: found.home }
  if (user === 'root') return { name: 'root', home: '/root' } // images without /etc/passwd (scratch) still run as root
  return /^\d+$/.test(user) ? { name: user, home: '/' } : null
}

export const unknownUser = (spec: string) => `unable to find user ${spec.split(':')[0]}: no matching entries in passwd file`

const isAlpine = (m: Machine) => /^ID=alpine$/m.test(m.files['/etc/os-release'] ?? '')

/** Adds an account: the next free uid from 1000 (system accounts count down from 999), home under /home. */
function addAccount(ctx: Ctx, cmd: string, name: string, opts: { system: boolean; createHome: boolean; shell: string; uid?: number }) {
  const m = ctx.machine
  if (m.user !== 'root') throw new Fail(`${cmd}: Permission denied.\n${cmd}: cannot lock /etc/passwd; try again later.`, 1)
  if (!/^[a-z_][a-z0-9_-]*\$?$/.test(name)) throw new Fail(`${cmd}: invalid user name '${name}'`, 3)
  const all = accounts(m.files)
  if (all.some((a) => a.name === name)) throw new Fail(`${cmd}: user '${name}' already exists`, 9)
  const used = new Set(all.map((a) => a.uid))
  if (opts.uid !== undefined && used.has(opts.uid)) throw new Fail(`${cmd}: UID ${opts.uid} is not unique`, 4)
  let uid = opts.uid ?? (opts.system ? 999 : 1000)
  while (used.has(uid)) uid += opts.system ? -1 : 1
  const home = `/home/${name}`
  writeFile(m, PASSWD_PATH, (m.files[PASSWD_PATH] ?? '') + `${name}:x:${uid}:${uid}::${home}:${opts.shell}\n`)
  if (opts.createHome) mkdirp(m, home)
}

/** `useradd [-m] [-r] [-u UID] [-s SHELL] NAME` (Debian/Ubuntu; not on Alpine, not on the laptop). */
export function useradd(ctx: Ctx, args: string[]) {
  if (!ctx.machine.isContainer) throw new Fail('command not found: useradd', 127)
  if (isAlpine(ctx.machine)) throw new Fail('sh: useradd: not found (Alpine has busybox: adduser -D <name>)', 127)
  let createHome = false
  let system = false
  let shell = '/bin/sh'
  let uid: number | undefined
  const names: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '-m' || a === '--create-home') createHome = true
    else if (a === '-r' || a === '--system') system = true
    else if (a === '-s' || a === '--shell') shell = args[++i] ?? shell
    else if (a === '-u' || a === '--uid') uid = Number(args[++i])
    else if (a.startsWith('-')) throw new Fail(`useradd: option ${a} is not supported in this simulation`, 2)
    else names.push(a)
  }
  if (names.length !== 1) throw new Fail('Usage: useradd [options] LOGIN', 2)
  addAccount(ctx, 'useradd', names[0], { system, createHome, shell, uid })
}

/** busybox `adduser -D [-s SHELL] [-u UID] NAME` on Alpine. Debian's interactive adduser is not simulated. */
export function adduser(ctx: Ctx, args: string[]) {
  if (!ctx.machine.isContainer) throw new Fail('command not found: adduser', 127)
  if (!isAlpine(ctx.machine)) throw new Fail("adduser: Debian's interactive adduser is not supported in this simulation; use useradd -m <name>", 1)
  let noPassword = false
  let shell = '/bin/sh'
  let uid: number | undefined
  const names: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '-D') noPassword = true
    else if (a === '-s') shell = args[++i] ?? shell
    else if (a === '-u') uid = Number(args[++i])
    else if (a.startsWith('-')) throw new Fail(`adduser: option ${a} is not supported in this simulation`, 1)
    else names.push(a)
  }
  if (names.length !== 1) throw new Fail('BusyBox v1.36.1 multi-call binary.\n\nUsage: adduser [OPTIONS] USER [GROUP]', 1)
  if (!noPassword) throw new Fail('adduser: setting a password needs a terminal; use adduser -D <name> (no password)', 1)
  addAccount(ctx, 'adduser', names[0], { system: false, createHome: true, shell, uid })
}
