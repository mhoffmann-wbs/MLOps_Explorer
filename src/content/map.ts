// The overview map: every place a change passes through on its way from your editor to Docker Hub, the paths
// between them, and the "How it works" text each node's inspector shows. Positions are in the SVG's viewBox units.
import type { Category } from './chapters'

export interface MapNode {
  id: string
  label: string
  /** Small second line under the label. */
  sub: string
  category: Category
  x: number
  y: number
  /** "How it works": paragraphs with `code` spans. */
  text: string[]
  /** Command ids in the cheat sheet. */
  commands: string[]
  /** Mission ids where this node is practised. */
  missions: string[]
  /** What the presenter says when the guided tour reaches this node. */
  tour: string
}

export interface MapEdge {
  id: string
  from: string
  to: string
  /** The command or event that moves things along this edge. */
  label: string
  /** Curvature: positive bends to the left of the direction of travel. */
  bend?: number
  /** Route through these points (for edges that would otherwise cut across other nodes). */
  via?: [number, number][]
  /** Where the label goes, when the middle of the edge is crowded. */
  labelAt?: [number, number]
}

export interface MapZone {
  label: string
  category: Category
  x: number
  y: number
  w: number
  h: number
}

export const MAP_SIZE = { w: 1100, h: 600 }
export const NODE_W = 138
export const NODE_H = 50

export const MAP_ZONES: MapZone[] = [
  { label: 'Your laptop', category: 'local', x: 16, y: 16, w: 380, h: 330 },
  { label: 'Docker (on your laptop)', category: 'docker', x: 16, y: 362, w: 380, h: 170 },
  { label: 'GitHub', category: 'github', x: 430, y: 16, w: 400, h: 250 },
  { label: 'GitHub Actions', category: 'ci', x: 430, y: 282, w: 400, h: 250 },
  { label: 'Docker Hub', category: 'registry', x: 864, y: 282, w: 220, h: 250 },
]

export const MAP_NODES: MapNode[] = [
  {
    id: 'workdir',
    label: 'Working directory',
    sub: 'the files you edit',
    category: 'local',
    x: 95,
    y: 85,
    text: [
      'The working directory is the project folder as you see it in your editor: real files you can open, change and run. Git watches it but does not save anything here on its own.',
      '`git status` compares the working directory with the staging area and the last commit, and lists files as untracked, modified or deleted. `git diff` shows the changed lines.',
      'Undo an edit you have not staged with `git restore <file>`. Careful: uncommitted work that you throw away is gone for good.',
    ],
    commands: ['git-status', 'git-diff', 'git-restore', 'git-init', 'ls', 'cat'],
    missions: ['git-1-hello', 'git-2-first-save-points', 'git-5-undo'],
    tour: 'Everything starts in the working directory: the files you edit in your editor.',
  },
  {
    id: 'staging',
    label: 'Staging area',
    sub: 'the next commit',
    category: 'local',
    x: 95,
    y: 185,
    text: [
      'The staging area (also called the index) is the draft of your next commit. `git add <file>` copies a file’s current content into it; only what is staged goes into the commit.',
      'That lets you split work into clean, separate commits: stage the README and requirements for a `chore:` commit, then the data for a `data:` commit.',
      '`git diff --staged` shows what is staged. `git restore --staged <file>` takes a file back out without losing your edit.',
    ],
    commands: ['git-add', 'git-diff', 'git-restore-staged', 'git-rm'],
    missions: ['git-2-first-save-points', 'git-5-undo'],
    tour: '`git add` copies a change into the staging area: the draft of your next commit.',
  },
  {
    id: 'localrepo',
    label: 'Local repository',
    sub: 'commits, branches, HEAD',
    category: 'local',
    x: 95,
    y: 285,
    text: [
      '`git commit` turns the staging area into a commit: a permanent snapshot with an author, a message and a pointer to its parent. Commits live in the hidden `.git` folder.',
      'Branches are movable labels on commits, and HEAD marks where you are. `git switch` moves HEAD and updates the working directory to match; `git merge` joins two lines of work.',
      'Undo on this level: `git commit --amend`, `git revert` (safe for shared history) and `git reset` (only for commits nobody else has). `git reflog` remembers every place HEAD has been, so even a `reset --hard` can be rescued.',
    ],
    commands: ['git-commit', 'git-log', 'git-show', 'git-branch', 'git-switch', 'git-merge', 'git-revert', 'git-reset', 'git-reflog', 'git-stash', 'git-rebase', 'git-cherry-pick', 'git-tag'],
    missions: ['git-2-first-save-points', 'git-3-history-detective', 'git-4-branch-out', 'git-5-undo', 'git-6-rewriting-history'],
    tour: '`git commit` saves the staged snapshot in the local repository, with a message saying what and why.',
  },
  {
    id: 'tools',
    label: 'pytest & ruff',
    sub: 'tests, lint, format',
    category: 'local',
    x: 305,
    y: 85,
    text: [
      '`pytest` finds files named `test_*.py`, runs every `test_` function in them and reports each one as passed, failed, skipped or xfailed. A failing assert shows the values that did not match.',
      '`ruff check` is a linter: it flags unused imports, undefined names, stray `print` calls and more. `ruff check --fix` repairs what is safe to repair. `ruff format` rewrites the layout so everyone’s code looks the same.',
      'Run them before you commit (or let a pre-commit hook do it). The same commands run again in CI, so a bug that fails locally also fails on GitHub.',
    ],
    commands: ['pytest', 'ruff-check', 'ruff-format', 'pip-install', 'python', 'pre-commit'],
    missions: ['quality-1-first-tests', 'quality-2-lint-format'],
    tour: 'Before sharing, `pytest` and `ruff` check that the code works and is tidy.',
  },
  {
    id: 'image',
    label: 'Image',
    sub: 'Dockerfile → layers',
    category: 'docker',
    x: 95,
    y: 450,
    text: [
      '`docker build -t weather-cleaner .` reads the `Dockerfile` and turns the project into an image: a read-only stack of layers with Python, the dependencies and your code.',
      'Each instruction is one layer, and Docker reuses layers whose inputs have not changed (the build cache). That is why the Dockerfile copies `requirements.txt` and installs it before copying the code: a code change then does not reinstall every package.',
      '`.dockerignore` keeps secrets and clutter out of the build context; a multi-stage build leaves the build tools behind and makes the final image smaller.',
    ],
    commands: ['docker-build', 'docker-images', 'docker-rmi', 'docker-tag', 'dockerfile-from', 'dockerfile-copy', 'dockerfile-run'],
    missions: ['docker-1-first-image', 'docker-2-layer-cache', 'docker-4-slim-composed'],
    tour: '`docker build` packs the project and everything it needs into an image.',
  },
  {
    id: 'container',
    label: 'Container',
    sub: 'a running image',
    category: 'docker',
    x: 305,
    y: 450,
    text: [
      '`docker run weather-cleaner` starts a container: a running instance of an image with its own file system. When its command finishes, the container stops (exit code 0 means success).',
      'Containers are disposable: anything written inside is lost with them. A volume (`-v $(pwd)/outputs:/app/outputs`) connects a folder on your laptop, so results survive.',
      'Override the default command by adding one after the image name, open a shell with `docker run -it weather-cleaner sh`, and tidy up with `docker ps -a`, `docker rm` and `--rm`.',
    ],
    commands: ['docker-run', 'docker-ps', 'docker-logs', 'docker-exec', 'docker-rm', 'docker-compose'],
    missions: ['docker-1-first-image', 'docker-3-data-in-out', 'docker-4-slim-composed'],
    tour: '`docker run` starts a container from the image: the same result on every machine.',
  },
  {
    id: 'upstream',
    label: 'Upstream & forks',
    sub: 'someone else’s repo',
    category: 'github',
    x: 540,
    y: 82,
    text: [
      'You cannot push to a repository you do not own. Instead you fork it: GitHub copies it into your account, and you push to your fork.',
      'Clone your fork, then add the original as a second remote: `git remote add upstream <url>`. `git fetch upstream` and `git merge upstream/main` keep your fork up to date.',
      'Changes go back to the original through a pull request from your fork.',
    ],
    commands: ['git-remote', 'git-clone', 'git-fetch'],
    missions: ['github-4-contributor', 'github-5-maintainer'],
    tour: 'Contributing to someone else’s project starts with a fork of their upstream repository.',
  },
  {
    id: 'origin',
    label: 'origin',
    sub: 'your repo on GitHub',
    category: 'github',
    x: 540,
    y: 200,
    text: [
      '`origin` is the usual name of the remote your repository came from or was published to. Connect with `git remote add origin <url>` (Workflow A) or start with `git clone <url>` (Workflow B).',
      'Pushing needs authentication: generate a key with `ssh-keygen`, add the public key on GitHub and test it with `ssh -T git@github.com`. HTTPS URLs can only read in this simulation.',
      '`git push` uploads your commits; it is rejected if the remote has commits you do not have. Then `git pull` (fetch + merge or rebase) first, resolve any conflict, and push again.',
    ],
    commands: ['git-push', 'git-pull', 'git-fetch', 'git-clone', 'git-remote', 'ssh-keygen', 'ssh'],
    missions: ['github-1-keys', 'github-2-publish-clone', 'github-3-team-rhythm'],
    tour: '`git push` uploads your commits to origin on GitHub, where the team can see them.',
  },
  {
    id: 'pr',
    label: 'Pull request',
    sub: 'review → merge',
    category: 'github',
    x: 720,
    y: 82,
    text: [
      'A pull request asks to merge one branch into another. Push a feature branch, then open the PR on GitHub: it shows the commits, the files changed and, once a workflow exists, the checks.',
      'Reviewers comment on lines and then Comment, Approve or Request changes. New commits pushed to the branch update the PR automatically.',
      'Branch protection can require passing checks before merging. Merge (with a merge commit, squash or rebase), then `git pull` on your laptop to get the result.',
    ],
    commands: ['git-push', 'git-switch', 'git-pull'],
    missions: ['github-4-contributor', 'github-5-maintainer', 'actions-3-pr-checks', 'cicd-2-full-pipeline'],
    tour: 'A pull request lets teammates review a branch, and the checks run, before it is merged.',
  },
  {
    id: 'secrets',
    label: 'Secrets',
    sub: 'tokens for workflows',
    category: 'github',
    x: 720,
    y: 200,
    text: [
      'Passwords and tokens never go into the repository: everything committed is visible to everyone who can read it, forever (it stays in the history).',
      'Store them under Settings → Secrets and variables → Actions, and use them in a workflow as `${{ secrets.DOCKERHUB_TOKEN }}`. GitHub masks their values as `***` in the logs.',
      'For Docker Hub, create an access token instead of using your password: it can be limited and revoked.',
    ],
    commands: ['yaml-secrets'],
    missions: ['cicd-1-secrets'],
    tour: 'Secrets hold the registry token, so the workflow can log in without a password in the code.',
  },
  {
    id: 'trigger',
    label: 'Workflow trigger',
    sub: '.github/workflows/ci.yml',
    category: 'ci',
    x: 630,
    y: 330,
    text: [
      'A workflow is a YAML file in `.github/workflows/`. Its `on:` section says when it runs: on a `push`, a `pull_request` or by hand (`workflow_dispatch`), optionally only for some `branches` or `paths`.',
      'Each run starts fresh virtual machines (runners), checks out the commit and runs the jobs. Jobs run in parallel unless one `needs` another.',
      'Mistakes show up in the Actions tab: a YAML error stops the run before it starts, and a failing step turns its job red.',
    ],
    commands: ['yaml-name-on', 'yaml-filters', 'yaml-jobs', 'yaml-steps'],
    missions: ['actions-1-first-workflow', 'actions-2-red-to-green'],
    tour: 'Every push to GitHub triggers the workflow defined in `ci.yml`.',
  },
  {
    id: 'lint',
    label: 'lint job',
    sub: 'ruff check',
    category: 'ci',
    x: 540,
    y: 410,
    text: [
      'The lint job installs ruff and runs `ruff check .` (and often `ruff format --check .`) on a clean runner. Any finding fails the step, which fails the job.',
      'Because it starts from a fresh checkout, it catches what is committed, not what happens to be on your laptop.',
    ],
    commands: ['ruff-check', 'yaml-steps'],
    missions: ['actions-3-pr-checks'],
    tour: 'The lint job runs ruff on a fresh machine…',
  },
  {
    id: 'test',
    label: 'test job',
    sub: 'pip install, pytest',
    category: 'ci',
    x: 720,
    y: 410,
    text: [
      'The test job sets up Python, runs `pip install -r requirements.txt` and then `pytest`. A typo in `requirements.txt` (like `panda`) fails the install step before a single test runs.',
      'Test and lint have no `needs` between them, so they run side by side, which is faster.',
    ],
    commands: ['pytest', 'pip-install', 'yaml-steps'],
    missions: ['actions-1-first-workflow', 'actions-2-red-to-green', 'actions-3-pr-checks'],
    tour: '…while the test job installs the dependencies and runs pytest, in parallel.',
  },
  {
    id: 'buildpush',
    label: 'build-and-push',
    sub: 'needs: [test, lint]',
    category: 'ci',
    x: 630,
    y: 490,
    text: [
      '`needs: [test, lint]` makes this job wait for both. If either fails, it is skipped: that is the quality gate, and a broken image never reaches the registry.',
      'With `if: github.ref == \'refs/heads/main\'` it only publishes from main, not from every feature branch or pull request.',
      'It logs in with the secrets (`docker/login-action`), then builds and pushes the image (`docker/build-push-action`).',
    ],
    commands: ['yaml-needs', 'yaml-docker-actions', 'docker-login', 'docker-push'],
    missions: ['cicd-2-full-pipeline'],
    tour: 'Only when both pass does build-and-push build the image and publish it: `needs` is the quality gate.',
  },
  {
    id: 'registry',
    label: 'Docker Hub',
    sub: 'weather-cleaner:latest',
    category: 'registry',
    x: 974,
    y: 410,
    text: [
      'A registry stores images by name and tag, like `ada/weather-cleaner:latest`. Anyone allowed to can `docker pull` it and get exactly the same image.',
      'Push by hand with `docker login`, `docker tag weather-cleaner ada/weather-cleaner:latest` and `docker push`, or let CI do it on every push to main.',
      'The `latest` tag is just a name that moves to the newest push; it says nothing about which commit an image came from.',
    ],
    commands: ['docker-login', 'docker-tag', 'docker-push', 'docker-pull'],
    missions: ['cicd-1-secrets', 'cicd-2-full-pipeline'],
    tour: 'The image lands in the registry as `:latest`, ready for anyone to `docker pull`.',
  },
]

export const MAP_EDGES: MapEdge[] = [
  { id: 'add', from: 'workdir', to: 'staging', label: 'git add', bend: 14 },
  { id: 'commit', from: 'staging', to: 'localrepo', label: 'git commit', bend: 14 },
  { id: 'checkout', from: 'localrepo', to: 'workdir', label: 'switch', via: [[24, 185]], labelAt: [34, 140] },
  { id: 'check', from: 'workdir', to: 'tools', label: 'pytest · ruff' },
  { id: 'build', from: 'workdir', to: 'image', label: 'docker build', via: [[215, 185], [215, 380]], labelAt: [262, 338] },
  { id: 'run', from: 'image', to: 'container', label: 'docker run' },
  { id: 'push', from: 'localrepo', to: 'origin', label: 'git push', bend: -14 },
  { id: 'pull', from: 'origin', to: 'localrepo', label: 'pull · fetch · clone', bend: -14 },
  { id: 'fork', from: 'upstream', to: 'origin', label: 'fork', bend: 10 },
  { id: 'open-pr', from: 'origin', to: 'pr', label: 'open PR', bend: 16 },
  { id: 'merge-pr', from: 'pr', to: 'origin', label: 'merge', bend: 16 },
  { id: 'trigger', from: 'origin', to: 'trigger', label: 'on: push / pull_request', via: [[560, 290]] },
  { id: 'to-lint', from: 'trigger', to: 'lint', label: '' },
  { id: 'to-test', from: 'trigger', to: 'test', label: '' },
  { id: 'lint-gate', from: 'lint', to: 'buildpush', label: '' },
  { id: 'test-gate', from: 'test', to: 'buildpush', label: '' },
  { id: 'use-secrets', from: 'secrets', to: 'buildpush', label: 'secrets.*', via: [[847, 200], [847, 490]] },
  { id: 'publish', from: 'buildpush', to: 'registry', label: 'push image', via: [[630, 548], [884, 548], [884, 410]] },
  { id: 'docker-push', from: 'image', to: 'registry', label: 'docker push', via: [[95, 565], [974, 565]] },
  { id: 'docker-pull', from: 'registry', to: 'image', label: 'docker pull', via: [[1060, 410], [1060, 586], [60, 586]] },
]

export const nodeById = (id: string) => MAP_NODES.find((n) => n.id === id)!

/** The guided tour order (presenter mode on the overview), following one change end to end. */
export const TOUR = ['workdir', 'tools', 'staging', 'localrepo', 'origin', 'upstream', 'pr', 'trigger', 'lint', 'test', 'secrets', 'buildpush', 'registry', 'image', 'container']

/** The edges a change travels along in the "Play the journey" animation, in order; edges in one group run together. */
export const JOURNEY: string[][] = [['check'], ['add'], ['commit'], ['push'], ['open-pr'], ['merge-pr'], ['trigger'], ['to-lint', 'to-test'], ['lint-gate', 'test-gate'], ['use-secrets'], ['publish']]
