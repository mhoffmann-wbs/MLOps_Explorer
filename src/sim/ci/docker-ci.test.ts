import { describe, expect, it } from 'vitest'
import { applyGithub, type GhAction } from '../github/actions'
import { trustMachine, withUsers } from '../github/setup'
import { applyHub, type HubAction } from '../docker/hub'
import { withHubUsers } from '../docker/setup'
import { DOCKERFILE } from '../project/docker'
import { CLEAN_PY, REQUIREMENTS_DEV, TEST_CLEAN_PY } from '../project/files'
import { CI_PIPELINE } from '../project/workflows'
import { Session, starterSession } from '../testkit'
import type { WorkflowRun } from '../types'

const REPO = 'ada/weather-cleaner'
const WORKFLOW = '.github/workflows/ci.yml'

function gh(s: Session, actor: string, action: GhAction) {
  const r = applyGithub(s.world, actor, action)
  if (r.error) throw new Error(r.error)
  s.world = r.world
}

function hub(s: Session, actor: string, action: HubAction): string {
  const r = applyHub(s.world, actor, action)
  if (r.error) throw new Error(r.error)
  s.world = r.world
  return r.created ?? ''
}

const runs = (s: Session): WorkflowRun[] => s.world.github.runs
const lastRun = (s: Session) => runs(s)[runs(s).length - 1]
const job = (run: WorkflowRun, id: string) => run.jobs.find((j) => j.id === id)!
const stepLog = (run: WorkflowRun, id: string, step: string) => job(run, id).steps.find((x) => x.name === step)!.log.map((l) => l.text).join('\n')
const allLog = (s: Session) => runs(s).flatMap((r) => r.jobs.flatMap((j) => j.steps.flatMap((x) => x.log.map((l) => l.text)))).join('\n')

/** Ada's project with the pipeline, published; secrets are set by the caller before pushing. */
function project(code = CLEAN_PY.good, workflow = CI_PIPELINE): Session {
  const s = starterSession()
  s.ok('git init')
  s.ok('ssh-keygen -t ed25519 -C "ada@example.com"')
  s.world = withHubUsers(trustMachine(withUsers(s.world), 'you', 'ada'))
  s.edit('.gitignore', '.env\n')
  s.edit('requirements.txt', REQUIREMENTS_DEV)
  s.edit('src/clean.py', code)
  s.edit('tests/test_clean.py', TEST_CLEAN_PY)
  s.edit('Dockerfile', DOCKERFILE)
  s.edit(WORKFLOW, workflow)
  s.ok('git add . && git commit -m "chore: project with pipeline"')
  gh(s, 'ada', { type: 'create-repo', name: 'weather-cleaner' })
  s.ok('git remote add origin git@github.com:ada/weather-cleaner.git')
  return s
}

const setSecrets = (s: Session, token: string, username = 'ada') => {
  gh(s, 'ada', { type: 'set-secret', repo: REPO, name: 'DOCKERHUB_USERNAME', value: username })
  gh(s, 'ada', { type: 'set-secret', repo: REPO, name: 'DOCKERHUB_TOKEN', value: token })
}

function withToken(scope: 'read' | 'read-write' = 'read-write', code = CLEAN_PY.good): { s: Session; token: string } {
  const s = project(code)
  const token = hub(s, 'ada', { type: 'hub-create-token', name: 'github-actions-token', scope })
  setSecrets(s, token)
  return { s, token }
}

describe('the CI/CD pipeline publishes an image', () => {
  it('lint and test pass, then build-and-push puts ada/weather-cleaner:latest on the registry', () => {
    const { s, token } = withToken()
    s.ok('git push -u origin main')
    const run = lastRun(s)
    expect(run.conclusion).toBe('success')
    expect(run.jobs.map((j) => [j.id, j.conclusion])).toEqual([['lint-and-format', 'success'], ['test', 'success'], ['build-and-push', 'success']])
    const login = stepLog(run, 'build-and-push', 'Log in to Docker Hub')
    expect(login).toContain('Logging into Docker Hub...')
    expect(login).toContain('Login Succeeded!')
    const build = stepLog(run, 'build-and-push', 'Build and push Docker image')
    expect(build).toContain('/usr/bin/docker buildx build --tag ***/weather-cleaner:latest --push .')
    expect(build).toContain('pushing manifest for docker.io/***/weather-cleaner:latest@sha256:')
    const repo = s.world.registry.repos['ada/weather-cleaner']
    expect(repo.tags.latest).toMatchObject({ pusher: 'ada' })
    expect(repo.tags.latest.image.config.cmd).toBeTruthy()
    expect(s.world.registry.users.ada.tokens[0].lastUsed).toBeDefined()
    // the real world's machines are untouched, and the token never shows up in a log
    expect(Object.keys(s.world.machines)).toEqual(['you'])
    expect(allLog(s)).not.toContain(token)
    expect(allLog(s)).toContain('username: ***')
  })

  it('is deterministic: the same inputs give the same digest', () => {
    const a = withToken().s
    const b = withToken().s
    a.ok('git push -u origin main')
    b.ok('git push -u origin main')
    expect(a.world.registry.repos['ada/weather-cleaner'].tags.latest.digest).toBe(b.world.registry.repos['ada/weather-cleaner'].tags.latest.digest)
  })

  it('a failing test skips build-and-push and publishes nothing', () => {
    const { s } = withToken('read-write', CLEAN_PY.buggyConversion)
    s.ok('git push -u origin main')
    const run = lastRun(s)
    expect(job(run, 'test').conclusion).toBe('failure')
    expect(job(run, 'build-and-push').conclusion).toBe('skipped')
    expect(s.world.registry.repos['ada/weather-cleaner']).toBeUndefined()
  })

  it('a wrong token fails the login step and the build step is skipped', () => {
    const s = project()
    setSecrets(s, 'dckr_pat_not-a-real-token-123456')
    s.ok('git push -u origin main')
    const run = lastRun(s)
    expect(run.conclusion).toBe('failure')
    const steps = job(run, 'build-and-push').steps
    expect(steps.find((x) => x.name === 'Log in to Docker Hub')!.conclusion).toBe('failure')
    expect(steps.find((x) => x.name === 'Build and push Docker image')!.conclusion).toBe('skipped')
    expect(stepLog(run, 'build-and-push', 'Log in to Docker Hub')).toContain('Error: Error response from daemon: Get "https://registry-1.docker.io/v2/": unauthorized: incorrect username or password')
    expect(allLog(s)).not.toContain('dckr_pat_not-a-real-token-123456')
    expect(s.world.registry.repos['ada/weather-cleaner']).toBeUndefined()
  })

  it('a missing secret is an empty string: "Username and password required"', () => {
    const s = project()
    s.ok('git push -u origin main')
    expect(stepLog(lastRun(s), 'build-and-push', 'Log in to Docker Hub')).toContain('Error: Username and password required')
  })

  it('a revoked token no longer logs in', () => {
    const { s } = withToken()
    hub(s, 'ada', { type: 'hub-revoke-token', name: 'github-actions-token' })
    s.ok('git push -u origin main')
    expect(job(lastRun(s), 'build-and-push').conclusion).toBe('failure')
    expect(stepLog(lastRun(s), 'build-and-push', 'Log in to Docker Hub')).toContain('incorrect username or password')
  })

  it('a read-only token logs in but cannot push', () => {
    const { s } = withToken('read')
    s.ok('git push -u origin main')
    const run = lastRun(s)
    const steps = job(run, 'build-and-push').steps
    expect(steps.find((x) => x.name === 'Log in to Docker Hub')!.conclusion).toBe('success')
    expect(steps.find((x) => x.name === 'Build and push Docker image')!.conclusion).toBe('failure')
    const log = stepLog(run, 'build-and-push', 'Build and push Docker image')
    expect(log).toContain('ERROR: failed to solve: failed to push ***/weather-cleaner:latest')
    expect(log).toContain('insufficient_scope')
    expect(s.world.registry.repos['ada/weather-cleaner']).toBeUndefined()
  })

  it('pushing to someone else\'s namespace is denied', () => {
    const s = project(CLEAN_PY.good, CI_PIPELINE.replace('${{ secrets.DOCKERHUB_USERNAME }}/weather', 'robin/weather'))
    setSecrets(s, hub(s, 'ada', { type: 'hub-create-token', name: 't', scope: 'read-write' }))
    s.ok('git push -u origin main')
    expect(stepLog(lastRun(s), 'build-and-push', 'Build and push Docker image')).toContain('failed to push robin/weather-cleaner:latest')
    expect(s.world.registry.repos['robin/weather-cleaner']).toBeUndefined()
  })

  it('a password works as well as a token for the login action', () => {
    const s = project()
    setSecrets(s, 'ada-hub-pass-1')
    s.ok('git push -u origin main')
    expect(lastRun(s).conclusion).toBe('success')
    expect(allLog(s)).not.toContain('ada-hub-pass-1')
  })

  it('on a pull request the `if: github.event_name == \'push\'` condition skips build-and-push', () => {
    const { s } = withToken()
    s.ok('git push -u origin main')
    s.ok('git switch -c feature')
    s.edit('src/clean.py', CLEAN_PY.good + '\n# tweak\n')
    s.ok('git commit -am "feat: tweak" && git push -u origin feature')
    gh(s, 'ada', { type: 'open-pr', repo: REPO, base: 'main', head: { repo: REPO, branch: 'feature' }, title: 'Tweak', body: '' })
    const run = lastRun(s)
    expect(run.event).toBe('pull_request')
    expect(job(run, 'build-and-push').conclusion).toBe('skipped')
    expect(run.conclusion).toBe('success')
  })

  it('without checkout the build has no Dockerfile', () => {
    const noCheckout = CI_PIPELINE.replace(/      - name: Check out repository\n        uses: actions\/checkout@v4\n      - name: Log in/, '      - name: Log in')
    const s = project(CLEAN_PY.good, noCheckout)
    setSecrets(s, hub(s, 'ada', { type: 'hub-create-token', name: 't', scope: 'read-write' }))
    s.ok('git push -u origin main')
    const log = stepLog(lastRun(s), 'build-and-push', 'Build and push Docker image')
    expect(log).toContain('failed to read dockerfile: open Dockerfile: no such file or directory')
    expect(log).toContain('Error: buildx failed with: ERROR: failed to solve')
  })

  it('a second push adds to the registry the first one left (a new tag per run keeps the old ones)', () => {
    const { s } = withToken()
    s.ok('git push -u origin main')
    const first = s.world.registry.repos['ada/weather-cleaner'].tags.latest.digest
    s.edit('src/clean.py', CLEAN_PY.good + '\n# change\n')
    s.ok('git commit -am "fix: change" && git push')
    const repo = s.world.registry.repos['ada/weather-cleaner']
    expect(repo.tags.latest.digest).not.toBe(first)
  })
})
