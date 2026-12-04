import { describe, expect, it } from 'vitest'
import { createWorld } from '../world'
import { applyHub, describeHubAction, type HubAction } from './hub'
import { HUB_PASSWORDS, withHubUsers } from './setup'

const fresh = () => createWorld([])
const hub = (world: ReturnType<typeof fresh>, actor: string, action: HubAction) => applyHub(world, actor, action)

describe('registry website', () => {
  it('signs up with valid credentials', () => {
    const ok = hub(fresh(), 'ada1', { type: 'hub-signup', login: 'ada1', password: 'long-enough-pw' })
    expect(ok.world.registry.users.ada1).toMatchObject({ login: 'ada1', tokens: [] })
  })

  it('refuses bad logins, short passwords and taken names; the world stays unchanged', () => {
    const w = withHubUsers(fresh())
    for (const [login, password, message] of [
      ['Ada', 'long-enough-pw', /lowercase letters and digits/],
      ['abc', 'long-enough-pw', /4 to 30/],
      ['ada-x', 'long-enough-pw', /lowercase letters and digits/],
      ['robin', 'long-enough-pw', /already taken/],
      ['newbie', 'short', /at least 9/],
    ] as const) {
      const r = hub(w, login, { type: 'hub-signup', login, password })
      expect(r.error).toMatch(message)
      expect(r.world).toBe(w)
    }
    expect(hub(w, 'ada', { type: 'hub-signup', login: 'someone', password: 'long-enough-pw' }).error).toMatch(/yourself/)
  })

  it('creates a deterministic token shown once, refuses duplicates and empty names', () => {
    const w = withHubUsers(fresh())
    const a = hub(w, 'ada', { type: 'hub-create-token', name: 'github-actions-token', scope: 'read-write' })
    const b = hub(w, 'ada', { type: 'hub-create-token', name: 'github-actions-token', scope: 'read-write' })
    expect(a.created).toMatch(/^dckr_pat_[A-Za-z0-9_-]{27}$/)
    expect(a.created).toBe(b.created)
    expect(a.world.registry.users.ada.tokens).toEqual([{ name: 'github-actions-token', value: a.created, scope: 'read-write', created: a.world.clock }])
    expect(hub(a.world, 'ada', { type: 'hub-create-token', name: 'github-actions-token', scope: 'read' }).error).toMatch(/already exists/)
    expect(hub(w, 'ada', { type: 'hub-create-token', name: '  ', scope: 'read' }).error).toMatch(/description/)
    expect(hub(w, 'nobody', { type: 'hub-create-token', name: 'x', scope: 'read' }).error).toMatch(/Sign up/)
  })

  it('revokes a token, and refuses an unknown one', () => {
    const w = withHubUsers(fresh())
    const a = hub(w, 'ada', { type: 'hub-create-token', name: 't', scope: 'read' })
    const r = hub(a.world, 'ada', { type: 'hub-revoke-token', name: 't' })
    expect(r.world.registry.users.ada.tokens).toEqual([])
    expect(hub(r.world, 'ada', { type: 'hub-revoke-token', name: 't' }).error).toMatch(/no access token/)
    // a name can be reused once the old token is gone
    expect(hub(r.world, 'ada', { type: 'hub-create-token', name: 't', scope: 'read' }).error).toBeUndefined()
  })

  it('creates repositories under the actor, with name rules', () => {
    const w = withHubUsers(fresh())
    const r = hub(w, 'ada', { type: 'hub-create-repo', name: 'weather-cleaner', private: true, description: 'Cleans' })
    expect(r.created).toBe('ada/weather-cleaner')
    expect(r.world.registry.repos['ada/weather-cleaner']).toMatchObject({ namespace: 'ada', name: 'weather-cleaner', private: true, description: 'Cleans', tags: {} })
    expect(hub(r.world, 'ada', { type: 'hub-create-repo', name: 'weather-cleaner' }).error).toMatch(/already exists/)
    for (const name of ['A', 'x', 'Weather', '-bad', 'bad-', 'sp ace']) expect(hub(w, 'ada', { type: 'hub-create-repo', name }).error).toMatch(/Repository name/)
  })

  it('lets only the owner change visibility', () => {
    const w = withHubUsers(fresh())
    const r = hub(w, 'ada', { type: 'hub-create-repo', name: 'weather-cleaner' })
    expect(hub(r.world, 'robin', { type: 'hub-set-visibility', repo: 'ada/weather-cleaner', private: true }).error).toMatch(/Only ada/)
    expect(hub(r.world, 'ada', { type: 'hub-set-visibility', repo: 'ada/nope', private: true }).error).toMatch(/not found/)
    expect(hub(r.world, 'ada', { type: 'hub-set-visibility', repo: 'ada/weather-cleaner', private: true }).world.registry.repos['ada/weather-cleaner'].private).toBe(true)
  })

  it('describes actions readably and gives the cast known passwords', () => {
    expect(describeHubAction('ada', { type: 'hub-create-token', name: 'github-actions-token', scope: 'read-write' })).toBe('ada created access token "github-actions-token" (Read & Write)')
    expect(describeHubAction('ada', { type: 'hub-set-visibility', repo: 'ada/x', private: true })).toBe('ada made ada/x private')
    const w = withHubUsers(fresh())
    expect(Object.keys(w.registry.users)).toEqual(['ada', 'robin', 'kai', 'noor'])
    expect(w.registry.users.kai.password).toBe(HUB_PASSWORDS.kai)
    expect(Object.values(HUB_PASSWORDS).every((p) => p.length >= 9)).toBe(true)
  })
})
