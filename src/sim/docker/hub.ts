// What people do on the registry website (a Docker Hub look-alike): sign up, create access tokens, create repositories.
// Same shape as `applyGithub`: an immer update that either returns the new world or a refusal with the world unchanged.
import { produce } from 'immer'
import type { AccessToken, HubRepo, SimEvent, World } from '../types'
import { hashText } from '../util/hash'
import { CLOCK_STEP } from '../util/time'

export type HubAction =
  | { type: 'hub-signup'; login: string; password: string }
  | { type: 'hub-create-token'; name: string; scope: AccessToken['scope'] }
  | { type: 'hub-revoke-token'; name: string }
  | { type: 'hub-create-repo'; name: string; private?: boolean; description?: string }
  | { type: 'hub-set-visibility'; repo: string; private: boolean }

export interface HubResult {
  world: World
  /** Set when the registry refused (world unchanged). */
  error?: string
  events: SimEvent[]
  /** `hub-create-token`: the new token's value (shown once). `hub-create-repo`: the new repository (`ns/name`). */
  created?: string
}

const SCOPE_LABEL: Record<AccessToken['scope'], string> = { read: 'Read-only', 'read-write': 'Read & Write', 'read-write-delete': 'Read, Write & Delete' }

export function describeHubAction(actor: string, a: HubAction): string {
  switch (a.type) {
    case 'hub-signup':
      return `${a.login} signed up on Docker Hub`
    case 'hub-create-token':
      return `${actor} created access token "${a.name}" (${SCOPE_LABEL[a.scope]})`
    case 'hub-revoke-token':
      return `${actor} revoked access token "${a.name}"`
    case 'hub-create-repo':
      return `${actor} created ${a.private ? 'private ' : ''}repository ${actor}/${a.name}`
    case 'hub-set-visibility':
      return `${actor} made ${a.repo} ${a.private ? 'private' : 'public'}`
  }
}

class Refusal extends Error {}
const refuse = (message: string) => new Refusal(message)

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** `dckr_pat_` followed by 27 characters, derived from the actor, the token name and the clock. */
function tokenValue(actor: string, name: string, clock: number): string {
  const digits = hashText(`token ${actor} ${name} ${clock}`) + hashText(`token2 ${actor} ${name} ${clock}`)
  let body = ''
  for (let i = 0; i < 27; i++) body += ALPHABET[parseInt(digits.slice(i * 2, i * 2 + 2), 16) % ALPHABET.length]
  return `dckr_pat_${body}`
}

export function applyHub(world: World, actor: string, action: HubAction): HubResult {
  const events: SimEvent[] = []
  let created: string | undefined
  try {
    const next = produce(world, (w) => {
      w.clock += CLOCK_STEP
      const users = w.registry.users
      if (action.type === 'hub-signup') {
        if (action.login !== actor) throw refuse('You can only sign up as yourself.')
        if (!/^[a-z0-9]{4,30}$/.test(action.login)) throw refuse('Username must be 4 to 30 characters long and contain only lowercase letters and digits.')
        if (users[action.login]) throw refuse('Username is already taken.')
        if (action.password.length < 9) throw refuse('Password must be at least 9 characters long.')
        users[action.login] = { login: action.login, password: action.password, tokens: [] }
        return
      }
      const user = users[actor]
      if (!user) throw refuse(`Sign up on Docker Hub first: ${actor} has no account.`)
      switch (action.type) {
        case 'hub-create-token': {
          const name = action.name.trim()
          if (!name) throw refuse('An access token needs a description.')
          if (user.tokens.some((t) => t.name === name)) throw refuse(`An access token named "${name}" already exists.`)
          const value = tokenValue(actor, name, w.clock)
          user.tokens.push({ name, value, scope: action.scope, created: w.clock })
          created = value
          break
        }
        case 'hub-revoke-token': {
          const i = user.tokens.findIndex((t) => t.name === action.name)
          if (i < 0) throw refuse(`There is no access token named "${action.name}".`)
          user.tokens.splice(i, 1)
          break
        }
        case 'hub-create-repo': {
          const name = action.name.trim()
          if (name.length < 2 || name.length > 255 || !/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(name)) {
            throw refuse('Repository name must be 2 to 255 characters: lowercase letters, digits, "-", "_" and ".", starting and ending with a letter or digit.')
          }
          const key = `${actor}/${name}`
          if (w.registry.repos[key]) throw refuse(`Repository ${key} already exists.`)
          const repo: HubRepo = { namespace: actor, name, private: !!action.private, description: action.description ?? '', tags: {}, pulls: 0 }
          w.registry.repos[key] = repo
          created = key
          break
        }
        case 'hub-set-visibility': {
          const repo = w.registry.repos[action.repo]
          if (!repo) throw refuse(`Repository ${action.repo} not found.`)
          if (repo.namespace !== actor) throw refuse(`Only ${repo.namespace} can change the visibility of ${action.repo}.`)
          repo.private = action.private
          break
        }
      }
    })
    return { world: next, events, created }
  } catch (e) {
    if (!(e instanceof Refusal)) throw e
    return { world, error: e.message, events: [] }
  }
}
