// Building GitHub state for mission start worlds and tests.
import { produce } from 'immer'
import { findRepo, reachable } from '../git/repo'
import type { BranchProtection, GhRepo, GhUser, World } from '../types'
import { newGhRepo } from './model'

/** The cast. Ada is the student; the others are scripted teammates. */
export const PEOPLE: Record<string, Omit<GhUser, 'sshKeys'>> = {
  ada: { login: 'ada', name: 'Ada Lovelace', email: 'ada@example.com' },
  robin: { login: 'robin', name: 'Robin Okafor', email: 'robin@example.com' },
  kai: { login: 'kai', name: 'Kai Lindqvist', email: 'kai@example.com' },
  noor: { login: 'noor', name: 'Noor Haddad', email: 'noor@example.com' },
}

export function withUsers(world: World, logins: string[] = Object.keys(PEOPLE)): World {
  return produce(world, (w) => {
    for (const login of logins) w.github.users[login] ??= { ...PEOPLE[login], sshKeys: [] }
  })
}

/** Registers the machine's public key(s) on a user's account, as if added in the GitHub settings. */
export function trustMachine(world: World, machineId: string, login: string): World {
  return produce(world, (w) => {
    const m = w.machines[machineId]
    for (const [path, key] of Object.entries(m.files)) {
      if (path.startsWith(`${m.home}/.ssh/`) && path.endsWith('.pub')) w.github.users[login].sshKeys.push({ title: m.label, key: key.trim(), added: w.clock })
    }
    // Pretend the host has been trusted before, so setup output stays quiet.
    m.files[`${m.home}/.ssh/known_hosts`] = 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n'
  })
}

/** Publishes a local repository's branches to GitHub (no authentication; for building start states). */
export function publish(
  world: World,
  machineId: string,
  root: string,
  full: string,
  opts: Partial<Pick<GhRepo, 'description' | 'private' | 'collaborators' | 'forkOf'>> & { protection?: Record<string, BranchProtection> } = {},
): World {
  return produce(world, (w) => {
    const local = findRepo(w.machines[machineId], root)
    if (!local) throw new Error(`no repository at ${root}`)
    const [owner, name] = full.split('/')
    const gh = (w.github.repos[full] ??= newGhRepo(owner, name))
    Object.assign(gh, { ...opts, protection: opts.protection ?? gh.protection })
    for (const h of reachable(local, Object.values(local.branches))) gh.commits[h] = local.commits[h]
    Object.assign(gh.branches, local.branches)
  })
}
