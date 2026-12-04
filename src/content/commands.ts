// The command cheat sheet: every command, flag, Dockerfile instruction and workflow key the simulation supports.
// Only what the handlers in src/sim/ really accept is listed. Demos (before/after) are run by the real engine, see demos.ts.
import type { MissionState, Step } from '../sim/missions/types'
import { README } from '../sim/project/files'
import { DOCKERFILE, DOCKERIGNORE } from '../sim/project/docker'
import { CI_FIRST, CI_PARALLEL, CI_PIPELINE } from '../sim/project/workflows'

/** Which start world a demo begins on (see demos.ts). */
export type DemoStart =
  /** Project files, no repository, git not configured yet. */
  | 'fresh'
  /** Project files, git configured, no repository yet. */
  | 'starter'
  /** Three commits on main (Chapter 1 end state). */
  | 'project'
  /** Tests, ruff config and fixed code committed (Chapter 3 end state). */
  | 'quality'
  /** `project` plus an SSH key registered on GitHub. */
  | 'connected'
  /** The project on GitHub as ada/weather-cleaner; main tracks origin/main. */
  | 'published'
  /** `quality` with a Dockerfile and Docker Desktop running. */
  | 'docker'
  /** `docker` plus a Docker Hub account for every person of the cast (ada, robin, kai, noor). */
  | 'registry'
  /** Chapter 3's project (tests, ruff) on GitHub as ada/weather-cleaner; main tracks origin/main. */
  | 'publishedQuality'
  /** `publishedQuality` plus Docker Hub accounts, for workflows that push images. */
  | 'pipeline'

export interface Demo {
  /** Label when a command has several demos ("Fast-forward"). */
  title?: string
  start: DemoStart
  /** Steps that must all succeed; the result is the "before" state. */
  setup: Step[]
  /** The command line to show. Its effect is the "after" state. A function computes it from the "before" state (e.g. a fresh access token). */
  run: string | ((before: MissionState) => string)
  /** Expected exit code of `run` (default 0). */
  exitCode?: number
  /** `git`: show graph and file states; `terminal`: only the output; `actions`: the workflow runs on GitHub (default `git`). */
  view?: 'git' | 'terminal' | 'actions'
  /** A file of the project to show next to the demo (read from the "before" state), e.g. `Dockerfile`. */
  showFile?: string
  /** One line under the demo: what to look at. */
  caption?: string
}

export interface CommandDoc {
  id: string
  group: string
  usage: string
  summary: string
  flags?: { flag: string; text: string }[]
  notes?: string[]
  /** Chapter id from chapters.ts. */
  chapter?: string
  demo?: Demo
  /** More demos for the same command (shown as tabs after `demo`). */
  extraDemos?: Demo[]
  /**
   * What a typed line must start with to belong to this entry (default: the leading words of `usage`).
   * Trailing flags (`git restore --staged`) may appear anywhere in the line; `a|b` accepts alternatives.
   */
  match?: string | string[]
}

// ---- demo building blocks ----

const edit = (path: string, text: (current: string) => string): Step => ({ edit: path, content: text })
const EDIT_README = edit('README.md', (t) => `${t}\n## Usage\n\nRun \`python src/clean.py\` to clean the readings.\n`)
const FORECAST = `def moving_average(values, window=3):\n    recent = values[-window:]\n    return sum(recent) / len(recent)\n`
const NEW_COMMIT: Step[] = [EDIT_README, 'git add README.md', 'git commit -m "docs: describe usage"']
/** A feature branch with one commit, then back on main. */
const FEATURE: Step[] = [
  'git switch -c feature/forecast',
  edit('src/forecast.py', () => FORECAST),
  'git add src/forecast.py',
  'git commit -m "feat: add moving average forecast"',
]
/** Main moves on while the feature branch waits. */
const MAIN_MOVED: Step[] = [edit('README.md', (t) => `${t}\n## Stations\n\nST01 to ST03.\n`), 'git add README.md', 'git commit -m "docs: list stations"']
const VENV: Step[] = ['python -m venv .venv', 'source .venv/bin/activate', 'pip install -r requirements.txt']
const BUGGY_CLEAN = edit('src/clean.py', (t) => t.replace('(value - 32) * 5 / 9', '(value - 32) * 9 / 5'))
const UNUSED_IMPORT = edit('src/clean.py', (t) => `import os\n${t}`)
const PRE_COMMIT_CONFIG = edit('.pre-commit-config.yaml', () => 'repos:\n  - repo: https://github.com/astral-sh/ruff-pre-commit\n    rev: v0.8.4\n    hooks:\n      - id: ruff\n      - id: ruff-format\n')
const BUILT: Step[] = ['docker build -t weather-cleaner .']
const COMPOSE_FILE: Step = edit('docker-compose.yml', () => 'services:\n  cleaner:\n    build: .\n    volumes:\n      - ./data:/app/data\n')
const ROBIN_PUSHES: Step = {
  github: { type: 'edit-file', repo: 'ada/weather-cleaner', branch: 'main', path: 'README.md', content: `${README}\n## Stations\n\nST01 to ST03.\n`, message: 'docs: list stations' },
  actor: 'robin',
}

/** A Dockerfile built into the image `demo`; the instruction under test is visible in the file and in what the image does. */
const dockerfile = (body: string): Step[] => [edit('Dockerfile', () => `FROM python:3.11-slim\n${body}\n`), 'docker build -t demo .']
const REQS_LAYER = 'WORKDIR /app\nCOPY requirements.txt .\n'
const SLEEPER: Step = 'docker run -d --name sleeper python:3.11-slim sleep infinity'
/** The `registry` start world already holds this token for ada (see demos.ts). */
const HUB_TOKEN: Step = { hub: { type: 'hub-create-token', name: 'pipeline-token', scope: 'read-write' }, actor: 'ada' }
/** Logs in with the write token the `registry` start world created (read from the state, never written in the source). */
const login = (s: MissionState) => `docker login -u ada -p ${s.world.registry.users.ada.tokens.find((t) => t.scope !== 'read')!.value}`
const HUB_LOGIN: Step[] = [{ command: login }]
const TAGGED: Step[] = [...BUILT, 'docker tag weather-cleaner ada/weather-cleaner:1.0']
/** Commits a workflow file; `git push` (the demo's command) then starts a run on GitHub. */
const workflow = (content: string): Step[] => [edit('.github/workflows/ci.yml', () => content), 'git add .', 'git commit -m "ci: add workflow"']
const CI_GATE = `${CI_PARALLEL}  gate:\n    needs: [test, lint-and-format]\n    runs-on: ubuntu-latest\n    steps:\n      - name: Everything passed\n        run: echo "checks passed"\n`
const CI_SECRET = CI_FIRST + '      - name: Show the secret\n        run: echo "token is ${{ secrets.DEMO_TOKEN }}"\n'
const SECRETS_FOR_PIPELINE: Step[] = [
  HUB_TOKEN,
  { github: { type: 'set-secret', repo: 'ada/weather-cleaner', name: 'DOCKERHUB_USERNAME', value: 'ada' }, actor: 'ada' },
  { github: (st) => ({ type: 'set-secret', repo: 'ada/weather-cleaner', name: 'DOCKERHUB_TOKEN', value: st.world.registry.users.ada.tokens[0].value }), actor: 'ada' },
]

const git = (summary: string): Pick<CommandDoc, 'chapter'> & { summary: string } => ({ chapter: 'git', summary })

/** All demos of an entry: the main one first. */
export const demosOf = (doc: CommandDoc): Demo[] => [...(doc.demo ? [doc.demo] : []), ...(doc.extraDemos ?? [])]

export const COMMAND_DOCS: CommandDoc[] = [
  // ---- Git: setup ----
  {
    id: 'git-version',
    group: 'Git: setup',
    usage: 'git --version',
    match: 'git --version',
    ...git('Prints the installed git version, which also proves git is installed.'),
    demo: { start: 'fresh', setup: [], run: 'git --version', view: 'terminal' },
  },
  {
    id: 'git-config',
    group: 'Git: setup',
    usage: 'git config [--global] <key> [<value>]',
    ...git('Reads or sets configuration such as the name and email stamped on every commit.'),
    flags: [
      { flag: '--global', text: 'applies to your user account, not just this repository' },
      { flag: '--local', text: 'applies to this repository only (the default when you are inside one)' },
      { flag: '--list, -l', text: 'prints every setting git can see' },
      { flag: '--unset', text: 'removes a setting' },
      { flag: '--get', text: 'prints one setting' },
    ],
    notes: [
      'Set user.name and user.email once with --global, before your first commit.',
      'pull.rebase decides how git pull combines diverged work: false merges, true rebases (git config --global pull.rebase false).',
    ],
    demo: { start: 'fresh', setup: ['git config --global user.name "Ada Lovelace"', 'git config --global user.email "ada@example.com"'], run: 'git config --list', view: 'terminal' },
  },
  {
    id: 'git-init',
    group: 'Git: setup',
    usage: 'git init',
    ...git('Turns the current folder into a repository by creating the hidden .git folder, the "brain" that stores the history.'),
    flags: [
      { flag: '--initial-branch, -b <name>', text: 'names the first branch (main)' },
      { flag: '--quiet, -q', text: 'prints nothing' },
    ],
    notes: ['Run it once per project, in the project folder. Look inside with ls .git: HEAD, objects and refs live there.'],
    demo: { start: 'starter', setup: [], run: 'git init', caption: 'Before there is no repository, afterwards the folder has an (empty) history.' },
  },

  // ---- Git: basics ----
  {
    id: 'git-status',
    group: 'Git: basics',
    usage: 'git status',
    ...git('Shows which files are modified, staged or untracked, and which branch you are on.'),
    flags: [
      { flag: '--short, -s', text: 'compact two-column output' },
      { flag: '--branch, -b', text: 'adds the branch line to --short' },
    ],
    notes: ['Run it often. It also suggests the command for the next step.'],
    demo: { start: 'project', setup: [EDIT_README, edit('notes.txt', () => 'todo\n')], run: 'git status', view: 'terminal' },
  },
  {
    id: 'git-add',
    group: 'Git: basics',
    usage: 'git add <file>',
    ...git('Moves changes from the working directory into the staging area, the draft of your next commit.'),
    flags: [
      { flag: '--all, -A', text: 'stages everything that changed, including new and deleted files (git add . does the same for the current folder)' },
      { flag: '--update, -u', text: 'stages changes to tracked files only' },
      { flag: '--force, -f', text: 'stages a file even though .gitignore lists it' },
      { flag: '--dry-run, -n', text: 'shows what would be staged' },
      { flag: '--verbose, -v', text: 'lists each file as it is staged' },
    ],
    notes: ['git add <dir>/ stages a whole folder.', 'Interactive staging (-p) is not supported in this simulation.', 'Keep secrets such as .env out of the index: list them in .gitignore first.'],
    demo: { start: 'project', setup: [EDIT_README], run: 'git add README.md', caption: 'The change moves from "not staged" to "staged".' },
  },
  {
    id: 'git-commit',
    group: 'Git: basics',
    usage: 'git commit -m "<message>"',
    ...git('Saves everything in the staging area as a new commit, a permanent save point in the history.'),
    flags: [
      { flag: '-m, --message <text>', text: 'takes the commit message from the command line' },
      { flag: '-a, --all', text: 'also stages every modified tracked file first (new files are not included)' },
      { flag: '--allow-empty', text: 'allows a commit without changes' },
      { flag: '--quiet, -q', text: 'prints less' },
      { flag: '--verbose, -v', text: 'accepted for compatibility' },
    ],
    notes: [
      'Commit after each logical, self-contained unit of work, not on a timer.',
      'Write messages like feat: add forecast, fix: correct unit conversion, docs: explain setup. Imperative mood, short subject.',
      'Without -m the simulation cannot open an editor, so always pass -m.',
    ],
    demo: { start: 'project', setup: [EDIT_README, 'git add README.md'], run: 'git commit -m "docs: describe usage"', caption: 'A new commit appears and the staging area is empty again.' },
  },
  {
    id: 'git-commit-amend',
    group: 'Git: basics',
    usage: 'git commit --amend [-m "<message>" | --no-edit]',
    ...git('Replaces the last commit with a corrected one: a better message, or a file you forgot.'),
    flags: [
      { flag: '-m <text>', text: 'sets the new message for the amended commit' },
      { flag: '--no-edit', text: 'keeps the old message (use after staging a forgotten file)' },
    ],
    notes: ['It rewrites history: only amend commits you have not pushed.'],
    match: 'git commit --amend',
    demo: { start: 'project', setup: NEW_COMMIT, run: 'git commit --amend -m "docs: describe how to run the cleaner"', caption: 'The last commit is replaced (new hash), not followed by another one.' },
  },
  {
    id: 'git-diff',
    group: 'Git: basics',
    usage: 'git diff [--staged] [<commit>] [-- <path>]',
    ...git('Shows line-by-line what changed: unstaged edits by default, staged edits with --staged.'),
    flags: [
      { flag: '--staged, --cached', text: 'compares the staging area with the last commit' },
      { flag: '--stat', text: 'one summary line per file' },
      { flag: '--name-only', text: 'lists only file names' },
      { flag: '--name-status', text: 'file names with A/M/D markers' },
    ],
    demo: { start: 'project', setup: [EDIT_README], run: 'git diff', view: 'terminal' },
  },
  {
    id: 'git-log',
    group: 'Git: basics',
    usage: 'git log [--oneline] [--graph] [-- <path>]',
    ...git('Lists the commits that lead to where you are, newest first.'),
    flags: [
      { flag: '--oneline', text: 'prints one line per commit' },
      { flag: '--graph', text: 'draws the branch structure' },
      { flag: '--all', text: 'includes every branch, not just the current one' },
      { flag: '--stat', text: 'shows changed files per commit' },
      { flag: '-p, --patch', text: 'shows the full diff of each commit' },
      { flag: '-n, --max-count <n>', text: 'limits the number of commits (git log -3 works too)' },
      { flag: '--since, --after <date>', text: 'only commits after a date, e.g. --since="1 day ago"' },
      { flag: '--until, --before <date>', text: 'only commits before a date' },
      { flag: '--author <name>', text: 'only commits by one author' },
      { flag: '--grep <text>', text: 'only commits whose message matches' },
      { flag: '-S<text>', text: 'pickaxe: commits that added or removed this text (finds when a line appeared)' },
      { flag: '--name-only', text: 'lists the files each commit touched' },
      { flag: '--reverse', text: 'oldest first' },
      { flag: '--first-parent', text: 'follows only the first parent of merges' },
      { flag: '--pretty, --format <fmt>', text: 'custom output format' },
    ],
    notes: ['Bug hunt: git log -p -- <file> or git log -S"text" finds the commit that introduced a change.'],
    demo: { start: 'project', setup: [], run: 'git log --oneline', view: 'terminal' },
  },
  {
    id: 'git-show',
    group: 'Git: basics',
    usage: 'git show [<commit>]',
    ...git('Shows one commit: its message, author and the changes it made. Defaults to the latest commit.'),
    flags: [
      { flag: '--stat', text: 'summary of changed files instead of the diff' },
      { flag: '--name-only', text: 'only the changed file names' },
      { flag: '--oneline', text: 'compact header' },
      { flag: '--no-patch, -s', text: 'hides the diff' },
    ],
    demo: { start: 'project', setup: [], run: 'git show --stat', view: 'terminal' },
  },
  {
    id: 'git-rm',
    group: 'Git: basics',
    usage: 'git rm [--cached] <file>',
    ...git('Removes a file from git, and from the disk too unless you pass --cached.'),
    flags: [
      { flag: '--cached', text: 'stops tracking the file but keeps it on disk (for a file that should have been ignored)' },
      { flag: '-r, --recursive', text: 'removes a folder' },
      { flag: '-f, --force', text: 'removes even with local changes' },
      { flag: '-q, --quiet', text: 'prints nothing' },
    ],
    notes: ['Committed a secret by mistake? Removing it later does not erase it from history.'],
    demo: { start: 'project', setup: [], run: 'git rm --cached data/raw_readings.csv', caption: 'The file stays on disk but git stops tracking it.' },
  },
  {
    id: 'git-mv',
    group: 'Git: basics',
    usage: 'git mv <from> <to>',
    ...git('Renames or moves a file and stages the change in one step.'),
    flags: [{ flag: '-f, --force', text: 'overwrites an existing target' }],
    demo: { start: 'project', setup: [], run: 'git mv README.md README.rst' },
  },

  // ---- Git: branches ----
  {
    id: 'git-branch',
    group: 'Git: branches',
    usage: 'git branch [<name>]',
    ...git('Lists branches, or creates a new one at the current commit without switching to it.'),
    flags: [
      { flag: '-d, --delete <name>', text: 'deletes a merged branch' },
      { flag: '-D <name>', text: 'deletes a branch even if it is not merged' },
      { flag: '-m, --move <old> <new>', text: 'renames a branch' },
      { flag: '-a, --all', text: 'also lists remote-tracking branches' },
      { flag: '-r, --remotes', text: 'lists remote-tracking branches only' },
      { flag: '-v, --verbose', text: 'shows the last commit of each branch' },
      { flag: '-vv', text: 'also shows each branch\'s upstream and how far ahead or behind it is, e.g. [origin/main: ahead 1, behind 2]' },
      { flag: '--show-current', text: 'prints the current branch name' },
      { flag: '--merged, --no-merged', text: 'filters by merged state' },
      { flag: '-u, --set-upstream-to <remote/branch>', text: 'makes the branch track a remote branch' },
      { flag: '--unset-upstream', text: 'stops tracking' },
    ],
    notes: ['Use descriptive names such as feature/forecast or docs/readme.'],
    demo: { start: 'project', setup: [], run: 'git branch feature/forecast', caption: 'A new label appears on the same commit.' },
    extraDemos: [{ start: 'published', setup: [...NEW_COMMIT], run: 'git branch -vv', view: 'terminal', title: 'Tracking with branch -vv', caption: 'The [origin/main: ahead 1] part says how far your branch is from its upstream.' }],
  },
  {
    id: 'git-switch',
    group: 'Git: branches',
    usage: 'git switch [-c] <branch>',
    ...git('Moves HEAD to another branch and updates the files to match.'),
    flags: [
      { flag: '-c, --create <name>', text: 'creates the branch and switches to it' },
      { flag: '-C <name>', text: 'creates or resets the branch, then switches' },
      { flag: '-d, --detach <commit>', text: 'checks out a commit without a branch (detached HEAD)' },
      { flag: '-f, --force, --discard-changes', text: 'throws away local changes while switching' },
    ],
    notes: ['If uncommitted changes would be overwritten, git refuses. Commit or stash first.', 'Commits made in a detached HEAD are lost once you leave unless you create a branch there.'],
    demo: { start: 'project', setup: [], run: 'git switch -c feature/forecast', caption: 'HEAD moves to the new branch.' },
  },
  {
    id: 'git-checkout',
    group: 'Git: branches',
    usage: 'git checkout <branch | commit>',
    ...git('The older all-in-one command: switches branches or checks out a commit. Prefer switch and restore.'),
    flags: [
      { flag: '-b <name>', text: 'creates the branch and switches to it' },
      { flag: '--detach', text: 'checks out a commit without a branch' },
      { flag: '-f, --force', text: 'throws away local changes' },
    ],
    notes: ['git checkout <hash> puts you in detached HEAD.'],
    demo: { start: 'project', setup: ['git branch feature/forecast'], run: 'git checkout feature/forecast' },
  },
  {
    id: 'git-merge',
    group: 'Git: branches',
    usage: 'git merge <branch>',
    ...git('Brings another branch into the current one. If the current branch has not moved, git just slides the label forward (fast-forward).'),
    flags: [
      { flag: '--no-ff', text: 'always creates a merge commit, even when a fast-forward is possible' },
      { flag: '--ff-only', text: 'refuses unless a fast-forward is possible' },
      { flag: '--squash', text: 'stages the combined changes without recording a merge' },
      { flag: '-m <text>', text: 'message for the merge commit' },
      { flag: '--no-edit', text: 'accepts the default merge message' },
      { flag: '--abort', text: 'gives up on a conflicted merge' },
      { flag: '--continue', text: 'finishes a merge after you resolved the conflicts' },
      { flag: '--quit', text: 'forgets the merge in progress but keeps the files' },
    ],
    notes: [
      'Run it on the branch that should receive the changes: switch to main, then git merge feature.',
      'Conflict workflow: edit the files to their final state (remove the <<<<<<< ======= >>>>>>> markers), git add, git commit, then delete the branch.',
    ],
    demo: { title: 'Fast-forward', start: 'project', setup: [...FEATURE, 'git switch main'], run: 'git merge feature/forecast', caption: 'main had no new commits, so its label simply moves forward.' },
    extraDemos: [
      { title: 'Merge commit', start: 'project', setup: [...FEATURE, 'git switch main', ...MAIN_MOVED], run: 'git merge feature/forecast --no-edit', caption: 'Both branches moved, so git creates a merge commit with two parents.' },
    ],
  },
  {
    id: 'git-rebase',
    group: 'Git: branches',
    usage: 'git rebase <branch>',
    ...git('Replays your commits on top of another branch, giving a straight line of history instead of a merge commit.'),
    flags: [
      { flag: '--continue', text: 'carries on after you resolved a conflict' },
      { flag: '--skip', text: 'drops the commit that conflicts' },
      { flag: '--abort', text: 'goes back to before the rebase' },
      { flag: '--quit', text: 'stops but keeps the current state' },
    ],
    notes: ['The replayed commits get new hashes. Never rebase commits others already pulled.', 'Interactive rebase (-i) is not supported in this simulation.'],
    demo: { start: 'project', setup: [...FEATURE, 'git switch main', ...MAIN_MOVED, 'git switch feature/forecast'], run: 'git rebase main', caption: 'The feature commit is copied on top of main (new hash).' },
  },
  {
    id: 'git-cherry-pick',
    group: 'Git: branches',
    usage: 'git cherry-pick <commit>',
    ...git('Copies one commit from anywhere onto the current branch, as a new commit.'),
    flags: [
      { flag: '-x', text: 'adds a "cherry picked from" line to the message' },
      { flag: '--no-edit', text: 'keeps the original message' },
      { flag: '-m, --mainline <n>', text: 'which parent to use when picking a merge commit' },
      { flag: '--continue, --skip, --abort, --quit', text: 'handle a conflicted pick' },
    ],
    notes: ['Handy for a hotfix that must land on main without the rest of a branch.'],
    demo: { start: 'project', setup: [...FEATURE, 'git switch main'], run: 'git cherry-pick feature/forecast', caption: 'The commit is copied: same changes, new hash.' },
  },
  {
    id: 'git-tag',
    group: 'Git: branches',
    usage: 'git tag [-a] <name> [-m "<message>"]',
    ...git('Puts a permanent, human-readable name on a commit, typically a release such as v1.0.'),
    flags: [
      { flag: '-a, --annotate', text: 'creates an annotated tag with a message and author' },
      { flag: '-m <text>', text: 'sets the tag message and makes the tag annotated' },
      { flag: '-d, --delete <name>', text: 'deletes a tag' },
      { flag: '-l, --list', text: 'lists tags' },
      { flag: '-f, --force', text: 'moves an existing tag' },
    ],
    notes: ['git push does not send tags. Use git push origin <tag> or git push --tags.'],
    demo: { start: 'project', setup: [], run: 'git tag -a v1.0 -m "First release"', caption: 'A tag label is attached to the commit.' },
  },

  // ---- Git: undo ----
  {
    id: 'git-restore',
    group: 'Git: undo',
    usage: 'git restore <file>',
    ...git('Throws away uncommitted edits to a file and brings back the last committed version.'),
    flags: [
      { flag: '--staged, -S', text: 'unstage instead (see below)' },
      { flag: '--worktree, -W', text: 'restore the working directory (the default)' },
      { flag: '--source, -s <commit>', text: 'restore from a specific commit instead of HEAD' },
    ],
    notes: ['Irreversible for uncommitted work: there is nothing to recover it from.'],
    demo: { start: 'project', setup: [EDIT_README], run: 'git restore README.md', caption: 'The edit is gone from the working directory.' },
  },
  {
    id: 'git-restore-staged',
    group: 'Git: undo',
    usage: 'git restore --staged <file>',
    ...git('Unstages a file: it leaves the staging area but your edits stay in the working directory.'),
    match: 'git restore --staged|-S',
    demo: { start: 'project', setup: [EDIT_README, 'git add README.md'], run: 'git restore --staged README.md', caption: 'Staging moves back; the edit itself is kept.' },
  },
  {
    id: 'git-reset',
    group: 'Git: undo',
    usage: 'git reset [--soft | --mixed | --hard] <commit>',
    ...git('Moves the current branch to another commit, e.g. HEAD~1 to undo the last commit. The flag decides what happens to your changes.'),
    flags: [
      { flag: '--soft', text: 'moves the branch only: the undone changes stay staged' },
      { flag: '--mixed', text: 'the default: moves the branch and unstages, the changes stay in your files' },
      { flag: '--hard', text: 'moves the branch and discards the changes completely' },
      { flag: '--quiet, -q', text: 'prints less' },
    ],
    notes: [
      'Only for commits that exist only on your machine. For anything pushed, use git revert.',
      'HEAD~1 is the commit before HEAD, HEAD~3 goes three back.',
      'Reset --hard by mistake? git reflog shows the old commit, git reset --hard <hash> brings it back.',
    ],
    demo: { title: '--soft', start: 'project', setup: NEW_COMMIT, run: 'git reset --soft HEAD~1', caption: 'The commit is gone, its changes are still staged.' },
    extraDemos: [
      { title: '--mixed', start: 'project', setup: NEW_COMMIT, run: 'git reset HEAD~1', caption: 'The commit is gone, its changes are back in the working directory.' },
      { title: '--hard', start: 'project', setup: NEW_COMMIT, run: 'git reset --hard HEAD~1', caption: 'The commit and its changes are gone (the dotted commit is only in the reflog).' },
    ],
  },
  {
    id: 'git-revert',
    group: 'Git: undo',
    usage: 'git revert <commit>',
    ...git('Records a new commit that undoes an earlier one. History is kept, so it is safe for shared branches.'),
    flags: [
      { flag: '--no-edit', text: 'keeps the generated message' },
      { flag: '-m, --mainline <n>', text: 'which parent to keep when reverting a merge' },
      { flag: '--continue, --skip, --abort, --quit', text: 'handle a conflicted revert' },
    ],
    notes: ['Reset edits a draft, revert corrects a published article: use revert once the commit has been shared.'],
    demo: { start: 'project', setup: NEW_COMMIT, run: 'git revert HEAD --no-edit', caption: 'The bad commit stays; a new commit undoes it.' },
  },
  {
    id: 'git-stash',
    group: 'Git: undo',
    usage: 'git stash [push | list | show | apply | drop | clear]',
    ...git('Parks your unfinished changes in a drawer so the working directory is clean again.'),
    flags: [
      { flag: '-u, --include-untracked', text: 'also stashes new files' },
      { flag: '-m, --message <text>', text: 'names the stash' },
      { flag: '--keep-index', text: 'leaves staged changes in place' },
      { flag: 'list', text: 'shows all stashes' },
      { flag: 'show', text: 'shows what a stash contains' },
      { flag: 'apply', text: 'restores a stash and keeps it' },
      { flag: 'drop, clear', text: 'deletes one or all stashes' },
    ],
    notes: ['Typical use: an urgent fix on another branch while your current work is unfinished.'],
    demo: { start: 'project', setup: [EDIT_README], run: 'git stash', caption: 'The working directory is clean again; the edit sits in the stash.' },
  },
  {
    id: 'git-stash-pop',
    group: 'Git: undo',
    usage: 'git stash pop',
    ...git('Brings the latest stash back into your working directory and removes it from the stash list.'),
    match: 'git stash pop',
    flags: [{ flag: '--index', text: 'restores the staged state too' }],
    notes: ['If the stashed changes conflict with new work, you get conflict markers like in a merge.'],
    demo: { start: 'project', setup: [EDIT_README, 'git stash'], run: 'git stash pop' },
  },
  {
    id: 'git-reflog',
    group: 'Git: undo',
    usage: 'git reflog',
    ...git('Lists every place HEAD has been, including commits no branch points to any more. The safety net after a mistake.'),
    flags: [{ flag: '-n, --max-count <n>', text: 'limits the number of entries' }],
    notes: ['Found the lost commit? git reset --hard <hash> brings it back.'],
    demo: { start: 'project', setup: [...NEW_COMMIT, 'git reset --hard HEAD~1'], run: 'git reflog', view: 'terminal' },
  },

  // ---- Git: remotes ----
  {
    id: 'git-remote',
    group: 'Git: remotes',
    usage: 'git remote [-v | add | remove | rename | set-url | get-url | show]',
    chapter: 'github',
    summary: 'Lists and manages the named links from your repository to copies on GitHub.',
    flags: [
      { flag: '-v, --verbose', text: 'shows the URLs' },
      { flag: 'add <name> <url>', text: 'adds a remote (conventionally origin)' },
      { flag: 'remove, rm <name>', text: 'deletes a remote' },
      { flag: 'rename <old> <new>', text: 'renames a remote' },
      { flag: 'set-url <name> <url>', text: 'changes the URL' },
      { flag: 'get-url <name>', text: 'prints the URL' },
      { flag: 'show <name>', text: 'asks the server about the remote: its branches and how your local branches relate to them' },
    ],
    notes: ['After forking, add the original as upstream: git remote add upstream <url>.'],
    demo: { start: 'published', setup: [], run: 'git remote -v', view: 'terminal' },
      },
  {
    id: 'git-remote-add',
    group: 'Git: remotes',
    usage: 'git remote add origin <ssh-url>',
    chapter: 'github',
    summary: 'Connects a local project to an empty GitHub repository so you can push it (Workflow A: publish what you already have).',
    notes: ['Create the GitHub repository empty (no README, no .gitignore), otherwise the histories conflict.', 'For new projects it is easier to create the repo on GitHub first and git clone it.'],
    match: 'git remote add',
    demo: { start: 'connected', setup: [], run: 'git remote add origin git@github.com:ada/weather-cleaner.git && git remote -v', view: 'terminal' },
  },
  {
    id: 'git-remote-show',
    group: 'Git: remotes',
    usage: 'git remote show origin',
    chapter: 'github',
    summary: 'Contacts the remote and reports its branches (tracked, new or stale), what git pull will merge and where git push will send each branch.',
    notes: ['It is the only remote command that talks to the server, so it needs access.', 'In the push section, "local out of date" means the server has commits you do not have: fetch or pull first.', 'git branch -vv shows the same ahead and behind counts without asking the server.'],
    match: 'git remote show',
    demo: { start: 'published', setup: [...FEATURE, 'git push -u origin feature/forecast', 'git switch main', ROBIN_PUSHES], run: 'git remote show origin', view: 'terminal', caption: 'The server has a commit your main lacks, so the push line says local out of date.' },
  },
  {
    id: 'git-clone',
    group: 'Git: remotes',
    usage: 'git clone <url> [<folder>]',
    chapter: 'github',
    summary: 'Copies a GitHub repository to your laptop, with the remote and branch tracking already configured.',
    flags: [
      { flag: '-b, --branch <name>', text: 'checks out this branch instead of the default' },
      { flag: '-q, --quiet', text: 'prints nothing' },
    ],
    notes: ['The SSH URL (git@github.com:user/repo.git) needs a key registered on GitHub. HTTPS URLs are read-only here.'],
    demo: { start: 'published', setup: ['cd ..'], run: 'git clone git@github.com:ada/weather-cleaner.git weather-copy', view: 'terminal' },
  },
  {
    id: 'git-fetch',
    group: 'Git: remotes',
    usage: 'git fetch [<remote>]',
    chapter: 'github',
    summary: 'Downloads new commits from GitHub into your remote-tracking branches (origin/main) without touching your own branches or files.',
    flags: [
      { flag: '--all', text: 'fetches every remote' },
      { flag: '--prune, -p', text: 'forgets remote branches that were deleted on GitHub' },
      { flag: '--quiet, -q', text: 'prints less' },
      { flag: '--verbose, -v', text: 'prints more' },
    ],
    notes: ['fetch is the safe look; pull = fetch + merge.'],
    demo: { start: 'published', setup: [ROBIN_PUSHES], run: 'git fetch', caption: 'origin/main moves ahead; your main and your files stay put.' },
  },
  {
    id: 'git-pull',
    group: 'Git: remotes',
    usage: 'git pull [<remote> <branch>]',
    chapter: 'github',
    summary: 'Fetches new commits and combines them with your current branch. Do it before you start working.',
    flags: [
      { flag: '--rebase, -r', text: 'replays your commits on top instead of merging' },
      { flag: '--no-rebase', text: 'merges (a merge commit if both sides moved)' },
      { flag: '--ff-only', text: 'refuses unless a fast-forward is possible' },
      { flag: '--ff, --no-ff', text: 'allows or forbids fast-forward' },
      { flag: '--quiet, -q', text: 'prints less' },
    ],
    notes: [
      'If your work and the remote have diverged, git asks you to choose merge, rebase or ff-only. For teams, merge is the recommended default: git config --global pull.rebase false.',
      'Conflicts after a pull are normal: resolve, git add, git commit, git push.',
    ],
    demo: { start: 'published', setup: [ROBIN_PUSHES], run: 'git pull', caption: "Robin's commit arrives and main moves forward." },
  },
  {
    id: 'git-push',
    group: 'Git: remotes',
    usage: 'git push [-u <remote> <branch>]',
    chapter: 'github',
    summary: 'Uploads your commits to GitHub. Push when a logical change is done.',
    flags: [
      { flag: '-u, --set-upstream', text: 'remembers the branch so later git push and git pull need no arguments' },
      { flag: '--force, -f', text: 'overwrites the remote branch (dangerous)' },
      { flag: '--force-with-lease', text: 'overwrites only if nobody else pushed meanwhile' },
      { flag: '--delete, -d', text: 'deletes a remote branch' },
      { flag: '--tags', text: 'also pushes your tags' },
      { flag: '--dry-run, -n', text: 'shows what would be pushed' },
      { flag: '--quiet, -q / --verbose, -v', text: 'less or more output' },
    ],
    notes: ['Rejected with "fetch first"? Somebody pushed before you: git pull, resolve, push again.', 'After pushing a feature branch, GitHub offers "Compare & pull request".'],
    demo: { start: 'published', setup: NEW_COMMIT, run: 'git push', caption: 'origin/main catches up with main.' },
  },

  // ---- Shell ----
  { id: 'pwd', group: 'Shell', usage: 'pwd', summary: 'Prints the folder you are in.', demo: { start: 'project', setup: [], run: 'pwd', view: 'terminal' } },
  {
    id: 'ls',
    group: 'Shell',
    usage: 'ls [-a] [-l] [<path>]',
    summary: 'Lists the files in a folder.',
    flags: [
      { flag: '-a', text: 'includes hidden files such as .git and .gitignore' },
      { flag: '-A', text: 'hidden files without . and ..' },
      { flag: '-l', text: 'long format with permissions and sizes' },
    ],
    notes: ['ls .git shows the repository internals: HEAD, objects, refs.', 'ls ~/.ssh shows your SSH keys.'],
    demo: { start: 'project', setup: [], run: 'ls -a', view: 'terminal' },
  },
  {
    id: 'cd',
    group: 'Shell',
    usage: 'cd <folder>',
    summary: 'Changes the current folder. cd .. goes up, cd - goes back, cd alone goes home.',
    demo: { start: 'project', setup: [], run: 'cd src && pwd', view: 'terminal' },
  },
  { id: 'cat', group: 'Shell', usage: 'cat <file>', summary: 'Prints a file to the terminal.', notes: ['cat .git/HEAD shows which branch HEAD points to.'], demo: { start: 'project', setup: [], run: 'cat .gitignore', view: 'terminal' } },
  {
    id: 'mkdir',
    group: 'Shell',
    usage: 'mkdir [-p] <folder>',
    summary: 'Creates a folder.',
    flags: [{ flag: '-p', text: 'also creates missing parent folders and does not fail if it exists' }],
    demo: { start: 'project', setup: [], run: 'mkdir -p reports/2024 && ls reports', view: 'terminal' },
  },
  {
    id: 'touch',
    group: 'Shell',
    usage: 'touch <file>',
    summary: 'Creates an empty file.',
    demo: { start: 'project', setup: [], run: 'touch notes.txt', caption: 'A new empty file appears as untracked.' },
  },
  {
    id: 'rm',
    group: 'Shell',
    usage: 'rm [-r] [-f] <path>',
    summary: 'Deletes a file or folder from disk. There is no trash can.',
    flags: [
      { flag: '-r', text: 'deletes folders and their content' },
      { flag: '-f', text: 'no error if the file does not exist' },
    ],
    notes: ['git rm also stops git tracking the file; plain rm leaves that to git add or git commit -a.'],
    demo: { start: 'project', setup: [], run: 'rm README.md', caption: 'The file is gone from disk; git now sees it as deleted but not yet staged.' },
  },
  {
    id: 'mv',
    group: 'Shell',
    usage: 'mv <from> <to>',
    summary: 'Moves or renames a file or folder.',
    demo: { start: 'project', setup: [], run: 'mv README.md NOTES.md', caption: 'Git sees a deleted file and a new untracked one until you stage both.' },
  },
  {
    id: 'echo',
    group: 'Shell',
    usage: 'echo <text> [> <file>]',
    summary: 'Prints text. With > it writes the text into a file, with >> it appends.',
    notes: ['Commands can be chained: && runs the next one only on success, || only on failure, ; always.'],
    demo: { start: 'project', setup: [], run: 'echo "note" >> README.md && cat README.md', view: 'terminal' },
  },
  { id: 'clear', group: 'Shell', usage: 'clear', summary: 'Clears the terminal screen.' },
  {
    id: 'whoami',
    group: 'Shell',
    usage: 'whoami',
    summary: 'Prints the current user name.',
    demo: { start: 'project', setup: [], run: 'whoami', view: 'terminal' },
  },
  {
    id: 'editor',
    group: 'Shell',
    usage: 'code <file>  (also nano, vim, vi, open)',
    summary: 'Opens a file in the built-in editor. All of these names do the same thing.',
    notes: ['Edits are saved from the editor; files you create there appear as untracked in git status.'],
    match: 'code',
  },
  { id: 'open-docker', group: 'Shell', usage: 'open -a Docker', summary: 'Starts Docker Desktop, the engine behind docker commands.', match: 'open -a', notes: ['Without it docker commands fail with "Cannot connect to the Docker daemon".'], chapter: 'docker' },

  // ---- SSH ----
  {
    id: 'ssh-keygen',
    group: 'SSH',
    usage: 'ssh-keygen -t ed25519 -C "<email>"',
    match: 'ssh-keygen',
    chapter: 'github',
    summary: 'Creates a key pair: a private key that stays on your laptop and a public key (.pub) you give to GitHub.',
    flags: [
      { flag: '-t <type>', text: 'chooses the key type (ed25519 is the modern choice)' },
      { flag: '-C <comment>', text: 'adds a label inside the key, usually your email' },
      { flag: '-f <file>', text: 'where to store the key' },
    ],
    notes: ['Add the public key in GitHub, Settings, SSH keys. Never share the private key.', 'ls ~/.ssh lists existing keys first.'],
    demo: { start: 'project', setup: [], run: 'ssh-keygen -t ed25519 -C "ada@example.com" && ls ~/.ssh', view: 'terminal' },
  },
  {
    id: 'ssh',
    group: 'SSH',
    usage: 'ssh -T git@github.com',
    match: 'ssh',
    chapter: 'github',
    summary: 'Tests the connection to GitHub with your key. Success says "Hi <user>! You\'ve successfully authenticated".',
    notes: ['Exit code 1 here is normal for the success message; a "Permission denied (publickey)" means the key is not registered.'],
    demo: { start: 'connected', setup: [], run: 'ssh -T git@github.com', view: 'terminal', exitCode: 1 },
  },

  // ---- Python & environments ----
  {
    id: 'python',
    group: 'Python & environments',
    usage: 'python <file.py> | python -c "<code>"',
    chapter: 'quality',
    summary: 'Runs a Python file or a one-line snippet in the simulated interpreter, with real tracebacks.',
    flags: [
      { flag: '--version, -V', text: 'prints the Python version' },
      { flag: '-c <code>', text: 'runs code given on the command line' },
      { flag: '-m <module>', text: 'runs pytest, pip, ruff or venv as a module' },
    ],
    notes: ['python3 works the same.', 'The project scripts take --input/--output (clean.py) and --station/--data (forecast.py).', 'Code the simulator cannot run (pandas, classes, file I/O) is reported as not simulated.'],
    demo: { start: 'quality', setup: [], run: 'python -c "print(sum([1, 2, 3]) / 3)"', view: 'terminal' },
  },
  {
    id: 'venv',
    group: 'Python & environments',
    usage: 'python -m venv .venv',
    chapter: 'quality',
    summary: 'Creates an isolated Python environment in the .venv folder, so project packages do not mix with others.',
    match: 'python -m venv',
    notes: ['Activate it with source .venv/bin/activate. The prompt then shows (.venv).', '.venv/ belongs in .gitignore.'],
    demo: { start: 'quality', setup: [], run: 'python -m venv .venv && ls -a', view: 'terminal' },
  },
  {
    id: 'source',
    group: 'Python & environments',
    usage: 'source .venv/bin/activate  (or: . .venv/bin/activate)',
    match: 'source',
    chapter: 'quality',
    summary: 'Activates a virtual environment: pip and python now use it. deactivate leaves it again.',
    notes: ['deactivate returns to the base environment.'],
  },
  {
    id: 'pip-install',
    group: 'Python & environments',
    usage: 'pip install <package> | pip install -r requirements.txt',
    chapter: 'quality',
    summary: 'Installs packages into the active environment, or everything listed in a requirements file.',
    flags: [
      { flag: '-r, --requirement <file>', text: 'installs from a requirements file' },
      { flag: '--upgrade, -U', text: 'upgrades to the newest version' },
      { flag: '--no-cache-dir, -q, --quiet', text: 'accepted; no visible effect here' },
      { flag: '--user', text: 'installs into your user folder' },
      { flag: '--prefix <dir>', text: 'installs into another folder' },
    ],
    notes: ['A typo such as panda (instead of pandas) fails with "No matching distribution found", locally and in CI.', 'pytest, ruff and pre-commit exist only after they are installed in the active environment.', 'pip3 works the same.'],
    demo: { start: 'quality', setup: ['python -m venv .venv', 'source .venv/bin/activate'], run: 'pip install -r requirements.txt', view: 'terminal' },
  },
  {
    id: 'pip-other',
    group: 'Python & environments',
    usage: 'pip list | pip freeze | pip uninstall <package>',
    chapter: 'quality',
    summary: 'Shows installed packages (list), prints them in requirements format (freeze), or removes one.',
    match: 'pip',
    flags: [{ flag: '--version, -V', text: 'prints the pip version' }],
    demo: { start: 'quality', setup: [...VENV], run: 'pip list', view: 'terminal' },
  },
  {
    id: 'conda',
    group: 'Python & environments',
    usage: 'conda create -n <name> | activate | install | env list | list',
    match: 'conda',
    chapter: 'quality',
    summary: 'The conda alternative to venv: named environments managed by conda.',
    flags: [
      { flag: 'create -n, --name <name>', text: 'creates an environment' },
      { flag: '-y, --yes', text: 'skips the confirmation prompt' },
      { flag: 'activate <name>, deactivate', text: 'enters and leaves an environment' },
      { flag: 'install <package>', text: 'installs into the active environment' },
      { flag: 'env list', text: 'lists environments; the active one has a star' },
    ],
    demo: { start: 'quality', setup: [], run: 'conda create -n weather python=3.11 -y && conda env list', view: 'terminal' },
  },
  { id: 'deactivate', group: 'Python & environments', usage: 'deactivate', chapter: 'quality', summary: 'Leaves the active virtual environment.', match: 'deactivate' },

  // ---- Testing & linting ----
  {
    id: 'pytest',
    group: 'Testing & linting',
    usage: 'pytest [-v] [-k "<expr>"] [-x] [<path>]',
    chapter: 'quality',
    summary: 'Finds tests (tests/test_*.py, functions test_*) and runs them. A plain assert is enough; failures show expected versus actual values.',
    flags: [
      { flag: '-v, --verbose', text: 'prints one line per test' },
      { flag: '-q, --quiet', text: 'less output' },
      { flag: '-x, --exitfirst', text: 'stops at the first failure' },
      { flag: '-k <expression>', text: 'runs tests whose name matches, with and / or / not' },
      { flag: '--cov=<package>', text: 'measures coverage (needs pytest-cov)' },
      { flag: '--cov-report=term-missing', text: 'lists the lines no test ever ran' },
      { flag: '-s, --tb=…, -ra, -rA', text: 'accepted; no visible effect here' },
    ],
    notes: [
      'Install it first: pip install pytest (it is in requirements.txt). python -m pytest works too.',
      '@pytest.fixture shares setup, @pytest.mark.parametrize runs one test with many inputs, skip and xfail mark tests.',
      'Tests that need pandas are reported as "not simulated", never as passed.',
    ],
    demo: { title: 'Passing', start: 'quality', setup: VENV, run: 'pytest -v', view: 'terminal' },
    extraDemos: [{ title: 'Failing', start: 'quality', setup: [...VENV, BUGGY_CLEAN], run: 'pytest -q', exitCode: 1, view: 'terminal' }],
  },
  {
    id: 'ruff-check',
    group: 'Testing & linting',
    usage: 'ruff check [<path>]',
    match: ['ruff check', 'ruff'],
    chapter: 'quality',
    summary: 'Lints Python files: unused imports, undefined names, stray print calls and more, each with a rule code and location.',
    flags: [
      { flag: '--fix', text: 'applies the safe automatic fixes (e.g. removes unused imports)' },
      { flag: '--unsafe-fixes', text: 'also applies fixes that may change behaviour' },
      { flag: '--no-fix', text: 'never fixes, even if pyproject.toml asks to' },
      { flag: '--select <codes>', text: 'checks only these rules, e.g. E,F,I' },
      { flag: '--extend-select <codes>', text: 'adds rules to the selection' },
      { flag: '--ignore <codes>', text: 'skips these rules' },
      { flag: '--line-length <n>', text: 'sets the E501 limit' },
    ],
    notes: [
      'Choose rules in pyproject.toml: [tool.ruff.lint] select = ["E", "F", "I", "T20"].',
      'Silence a line deliberately with # noqa: F841, sparingly.',
      'ruff rule F401 explains a rule; ruff rule --all lists them. ruff --version prints the version.',
      'Exit code 1 means violations were found, which fails a CI step.',
    ],
    demo: { title: 'Find', start: 'quality', setup: [...VENV, UNUSED_IMPORT], run: 'ruff check .', exitCode: 1, view: 'terminal' },
    extraDemos: [{ title: '--fix', start: 'quality', setup: [...VENV, UNUSED_IMPORT], run: 'ruff check . --fix', view: 'terminal' }],
  },
  {
    id: 'ruff-rule',
    group: 'Testing & linting',
    usage: 'ruff rule <CODE> | ruff rule --all',
    chapter: 'quality',
    summary: 'Explains what a lint rule checks and why, e.g. ruff rule F841.',
    match: 'ruff rule',
    demo: { start: 'quality', setup: VENV, run: 'ruff rule F401', view: 'terminal' },
  },
  {
    id: 'ruff-format',
    group: 'Testing & linting',
    usage: 'ruff format [--check | --diff] [<path>]',
    chapter: 'quality',
    summary: 'Rewrites Python files into one consistent style (quotes, spacing, line breaks).',
    flags: [
      { flag: '--check', text: 'changes nothing and fails if a file would change (for CI)' },
      { flag: '--diff', text: 'shows what would change without writing' },
    ],
    notes: ['ruff format . --check is the CI-friendly form: exit code only.'],
    demo: { start: 'quality', setup: [...VENV, edit('src/clean.py', (t) => t.replace('(value - 32) * 5 / 9', '(value-32)*5/9').replace(/"/g, "'"))], run: 'ruff format .', view: 'terminal' },
  },
  {
    id: 'pre-commit',
    group: 'Testing & linting',
    usage: 'pre-commit install | run [--all-files]',
    match: 'pre-commit',
    chapter: 'quality',
    summary: 'Runs checks (ruff, ruff-format) automatically before every git commit and blocks the commit if one fails.',
    flags: [
      { flag: 'install', text: 'adds the hook to this repository' },
      { flag: 'uninstall', text: 'removes it' },
      { flag: 'run', text: 'runs the hooks on the staged Python files now' },
      { flag: '--all-files, -a', text: 'runs on every tracked Python file' },
    ],
    notes: ['The hooks come from .pre-commit-config.yaml. Install pre-commit with pip first.'],
    demo: { start: 'quality', setup: [...VENV, 'pip install pre-commit', PRE_COMMIT_CONFIG, 'pre-commit install', UNUSED_IMPORT, 'git add .'], run: 'git commit -m "feat: oops"', view: 'terminal', exitCode: 1, title: 'Blocks a bad commit', caption: 'The hook runs ruff on the staged files; the commit is refused until it passes.' },
    extraDemos: [{ start: 'quality', setup: [...VENV, 'pip install pre-commit', PRE_COMMIT_CONFIG, UNUSED_IMPORT], run: 'pre-commit run --all-files', view: 'terminal', exitCode: 1, title: 'Run it now' }],
  },

  // ---- Docker ----
  {
    id: 'docker-build',
    group: 'Docker',
    usage: 'docker build -t <name> .',
    chapter: 'docker',
    summary: 'Builds an image from the Dockerfile in a folder (the build context). Each instruction becomes a layer.',
    flags: [
      { flag: '-t, --tag <name[:tag]>', text: 'names the image' },
      { flag: '-f, --file <path>', text: 'uses a Dockerfile with another name or place' },
      { flag: '--no-cache', text: 'ignores the layer cache and rebuilds everything' },
      { flag: '--target <stage>', text: 'stops at a stage of a multi-stage build' },
      { flag: '--build-arg <KEY=value>', text: 'sets a build argument (ARG)' },
      { flag: '--quiet, -q', text: 'prints only the image id' },
      { flag: '--pull, --rm, --progress, --platform', text: 'accepted; no visible effect here' },
    ],
    notes: [
      'Layers whose instruction and inputs did not change come from the cache (CACHED). Copy requirements.txt and install before copying the code so code edits do not reinstall everything.',
      'docker buildx build and docker image build do the same here. --push and --output are not supported: use docker push.',
      'The engine must be running (open -a Docker).',
    ],
    demo: { start: 'docker', setup: [], run: 'docker build -t weather-cleaner .', view: 'terminal' },
  },
  {
    id: 'docker-run',
    group: 'Docker',
    usage: 'docker run [options] <image> [<command>]',
    chapter: 'docker',
    summary: 'Creates a container from an image and starts it. Output written inside the container is lost with it unless you mount a volume.',
    flags: [
      { flag: '--rm', text: 'removes the container when it exits' },
      { flag: '-it', text: 'opens an interactive terminal, e.g. for a shell inside the container' },
      { flag: '-d, --detach', text: 'runs in the background' },
      { flag: '-v, --volume <host:container>', text: 'mounts a folder, e.g. "$(pwd)/data:/app/data" (add :ro for read-only)' },
      { flag: '-p, --publish <host:container>', text: 'publishes a port' },
      { flag: '-e, --env <KEY=value>', text: 'sets an environment variable' },
      { flag: '--name <name>', text: 'names the container' },
      { flag: '-w, --workdir <dir>', text: 'working directory inside the container' },
      { flag: '--entrypoint <cmd>', text: 'replaces the image entrypoint' },
      { flag: '-u, --user <user>', text: 'runs as another user' },
      { flag: '--restart, --hostname, --platform, --label, --init, --pull', text: 'accepted; limited or no effect' },
    ],
    notes: ['Anything after the image name replaces the default CMD: docker run weather-cleaner python src/forecast.py --station ST01.', 'Not supported here: --mount, --network, --env-file.'],
    demo: { start: 'docker', setup: BUILT, run: 'docker run weather-cleaner', view: 'terminal' },
  },
  {
    id: 'docker-ps',
    group: 'Docker',
    usage: 'docker ps [-a]',
    chapter: 'docker',
    summary: 'Lists running containers. With -a it includes stopped ones, with their exit codes.',
    flags: [
      { flag: '-a, --all', text: 'includes stopped containers' },
      { flag: '-q, --quiet', text: 'prints only ids' },
      { flag: '-l, --latest', text: 'only the latest container' },
      { flag: '-n, --last <n>', text: 'the last n containers' },
      { flag: '--no-trunc', text: 'full ids' },
    ],
    notes: ['docker container ls is the same command. --format and --size are not supported.'],
    demo: { start: 'docker', setup: [...BUILT, 'docker run weather-cleaner'], run: 'docker ps -a', view: 'terminal' },
  },
  {
    id: 'docker-images',
    group: 'Docker',
    usage: 'docker images',
    chapter: 'docker',
    summary: 'Lists the images on this machine with tag and size.',
    flags: [
      { flag: '-a, --all', text: 'includes intermediate images' },
      { flag: '-q, --quiet', text: 'prints only ids' },
      { flag: '--no-trunc', text: 'full ids' },
    ],
    notes: ['docker image ls is the same. --format, --filter and --digests are not supported.'],
    demo: { start: 'docker', setup: BUILT, run: 'docker images', view: 'terminal' },
  },
  {
    id: 'docker-logs',
    group: 'Docker',
    usage: 'docker logs <container>',
    chapter: 'docker',
    summary: 'Prints what a container wrote to its output.',
    flags: [
      { flag: '-f, --follow', text: 'keeps streaming new output' },
      { flag: '-t, --timestamps', text: 'prefixes each line with a time' },
      { flag: '-n, --tail <n>', text: 'only the last n lines' },
    ],
    demo: { start: 'docker', setup: [...BUILT, 'docker run --name cleaner weather-cleaner'], run: 'docker logs cleaner', view: 'terminal' },
  },
  {
    id: 'docker-exec',
    group: 'Docker',
    usage: 'docker exec [-it] <container> <command>',
    chapter: 'docker',
    summary: 'Runs a command inside a container that is already running.',
    flags: [
      { flag: '-i, --interactive / -t, --tty', text: 'keep input open and allocate a terminal' },
      { flag: '-w, --workdir <dir>', text: 'working directory' },
      { flag: '-e, --env <KEY=value>', text: 'environment variable' },
      { flag: '-u, --user <user>', text: 'user' },
    ],
    notes: ['--detach is not supported here.'],
    demo: { start: 'docker', setup: [...BUILT, 'docker run -d --name box weather-cleaner sleep infinity'], run: 'docker exec box ls /app', view: 'terminal' },
  },
  {
    id: 'docker-start',
    group: 'Docker',
    usage: 'docker start | restart <container>',
    chapter: 'docker',
    summary: 'Starts a stopped container again, or restarts a running one.',
    match: ['docker start', 'docker restart'],
    flags: [
      { flag: '-a, --attach', text: 'start only: attaches to the output' },
      { flag: '-i, --interactive', text: 'start only: keeps input open' },
      { flag: '-t, --time <s>', text: 'restart only: seconds to wait before killing' },
    ],
    demo: { start: 'docker', setup: [SLEEPER, 'docker stop sleeper'], run: 'docker start sleeper && docker ps', view: 'terminal' },
  },
  {
    id: 'docker-stop',
    group: 'Docker',
    usage: 'docker stop <container>',
    chapter: 'docker',
    summary: 'Stops a running container.',
    flags: [
      { flag: '-t, --time <s>', text: 'seconds to wait before killing it' },
      { flag: '-s, --signal <name>', text: 'signal to send' },
    ],
    demo: { start: 'docker', setup: [SLEEPER], run: 'docker stop sleeper && docker ps -a', view: 'terminal', caption: 'Exit code 137: the container was stopped from outside.' },
  },
  {
    id: 'docker-rm',
    group: 'Docker',
    usage: 'docker rm <container>',
    chapter: 'docker',
    summary: 'Deletes a stopped container.',
    flags: [
      { flag: '-f, --force', text: 'removes a running container' },
      { flag: '-v, --volumes', text: 'also removes its anonymous volumes' },
    ],
    notes: ['docker container rm is the same.'],
    demo: { start: 'docker', setup: [...BUILT, 'docker run --name cleaner weather-cleaner'], run: 'docker rm cleaner && docker ps -a', view: 'terminal' },
  },
  {
    id: 'docker-rmi',
    group: 'Docker',
    usage: 'docker rmi <image>',
    chapter: 'docker',
    summary: 'Deletes an image. It fails while containers (even stopped ones) still use it.',
    flags: [
      { flag: '-f, --force', text: 'removes it anyway' },
      { flag: '--no-prune', text: 'keeps untagged parent layers' },
    ],
    notes: ['Remove the containers first, or use docker system prune.', 'docker image rm is the same.'],
    demo: { start: 'docker', setup: BUILT, run: 'docker rmi weather-cleaner && docker images', view: 'terminal' },
    extraDemos: [{ start: 'docker', setup: [...BUILT, 'docker run --name cleaner weather-cleaner'], run: 'docker rmi weather-cleaner', view: 'terminal', exitCode: 1, title: 'Image still in use', caption: 'Even a stopped container keeps its image alive: remove the container first.' }],
  },
  {
    id: 'docker-tag',
    group: 'Docker',
    usage: 'docker tag <image> <user>/<name>:<tag>',
    chapter: 'cicd',
    summary: 'Gives an image an additional name, which is how you prepare it for a registry (Docker Hub needs <username>/<name>).',
    notes: ['latest is the default tag. Use version tags such as 1.0 for releases.'],
    demo: { start: 'docker', setup: BUILT, run: 'docker tag weather-cleaner ada/weather-cleaner:1.0 && docker images', view: 'terminal', caption: 'One image id, two names.' },
  },
  {
    id: 'docker-login',
    group: 'Docker',
    usage: 'docker login -u <username> -p <token>',
    chapter: 'cicd',
    summary: 'Signs in to Docker Hub so you can push images. Use an access token, not your password.',
    flags: [
      { flag: '-u, --username <name>', text: 'Docker Hub user name' },
      { flag: '-p, --password <token>', text: 'password or access token' },
    ],
    notes: ['--password-stdin needs a pipe, which this simulation does not have. Only Docker Hub is supported.', 'docker logout signs out again.'],
    demo: { start: 'registry', setup: [], run: login, view: 'terminal' },
  },
  {
    id: 'docker-push',
    group: 'Docker',
    usage: 'docker push <user>/<name>[:<tag>]',
    chapter: 'cicd',
    summary: 'Uploads an image to Docker Hub so others (and servers) can pull it.',
    flags: [{ flag: '-q, --quiet', text: 'prints less' }],
    notes: ['Log in first. --all-tags is not supported.'],
    demo: { start: 'registry', setup: [...TAGGED, ...HUB_LOGIN], run: 'docker push ada/weather-cleaner:1.0', view: 'terminal' },
  },
  {
    id: 'docker-pull',
    group: 'Docker',
    usage: 'docker pull <image>[:<tag>]',
    chapter: 'cicd',
    summary: 'Downloads an image from Docker Hub.',
    flags: [{ flag: '-q, --quiet', text: 'prints less' }],
    demo: { start: 'registry', setup: [...TAGGED, ...HUB_LOGIN, 'docker push ada/weather-cleaner:1.0', 'docker rmi ada/weather-cleaner:1.0 weather-cleaner'], run: 'docker pull ada/weather-cleaner:1.0', view: 'terminal' },
  },
  {
    id: 'docker-inspect',
    group: 'Docker',
    usage: 'docker inspect | history <image or container>',
    chapter: 'docker',
    summary: 'inspect prints the details of an image or container as JSON. history lists an image layer by layer with sizes.',
    match: 'docker inspect',
    flags: [{ flag: 'history --no-trunc, -q, -H', text: 'full commands, ids only, human-readable sizes' }],
    notes: ['inspect --format is not supported; the full JSON is shown.'],
    demo: { start: 'docker', setup: BUILT, run: 'docker inspect weather-cleaner', view: 'terminal' },
  },
  {
    id: 'docker-history',
    group: 'Docker',
    usage: 'docker history <image>',
    chapter: 'docker',
    summary: 'Lists the layers of an image, one per Dockerfile instruction, with their sizes.',
    match: 'docker history',
    demo: { start: 'docker', setup: BUILT, run: 'docker history weather-cleaner', view: 'terminal' },
  },
  {
    id: 'docker-prune',
    group: 'Docker',
    usage: 'docker system prune [-a] [-f]',
    chapter: 'docker',
    summary: 'Cleans up: removes stopped containers, dangling images and the unused build cache.',
    match: 'docker system prune',
    flags: [
      { flag: '-a, --all', text: 'removes all unused images, not only dangling ones' },
      { flag: '-f, --force', text: 'skips the confirmation' },
      { flag: '--volumes', text: 'also removes unused volumes' },
    ],
    notes: ['docker container prune, image prune, builder prune and volume prune clean one kind each. docker system df shows disk usage.'],
    demo: { start: 'docker', setup: [...BUILT, 'docker run weather-cleaner'], run: 'docker system prune -f', view: 'terminal', caption: 'The stopped container goes; the tagged image stays because it is not dangling.' },
    extraDemos: [{ start: 'docker', setup: [...BUILT, 'docker run weather-cleaner'], run: 'docker system prune -a -f', view: 'terminal', title: 'With -a' }],
  },
  {
    id: 'useradd',
    group: 'Dockerfile',
    usage: 'RUN useradd -m <name>',
    chapter: 'docker',
    summary: 'Creates a user account inside the image, usually right before USER switches to it.',
    flags: [
      { flag: '-m, --create-home', text: 'also creates /home/<name>' },
      { flag: '-r, --system', text: 'creates a system account (uid below 1000)' },
      { flag: '-u, --uid <uid>', text: 'picks the user id' },
      { flag: '-s, --shell <path>', text: 'sets the login shell' },
    ],
    notes: ['Needs root, so run it before USER.', 'Alpine images use busybox instead: RUN adduser -D <name>. Debian\'s interactive adduser is not simulated.', 'Only inside images and containers; there is no useradd on the laptop.'],
    match: ['useradd', 'adduser'],
    demo: { start: 'docker', setup: dockerfile('RUN useradd -m appuser\nCMD ["cat", "/etc/passwd"]'), run: 'docker run --rm demo', view: 'terminal', showFile: 'Dockerfile', caption: 'The new account is the last line of /etc/passwd, with uid 1000 and home /home/appuser.' },
  },
  {
    id: 'docker-volume',
    group: 'Docker',
    usage: 'docker volume create | ls | rm | inspect | prune',
    chapter: 'docker',
    summary: 'Manages named volumes: storage that outlives containers.',
    match: 'docker volume',
    demo: { start: 'docker', setup: [], run: 'docker volume create weather-data && docker volume ls', view: 'terminal' },
  },
  {
    id: 'docker-other',
    group: 'Docker',
    usage: 'docker --version | info | version',
    chapter: 'docker',
    summary: 'Prints the Docker version or details about the engine.',
    match: 'docker',
    notes: ['Not simulated (they say so): network, cp, commit, save, load, stats, top and more.'],
  },

  // ---- Docker Compose ----
  {
    id: 'docker-compose',
    group: 'Docker Compose',
    usage: 'docker compose [-f <file>] <command>',
    chapter: 'docker',
    summary: 'Runs several containers described in one docker-compose.yml. Commands: ps, logs, build, start, stop, run.',
    match: 'docker compose',
    flags: [
      { flag: '-f, --file <path>', text: 'uses another compose file' },
      { flag: '-p, --project-name <name>', text: 'names the project' },
      { flag: 'ps [-a]', text: 'lists the project containers' },
      { flag: 'logs', text: 'prints their output' },
      { flag: 'build', text: 'builds the services that have a build section' },
      { flag: 'start, stop', text: 'starts or stops existing containers' },
      { flag: 'run <service>', text: 'runs a one-off container for a service' },
    ],
    notes: ['The old spelling docker-compose works too.'],
  },
  {
    id: 'docker-compose-up',
    group: 'Docker Compose',
    usage: 'docker compose up [-d] [--build]',
    chapter: 'docker',
    summary: 'Builds and starts every service in the compose file, in the order given by depends_on.',
    match: 'docker compose up',
    notes: ['Services declare build, image, command, volumes, environment, ports and depends_on.'],
    demo: { start: 'docker', setup: [COMPOSE_FILE], run: 'docker compose up', view: 'terminal' },
  },
  {
    id: 'docker-compose-down',
    group: 'Docker Compose',
    usage: 'docker compose down',
    chapter: 'docker',
    summary: 'Stops and removes the containers of the project.',
    match: 'docker compose down',
    demo: { start: 'docker', setup: [COMPOSE_FILE, 'docker compose up'], run: 'docker compose down', view: 'terminal' },
  },

  // ---- Dockerfile ----
  {
    id: 'dockerfile-from',
    group: 'Dockerfile',
    usage: 'FROM <image>[:<tag>] [AS <stage>]',
    chapter: 'docker',
    summary: 'Starts a build stage from a base image, e.g. python:3.11-slim. Every Dockerfile starts here.',
    notes: ['Several FROM lines make a multi-stage build: build in a fat stage, copy only the result into a slim one.'],
    match: 'FROM',
    demo: { start: 'docker', setup: dockerfile('CMD ["python", "--version"]'), run: 'docker history demo', view: 'terminal', showFile: 'Dockerfile', caption: 'The base image arrives as the first layer(s); everything after is stacked on top.' },
  },
  {
    id: 'dockerfile-workdir',
    group: 'Dockerfile',
    usage: 'WORKDIR <folder>',
    chapter: 'docker',
    summary: 'Sets the working folder inside the image for the following instructions and for the running container.',
    match: 'WORKDIR',
    demo: { start: 'docker', setup: dockerfile('WORKDIR /app\nCMD ["pwd"]'), run: 'docker run --rm demo', view: 'terminal', showFile: 'Dockerfile', caption: 'The container starts in /app.' },
  },
  {
    id: 'dockerfile-copy',
    group: 'Dockerfile',
    usage: 'COPY [--from=<stage>] <source> <target>',
    chapter: 'docker',
    summary: 'Copies files from the build context into the image. The cache key includes the copied content.',
    notes: ['Copy requirements.txt first, install, then copy the code: the slow layer stays cached.', 'Copy only the folders you need, or list the rest in .dockerignore (keep .env out of images).', '--from=<stage> copies from an earlier stage.'],
    match: 'COPY',
    demo: { start: 'docker', setup: dockerfile(REQS_LAYER + 'CMD ["ls"]'), run: 'docker run --rm demo', view: 'terminal', showFile: 'Dockerfile', caption: 'Only the copied file is inside /app.' },
  },
  {
    id: 'dockerfile-add',
    group: 'Dockerfile',
    usage: 'ADD <source> <target>',
    chapter: 'docker',
    summary: 'Like COPY. Prefer COPY unless you need ADD\'s extras.',
    match: 'ADD',
    demo: { start: 'docker', setup: dockerfile('WORKDIR /app\nADD requirements.txt .\nCMD ["ls"]'), run: 'docker run --rm demo', view: 'terminal', showFile: 'Dockerfile', caption: 'ADD copies a plain file just like COPY.' },
  },
  {
    id: 'dockerfile-run',
    group: 'Dockerfile',
    usage: 'RUN <command>',
    chapter: 'docker',
    summary: 'Runs a command while building the image, e.g. RUN pip install --no-cache-dir -r requirements.txt. The result becomes a layer.',
    notes: ['A failing command (such as a pip typo) fails the whole build.'],
    match: 'RUN',
    demo: { start: 'docker', setup: dockerfile(REQS_LAYER + 'RUN pip install --no-cache-dir -r requirements.txt\nCMD ["pip", "list"]'), run: 'docker history demo', view: 'terminal', showFile: 'Dockerfile', caption: 'The RUN layer is the big one: it holds the installed packages.' },
  },
  {
    id: 'dockerfile-cmd',
    group: 'Dockerfile',
    usage: 'CMD ["python", "src/clean.py"]',
    chapter: 'docker',
    summary: 'The default command when a container starts. It can be replaced by arguments after the image name in docker run.',
    notes: ['Use the JSON list form.'],
    match: 'CMD',
    demo: { start: 'docker', setup: dockerfile('CMD ["python", "--version"]'), run: 'docker run --rm demo', view: 'terminal', showFile: 'Dockerfile' },
    extraDemos: [{ start: 'docker', setup: dockerfile('CMD ["python", "--version"]'), run: 'docker run --rm demo python -c "print(1 + 1)"', view: 'terminal', showFile: 'Dockerfile', title: 'Replaced by docker run', caption: 'Arguments after the image name replace CMD.' }],
  },
  {
    id: 'dockerfile-entrypoint',
    group: 'Dockerfile',
    usage: 'ENTRYPOINT ["<program>"]',
    chapter: 'docker',
    summary: 'The fixed program of the container. CMD or docker run arguments are passed to it.',
    match: 'ENTRYPOINT',
    demo: { start: 'docker', setup: dockerfile('ENTRYPOINT ["echo", "weather"]\nCMD ["cleaned"]'), run: 'docker run --rm demo', view: 'terminal', showFile: 'Dockerfile', caption: 'ENTRYPOINT stays; CMD is its default argument.' },
  },
  {
    id: 'dockerfile-env',
    group: 'Dockerfile',
    usage: 'ENV <KEY>=<value>',
    chapter: 'docker',
    summary: 'Sets an environment variable in the image and in containers.',
    match: 'ENV',
    demo: { start: 'docker', setup: dockerfile('ENV STATION=ST01\nCMD ["python", "--version"]'), run: 'docker inspect demo', view: 'terminal', showFile: 'Dockerfile', caption: 'STATION=ST01 appears under Config, Env.' },
  },
  {
    id: 'dockerfile-arg',
    group: 'Dockerfile',
    usage: 'ARG <name>[=<default>]',
    chapter: 'docker',
    summary: 'Declares a build-time variable that docker build --build-arg can set.',
    notes: ['An ARG exists only while building; use ENV for values the running container needs.', 'An ARG before FROM can choose the base image, e.g. FROM python:${PYTHON_VERSION}-slim.'],
    match: 'ARG',
    demo: {
      start: 'docker',
      setup: [edit('Dockerfile', () => 'FROM python:3.11-slim\nARG STATION=ST01\nRUN echo "built for $STATION" > /station.txt\nCMD ["cat", "/station.txt"]\n'), 'docker build --build-arg STATION=ST02 -t demo .'],
      run: 'docker run --rm demo',
      view: 'terminal',
      showFile: 'Dockerfile',
      caption: '--build-arg STATION=ST02 replaced the default ST01 while the RUN step executed.',
    },
  },
  {
    id: 'dockerfile-expose',
    group: 'Dockerfile',
    usage: 'EXPOSE <port>',
    chapter: 'docker',
    summary: 'Documents which port the app listens on. It does not publish it: use docker run -p.',
    match: 'EXPOSE',
    demo: { start: 'docker', setup: dockerfile('EXPOSE 8080\nCMD ["python", "--version"]'), run: 'docker inspect demo', view: 'terminal', showFile: 'Dockerfile', caption: '8080/tcp is listed under ExposedPorts; nothing is published until docker run -p.' },
  },
  {
    id: 'dockerfile-user',
    group: 'Dockerfile',
    usage: 'USER <name>',
    chapter: 'docker',
    summary: 'Runs the following instructions and the container as this user instead of root.',
    notes: [
      'The user must exist in the image (/etc/passwd): create it first with RUN useradd -m <name> (Alpine: adduser -D <name>).',
      'Running as a non-root user limits what a compromised app can do. File permissions are not simulated here, so a real image may also need COPY --chown or chown for files the app writes.',
      'docker run -u <user> overrides it for one container.',
    ],
    match: 'USER',
    demo: {
      start: 'docker',
      setup: dockerfile('RUN useradd -m appuser\nUSER appuser\nCMD ["whoami"]'),
      run: 'docker run --rm demo',
      view: 'terminal',
      showFile: 'Dockerfile',
      caption: 'useradd added appuser to /etc/passwd; the container runs as appuser, not root.',
    },
    extraDemos: [
      {
        title: 'Unknown user',
        start: 'docker',
        setup: dockerfile('USER appuser\nCMD ["whoami"]'),
        run: 'docker run --rm demo',
        exitCode: 126,
        view: 'terminal',
        showFile: 'Dockerfile',
        caption: 'appuser was never created in the image, so the container cannot start.',
      },
    ],
  },
  {
    id: 'dockerfile-label',
    group: 'Dockerfile',
    usage: 'LABEL <key>=<value>',
    chapter: 'docker',
    summary: 'Adds metadata to the image.',
    notes: ['MAINTAINER is accepted too but deprecated.', 'HEALTHCHECK, ONBUILD, VOLUME, SHELL and STOPSIGNAL are not simulated.'],
    match: 'LABEL',
    demo: {
      start: 'docker',
      setup: dockerfile('LABEL maintainer="ada@example.com" org.opencontainers.image.source="https://github.com/ada/weather-cleaner"\nCMD ["python", "--version"]'),
      run: 'docker inspect demo',
      view: 'terminal',
      showFile: 'Dockerfile',
      caption: 'Both labels appear under Config, Labels.',
    },
  },

  // ---- Workflow file (ci.yml) ----
  {
    id: 'yaml-name-on',
    group: 'Workflow file (ci.yml)',
    usage: 'name: CI\non: push / pull_request / workflow_dispatch',
    chapter: 'actions',
    summary: 'name is the display name. on lists the triggers: push, pull_request (a PR is opened or updated, so changes are checked before merging) and workflow_dispatch (a manual run).',
    notes: ['The file must live in .github/workflows/*.yml.', 'YAML indentation errors are reported before anything runs.', 'Tag pushes, types filters and reusable workflows are not supported here and say so.'],
    match: 'name:',
    demo: { start: 'publishedQuality', setup: workflow(CI_FIRST), run: 'git push', view: 'actions', showFile: '.github/workflows/ci.yml', caption: 'The push to main matches on: push, so GitHub starts a run.' },
  },
  {
    id: 'yaml-filters',
    group: 'Workflow file (ci.yml)',
    usage: 'on:\n  push:\n    branches: [ main ]\n    paths: ["src/**", "tests/**"]',
    chapter: 'actions',
    summary: 'branches and paths limit when a trigger fires. ** matches any file or subfolder.',
    notes: ['A README-only push does not run a workflow whose paths filter lists only code folders.'],
    match: 'paths:',
    demo: { start: 'publishedQuality', setup: [...workflow(CI_FIRST), 'git push', edit('README.md', (t) => `${t}\\nMore words.\\n`), 'git add README.md', 'git commit -m "docs: tweak readme"'], run: 'git push', view: 'actions', showFile: '.github/workflows/ci.yml', caption: 'Still one run: README.md is not in paths, so this push starts nothing.' },
  },
  {
    id: 'yaml-jobs',
    group: 'Workflow file (ci.yml)',
    usage: 'jobs:\n  <id>:\n    runs-on: ubuntu-latest\n    timeout-minutes: 10',
    chapter: 'actions',
    summary: 'A workflow has jobs; each runs on a fresh virtual machine (runs-on). Jobs without needs run in parallel.',
    notes: ['Only ubuntu-latest is supported. timeout-minutes is accepted but not enforced.', 'matrix is not supported.'],
    match: 'jobs:',
    demo: { start: 'publishedQuality', setup: workflow(CI_PARALLEL), run: 'git push', view: 'actions', showFile: '.github/workflows/ci.yml', caption: 'Two jobs without needs run side by side.' },
  },
  {
    id: 'yaml-needs',
    group: 'Workflow file (ci.yml)',
    usage: 'needs: [test, lint-and-format]\nif: github.ref == \'refs/heads/main\'',
    chapter: 'cicd',
    summary: 'needs makes a job wait for others and run only if they all succeed: the quality gate. if skips a job unless the condition holds.',
    notes: ['Conditions can use github.ref and github.event_name.', 'Skipped jobs are drawn greyed out with the reason.'],
    match: 'needs:',
    demo: { start: 'publishedQuality', setup: workflow(CI_GATE), run: 'git push', view: 'actions', showFile: '.github/workflows/ci.yml', caption: 'gate starts only after both jobs succeeded.' },
    extraDemos: [{ start: 'publishedQuality', setup: [BUGGY_CLEAN, ...workflow(CI_GATE)], run: 'git push', view: 'actions', showFile: '.github/workflows/ci.yml', title: 'A job fails', caption: 'test fails, so gate is skipped.' }],
  },
  {
    id: 'yaml-steps',
    group: 'Workflow file (ci.yml)',
    usage: 'steps:\n  - name: Run tests\n    run: pytest -v',
    chapter: 'actions',
    summary: 'A job runs its steps in order. A step has a name and either run (shell commands, | for several lines) or uses (a reusable action).',
    notes: ['A red cross shows which step failed; the log shows why.', 'env sets environment variables for a workflow, job or step.'],
    match: 'steps:',
    demo: { start: 'publishedQuality', setup: [BUGGY_CLEAN, ...workflow(CI_FIRST)], run: 'git push', view: 'actions', showFile: '.github/workflows/ci.yml', caption: 'Steps run top to bottom; the first failure stops the job and marks the step.' },
  },
  {
    id: 'yaml-uses',
    group: 'Workflow file (ci.yml)',
    usage: 'uses: actions/checkout@v4\nuses: actions/setup-python@v5\n  with:\n    python-version: "3.11"',
    chapter: 'actions',
    summary: 'Runs a reusable action pinned to a version. checkout downloads the repository onto the runner and comes first; setup-python installs Python; with passes inputs.',
    notes: ['Known actions: actions/checkout, actions/setup-python, actions/cache, docker/login-action, docker/setup-buildx-action, docker/build-push-action.'],
    match: 'uses:',
    demo: { start: 'publishedQuality', setup: workflow(CI_FIRST), run: 'git push', view: 'actions', showFile: '.github/workflows/ci.yml', caption: 'The first steps are reusable actions (uses); the later ones are shell commands (run).' },
  },
  {
    id: 'yaml-secrets',
    group: 'Workflow file (ci.yml)',
    usage: 'password: ${{ secrets.DOCKERHUB_TOKEN }}',
    chapter: 'cicd',
    summary: 'Reads a secret stored in the repository settings. Never write passwords into code or workflows; secret values are masked as *** in logs.',
    notes: ['Create the secret in GitHub: Settings, Secrets and variables, Actions, New repository secret. A hard-coded credential in ci.yml is flagged as a security problem.'],
    match: 'secrets',
    demo: { start: 'publishedQuality', setup: [{ github: { type: 'set-secret', repo: 'ada/weather-cleaner', name: 'DEMO_TOKEN', value: 'hunter2-demo' }, actor: 'ada' }, ...workflow(CI_SECRET)], run: 'git push', view: 'actions', showFile: '.github/workflows/ci.yml', caption: 'The secret value is masked as *** in the log.' },
  },
  {
    id: 'yaml-docker-actions',
    group: 'Workflow file (ci.yml)',
    usage: 'uses: docker/login-action@v3\nuses: docker/build-push-action@v5\n  with:\n    context: .\n    push: true\n    tags: user/weather-cleaner:latest',
    chapter: 'cicd',
    summary: 'Logs in to Docker Hub with your secrets, then builds the image and pushes it. Put it in a job that needs the tests and lint jobs.',
    match: 'docker/build-push-action',
    demo: { start: 'pipeline', setup: [...SECRETS_FOR_PIPELINE, edit('Dockerfile', () => DOCKERFILE), edit('.dockerignore', () => DOCKERIGNORE), ...workflow(CI_PIPELINE)], run: 'git push', view: 'actions', showFile: '.github/workflows/ci.yml', caption: 'build-and-push logs in to Docker Hub and pushes ada/weather-cleaner:latest.' },
  },
]

// ---- lookup ----

/** Command names that mean the same as another entry's. */
const ALIASES: Record<string, string> = {
  python3: 'python',
  pip3: 'pip',
  nano: 'code',
  vim: 'code',
  vi: 'code',
  open: 'code',
  '.': 'source',
}

/** Splits a command line into words, keeping quoted text together (enough for lookup; the engine has the real tokenizer). */
function words(line: string): string[] {
  return (line.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^(["'])(.*)\1$/, '$2'))
}

/** The first command of a chained line (`a && b; c` gives `a`). */
const firstCommand = (line: string) => line.split(/&&|\|\||;/)[0].trim()

/** Rewrites spellings that mean the same thing: `docker-compose`, `python -m pytest`. */
function normalise(tokens: string[]): string[] {
  const [head, ...rest] = tokens
  if (head === 'docker-compose') return ['docker', 'compose', ...rest]
  if ((head === 'python' || head === 'python3') && rest[0] === '-m' && ['pytest', 'ruff', 'pip'].includes(rest[1])) return rest.slice(1)
  return tokens
}

const isFlag = (w: string) => w.startsWith('-') && w.length > 1

interface Matcher {
  prefix: string[]
  /** Each entry lists alternatives; one of them must appear somewhere in the line. */
  flags: string[][]
}

/**
 * An explicit `match` is a literal start (`python -m venv`) followed by optional required flags
 * (`git restore --staged|-S`). Without one, the start is the words of `usage` before its first flag or placeholder.
 */
function matcherOf(text: string, explicit: boolean): Matcher {
  const all = text.split(/\s+/)
  if (!explicit) {
    const end = all.findIndex((w) => isFlag(w) || /^[<[("|{]/.test(w))
    return { prefix: end === -1 ? all : all.slice(0, end), flags: [] }
  }
  let end = all.length
  while (end > 0 && isFlag(all[end - 1])) end--
  return { prefix: all.slice(0, end), flags: all.slice(end).map((f) => f.split('|')) }
}

const MATCHERS = new Map(
  COMMAND_DOCS.map((d) => [d.id, d.match === undefined ? [matcherOf(d.usage, false)] : [d.match].flat().map((m) => matcherOf(m, true))]),
)

/** How many words (and required flags) of the line a matcher accounts for; 0 if it does not match. */
function score(tokens: string[], m: Matcher): number {
  if (!m.prefix.length || m.prefix.some((w, i) => tokens[i] !== w)) return 0
  const typed = tokens.slice(m.prefix.length)
  const has = (flag: string) => typed.some((t) => t === flag || t.startsWith(`${flag}=`) || (/^-[a-zA-Z]+$/.test(t) && flag.length === 2 && t.includes(flag[1])))
  if (!m.flags.every((alternatives) => alternatives.some(has))) return 0
  return m.prefix.length + m.flags.length
}

/** The entry that best describes a typed command line: the one that matches the most leading words. */
export function findCommandDoc(line: string): CommandDoc | undefined {
  const raw = words(firstCommand(line))
  if (!raw.length) return undefined
  const spellings = [normalise(raw), [ALIASES[raw[0]] ?? raw[0], ...raw.slice(1)], raw] // on a tie, the more specific rewrite wins
  let best: CommandDoc | undefined
  let bestScore = 0
  for (const tokens of spellings) {
    for (const doc of COMMAND_DOCS) {
      const s = Math.max(...MATCHERS.get(doc.id)!.map((m) => score(tokens, m)))
      if (s > bestScore) {
        best = doc
        bestScore = s
      }
    }
  }
  return best
}

/** The flag spellings an entry lists: `-m, --message <text>` gives `-m` and `--message`. */
const spellingsOf = (flag: string) => flag.split(/\s*[,/]\s*/).map((part) => part.trim().split(/[\s=<]/)[0])

/** Flags used in a typed command that the entry explains, in the order they were typed. */
function usedFlags(doc: CommandDoc, tokens: string[]): { flag: string; text: string; spellings: string[] }[] {
  const lookup = (spelling: string) => doc.flags?.find((f) => spellingsOf(f.flag).includes(spelling))
  const out: { flag: string; text: string; spellings: string[] }[] = []
  for (const token of tokens.slice(1)) {
    if (!isFlag(token)) continue
    const name = token.split('=')[0]
    // `-am` is `-a -m`, unless the entry lists the cluster itself (`-it`).
    const names = lookup(name) || !/^-[a-zA-Z]+$/.test(name) ? [name] : [...name.slice(1)].map((c) => `-${c}`)
    for (const n of names) {
      const hit = lookup(n)
      if (hit && !out.some((o) => o.flag === n)) out.push({ flag: n, text: hit.text, spellings: spellingsOf(hit.flag) })
    }
  }
  return out
}

const MAX_NARRATION = 220

/** True if `text` names the flag as a word of its own (`--staged`, not `--staged-only`). */
const mentions = (text: string, flag: string) => new RegExp(`(^|[^\\w-])${flag.replace(/[-]/g, '\\-')}(?![\\w-])`).test(text)

/** Flag texts that are verb phrases ("stages every file") read as "-a stages every file"; noun phrases need "means". */
const clause = (flag: string, text: string) => {
  const t = text.replace(/\.$/, '').replace(/^./, (ch) => ch.toLowerCase())
  return /^(also )?[a-z]+s\b/.test(t) && !/^(is|has|does)\b/.test(t) ? `${flag} ${t}` : `${flag} means ${t}`
}

/**
 * One sentence for a presenter: what this concrete line does, then what the flags it uses do.
 * A flag the summary already names is not explained again, and the sentence stays short enough to read aloud.
 */
export function narrate(line: string): string | undefined {
  const doc = findCommandDoc(line)
  if (!doc) return undefined
  const base = doc.summary.replace(/\.$/, '')
  const flags = usedFlags(doc, words(firstCommand(line))).filter((f) => !f.spellings.some((sp) => mentions(base, sp) || mentions(base, f.flag)))
  if (!flags.length) return `${base}.`
  const compose = (items: string[]) => `${base}. Here, ${items.length > 1 ? items.length === 2 ? `${items[0]} and ${items[1]}` : `${items.slice(0, -1).join('; ')}; and ${items[items.length - 1]}` : items[0]}.`
  let items = flags.map((f) => clause(f.flag, f.text))
  if (compose(items).length > MAX_NARRATION) items = flags.map((f) => clause(f.flag, f.text.replace(/\s*\([^)]*\)/g, '')))
  while (items.length > 1 && compose(items).length > MAX_NARRATION) items = items.slice(0, -1)
  return compose(items).length > MAX_NARRATION ? `${base}.` : compose(items)
}
