// Chapter 1, Local git: start states, goals and reference solutions.
import { headTree } from '../git/repo'
import { tryResolve } from '../git/revparse'
import { CLEAN_PY, FORECAST_PY, GITIGNORE, README, RAW_READINGS_MORE } from '../project/files'
import { short } from '../util/hash'
import {
  commitByMessage,
  CONVENTIONAL,
  goal,
  headCommits,
  isReachable,
  laptop,
  prepare,
  projectRepo,
  ran,
  reflogHas,
  workingTreeClean,
} from './runner'
import type { Mission, MissionState } from './types'

export const COMMITTED_BASE = [
  'git init',
  { edit: '.gitignore', content: GITIGNORE },
  'git add .gitignore README.md requirements.txt',
  'git commit -m "chore: add README, requirements and .gitignore"',
  'git add data/',
  'git commit -m "data: add raw station readings"',
  { edit: 'src/clean.py', content: CLEAN_PY.good },
  'git add src/',
  'git commit -m "feat: clean raw readings"',
]

const committedProject = (): MissionState => prepare(laptop(), 'you', COMMITTED_BASE)

const BUG_MESSAGE = /^refactor: simplify temperature conversion/

const hello: Mission = {
  id: 'git-1-hello',
  chapter: 'git',
  title: 'Hello, repository',
  machine: 'you',
  start: () => prepare(laptop({ configured: false }), 'you', []),
  goals: [
    goal('identity', 'Tell git your name and email (globally)', (s) => {
      const c = s.world.machines.you.globalConfig
      return !!c['user.name'] && !!c['user.email']
    }),
    goal('init', 'Turn weather-cleaner into a git repository', (s) => !!projectRepo(s)),
    goal('peek', "Look inside the repository's .git folder", (s) => ran(s, /^\s*(ls|cat)\b.*\.git\b/)),
    goal('status', 'Ask git what it sees with git status', (s) => !!projectRepo(s) && ran(s, /^\s*git status\b/, { output: /On branch/ })),
  ],
  solution: [
    'git --version',
    'git config --global user.name "Ada Lovelace"',
    'git config --global user.email "ada@example.com"',
    'git config --list',
    'git init',
    'ls -a',
    'ls .git',
    'cat .git/HEAD',
    'git status',
  ],
}

const firstCommits: Mission = {
  id: 'git-2-first-save-points',
  chapter: 'git',
  title: 'First save points',
  machine: 'you',
  start: () => prepare(laptop(), 'you', ['git init']),
  goals: [
    goal('ignore-env', 'Keep .env out of git with a committed .gitignore', (s) => {
      const tree = headTree(projectRepo(s) ?? ({ head: { type: 'branch', name: 'main' }, branches: {}, commits: {} } as never))
      return !!tree['.gitignore'] && /^\.env$/m.test(tree['.gitignore']) && !('.env' in tree)
    }),
    goal('data-commit', 'Commit the data on its own', (s) =>
      headCommits(projectRepo(s)).some((c) => {
        const repo = projectRepo(s)!
        const parent = c.parents[0] ? repo.commits[c.parents[0]].tree : {}
        const changed = [...new Set([...Object.keys(parent), ...Object.keys(c.tree)])].filter((p) => parent[p] !== c.tree[p])
        return changed.length > 0 && changed.every((p) => p.startsWith('data/'))
      }),
    ),
    goal('code-commit', 'Commit the code on its own', (s) =>
      headCommits(projectRepo(s)).some((c) => {
        const repo = projectRepo(s)!
        const parent = c.parents[0] ? repo.commits[c.parents[0]].tree : {}
        const changed = [...new Set([...Object.keys(parent), ...Object.keys(c.tree)])].filter((p) => parent[p] !== c.tree[p])
        return changed.length > 0 && changed.every((p) => p.startsWith('src/'))
      }),
    ),
    goal('messages', 'Use conventional commit messages (feat:, fix:, docs:, chore:, data: …)', (s) => {
      const commits = headCommits(projectRepo(s))
      return commits.length >= 3 && commits.every((c) => CONVENTIONAL.test(c.message))
    }),
    goal('clean', 'Finish with a clean working tree', (s) => workingTreeClean(s)),
  ],
  solution: [
    'git status',
    'echo ".env" > .gitignore',
    'git add .gitignore README.md requirements.txt',
    'git diff --staged',
    'git commit -m "chore: add README, requirements and .gitignore"',
    'git add data/',
    'git commit -m "data: add raw station readings"',
    'git add src/',
    'git commit -m "feat: load and validate raw readings"',
    'git status',
    'git log --oneline',
  ],
}

const historyDetective: Mission = {
  id: 'git-3-history-detective',
  chapter: 'git',
  title: 'History detective',
  machine: 'you',
  start: () =>
    prepare(laptop(), 'you', [
      ...COMMITTED_BASE,
      { edit: 'src/clean.py', content: CLEAN_PY.buggyConversion },
      'git commit -am "refactor: simplify temperature conversion"',
      { edit: 'README.md', content: README + '\n## Stations\n\nST01 (garden), ST02 (roof, reports °F), ST03 (allotment).\n' },
      'git commit -am "docs: list the stations"',
      { edit: 'data/raw_readings.csv', content: RAW_READINGS_MORE },
      'git commit -am "data: add readings from 2 March"',
      { edit: 'requirements.txt', content: 'pandas>=2.0\n' },
      'git commit -am "chore: require pandas 2"',
    ]),
  goals: [
    goal('found', 'Find the commit that broke the Fahrenheit conversion (see its diff)', (s) => {
      const bug = commitByMessage(projectRepo(s), BUG_MESSAGE)
      return !!bug && ran(s, /^\s*git (log|show)\b/, { output: new RegExp(`${short(bug.hash)}[\\s\\S]*9 / 5|9 / 5[\\s\\S]*${short(bug.hash)}`) })
    }),
    goal('fixed', 'Commit the fix on top of the history (nothing left uncommitted)', (s) => {
      const repo = projectRepo(s)
      const bug = commitByMessage(repo, BUG_MESSAGE)
      if (!repo || !bug) return false
      const head = repo.branches.main
      return (
        headTree(repo)['src/clean.py']?.includes('(value - 32) * 5 / 9') === true &&
        isReachable(repo, head, bug.hash) &&
        head !== bug.hash &&
        workingTreeClean(s)
      )
    }),
  ],
  solution: [
    'git log --oneline',
    'git log --oneline -- src/clean.py',
    'git log -p -- src/clean.py',
    'git log -S"9 / 5" --oneline',
    { edit: 'src/clean.py', content: CLEAN_PY.good },
    'git diff',
    'git commit -am "fix: convert Fahrenheit with 5/9 instead of 9/5"',
  ],
}

const KELVIN_DOC = '    """Convert Fahrenheit (or Kelvin) to degrees Celsius."""'
const CLARIFIED_DOC = '    """Return the temperature in degrees Celsius."""'
const ORIGINAL_DOC = '    """Convert a temperature to degrees Celsius."""'

const branchOut: Mission = {
  id: 'git-4-branch-out',
  chapter: 'git',
  title: 'Branch out',
  machine: 'you',
  start: committedProject,
  goals: [
    goal('fast-forward', 'Merge a feature branch with a fast-forward', (s) => reflogHas(projectRepo(s), /^merge .+: Fast-forward$/)),
    goal('merge-commit', 'Merge diverged work with a merge commit', (s) => headCommits(projectRepo(s), 'main').some((c) => c.parents.length === 2)),
    goal('conflict', 'Resolve a merge conflict', (s) => {
      const repo = projectRepo(s)
      return ran(s, /^\s*git merge\b/, { anyExit: true, output: /CONFLICT/ }) && !!repo && !repo.op && workingTreeClean(s)
    }),
    goal('tidy', 'Delete the merged branches, leaving only main', (s) => {
      const repo = projectRepo(s)
      return !!repo && Object.keys(repo.branches).join() === 'main' && ran(s, /^\s*git branch -d\b/)
    }),
  ],
  solution: [
    'git switch -c feature/forecast',
    { edit: 'src/forecast.py', content: FORECAST_PY },
    'git add src/forecast.py',
    'git commit -m "feat: add forecast script"',
    'git switch main',
    'git merge feature/forecast',
    'git branch -d feature/forecast',
    'git switch -c docs/forecast-usage',
    { edit: 'README.md', content: (t) => t + '\n## Forecast\n\n```bash\npython src/forecast.py --station ST01\n```\n' },
    'git commit -am "docs: explain the forecast script"',
    'git switch main',
    { edit: 'requirements.txt', content: 'pandas\nnumpy\n' },
    'git commit -am "chore: add numpy"',
    'git merge docs/forecast-usage',
    'git log --oneline --graph',
    'git branch -d docs/forecast-usage',
    'git switch -c feature/kelvin',
    { edit: 'src/clean.py', content: (t) => t.replace(ORIGINAL_DOC, KELVIN_DOC) },
    'git commit -am "feat: mention Kelvin in to_celsius"',
    'git switch main',
    { edit: 'src/clean.py', content: (t) => t.replace(ORIGINAL_DOC, CLARIFIED_DOC) },
    'git commit -am "docs: clarify to_celsius"',
    'git merge feature/kelvin',
    'git status',
    { edit: 'src/clean.py', content: (t) => t.replace(/<<<<<<< HEAD\n.*\n=======\n(.*)\n>>>>>>> feature\/kelvin\n/, '$1\n') },
    'git add src/clean.py',
    'git commit',
    'git branch -d feature/kelvin',
  ],
}

const PRECIOUS = 'feat: drop duplicate readings in the CLI'

const undoEverything: Mission = {
  id: 'git-5-undo',
  chapter: 'git',
  title: 'Undo everything',
  machine: 'you',
  start: committedProject,
  goals: [
    goal('restore', 'Throw away an unwanted edit with git restore', (s) => ran(s, /^\s*git restore (?!.*--staged)\S/)),
    goal('unstage', 'Unstage a file without losing the edit', (s) => ran(s, /^\s*git (restore --staged|reset)\s+\S+\.\w+/)),
    goal('amend', 'Fix your last commit with --amend', (s) => reflogHas(projectRepo(s), /^commit \(amend\)/)),
    goal('revert', 'Undo a shared commit safely with git revert', (s) => headCommits(projectRepo(s)).some((c) => c.message.startsWith('Revert "'))),
    goal('stash', 'Park unfinished work with git stash and bring it back', (s) => ran(s, /^\s*git stash( push)?\b/) && ran(s, /^\s*git stash (pop|apply)\b/)),
    goal('rescue', 'Rescue a commit lost by reset --hard, using the reflog', (s) => {
      const repo = projectRepo(s)
      const precious = commitByMessage(repo, new RegExp(`^${PRECIOUS}$`))
      return (
        !!repo &&
        !!precious &&
        reflogHas(repo, /^reset: moving to/) &&
        ran(s, /^\s*git reflog\b/) &&
        isReachable(repo, repo.branches.main, precious.hash)
      )
    }),
  ],
  solution: [
    { edit: 'README.md', content: (t) => t + '\nTODO: rewrite everything!!!\n' },
    'git diff',
    'git restore README.md',
    { edit: 'requirements.txt', content: 'pandas\nmatplotlib\n' },
    { edit: 'src/clean.py', content: (t) => t + '\n# experimental plotting, not ready\n' },
    'git add .',
    'git restore --staged src/clean.py',
    'git commit -m "chore: add matplotlb"',
    'git commit --amend -m "chore: add matplotlib"',
    { edit: 'README.md', content: (t) => t + '\nPlots are coming soon.\n' },
    'git add README.md',
    'git commit -m "docs: promise plots"',
    'git revert HEAD --no-edit',
    'git stash',
    { edit: 'src/clean.py', content: (t) => t.replace('    df = drop_duplicates(fill_missing(df))', '    df = fill_missing(drop_duplicates(df))') },
    `git commit -am "${PRECIOUS}"`,
    'git reset --hard HEAD~1',
    'git log --oneline',
    'git reflog',
    'git reset --hard HEAD@{1}',
    'git stash pop',
  ],
}

const HOTFIX = 'fix: fail clearly when a station has no readings'

const rewriting: Mission = {
  id: 'git-6-rewriting-history',
  chapter: 'git',
  title: 'Rewriting history',
  machine: 'you',
  start: () =>
    prepare(laptop(), 'you', [
      ...COMMITTED_BASE,
      'git switch -c feature/forecast',
      { edit: 'src/forecast.py', content: FORECAST_PY },
      'git add src/forecast.py',
      'git commit -m "feat: add forecast script"',
      'git switch -c experiments',
      { edit: 'src/forecast.py', content: (t) => t.replace('    if readings.empty:', '    if readings.empty or readings.isna().all():') },
      `git commit -am "${HOTFIX}"`,
      { edit: 'src/forecast.py', content: (t) => t + '\n# TODO: try exponential smoothing\n' },
      'git commit -am "chore: experiment with smoothing"',
      'git switch main',
      { edit: 'README.md', content: (t) => t.replace('# Weather Cleaner', '# Weather Cleaner 🌦') },
      'git commit -am "docs: add an emoji to the title"',
    ]),
  goals: [
    goal('rebase', 'Rebase feature/forecast onto the latest main', (s) => {
      const repo = projectRepo(s)
      if (!repo?.branches['feature/forecast']) return false
      return isReachable(repo, repo.branches['feature/forecast'], repo.commits[tryResolve(repo, 'main')!].hash) || reflogHas(repo, /^rebase \(finish\)/)
    }),
    goal('cherry-pick', 'Cherry-pick only the hotfix onto main', (s) => {
      const repo = projectRepo(s)
      const original = commitByMessage(repo, new RegExp(`^${HOTFIX}$`))
      if (!repo || !original) return false
      const onMain = headCommits(repo, 'main')
      return onMain.some((c) => c.message === HOTFIX && c.hash !== original.hash) && !onMain.some((c) => c.message.includes('smoothing'))
    }),
    goal('tag', 'Tag the release on main as v1.0 (annotated)', (s) => {
      const repo = projectRepo(s)
      const t = repo?.tags['v1.0']
      return !!repo && !!t?.message && isReachable(repo, repo.branches.main, t.target)
    }),
    goal('detached', 'Visit an old commit in detached HEAD, then return to a branch', (s) => {
      const repo = projectRepo(s)
      return ran(s, /^\s*git (switch --detach|switch -d|checkout) [0-9a-f]{4,}|^\s*git (switch --detach|checkout) \S*[~^]/) && repo?.head.type === 'branch'
    }),
  ],
  solution: [
    'git log --oneline --graph --all',
    'git switch feature/forecast',
    'git rebase main',
    'git log --oneline --graph --all',
    'git switch main',
    'git merge feature/forecast',
    'git cherry-pick experiments~1',
    'git tag -a v1.0 -m "First release: cleaning and forecasting"',
    'git checkout v1.0~3',
    'cat README.md',
    'git switch main',
  ],
}

export const CHAPTER1: Mission[] = [hello, firstCommits, historyDetective, branchOut, undoEverything, rewriting]
