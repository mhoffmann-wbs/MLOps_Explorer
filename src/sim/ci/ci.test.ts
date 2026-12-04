import { describe, expect, it } from 'vitest'
import { applyGithub, type GhAction } from '../github/actions'
import { findPr, mergeBlockers } from '../github/model'
import { trustMachine, withUsers } from '../github/setup'
import { CLEAN_PY, REQUIREMENTS_DEV, TEST_CLEAN_PY } from '../project/files'
import { Session, starterSession } from '../testkit'
import type { WorkflowRun } from '../types'
import { dispatchableWorkflows, misplacedWorkflows, prChecks, runById, commitStatus } from './index'
import { parseWorkflow } from './workflow'

const REPO = 'ada/weather-cleaner'
const WORKFLOW = '.github/workflows/ci.yml'

const SETUP = `      - name: Check out repository
        uses: actions/checkout@v4
      - name: Set up Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.11"
      - name: Install dependencies
        run: |
          python -m pip install --upgrade pip
          pip install -r requirements.txt
`

const CI_YML = `name: CI
on:
  push:
    branches: [ main ]
    paths: ["src/**", "tests/**", "requirements.txt", ".github/workflows/**"]
  pull_request:
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
${SETUP}      - name: Run tests
        run: pytest -v
`

const TWO_JOBS_YML = `name: CI
on: [push, pull_request]
jobs:
  lint-and-format:
    runs-on: ubuntu-latest
    steps:
${SETUP}      - name: Lint
        run: |
          ruff check .
          ruff format . --check
  test:
    runs-on: ubuntu-latest
    steps:
${SETUP}      - name: Run tests
        run: pytest -v
  build:
    runs-on: ubuntu-latest
    needs: [test, lint-and-format]
    steps:
      - uses: actions/checkout@v4
      - run: echo building
`

function gh(s: Session, actor: string, action: GhAction) {
  const r = applyGithub(s.world, actor, action)
  if (r.error) throw new Error(r.error)
  s.world = r.world
  return r
}

const runs = (s: Session): WorkflowRun[] => s.world.github.runs
const lastRun = (s: Session) => runs(s)[runs(s).length - 1]
const logOf = (run: WorkflowRun, job: string, step: string) => run.jobs.find((j) => j.id === job)!.steps.find((x) => x.name === step)!.log.map((l) => l.text).join('\n')

/** Ada's laptop with the project (tests, good code, dev requirements) and a workflow, published but not yet pushed. */
function project(workflow = CI_YML, code = CLEAN_PY.good): Session {
  const s = starterSession()
  s.ok('git init')
  s.ok('ssh-keygen -t ed25519 -C "ada@example.com"')
  s.world = trustMachine(withUsers(s.world), 'you', 'ada')
  s.edit('.gitignore', '.env\n')
  s.edit('requirements.txt', REQUIREMENTS_DEV)
  s.edit('src/clean.py', code)
  s.edit('tests/test_clean.py', TEST_CLEAN_PY)
  s.edit(WORKFLOW, workflow)
  s.ok('git add . && git commit -m "chore: project with CI"')
  gh(s, 'ada', { type: 'create-repo', name: 'weather-cleaner' })
  s.ok('git remote add origin git@github.com:ada/weather-cleaner.git')
  return s
}

function pushed(workflow = CI_YML, code = CLEAN_PY.good): Session {
  const s = project(workflow, code)
  s.ok('git push -u origin main')
  return s
}

describe('a push triggers a run', () => {
  it('goes green with checkout, setup-python, pip and pytest, with GitHub-like steps and logs', () => {
    const s = pushed()
    expect(runs(s)).toHaveLength(1)
    const run = lastRun(s)
    expect(run).toMatchObject({ id: 1, number: 1, repo: REPO, workflow: WORKFLOW, name: 'CI', event: 'push', branch: 'main', conclusion: 'success', title: 'chore: project with CI', actor: 'ada' })
    expect(run.commit).toBe(s.repo.branches.main)
    const job = run.jobs[0]
    expect(job.steps.map((x) => x.name)).toEqual(['Set up job', 'Check out repository', 'Set up Python', 'Install dependencies', 'Run tests', 'Post Check out repository', 'Complete job'])
    expect(job.steps.every((x) => x.conclusion === 'success')).toBe(true)
    expect(logOf(run, 'test', 'Set up Python')).toContain('Successfully set up CPython (3.11.9)')
    const install = logOf(run, 'test', 'Install dependencies')
    expect(install).toContain('Run python -m pip install --upgrade pip')
    expect(install).toContain('shell: /usr/bin/bash -e {0}')
    expect(install).toContain('Collecting pytest')
    const tests = logOf(run, 'test', 'Run tests')
    expect(tests).toContain('Run pytest -v')
    expect(tests).toMatch(/3 passed/)
    expect(run.seconds).toBe(job.seconds)
    expect(run.seconds).toBeGreaterThan(10)
    // The notice that points at the run.
    expect(s.world.notices.at(-1)).toMatchObject({ actor: 'github-actions', text: '✓ CI passed on main: chore: project with CI', link: `${REPO}/actions/runs/1` })
  })

  it('emits a workflow-run event from git push', () => {
    const s = project()
    s.ok('git push -u origin main')
    expect(s.last!.events).toContainEqual({ type: 'workflow-run', repo: REPO, run: 1, conclusion: 'success' })
  })

  it('fails in "Install dependencies" on a typo in requirements.txt and skips the later steps', () => {
    const s = project()
    s.edit('requirements.txt', REQUIREMENTS_DEV.replace('pandas', 'panda'))
    s.ok('git commit -am "chore: deps" && git push -u origin main')
    const run = lastRun(s)
    expect(run.conclusion).toBe('failure')
    const steps = run.jobs[0].steps
    expect(steps.find((x) => x.name === 'Install dependencies')!.conclusion).toBe('failure')
    const log = logOf(run, 'test', 'Install dependencies')
    expect(log).toContain('ERROR: Could not find a version that satisfies the requirement panda')
    expect(log).toContain('ERROR: No matching distribution found for panda')
    expect(log).toContain('Error: Process completed with exit code 1.')
    expect(steps.find((x) => x.name === 'Run tests')!.conclusion).toBe('skipped')
    expect(steps.find((x) => x.name === 'Post Check out repository')!.conclusion).toBe('success')
    expect(steps.at(-1)).toMatchObject({ name: 'Complete job', conclusion: 'success' })
    expect(s.world.notices.at(-1)!.text).toBe('✗ CI failed on main: chore: deps')
  })

  it('fails when a test fails, with the real pytest report', () => {
    const s = pushed(CI_YML, CLEAN_PY.buggyConversion)
    const run = lastRun(s)
    expect(run.conclusion).toBe('failure')
    const log = logOf(run, 'test', 'Run tests')
    expect(log).toContain('test_boiling_point_in_fahrenheit')
    expect(log).toContain('Error: Process completed with exit code 1.')
  })

  it('fails without checkout because the workspace is empty', () => {
    const s = pushed(`name: CI\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pip install -r requirements.txt\n`)
    expect(logOf(lastRun(s), 'test', 'Run pip install -r requirements.txt')).toContain('Could not open requirements file')
  })

  it('shows env: in logs and to the shell, and masks secrets', () => {
    const yml = `name: CI
on: push
env:
  STAGE: demo
jobs:
  show:
    runs-on: ubuntu-latest
    env:
      TOKEN_FILE: nothing
    steps:
      - name: Print
        env:
          PW: \${{ secrets.DEMO_SECRET }}
        run: |
          echo "stage=$STAGE"
          echo "pw=$PW"
          echo "ref=\${{ github.ref }} event=\${{ github.event_name }} repo=\${{ github.repository }}"
          echo sha=$GITHUB_SHA
`
    const s = project(yml)
    gh(s, 'ada', { type: 'set-secret', repo: REPO, name: 'DEMO_SECRET', value: 'hunter2' })
    s.ok('git push -u origin main')
    const run = lastRun(s)
    const log = logOf(run, 'show', 'Print')
    expect(log).toContain('STAGE: demo')
    expect(log).toContain('PW: ***')
    expect(log).toContain('stage=demo')
    expect(log).toContain('pw=***')
    expect(log).not.toContain('hunter2')
    expect(log).toContain('ref=refs/heads/main event=push repo=ada/weather-cleaner')
    expect(log).toContain(`sha=${run.commit}`)
    // A missing secret is just empty.
    expect(run.problems.filter((p) => p.severity === 'error')).toEqual([])
  })

  it('treats a missing secret as an empty string', () => {
    const s = pushed(`name: CI\non: push\njobs:\n  j:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo "[\${{ secrets.NOPE }}]"\n`)
    expect(logOf(lastRun(s), 'j', 'Run echo "[${{ secrets.NOPE }}]"')).toContain('[]')
  })
})

describe('workflow file problems', () => {
  it('reports a YAML syntax error as startup_failure with a line number', () => {
    const bad = CI_YML.replace('    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    steps:\n', '    runs-on: ubuntu-latest\n      timeout-minutes: 10\n    steps:\n')
    const s = pushed(bad)
    const run = lastRun(s)
    expect(run.conclusion).toBe('startup_failure')
    expect(run.jobs).toEqual([])
    expect(run.problems[0]).toMatchObject({ severity: 'error', line: 10 })
    expect(run.problems[0].message).toMatch(/You have an error in your yaml syntax on line 10/)
    expect(s.world.notices.at(-1)!.text).toContain('could not start')
  })

  it('reports an unknown key with its line and column', () => {
    const bad = CI_YML.replace('jobs:\n  test:', 'jobs:\n  job:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ls\n  test:')
    expect(parseWorkflow(bad).valid).toBe(true)
    const typo = CI_YML.replace('    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    job: x\n')
    const p = parseWorkflow(typo)
    expect(p.valid).toBe(false)
    expect(p.problems[0].message).toBe("(Line: 10, Col: 5): Unexpected value 'job'")
    expect(p.problems[0]).toMatchObject({ line: 10, col: 5 })
    const s = pushed(typo)
    expect(lastRun(s).conclusion).toBe('startup_failure')
  })

  it('reports missing properties, bad needs, cycles and invalid steps', () => {
    const msgs = (yml: string) => parseWorkflow(yml).problems.map((p) => p.message)
    expect(msgs('on: push\njobs:\n  a:\n    steps:\n      - run: ls\n')).toEqual(['(Line: 3, Col: 3): Required property is missing: runs-on'])
    expect(msgs('on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    needs: tset\n    steps:\n      - run: ls\n')).toEqual(["(Line: 5, Col: 12): Job 'a' depends on unknown job 'tset'."])
    expect(
      msgs('on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    needs: b\n    steps:\n      - run: ls\n  b:\n    runs-on: ubuntu-latest\n    needs: a\n    steps:\n      - run: ls\n')[0],
    ).toMatch(/creates a cycle/)
    expect(msgs('on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n        run: ls\n')[0]).toMatch(/cannot have both/)
    expect(msgs('on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - name: nothing\n')[0]).toMatch(/Required property is missing: run/)
    expect(msgs('jobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ls\n')).toEqual(['(Line: 1, Col: 1): No event triggers defined in `on`'])
  })

  it('says plainly what is not supported', () => {
    const p = parseWorkflow('on:\n  push:\n  schedule:\n    - cron: "0 3 * * *"\njobs:\n  a:\n    runs-on: ubuntu-latest\n    strategy:\n      matrix:\n        py: [3.11]\n    steps:\n      - run: ls\n')
    expect(p.valid).toBe(false)
    const text = p.problems.map((x) => `${x.severity}: ${x.message}`)
    expect(text).toContain("warning: (Line: 3, Col: 3): 'schedule' is not supported in this simulation and is ignored (it never triggers here)")
    expect(text.some((t) => t.startsWith('error:') && t.includes("'strategy' is not supported in this simulation"))).toBe(true)
  })

  it('warns about hard-coded credentials but still runs', () => {
    const yml = `name: CI
on: push
jobs:
  login:
    runs-on: ubuntu-latest
    steps:
      - name: Log in
        uses: docker/login-action@v3
        with:
          username: ada
          password: hunter2
      - run: echo ok
`
    const p = parseWorkflow(yml)
    expect(p.valid).toBe(true)
    expect(p.problems).toHaveLength(1)
    expect(p.problems[0]).toMatchObject({ severity: 'warning', line: 11, col: 11 })
    expect(p.problems[0].message).toContain("Hard-coded credential in 'with.password'")
    expect(parseWorkflow(yml.replace('hunter2', '${{ secrets.DOCKERHUB_TOKEN }}')).problems).toEqual([])
    const s = pushed(yml)
    const run = lastRun(s)
    expect(run.problems).toHaveLength(1)
    expect(run.conclusion).toBe('failure') // docker login is not simulated yet
    expect(logOf(run, 'login', 'Log in')).toContain('not simulated yet: Docker arrives in the Docker chapter')
  })

  it('fails "Set up job" for an unknown action', () => {
    const s = pushed(`name: CI\non: push\njobs:\n  j:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: someone/magic@v1\n`)
    const job = lastRun(s).jobs[0]
    expect(job.conclusion).toBe('failure')
    expect(job.steps[0]).toMatchObject({ name: 'Set up job', conclusion: 'failure' })
    expect(job.steps[0].log.map((l) => l.text)).toContain('Error: Unable to resolve action `someone/magic@v1`, repository not found')
    expect(job.steps.slice(1, -1).every((x) => x.conclusion === 'skipped')).toBe(true)
  })

  it('finds misplaced and dispatchable workflows', () => {
    const tree = { '.github/workflow/ci.yml': 'on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n', 'docker-compose.yml': 'services:\n  web:\n    image: x\n', [WORKFLOW]: 'on: [push, workflow_dispatch]\nname: Manual\njobs: {}\n' }
    expect(misplacedWorkflows(tree)).toEqual(['.github/workflow/ci.yml'])
    expect(dispatchableWorkflows(tree)).toEqual([{ path: WORKFLOW, name: 'Manual' }])
  })
})

describe('trigger filters', () => {
  it('does not run for a README-only push because of paths, but does for src changes', () => {
    const s = pushed()
    expect(runs(s)).toHaveLength(1)
    s.ok('echo "More docs." >> README.md && git commit -am "docs: more" && git push')
    expect(runs(s)).toHaveLength(1)
    s.ok('echo "# change" >> src/clean.py && git commit -am "feat: change" && git push')
    expect(runs(s)).toHaveLength(2)
    expect(lastRun(s).number).toBe(2)
  })

  it('applies branches filters to pushes, and the PR base branch to pull_request', () => {
    const s = pushed()
    s.ok('git switch -c feature/x && echo "# x" >> src/clean.py && git commit -am "feat: x" && git push -u origin feature/x')
    expect(runs(s)).toHaveLength(1) // only main is listed under push.branches
    gh(s, 'ada', { type: 'open-pr', repo: REPO, base: 'main', head: { repo: REPO, branch: 'feature/x' }, title: 'X', body: '' })
    expect(lastRun(s)).toMatchObject({ event: 'pull_request', pr: 1, branch: 'feature/x' })
    const withBase = CI_YML.replace('  pull_request:\n', '  pull_request:\n    branches: [ release ]\n')
    const t = pushed(withBase)
    t.ok('git switch -c feature/y && echo "# y" >> src/clean.py && git commit -am "feat: y" && git push -u origin feature/y')
    gh(t, 'ada', { type: 'open-pr', repo: REPO, base: 'main', head: { repo: REPO, branch: 'feature/y' }, title: 'Y', body: '' })
    expect(runs(t)).toHaveLength(1)
  })

  it('supports glob semantics and negated paths', () => {
    const yml = `name: P\non:\n  push:\n    paths:\n      - "**/*.py"\n      - "!tests/**"\njobs:\n  j:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n`
    const s = pushed(yml)
    const before = runs(s).length
    s.ok('echo "# t" >> tests/test_clean.py && git commit -am "test: t" && git push')
    expect(runs(s)).toHaveLength(before)
    s.ok('echo "# c" >> src/clean.py && git commit -am "feat: c" && git push')
    expect(runs(s)).toHaveLength(before + 1)
  })

  it('does not run when a branch is deleted', () => {
    const s = pushed()
    s.ok('git switch -c temp && git push -u origin temp && git switch main')
    const n = runs(s).length
    s.ok('git push origin --delete temp')
    expect(runs(s)).toHaveLength(n)
  })

  it('runs workflow changes through the web editor too', () => {
    const s = pushed()
    gh(s, 'ada', { type: 'edit-file', repo: REPO, branch: 'main', path: 'src/clean.py', content: CLEAN_PY.good + '# edited\n', message: 'feat: edit on github' })
    expect(lastRun(s)).toMatchObject({ number: 2, title: 'feat: edit on github', conclusion: 'success' })
  })
})

describe('jobs, needs and ifs', () => {
  it('runs independent jobs in parallel and skips a needs job when one fails', () => {
    const s = pushed(TWO_JOBS_YML, CLEAN_PY.buggyConversion)
    const run = lastRun(s)
    const byId = Object.fromEntries(run.jobs.map((j) => [j.id, j]))
    expect(byId.test.conclusion).toBe('failure')
    expect(byId['lint-and-format'].conclusion).toBe('success')
    expect(byId.build).toMatchObject({ conclusion: 'skipped', steps: [], needs: ['test', 'lint-and-format'] })
    expect(run.conclusion).toBe('failure')
    // Parallel: the run lasts as long as its slowest job, not the sum.
    expect(run.seconds).toBe(Math.max(byId.test.seconds, byId['lint-and-format'].seconds))
    expect(run.seconds).toBeLessThan(byId.test.seconds + byId['lint-and-format'].seconds)
    expect(logOf(run, 'lint-and-format', 'Lint')).toContain('All checks passed!')
  })

  it('runs the needs job once everything passes, after the critical path', () => {
    const s = pushed(TWO_JOBS_YML)
    const run = lastRun(s)
    expect(run.conclusion).toBe('success')
    const byId = Object.fromEntries(run.jobs.map((j) => [j.id, j]))
    expect(run.seconds).toBe(Math.max(byId.test.seconds, byId['lint-and-format'].seconds) + byId.build.seconds)
    expect(byId.build.steps.map((x) => x.name)).toEqual(['Set up job', 'Run actions/checkout@v4', 'Run echo building', 'Post Run actions/checkout@v4', 'Complete job'])
  })

  it('honours if: on github.ref, failure() and always()', () => {
    const yml = `name: CI
on: push
jobs:
  only-main:
    runs-on: ubuntu-latest
    if: github.ref == 'refs/heads/main'
    steps:
      - run: echo on main
  never:
    runs-on: ubuntu-latest
    if: \${{ github.event_name == 'pull_request' }}
    steps:
      - run: echo never
  steps:
    runs-on: ubuntu-latest
    steps:
      - run: exit 3
      - name: skipped
        run: echo not reached
      - name: after failure
        if: failure()
        run: echo cleanup
      - name: always
        if: always() && github.ref != 'refs/heads/dev'
        run: echo done
`
    const s = pushed(yml)
    const run = lastRun(s)
    const job = (id: string) => run.jobs.find((j) => j.id === id)!
    expect(job('only-main').conclusion).toBe('success')
    expect(job('never').conclusion).toBe('skipped')
    const steps = Object.fromEntries(job('steps').steps.map((x) => [x.name, x.conclusion]))
    expect(steps['Run exit 3']).toBe('failure')
    expect(steps.skipped).toBe('skipped')
    expect(steps['after failure']).toBe('success')
    expect(steps.always).toBe('success')
    expect(logOf(run, 'steps', 'Run exit 3')).toContain('Process completed with exit code')
  })
})

describe('pull requests and checks', () => {
  /** Branch `fix` with a failing change and an open PR. */
  function withPr() {
    const s = pushed(TWO_JOBS_YML)
    s.ok('git switch -c fix/units')
    s.edit('src/clean.py', CLEAN_PY.buggyConversion)
    s.ok('git commit -am "fix: units" && git push -u origin fix/units')
    gh(s, 'ada', { type: 'open-pr', repo: REPO, base: 'main', head: { repo: REPO, branch: 'fix/units' }, title: 'Fix units', body: '' })
    return s
  }

  it('runs on opening, re-runs on a follow-up push, and reports the check state', () => {
    const s = withPr()
    // pushing the branch itself: push filter has no branches here, so it also ran as a push run.
    const pr = findPr(s.world, REPO, 1)!
    let checks = prChecks(s.world, pr)
    expect(checks.state).toBe('failure')
    expect(checks.runs).toHaveLength(1)
    expect(checks.runs[0]).toMatchObject({ event: 'pull_request', pr: 1 })
    const before = runs(s).length
    s.edit('src/clean.py', CLEAN_PY.good)
    s.ok('git commit -am "fix: really" && git push')
    expect(runs(s).length).toBeGreaterThan(before)
    checks = prChecks(s.world, findPr(s.world, REPO, 1)!)
    expect(checks.state).toBe('success')
    expect(checks.runs[0].commit).toBe(s.repo.branches['fix/units'])
    expect(commitStatus(s.world, REPO, s.repo.branches['fix/units'])!.state).toBe('success')
    expect(commitStatus(s.world, REPO, 'deadbeef')).toBeNull()
  })

  it('shows no checks for a PR without workflows', () => {
    const s = pushed('name: CI\non: push\njobs:\n  j:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ls\n')
    s.ok('git switch -c b && echo x >> README.md && git commit -am "docs: x" && git push -u origin b')
    gh(s, 'ada', { type: 'open-pr', repo: REPO, base: 'main', head: { repo: REPO, branch: 'b' }, title: 'B', body: '' })
    expect(prChecks(s.world, findPr(s.world, REPO, 1)!)).toEqual({ state: 'none', runs: [] })
  })

  it('blocks merging with requireChecks until the checks are green, and merging triggers a main run', () => {
    const s = withPr()
    gh(s, 'ada', { type: 'protect-branch', repo: REPO, branch: 'main', rules: { requirePullRequest: true, requiredApprovals: 0, requireChecks: true } })
    expect(mergeBlockers(s.world, findPr(s.world, REPO, 1)!)).toContain('Required status checks have not passed.')
    const refused = applyGithub(s.world, 'ada', { type: 'merge-pr', repo: REPO, number: 1, method: 'merge' })
    expect(refused.error).toMatch(/Required status checks have not passed/)
    s.edit('src/clean.py', CLEAN_PY.good)
    s.ok('git commit -am "fix: really" && git push')
    expect(mergeBlockers(s.world, findPr(s.world, REPO, 1)!)).toEqual([])
    const before = runs(s).length
    gh(s, 'ada', { type: 'merge-pr', repo: REPO, number: 1, method: 'merge' })
    const run = lastRun(s)
    expect(runs(s)).toHaveLength(before + 1)
    expect(run).toMatchObject({ event: 'push', branch: 'main', conclusion: 'success' })
    expect(run.title).toMatch(/^Merge pull request #1/)
  })

  it('waits for checks that never ran (paths filter) when they are required', () => {
    const yml = CI_YML.replace('  pull_request:\n', '  pull_request:\n    paths: ["src/**"]\n')
    const s = pushed(yml)
    s.ok('git switch -c docs && echo x >> README.md && git commit -am "docs: x" && git push -u origin docs')
    gh(s, 'ada', { type: 'open-pr', repo: REPO, base: 'main', head: { repo: REPO, branch: 'docs' }, title: 'Docs', body: '' })
    gh(s, 'ada', { type: 'protect-branch', repo: REPO, branch: 'main', rules: { requirePullRequest: true, requiredApprovals: 0, requireChecks: true } })
    expect(mergeBlockers(s.world, findPr(s.world, REPO, 1)!)).toContain('Waiting for status checks to be reported.')
  })

  it('runs fork pull requests in the base repo without secrets', () => {
    const yml = `name: CI\non: pull_request\njobs:\n  j:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo "[\${{ secrets.DEMO_SECRET }}]"\n`
    const s = project(yml)
    s.ok('git push -u origin main')
    gh(s, 'ada', { type: 'set-secret', repo: REPO, name: 'DEMO_SECRET', value: 'hunter2' })
    // Kai forks and contributes through a web edit on a branch of the fork.
    gh(s, 'kai', { type: 'fork', repo: REPO })
    gh(s, 'kai', { type: 'edit-file', repo: 'kai/weather-cleaner', branch: 'patch-1', from: 'main', path: 'README.md', content: 'hi\n', message: 'docs: hi' })
    gh(s, 'kai', { type: 'open-pr', repo: REPO, base: 'main', head: { repo: 'kai/weather-cleaner', branch: 'patch-1' }, title: 'Hi', body: '' })
    const run = lastRun(s)
    expect(run).toMatchObject({ repo: REPO, event: 'pull_request', actor: 'kai', conclusion: 'success' })
    const log = logOf(run, 'j', 'Run echo "[${{ secrets.DEMO_SECRET }}]"')
    expect(log).toContain('[]')
    expect(log).not.toContain('hunter2')
    // Same-repo PRs do get the secret (masked).
    s.ok('git switch -c own && echo x >> README.md && git commit -am "docs: own" && git push -u origin own')
    gh(s, 'ada', { type: 'open-pr', repo: REPO, base: 'main', head: { repo: REPO, branch: 'own' }, title: 'Own', body: '' })
    expect(logOf(lastRun(s), 'j', 'Run echo "[${{ secrets.DEMO_SECRET }}]"')).toContain('[***]')
  })
})

describe('run workflow button', () => {
  const MANUAL = CI_YML.replace('on:\n', 'on:\n  workflow_dispatch:\n')

  it('runs a workflow with workflow_dispatch on the chosen branch', () => {
    const s = pushed(MANUAL)
    gh(s, 'ada', { type: 'run-workflow', repo: REPO, workflow: 'ci.yml', branch: 'main' })
    expect(lastRun(s)).toMatchObject({ event: 'workflow_dispatch', branch: 'main', workflow: WORKFLOW, conclusion: 'success', number: 2 })
    expect(runById(s.world, 2)).toBe(lastRun(s))
    expect(logOf(lastRun(s), 'test', 'Run tests')).toContain('passed')
  })

  it('refuses workflows without the trigger and unknown branches', () => {
    const s = pushed()
    expect(applyGithub(s.world, 'ada', { type: 'run-workflow', repo: REPO, workflow: WORKFLOW, branch: 'main' }).error).toBe("Workflow does not have 'workflow_dispatch' trigger")
    expect(applyGithub(s.world, 'ada', { type: 'run-workflow', repo: REPO, workflow: WORKFLOW, branch: 'nope' }).error).toMatch(/does not exist/)
    expect(applyGithub(s.world, 'ada', { type: 'run-workflow', repo: REPO, workflow: 'other.yml', branch: 'main' }).error).toMatch(/not found/)
  })
})

describe('determinism', () => {
  it('produces identical runs from identical inputs', () => {
    const a = pushed(TWO_JOBS_YML)
    const b = pushed(TWO_JOBS_YML)
    expect(runs(a)).toEqual(runs(b))
    expect(JSON.stringify(runs(a))).toBe(JSON.stringify(runs(b)))
  })
})
