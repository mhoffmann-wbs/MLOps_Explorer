// Building registry state for mission start worlds and tests.
import { produce } from 'immer'
import type { World } from '../types'

/** The cast's Docker Hub passwords (all at least 9 characters, as the sign-up form demands). */
export const HUB_PASSWORDS: Record<string, string> = {
  ada: 'ada-hub-pass-1',
  robin: 'robin-hub-pass-1',
  kai: 'kai-hub-pass-1',
  noor: 'noor-hub-pass-1',
}

/** Gives the given people (default: the whole cast) a Docker Hub account, as if they had signed up. */
export function withHubUsers(world: World, logins: string[] = Object.keys(HUB_PASSWORDS)): World {
  return produce(world, (w) => {
    for (const login of logins) w.registry.users[login] ??= { login, password: HUB_PASSWORDS[login], tokens: [] }
  })
}
