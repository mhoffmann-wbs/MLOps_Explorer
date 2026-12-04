// "Predict the outcome" quizzes. Each one belongs to missions (shown once the mission is solved) and to map nodes
// (shown in the overview inspector). Questions with `predict` describe a real scenario; a test runs it in the engine
// and checks that the answer key matches what the simulation actually does.
import { status } from '../sim/git/repo'
import { COMMITTED_BASE } from '../sim/missions/chapter1'
import { laptop, prepare, projectRepo } from '../sim/missions/runner'
import type { MissionState, Step } from '../sim/missions/types'
import { FORECAST_PY } from '../sim/project/files'
import { exec } from '../sim/world'

export interface Prediction {
  start: () => MissionState
  /** Runs before the question's moment (on the student's laptop). */
  setup: Step[]
  command: string
  /** Which choice is right, judged from the engine's result. */
  judge: (r: { before: MissionState; after: MissionState; output: string; exitCode: number }) => number
}

export interface Quiz {
  id: string
  question: string
  choices: string[]
  answer: number
  /** Why, shown after answering. */
  explain: string
  missions: string[]
  nodes: string[]
  predict?: Prediction
}

const committed = (extra: Step[] = []) => prepare(laptop(), 'you', [...COMMITTED_BASE, ...extra])

export const QUIZZES: Quiz[] = [
  {
    id: 'status-untracked',
    question: 'You just ran `git init` in a folder full of files. What does `git status` call them?',
    choices: ['Staged', 'Untracked', 'Committed'],
    answer: 1,
    explain: 'A new repository tracks nothing yet. Files only become tracked once you `git add` and commit them.',
    missions: ['git-1-hello'],
    nodes: ['workdir'],
  },
  {
    id: 'ignore-env',
    question: 'The folder contains `.env`, and `.gitignore` lists `.env`. You run `git add .`. Is `.env` staged?',
    choices: ['Yes: `git add .` stages everything', 'No: ignored files are skipped', 'Only its first line'],
    answer: 1,
    explain: 'Ignored files are left out of `git add .` and out of `git status`. That is how secrets stay out of history. (If a file was already staged before you ignored it, `git rm --cached` takes it back out.)',
    missions: ['git-2-first-save-points'],
    nodes: ['staging'],
    predict: {
      start: () => prepare(laptop(), 'you', ['git init', 'echo ".env" > .gitignore']),
      setup: [],
      command: 'git add .',
      judge: ({ after }) => ('.env' in projectRepo(after)!.index ? 0 : 1),
    },
  },
  {
    id: 'pickaxe',
    question: 'What does `git log -S"9 / 5"` list?',
    choices: ['Commits whose message contains "9 / 5"', 'Commits that added or removed the text "9 / 5"', 'Every commit that touched a Python file'],
    answer: 1,
    explain: 'The "pickaxe" `-S` finds commits that changed how often a piece of text appears in the code. To search messages instead, use `--grep`.',
    missions: ['git-3-history-detective'],
    nodes: ['localrepo'],
  },
  {
    id: 'merge-ff',
    question: 'On main, nobody has committed since you branched off. Your branch `feature/forecast` has one new commit. What does `git merge feature/forecast` do?',
    choices: ['A fast-forward: main simply moves to your commit', 'It creates a merge commit with two parents', 'It stops with a merge conflict'],
    answer: 0,
    explain: 'If main has not moved, there is nothing to combine: git slides the main label forward. A merge commit is only needed when both sides have new commits.',
    missions: ['git-4-branch-out'],
    nodes: ['localrepo'],
    predict: {
      start: () => committed(),
      setup: ['git switch -c feature/forecast', { edit: 'src/forecast.py', content: FORECAST_PY }, 'git add src/forecast.py', 'git commit -m "feat: forecast tomorrow"', 'git switch main'],
      command: 'git merge feature/forecast',
      judge: ({ after, output }) => {
        if (/CONFLICT/.test(output)) return 2
        const repo = projectRepo(after)!
        return repo.commits[repo.branches.main].parents.length > 1 ? 1 : 0
      },
    },
  },
  {
    id: 'reset-soft',
    question: 'You run `git reset --soft HEAD~1` right after a commit that changed README.md. Where is that change now?',
    choices: ['Gone for good', 'Staged, ready to be committed again', 'Only in the working directory, not staged'],
    answer: 1,
    explain: '`--soft` only moves the branch back; the staging area and working directory keep the change. `--mixed` (the default) would also unstage it, and `--hard` would throw it away.',
    missions: ['git-5-undo'],
    nodes: ['localrepo', 'staging'],
    predict: {
      start: () => committed(),
      setup: [{ edit: 'README.md', content: (c) => c + '\nRun the tests with `pytest`.\n' }, 'git commit -am "docs: explain how to run the tests"'],
      command: 'git reset --soft HEAD~1',
      judge: ({ after }) => {
        const st = status(after.world.machines.you, projectRepo(after)!)
        return st.staged.some((e) => e.path === 'README.md') ? 1 : st.unstaged.some((e) => e.path === 'README.md') ? 2 : 0
      },
    },
  },
  {
    id: 'revert-vs-reset',
    question: 'A bad commit is already on GitHub and your teammates have pulled it. How do you undo it?',
    choices: ['`git reset --hard HEAD~1` and push', '`git revert <hash>` and push', 'Delete the repository and start over'],
    answer: 1,
    explain: '`revert` adds a new commit that undoes the old one, so nobody’s history is rewritten. `reset` is for commits that only exist on your machine.',
    missions: ['git-5-undo'],
    nodes: ['localrepo'],
  },
  {
    id: 'rebase-hashes',
    question: 'You run `git rebase main` on a feature branch with two commits. Do those commits keep their hashes?',
    choices: ['Yes, rebase only moves the branch label', 'No, they are replayed as new commits with new hashes'],
    answer: 1,
    explain: 'A commit’s hash depends on its parent. Rebasing gives the commits a new parent, so git creates new commits. That is why you never rebase commits others already have.',
    missions: ['git-6-rewriting-history'],
    nodes: ['localrepo'],
    predict: {
      start: () => committed(),
      setup: [
        'git switch -c feature/forecast',
        { edit: 'src/forecast.py', content: FORECAST_PY },
        'git add src/forecast.py',
        'git commit -m "feat: forecast tomorrow"',
        'git switch main',
        { edit: 'README.md', content: (c) => c + '\nSee CONTRIBUTING for the workflow.\n' },
        'git commit -am "docs: link the workflow"',
        'git switch feature/forecast',
      ],
      command: 'git rebase main',
      judge: ({ before, after }) => (projectRepo(before)!.branches['feature/forecast'] === projectRepo(after)!.branches['feature/forecast'] ? 0 : 1),
    },
  },
  {
    id: 'detached',
    question: 'After `git switch --detach HEAD~2` you make a commit. What happens to it when you switch back to main?',
    choices: ['It is merged into main automatically', 'No branch points to it, so it is easy to lose (only the reflog remembers it)', 'Git refuses to switch'],
    answer: 1,
    explain: 'In detached HEAD, commits belong to no branch. Before leaving, keep them with `git switch -c <new-branch>`.',
    missions: ['git-6-rewriting-history'],
    nodes: ['localrepo'],
  },
  {
    id: 'public-key',
    question: 'Which file do you paste into GitHub → Settings → SSH keys?',
    choices: ['`~/.ssh/id_ed25519`', '`~/.ssh/id_ed25519.pub`', 'Both'],
    answer: 1,
    explain: 'Only the public key (`.pub`) is shared. The private key never leaves your laptop: whoever has it can push as you.',
    missions: ['github-1-keys'],
    nodes: ['origin'],
  },
  {
    id: 'publish-vs-clone',
    question: 'The repository already exists on GitHub and you have nothing locally yet. Which workflow do you use?',
    choices: ['`git init`, `git remote add origin …`, `git push -u origin main`', '`git clone <url>`'],
    answer: 1,
    explain: '`clone` downloads the repository with its history and sets up `origin` for you. `remote add` + `push -u` is for publishing a project that exists only on your laptop.',
    missions: ['github-2-publish-clone'],
    nodes: ['origin'],
  },
  {
    id: 'rejected-push',
    question: 'Robin pushed to main a minute ago. You have a new local commit and run `git push`. What happens?',
    choices: ['Your commit overwrites Robin’s', 'The push is rejected; you pull first, then push', 'Git merges both automatically on GitHub'],
    answer: 1,
    explain: 'GitHub refuses pushes that would lose commits. `git pull` brings Robin’s work in (merge or rebase, resolve any conflict), then your push goes through.',
    missions: ['github-3-team-rhythm'],
    nodes: ['origin'],
  },
  {
    id: 'fork-push',
    question: 'You want to improve Kai’s public repository. Why fork it first?',
    choices: ['Forks run faster', 'You cannot push to someone else’s repository; you push to your fork and open a pull request', 'GitHub requires a fork before cloning'],
    answer: 1,
    explain: 'Only collaborators can push to a repository. A fork is your own copy to push to; a pull request asks the owner to take your changes.',
    missions: ['github-4-contributor'],
    nodes: ['upstream', 'pr'],
  },
  {
    id: 'after-merge',
    question: 'You merged a pull request on GitHub. Does `main` on your laptop contain the merge now?',
    choices: ['Yes, GitHub updates your laptop', 'No: run `git switch main` and `git pull`'],
    answer: 1,
    explain: 'Your laptop only learns about new commits when you fetch or pull. Until then `origin/main` and your `main` are out of date.',
    missions: ['github-5-maintainer'],
    nodes: ['pr', 'origin'],
  },
  {
    id: 'pytest-discovery',
    question: 'Which of these does pytest run?',
    choices: ['`def check_units()` in `tests/test_clean.py`', '`def test_units()` in `tests/test_clean.py`', '`def test_units()` in `tests/clean_checks.py`'],
    answer: 1,
    explain: 'pytest collects files named `test_*.py` or `*_test.py`, and in them the functions whose names start with `test`.',
    missions: ['quality-1-first-tests'],
    nodes: ['tools', 'test'],
  },
  {
    id: 'xfail',
    question: 'A test marked `@pytest.mark.xfail` fails. How does pytest report the run?',
    choices: ['As a failure (exit code 1)', 'As "xfailed": expected to fail, the run still passes', 'It does not run the test'],
    answer: 1,
    explain: '`xfail` documents a known bug. `skip` is the marker that does not run the test at all.',
    missions: ['quality-1-first-tests'],
    nodes: ['tools'],
  },
  {
    id: 'ruff-fix',
    question: 'What is the difference between `ruff check --fix` and `ruff format`?',
    choices: ['None, they are aliases', '`--fix` repairs lint findings (like unused imports); `format` only changes layout (quotes, spacing, line breaks)', '`format` also deletes unused code'],
    answer: 1,
    explain: 'The linter finds code problems and can fix the safe ones. The formatter never changes what code does, only how it looks.',
    missions: ['quality-2-lint-format'],
    nodes: ['tools', 'lint'],
  },
  {
    id: 'paths-filter',
    question: 'The workflow has `on: push: paths: ["src/**", "tests/**"]`. You push a commit that only changes README.md. Does it run?',
    choices: ['Yes, every push runs it', 'No, none of the changed files match `paths`'],
    answer: 1,
    explain: '`paths` (and `branches`) filter which pushes trigger a workflow. A docs-only change does not need the tests.',
    missions: ['actions-1-first-workflow'],
    nodes: ['trigger'],
  },
  {
    id: 'panda-typo',
    question: '`requirements.txt` says `panda` instead of `pandas`. Which CI step fails first?',
    choices: ['Run tests', 'Install dependencies', 'Check out the code'],
    answer: 1,
    explain: '`pip install -r requirements.txt` cannot find a package called `panda` and stops. The tests never get to run.',
    missions: ['actions-2-red-to-green'],
    nodes: ['test', 'trigger'],
  },
  {
    id: 'parallel-jobs',
    question: 'Jobs `test` and `lint` have no `needs`. How do they run?',
    choices: ['One after the other, in file order', 'In parallel, each on its own fresh runner'],
    answer: 1,
    explain: 'Jobs run in parallel by default. `needs` creates an order (and a gate): the job waits for the ones it needs.',
    missions: ['actions-3-pr-checks'],
    nodes: ['lint', 'test'],
  },
  {
    id: 'daemon',
    question: '`docker build` says "Cannot connect to the Docker daemon". What is wrong?',
    choices: ['The Dockerfile has a typo', 'Docker (Docker Desktop) is not running', 'You need to log in to Docker Hub'],
    answer: 1,
    explain: 'The `docker` command is only a client; the daemon does the work. Start Docker Desktop and try again.',
    missions: ['docker-1-first-image'],
    nodes: ['image'],
  },
  {
    id: 'layer-cache',
    question: 'The Dockerfile copies `requirements.txt`, runs `pip install`, then copies the code. You change only `src/clean.py`. What rebuilds?',
    choices: ['Everything', 'Only the code copy and the layers after it; the pip install layer is CACHED', 'Nothing, the cache is reused'],
    answer: 1,
    explain: 'A layer is rebuilt when its instruction or the files it copies change, and then every layer after it. Putting rarely changing steps first keeps builds fast.',
    missions: ['docker-2-layer-cache'],
    nodes: ['image'],
  },
  {
    id: 'container-files',
    question: 'A container writes `outputs/clean.csv` and exits. You ran it without `-v`. Where is the file?',
    choices: ['In the project folder on your laptop', 'Only inside the stopped container; gone once it is removed', 'In the image'],
    answer: 1,
    explain: 'A container has its own file system. Mount a folder with `-v $(pwd)/outputs:/app/outputs` to keep results on your laptop.',
    missions: ['docker-3-data-in-out'],
    nodes: ['container'],
  },
  {
    id: 'dockerignore',
    question: 'Why add `.env` to `.dockerignore`?',
    choices: ['It makes `docker run` faster', 'So `COPY . .` does not bake the secret into the image, where anyone who pulls it can read it', 'Docker cannot read dotfiles'],
    answer: 1,
    explain: '`.dockerignore` filters the build context. Everything copied into an image travels with it to the registry.',
    missions: ['docker-4-slim-composed'],
    nodes: ['image'],
  },
  {
    id: 'secret-storage',
    question: 'Where does the Docker Hub token for the workflow belong?',
    choices: ['In `ci.yml`, it is only a token', 'In a GitHub Actions secret, used as `${{ secrets.DOCKERHUB_TOKEN }}`', 'In README.md so the team can find it'],
    answer: 1,
    explain: 'Everything in the repository is readable by everyone with access, forever. Secrets are stored encrypted and masked as `***` in logs.',
    missions: ['cicd-1-secrets'],
    nodes: ['secrets', 'registry'],
  },
  {
    id: 'gate',
    question: '`build-and-push` has `needs: [test, lint]`. A test fails. What happens to `build-and-push`?',
    choices: ['It runs anyway and pushes the image', 'It is skipped, so no broken image is published', 'It waits until someone fixes the test'],
    answer: 1,
    explain: 'A job only starts when every job it needs succeeded; otherwise it is skipped. That is the quality gate of the pipeline.',
    missions: ['cicd-2-full-pipeline'],
    nodes: ['buildpush'],
  },
]

export const quizzesForMission = (id: string) => QUIZZES.filter((q) => q.missions.includes(id))
export const quizzesForNode = (id: string) => QUIZZES.filter((q) => q.nodes.includes(id))

/** Plays a prediction in the engine (used by the tests, and available to show "what really happened"). */
export function playPrediction(p: Prediction) {
  const before = prepare(p.start().world, 'you', p.setup)
  const r = exec(before.world, 'you', p.command)
  const after: MissionState = { ...before, world: r.world }
  return { before, after, output: r.output.map((l) => l.text).join('\n'), exitCode: r.exitCode }
}
