// Chapter 4, GitHub Actions: a first workflow, reading red runs, parallel jobs and checks on pull requests.
import { workflowFiles } from '../ci'
import { publish } from '../github/setup'
import { sshUrl } from '../github/model'
import { CLEAN_PY, FORECAST_PY, PYPROJECT, REQUIREMENTS_DEV, TEST_CLEAN_PY } from '../project/files'
import { CI_BAD_INDENT, CI_FIRST, CI_PARALLEL, WORKFLOW_PATH } from '../project/workflows'
import type { StepRun, Tree, World, WorkflowRun } from '../types'
import { connected } from './chapter2'
import { COMMITTED_BASE } from './chapter1'
import { goal, prepare, PROJECT_ROOT } from './runner'
import type { Mission, MissionState, Step } from './types'

const ADA_REPO = 'ada/weather-cleaner'

/** forecast.py after Chapter 3: its print is the program's output, so T201 is silenced on that line. */
export const FORECAST_PY_NOQA = FORECAST_PY.replace('°C")\n', '°C")  # noqa: T201\n')

/** Chapter 3's additions on top of COMMITTED_BASE: tests and ruff config, lint- and format-clean. */
const QUALITY_ADDED: Step[] = [
  { edit: 'src/forecast.py', content: FORECAST_PY_NOQA },
  { edit: 'tests/test_clean.py', content: TEST_CLEAN_PY },
  { edit: 'requirements.txt', content: REQUIREMENTS_DEV },
  { edit: 'pyproject.toml', content: PYPROJECT },
  'git add .',
  'git commit -m "test: add tests and ruff configuration"',
]

/** Chapter 3's end state: fixed code, tests, ruff config, all committed. */
export const QUALITY_DONE: Step[] = [...COMMITTED_BASE, ...QUALITY_ADDED]

/** The Chapter 3 project on GitHub as ada/weather-cleaner; local main tracks origin/main. */
export function publishedQuality(extra: Step[] = []): MissionState {
  const committed = prepare(connected(), 'you', QUALITY_ADDED).world
  const w = publish(committed, 'you', PROJECT_ROOT, ADA_REPO)
  return prepare(w, 'you', [`git remote add origin ${sshUrl(ADA_REPO)}`, 'git fetch origin', 'git branch -u origin/main', ...extra])
}

// ---- helpers for goals ----

const ghRepo = (s: MissionState) => s.world.github.repos[ADA_REPO]
const ghTree = (s: MissionState, branch = 'main'): Tree | undefined => {
  const repo = ghRepo(s)
  const tip = repo?.branches[branch]
  return tip ? repo.commits[tip].tree : undefined
}
const runsOf = (w: World, filter: (r: WorkflowRun) => boolean = () => true) => w.github.runs.filter((r) => r.repo === ADA_REPO && filter(r))
const mainPushRuns = (s: MissionState) => runsOf(s.world, (r) => r.event === 'push' && r.branch === 'main')
const logText = (step: StepRun) => step.log.map((l) => l.text).join('\n')
const steps = (run: WorkflowRun) => run.jobs.flatMap((j) => j.steps)
const stepFailed = (run: WorkflowRun, command: RegExp) => steps(run).some((st) => st.conclusion === 'failure' && command.test(logText(st)))
const stepPassed = (run: WorkflowRun, command: RegExp) => steps(run).some((st) => st.conclusion === 'success' && command.test(logText(st)))

/** A run went red in a way, and a later run got past that point. */
function redThenGreen(runs: WorkflowRun[], red: (r: WorkflowRun) => boolean, fixed: (r: WorkflowRun) => boolean): boolean {
  const first = runs.find(red)
  return !!first && runs.some((r) => r.id > first.id && fixed(r))
}

const PIP_INSTALL = /pip install -r requirements\.txt/
const PYTEST = /\bpytest\b/
const RUFF_CHECK = /ruff check/

// ---- 1. First workflow ----

/** A commit on GitHub's main that changed only README.md, made when a workflow already existed, and that started no run. */
function readmeOnlyPushSkipped(s: MissionState): boolean {
  const repo = ghRepo(s)
  if (!repo?.branches.main) return false
  return Object.values(repo.commits).some((c) => {
    const parent = c.parents.length === 1 ? repo.commits[c.parents[0]] : undefined
    if (!parent || !workflowFiles(parent.tree).length) return false
    const paths = new Set([...Object.keys(c.tree), ...Object.keys(parent.tree)])
    const changed = [...paths].filter((p) => c.tree[p] !== parent.tree[p])
    return changed.length === 1 && changed[0] === 'README.md' && !runsOf(s.world, (r) => r.commit === c.hash).length
  })
}

const firstWorkflow: Mission = {
  id: 'actions-1-first-workflow',
  chapter: 'actions',
  title: 'First workflow',
  machine: 'you',
  student: 'ada',
  start: () => publishedQuality(),
  goals: [
    goal('file', 'Push a workflow file in .github/workflows/', (s) => workflowFiles(ghTree(s) ?? {}).length > 0),
    goal('green', 'Get a green run on main that installs the requirements and runs the tests', (s) =>
      mainPushRuns(s).some((r) => r.conclusion === 'success' && stepPassed(r, PIP_INSTALL) && stepPassed(r, PYTEST)),
    ),
    goal('paths', 'Push a README-only change and see that no run starts', readmeOnlyPushSkipped),
  ],
  solution: [
    { edit: WORKFLOW_PATH, content: CI_FIRST },
    'git add .github',
    'git commit -m "ci: run the tests on every push to main"',
    'git push',
    { edit: 'README.md', content: (t) => t + '\nTests run automatically on GitHub Actions.\n' },
    'git commit -am "docs: mention CI in the README"',
    'git push',
  ],
}

// ---- 2. Red to green ----

const redToGreen: Mission = {
  id: 'actions-2-red-to-green',
  chapter: 'actions',
  title: 'Red to green',
  machine: 'you',
  student: 'ada',
  // Three unpushed commits, each hiding one problem: a typo in requirements.txt, a bug in clean.py, broken YAML.
  start: () =>
    publishedQuality([
      { edit: WORKFLOW_PATH, content: CI_FIRST },
      'git add .github',
      'git commit -m "ci: run the tests on every push to main"',
      'git push',
      { edit: 'requirements.txt', content: (t) => t.replace('pandas\n', 'panda\n') },
      'git commit -am "chore: tidy up requirements"',
      { edit: 'src/clean.py', content: CLEAN_PY.buggyConversion },
      'git commit -am "refactor: simplify temperature conversion"',
      { edit: WORKFLOW_PATH, content: CI_BAD_INDENT },
      'git commit -am "ci: lint the code too"',
    ]),
  goals: [
    goal('yaml', 'Fix the workflow file so that GitHub can read it', (s) =>
      redThenGreen(mainPushRuns(s), (r) => r.conclusion === 'startup_failure', (r) => r.conclusion !== 'startup_failure'),
    ),
    goal('deps', 'Fix the step that installs the dependencies', (s) =>
      redThenGreen(mainPushRuns(s), (r) => stepFailed(r, PIP_INSTALL), (r) => stepPassed(r, PIP_INSTALL)),
    ),
    goal('tests', 'Fix the code so that the tests pass on GitHub', (s) =>
      redThenGreen(mainPushRuns(s), (r) => stepFailed(r, PYTEST), (r) => stepPassed(r, PYTEST)),
    ),
    goal('green', 'End with a green run on main that also lints the code', (s) => {
      const runs = mainPushRuns(s)
      const last = runs[runs.length - 1]
      return !!last && last.conclusion === 'success' && stepPassed(last, RUFF_CHECK)
    }),
  ],
  solution: [
    'git push',
    { edit: WORKFLOW_PATH, content: (t) => t.replace('         run: ruff check .', '        run: ruff check .') },
    'git commit -am "ci: fix the indentation of the lint step"',
    'git push',
    { edit: 'requirements.txt', content: (t) => t.replace('panda\n', 'pandas\n') },
    'git commit -am "fix: correct the pandas package name"',
    'git push',
    { edit: 'src/clean.py', content: (t) => t.replace('(value - 32) * 9 / 5', '(value - 32) * 5 / 9') },
    'git commit -am "fix: convert Fahrenheit with 5/9 again"',
    'git push',
  ],
}

// ---- 3. Parallel checks + PR checks ----

const BRANCH = 'feature/parallel-checks'
const studentPr = (s: MissionState) => s.world.github.pulls.find((p) => p.repo === ADA_REPO && p.author === 'ada' && p.head.branch === BRANCH)
const prRuns = (s: MissionState) => {
  const pr = studentPr(s)
  return pr ? runsOf(s.world, (r) => r.event === 'pull_request' && r.pr === pr.number) : []
}

const prChecksMission: Mission = {
  id: 'actions-3-pr-checks',
  chapter: 'actions',
  title: 'Parallel checks + PR checks',
  machine: 'you',
  student: 'ada',
  start: () =>
    publishedQuality([
      { edit: WORKFLOW_PATH, content: CI_FIRST },
      'git add .github',
      'git commit -m "ci: run the tests on every push to main"',
      'git push',
    ]),
  goals: [
    goal('parallel', 'Run tests and lint as two parallel jobs', (s) =>
      runsOf(s.world).some((r) => r.jobs.length >= 2 && r.jobs.every((j) => !j.needs.length) && r.jobs.some((j) => j.steps.some((st) => RUFF_CHECK.test(logText(st))))),
    ),
    goal('pr-run', 'Open a pull request and see the checks run on it', (s) => prRuns(s).length > 0),
    goal('protect', 'Protect main: changes through pull requests, checks must pass', (s) => {
      const rules = ghRepo(s)?.protection.main
      return !!rules?.requirePullRequest && !!rules.requireChecks
    }),
    goal('red-pr', 'Watch a failing check block your pull request', (s) => prRuns(s).some((r) => r.conclusion === 'failure')),
    goal('merged', 'Fix it, get every check green and merge', (s) => {
      const pr = studentPr(s)
      const runs = prRuns(s)
      return pr?.state === 'merged' && runs.some((r) => r.conclusion === 'failure') && runs[runs.length - 1].conclusion === 'success'
    }),
  ],
  solution: [
    `git switch -c ${BRANCH}`,
    { edit: WORKFLOW_PATH, content: CI_PARALLEL },
    { edit: 'src/clean.py', content: (t) => t.replace('    df = load_readings(args.input)\n', '    df = load_readings(args.input)\n    print(df.head())\n') },
    'git commit -am "ci: run tests and lint in parallel, also on pull requests"',
    `git push -u origin ${BRANCH}`,
    {
      github: { type: 'open-pr', repo: ADA_REPO, base: 'main', head: { repo: ADA_REPO, branch: BRANCH }, title: 'Run tests and lint in parallel', body: 'Two jobs, also on pull requests.' },
    },
    { github: { type: 'protect-branch', repo: ADA_REPO, branch: 'main', rules: { requirePullRequest: true, requiredApprovals: 0, requireChecks: true } } },
    { github: { type: 'merge-pr', repo: ADA_REPO, number: 1, method: 'merge' } },
    { edit: 'src/clean.py', content: (t) => t.replace('    print(df.head())\n', '') },
    'git commit -am "fix: remove the debug print"',
    'git push',
    { github: { type: 'merge-pr', repo: ADA_REPO, number: 1, method: 'merge' } },
    'git switch main',
    'git pull',
  ],
}

export const CHAPTER4: Mission[] = [firstWorkflow, redToGreen, prChecksMission]
