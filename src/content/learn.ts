// The Learn page: one long-form chapter per course chapter (same ids as CHAPTERS), written to be read on its own.
// It expands the map inspectors' "How it works" text into a full explanation, following PLAN.md's curriculum reference.

/** A paragraph (with `code` and **bold** spans), a bullet list, a code block or a "watch out" callout. */
export type LearnBlock = string | { list: string[] } | { code: string; caption?: string } | { tip: string }

export interface LearnSection {
  id: string
  title: string
  body: LearnBlock[]
}

export interface LearnChapter {
  /** Same id as the chapter in CHAPTERS. */
  id: string
  /** One or two sentences under the title: why this matters. */
  lead: string
  sections: LearnSection[]
  /** Map nodes this chapter explains (links to the map, and their quizzes under "Check yourself"). */
  nodes: string[]
  /** The most important cheat-sheet entries. */
  commands: string[]
}

export const LEARN: LearnChapter[] = [
  {
    id: 'git',
    lead: 'Git records the history of your project on your own laptop. Before anything is shared, you need one mental model: three places a change passes through, and commits as save points you can always go back to.',
    nodes: ['workdir', 'staging', 'localrepo'],
    commands: ['git-config', 'git-init', 'git-status', 'git-add', 'git-commit', 'git-diff', 'git-log', 'git-show', 'git-switch', 'git-merge', 'git-restore', 'git-reset', 'git-revert', 'git-stash', 'git-reflog'],
    sections: [
      {
        id: 'setup',
        title: 'Setting up a repository',
        body: [
          'Git needs to know who you are before it can sign your commits. You set that once per laptop with `git config --global user.name "Ada Lovelace"` and `git config --global user.email "ada@example.com"`; `git config --list` shows what is set.',
          '`git init` turns an ordinary folder into a repository. It creates a hidden `.git` folder: the repository’s brain. Everything git knows lives in there: every commit ever made (`objects`), the branches (`refs`) and `HEAD`, which says where you are right now. Delete `.git` and the folder is a plain folder again, history gone.',
          { code: 'git config --global user.name "Ada Lovelace"\ngit config --global user.email "ada@example.com"\ngit init\nls -a .git', caption: 'A new repository' },
        ],
      },
      {
        id: 'three-trees',
        title: 'The three trees',
        body: [
          'Every change moves through three places. Almost every git command moves a change from one to another, so once this picture is clear, the commands stop being magic.',
          {
            list: [
              '**Working directory**: the project folder as you see it in your editor. Real files you open, change and run. Git watches it but never saves anything here on its own.',
              '**Staging area** (also called the index): the draft of your next commit. `git add <file>` copies a file’s current content into it. Only what is staged goes into the commit.',
              '**Repository**: the permanent history inside `.git`. `git commit` turns the staging area into a commit.',
            ],
          },
          '`git status` compares the three and tells you, file by file, what is untracked (git has never seen it), modified (changed but not staged) or staged (ready to be committed). Run it constantly; it is the cheapest command there is and usually tells you what to type next.',
          '`git diff` shows the lines you changed but have not staged yet; `git diff --staged` shows what is staged and about to be committed.',
        ],
      },
      {
        id: 'commits',
        title: 'Commits: save points',
        body: [
          'A commit is a snapshot of the whole project with an author, a date, a message and a pointer to the commit before it (its parent). Its id is a hash of all that, like `3f2a9c1`; the first few characters are enough to name it.',
          'The staging area lets you split work into clean commits. Changed the README, the requirements and the data at once? Stage the README and requirements for a `chore:` commit, then the data for a `data:` commit.',
          '**The golden rule**: commit after each logical, self-contained unit of work, like save points in a video game. A small working feature, a specific bug fix, a piece of documentation, and always *before* you start a risky change. Not on a timer and not once a day.',
          'Messages in this course follow **conventional commits**: a type prefix, then a short summary in the imperative mood (“add”, not “added”). The workspace’s commit coach checks them for you.',
          { list: ['`feat:` a new feature', '`fix:` a bug fix', '`docs:` documentation only', '`test:` tests', '`refactor:` restructured code, same behaviour', '`chore:` housekeeping (dependencies, config)', '`data:` data files', '`ci:` workflow files'] },
          '`.gitignore` lists files git should never track: secrets like `.env`, virtual environments, caches and generated output. If a file is already tracked, adding it to `.gitignore` is not enough: `git rm --cached <file>` stops tracking it but keeps it on disk.',
          { tip: 'Anything you commit stays in the history, even after you delete the file. A password that was committed once must be treated as leaked.' },
        ],
      },
      {
        id: 'history',
        title: 'Reading the history',
        body: [
          '`git log` lists the commits from newest to oldest. `--oneline` makes it compact, `--stat` adds which files changed, `-p` adds the full diff and `--graph` draws the branches.',
          'Filters narrow it down: `--author=Robin`, `--since="1 day ago"`, `--grep=fix` (search the messages) and `-- <path>` (only commits touching that file). `git show <hash>` shows one commit in full.',
          'The detective’s tool is the pickaxe: `git log -S"text"` finds the commits that added or removed that text. When a bug appears and five unrelated commits came after it, `git log -p -- src/clean.py` and `git log -S` find the culprit in seconds.',
        ],
      },
      {
        id: 'branches',
        title: 'Branches and merging',
        body: [
          'A branch is nothing more than a movable label on a commit. When you commit, the current branch moves forward to the new commit. `HEAD` marks which branch you are on.',
          '`git switch -c feature/forecast` creates a branch and moves to it; `git switch main` goes back and updates the working directory to match. Name branches after what they are for: `feature/…`, `fix/…`, `docs/…`.',
          '`git merge <branch>` brings another branch’s work into the current one. There are two outcomes:',
          {
            list: [
              '**Fast-forward**: `main` has not moved since you branched, so git simply moves the `main` label forward. No new commit.',
              '**Merge commit**: both branches have new commits, so git creates a commit with two parents that joins them. `git log --graph` shows the fork and the join.',
            ],
          },
          'When both branches changed the same lines, git cannot decide and stops with a **merge conflict**. It writes both versions into the file between markers. Edit the file to the final version you want, remove the markers, `git add` it and `git commit`. Conflicts are normal, not errors. Afterwards, delete the finished branch with `git branch -d`.',
          { code: '<<<<<<< HEAD\nForecasts tomorrow’s temperature.\n=======\nForecasts tomorrow’s temperature per station.\n>>>>>>> feature/stations', caption: 'Conflict markers: yours on top, theirs below' },
        ],
      },
      {
        id: 'undo',
        title: 'Undoing mistakes',
        body: [
          'Undoing means moving a change back between the three trees. Pick the tool by where the mistake is:',
          {
            list: [
              '`git restore <file>`: throw away an edit you have not staged. Uncommitted work you throw away is gone for good.',
              '`git restore --staged <file>`: unstage a file and keep the edit.',
              '`git commit --amend`: fix the last commit (its message, or a file you forgot to add).',
              '`git revert <hash>`: make a new commit that undoes an old one. Safe for history others already have.',
              '`git reset --soft HEAD~1` keeps the changes staged, `--mixed` (the default) keeps them unstaged, `--hard` throws them away.',
              '`git stash` parks unfinished work so you can switch branches for an urgent fix; `git stash pop` brings it back.',
            ],
          },
          '**Reset or revert?** If the commits exist only on your laptop, `reset` is fine: you are editing a draft. Once they are pushed and shared, use `revert`: you are correcting a published article, and others already have the original.',
          'The safety net is `git reflog`: it remembers every place `HEAD` has been. Even after a careless `git reset --hard`, find the lost commit in the reflog and `git reset --hard <hash>` back to it.',
        ],
      },
      {
        id: 'beyond',
        title: 'Beyond the basics',
        body: [
          '`git rebase main` replays your branch’s commits on top of `main`, giving a straight line instead of a merge commit. It rewrites those commits (new hashes), so only rebase commits nobody else has.',
          '`git cherry-pick <hash>` copies one commit onto the current branch. `git tag v1.0` names a commit for good; tags are pushed with `git push --tags`.',
          'Switching to a commit instead of a branch (`git switch --detach <hash>`) gives you a **detached HEAD**: you can look around and even commit, but no branch follows. Before you leave, `git switch -c <name>` to keep those commits.',
        ],
      },
    ],
  },
  {
    id: 'github',
    lead: 'GitHub hosts a copy of your repository so a team can share it. Your laptop still does the real work: you push commits up, pull other people’s commits down, and propose changes through pull requests.',
    nodes: ['origin', 'upstream', 'pr'],
    commands: ['ssh-keygen', 'ssh', 'git-remote-add', 'git-clone', 'git-push', 'git-pull', 'git-fetch'],
    sections: [
      {
        id: 'ssh',
        title: 'Proving who you are: SSH keys',
        body: [
          'Reading a public repository needs no login, but pushing does. The usual way is an SSH key pair: a private key that never leaves your laptop, and a public key you give to GitHub.',
          'Check for an existing key with `ls ~/.ssh`. If there is none, `ssh-keygen -t ed25519 -C "ada@example.com"` creates `id_ed25519` (private) and `id_ed25519.pub` (public). Paste the content of the `.pub` file into GitHub → Settings → SSH keys, then test the connection.',
          { code: 'ssh-keygen -t ed25519 -C "ada@example.com"\ncat ~/.ssh/id_ed25519.pub\nssh -T git@github.com\n# Hi ada! You\'ve successfully authenticated, but GitHub does not provide shell access.', caption: 'Create and test a key' },
          { tip: 'Never share or upload the private key (the file without `.pub`). In this simulation HTTPS URLs can only read; push over SSH.' },
        ],
      },
      {
        id: 'remotes',
        title: 'Remotes: publish or clone',
        body: [
          'A remote is a named URL of another copy of the repository. By convention the main one is called `origin`. There are two ways to get one:',
          {
            list: [
              '**Workflow A, publish an existing project**: create an *empty* repository on GitHub (no README, no `.gitignore`, or the two histories will clash), then `git remote add origin <ssh-url>` and `git push -u origin main`.',
              '**Workflow B, start from GitHub**: `git clone <url>`. The remote and the upstream branch are set up for you.',
            ],
          },
          'For a new project, create it on GitHub first and clone it; use `remote add` only to publish something that already exists. `git remote -v` lists your remotes.',
          'The `-u` in `git push -u origin main` sets the upstream branch: from then on, a plain `git push` or `git pull` knows where to go.',
        ],
      },
      {
        id: 'push-pull',
        title: 'Push, pull and the team rhythm',
        body: [
          '`git push` uploads your new commits; `git pull` downloads others’ commits and merges them into your branch. `git pull` is really two commands: `git fetch` (download) followed by a merge (or rebase). `git fetch` alone updates `origin/main` without touching your files, so you can look before you merge.',
          'The rhythm: **pull before you start work, push when a logical change is done**.',
          'If a teammate pushed while you were working, your push is **rejected**: the remote has work you do not have, and git will not overwrite it. Pull first. When both sides have new commits, git asks how to combine them:',
          {
            list: [
              '**merge** (`pull.rebase false`): a merge commit. Transparent, no rewritten history. The recommended default for teams.',
              '**rebase** (`pull.rebase true`): your commits are replayed on top of theirs, for a straight line.',
              '**fast-forward only** (`pull.ff only`): refuses whenever both sides moved.',
            ],
          },
          'Choose once with `git config --global pull.rebase false`. If you both changed the same lines, the pull stops with a conflict: resolve it exactly as with a local merge, commit and push.',
        ],
      },
      {
        id: 'forks',
        title: 'Forks: contributing to someone else’s project',
        body: [
          'You cannot push to a repository you do not own. Instead you **fork** it: GitHub copies it into your account, and you push to your fork.',
          'Clone your fork, then add the original as a second remote called `upstream`. `git fetch upstream` and `git merge upstream/main` keep your fork up to date with what the maintainers merged since.',
          { code: 'git clone git@github.com:ada/weather-cleaner.git\ncd weather-cleaner\ngit remote add upstream git@github.com:kai/weather-cleaner.git\ngit fetch upstream\ngit merge upstream/main', caption: 'A fork with an upstream remote' },
        ],
      },
      {
        id: 'pull-requests',
        title: 'Pull requests and review',
        body: [
          'A pull request (PR) asks to merge one branch into another, and gives the team a place to review it first. The contributor’s cycle, one change per branch:',
          { list: ['`git switch -c docs/setup-steps` (a descriptive branch)', 'edit, `git add`, `git commit -m "docs: …"`', '`git push -u origin docs/setup-steps`', 'click **Compare & pull request** on GitHub and describe what and why', '`git switch main` and start the next change on a new branch'] },
          'The maintainer reads the **Files changed** tab, comments on lines with the `+` in the gutter, and finishes with **Review changes**: Comment, Approve or Request changes. Commits pushed to the branch later update the PR automatically.',
          'Then: **Merge** (as a merge commit, squashed into one commit, or rebased), or **Close** with a polite explanation (a duplicate, out of scope). Branch protection can require approvals and passing checks before the merge button works.',
          'After a merge on GitHub, your laptop does not know yet: `git pull` on `main`. The full cycle is Fork → Branch → Change → Push → PR → Review → Merge → Sync.',
        ],
      },
    ],
  },
  {
    id: 'quality',
    lead: 'Before code is shared it should work and be tidy. pytest proves it works, ruff keeps it clean, and both run in seconds on your laptop, long before a teammate or CI ever sees the code.',
    nodes: ['tools'],
    commands: ['venv', 'pip-install', 'pytest', 'ruff-check', 'ruff-rule', 'ruff-format', 'pre-commit'],
    sections: [
      {
        id: 'environments',
        title: 'Environments and dependencies',
        body: [
          'A project’s dependencies go into a virtual environment, so they do not clash with other projects. `python -m venv .venv` creates one, `source .venv/bin/activate` switches to it and `pip install -r requirements.txt` installs what the project needs.',
          '`requirements.txt` is the list everyone (and CI, and Docker) installs from. A typo in it (`panda` instead of `pandas`) fails the install everywhere, which is exactly what you want to notice early.',
          'Keep `.venv/` in `.gitignore`: the environment is rebuilt from `requirements.txt`, never committed.',
        ],
      },
      {
        id: 'pytest',
        title: 'Testing with pytest',
        body: [
          'pytest finds files named `test_*.py` (usually in `tests/`), runs every function whose name starts with `test_` and reports each as passed or failed. A test is a plain function with a plain `assert`.',
          { code: 'from src.clean import to_celsius\n\n\ndef test_boiling_point_in_fahrenheit():\n    assert to_celsius(212, "F") == 100', caption: 'tests/test_clean.py' },
          'When an assert fails, pytest shows the values on both sides, so you see *what* was wrong, not just *that* something was.',
          'Useful options: `-v` lists every test, `-k "celsius"` runs only matching tests, `-x` stops at the first failure. `@pytest.mark.skip(reason=…)` skips a test; `@pytest.mark.xfail` marks a known failure.',
          '**Fixtures** (`@pytest.fixture`) provide reusable setup, injected by parameter name. **Parametrisation** (`@pytest.mark.parametrize`) runs one test with many inputs, each reported separately. `pytest --cov=src --cov-report=term-missing` shows which lines no test ever runs.',
          'Test-driven development turns the order around: write the failing test first, then the code that makes it pass.',
          { tip: 'In this simulation pytest really runs the project’s Python. Logic it cannot run (pandas, file I/O) is reported as “not simulated”, never as a pass, which is why the project keeps its testable logic in small pure functions.' },
        ],
      },
      {
        id: 'ruff-check',
        title: 'Linting with ruff check',
        body: [
          'A linter reads code without running it and flags likely mistakes: unused imports, undefined names, unused variables, stray `print` calls. `ruff check .` lists every finding with a rule code and a location; `ruff rule F841` explains a rule.',
          '`ruff check . --fix` applies only **safe** fixes, like removing an unused import (F401). Others, like an unused variable (F841), need a human to decide what was meant.',
          'Which rules apply is configured in `pyproject.toml`:',
          { code: '[tool.ruff.lint]\nselect = ["E", "F", "I", "T20"]', caption: 'pyproject.toml: pycodestyle errors, Pyflakes, import sorting, print detection' },
          'Silence one finding on one line with `# noqa: F841`, sparingly and on purpose.',
        ],
      },
      {
        id: 'ruff-format',
        title: 'Formatting with ruff format',
        body: [
          'A formatter rewrites the layout (spacing, quotes, line breaks) so everyone’s code looks the same and diffs only show real changes. `ruff format .` rewrites the files; `ruff format . --diff` previews; `ruff format . --check` changes nothing and just fails if anything would change, which is what CI uses.',
          'A **pre-commit hook** runs ruff on every `git commit` and blocks the commit if it fails. Configure it in `.pre-commit-config.yaml` and install it with `pre-commit install`.',
          'Run the same checks locally that CI runs. Then a red CI run is never a surprise: it failed on your laptop first.',
        ],
      },
    ],
  },
  {
    id: 'actions',
    lead: 'GitHub Actions runs your checks on GitHub’s machines on every push and pull request. Nobody has to remember to run the tests, and a broken change is visible before it is merged.',
    nodes: ['trigger', 'lint', 'test'],
    commands: ['yaml-name-on', 'yaml-filters', 'yaml-jobs', 'yaml-steps', 'yaml-uses'],
    sections: [
      {
        id: 'workflow-file',
        title: 'The workflow file',
        body: [
          'A workflow is a YAML file in `.github/workflows/`; the folder name has to be exact. This course builds `ci.yml` by hand so every line is understood. YAML uses indentation for structure, so a single space out of place makes GitHub reject the file before anything runs.',
          { code: 'name: CI\n\non:\n  push:\n    branches: [ main ]\n    paths: ["src/**", "tests/**", "data/**", "requirements.txt", ".github/workflows/**"]\n\njobs:\n  build:\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    steps:\n      - name: Check out repository\n        uses: actions/checkout@v4\n      - name: Set up Python\n        uses: actions/setup-python@v5\n        with:\n          python-version: "3.11"\n      - name: Install dependencies\n        run: |\n          python -m pip install --upgrade pip\n          pip install -r requirements.txt\n      - name: Run tests\n        run: pytest -v', caption: '.github/workflows/ci.yml, first version' },
        ],
      },
      {
        id: 'triggers',
        title: 'Triggers: when it runs',
        body: [
          '`on:` says when the workflow runs: on a `push`, on a `pull_request` (opened or updated), or by hand with `workflow_dispatch`.',
          '`branches: [ main ]` limits pushes to main. `paths:` limits it further to pushes that touch those files; `**` means any file in any subfolder. A push that only changes the README therefore does not start a run, which saves free minutes.',
          'Running on `pull_request` is what makes CI useful for a team: the checks run on the proposed change *before* it is merged, and show up on the PR.',
        ],
      },
      {
        id: 'jobs-steps',
        title: 'Jobs, runners and steps',
        body: [
          'Each entry under `jobs:` runs on its own fresh virtual machine, the **runner** (`runs-on: ubuntu-latest`). Nothing from your laptop is there: not your files, not your installed packages. `timeout-minutes` is a safety cap.',
          'A job is a list of `steps`, run in order. Each step either `uses:` a ready-made action, pinned to a version, or has a `run:` with shell commands (`|` starts a block of several lines).',
          {
            list: [
              '`actions/checkout@v4` downloads the commit onto the runner. It is always the first step.',
              '`actions/setup-python@v5` with `python-version: "3.11"` installs Python.',
              '`run:` steps install the requirements and run `pytest`, `ruff` or your script.',
            ],
          },
          'Jobs without `needs` between them run **in parallel**. Splitting `lint-and-format` and `test` into two jobs makes the run faster and shows at a glance which kind of check failed.',
        ],
      },
      {
        id: 'red-to-green',
        title: 'Reading a failed run',
        body: [
          'After a push, the **Actions** tab shows the run live. Each job expands into its steps, each step into its log. A red ❌ marks the step that failed, and the log says why: a `panda` typo in `requirements.txt` fails the install step before a single test runs; a failing assert fails the test step.',
          'A failed step stops its job; the remaining steps are skipped. Fix the cause locally, commit, push again, and watch it turn green ✅.',
          'On a pull request, the same runs appear as **checks**. With branch protection, a PR cannot be merged until they pass.',
          { tip: 'CI checks out what is *committed*. “It works on my laptop” with an uncommitted fix still fails on GitHub.' },
        ],
      },
    ],
  },
  {
    id: 'docker',
    lead: '“It works on my machine” stops being an excuse once the machine ships with the code. Docker packs the operating system, Python, the dependencies and your code into one image that runs the same everywhere.',
    nodes: ['image', 'container'],
    commands: ['open-docker', 'docker-build', 'docker-images', 'docker-run', 'docker-ps', 'docker-rm', 'docker-rmi', 'dockerfile-from', 'dockerfile-copy', 'dockerfile-run', 'dockerfile-cmd', 'docker-compose'],
    sections: [
      {
        id: 'images-containers',
        title: 'Images and containers',
        body: [
          'An **image** is a read-only package: a small Linux, Python, the installed packages and your code. A **container** is a running instance of an image, with its own file system and its own processes. One image, many containers, like one recipe and many cakes.',
          'Docker Desktop runs the Docker engine. If it is not running, every `docker` command fails with “Cannot connect to the Docker daemon”.',
        ],
      },
      {
        id: 'dockerfile',
        title: 'The Dockerfile',
        body: [
          'A `Dockerfile` is the recipe for the image. Each instruction adds one **layer**:',
          { code: 'FROM python:3.11-slim\nWORKDIR /app\nCOPY requirements.txt .\nRUN pip install --no-cache-dir -r requirements.txt\nCOPY src/ src/\nCOPY data/ data/\nCMD ["python", "src/clean.py", "--input", "data/raw_readings.csv", "--output", "data/clean_readings.csv"]', caption: 'Dockerfile' },
          {
            list: [
              '`FROM`: the base image to start from (here a slim Debian with Python 3.11).',
              '`WORKDIR`: the folder the following instructions (and the container) work in.',
              '`COPY`: files from your project into the image.',
              '`RUN`: a command run while building, like installing packages.',
              '`CMD`: the default command when a container starts.',
            ],
          },
          '`docker build -t weather-cleaner .` builds it (`.` is the build context: the folder whose files `COPY` can use), `docker images` lists images, and `docker run weather-cleaner` starts a container.',
        ],
      },
      {
        id: 'layer-cache',
        title: 'The layer cache',
        body: [
          'Docker reuses a layer when its instruction and its inputs are unchanged, and shows it as `CACHED`. As soon as one layer changes, every layer after it is rebuilt.',
          'That is why the Dockerfile copies `requirements.txt` and installs it *before* copying the code. A code change then only rebuilds the last few layers, and the slow `pip install` stays cached. Write `COPY . .` first instead, and every one-line code change reinstalls every package.',
          { tip: 'Order instructions from what changes least (base image, dependencies) to what changes most (your code).' },
        ],
      },
      {
        id: 'run-data',
        title: 'Running containers and getting data out',
        body: [
          'When the container’s command finishes, the container stops; exit code 0 means success. `docker ps` lists running containers, `docker ps -a` all of them, `docker logs <id>` shows what one printed.',
          'Containers are disposable: files written inside one are lost with it. A **volume** connects a folder on your laptop to a folder in the container, so results survive:',
          { code: 'docker run -v "$(pwd)/data:/app/data" weather-cleaner', caption: 'Mount ./data at /app/data (on Windows: %cd%)' },
          'Add a command after the image name to override `CMD`, for example to clean a different file. `docker run -it weather-cleaner sh` opens a shell inside a new container to look around; `exit` leaves it.',
          'Tidy up with `docker rm <id>` (containers), `docker rmi <image>` (images; refused while a container still uses it) and `docker system prune`. `docker run --rm` removes the container automatically when it exits.',
        ],
      },
      {
        id: 'smaller-safer',
        title: 'Smaller, safer images',
        body: [
          '`.dockerignore` lists files that never enter the build context: `.git`, `.env`, `.venv`, caches, tests. That keeps secrets out of the image and makes builds faster.',
          'A **multi-stage build** installs with the full Python image in a first stage (`FROM python:3.11 AS builder`) and copies only the result into a slim final stage (`COPY --from=builder /install /usr/local`). The build tools stay behind and the shipped image is a fraction of the size.',
          '`USER` makes the container run as an ordinary user instead of root, and `LABEL` adds metadata like the maintainer.',
        ],
      },
      {
        id: 'compose',
        title: 'docker compose',
        body: [
          'Typing long `docker run` lines with volumes gets old. `docker-compose.yml` writes them down: each service with its `build`, `volumes`, and `depends_on` for services that need another one first.',
          '`docker compose up` builds and starts everything, `docker compose ps` lists it and `docker compose down` stops and removes it.',
        ],
      },
    ],
  },
  {
    id: 'cicd',
    lead: 'The last step connects everything: every push to main is linted and tested, and only if both pass is a Docker image built and published. No failing or badly formatted code can ever reach the registry.',
    nodes: ['secrets', 'buildpush', 'registry'],
    commands: ['yaml-secrets', 'yaml-needs', 'yaml-docker-actions', 'docker-login', 'docker-tag', 'docker-push', 'docker-pull'],
    sections: [
      {
        id: 'registry',
        title: 'Registries and tags',
        body: [
          'A registry like Docker Hub stores images by name and tag: `ada/weather-cleaner:latest`. Anyone allowed to can `docker pull` it and get exactly the same image.',
          'By hand: `docker login`, `docker tag weather-cleaner ada/weather-cleaner:latest` (the name must start with your Docker Hub user) and `docker push ada/weather-cleaner:latest`.',
          '`latest` is just a tag that moves to whatever was pushed last; it says nothing about which commit an image came from. Version tags like `:1.2.0` never move.',
        ],
      },
      {
        id: 'secrets',
        title: 'Secrets',
        body: [
          'CI needs to log in to Docker Hub, but a password must never go into the repository: everything committed is visible to everyone who can read it, forever.',
          'Create a Docker Hub **access token** instead of using your password (Account Settings → Personal access tokens, Read & Write; copy it right away, it is shown once). A token can be limited and revoked.',
          'Store it on GitHub under Settings → Secrets and variables → Actions as `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`. A workflow reads them as `${{ secrets.DOCKERHUB_TOKEN }}`, and GitHub masks their values as `***` in the logs.',
          { tip: 'A token written straight into `ci.yml` is a leaked token, even if you delete it in the next commit.' },
        ],
      },
      {
        id: 'gate',
        title: 'The quality gate: needs',
        body: [
          'The final workflow has three jobs. `lint-and-format` and `test` run in parallel; `build-and-push` has `needs: [test, lint-and-format]`, so it waits for both. If either fails, it is **skipped**. That is the quality gate: a broken change never produces an image.',
          '`if: github.event_name == \'push\'` keeps it from publishing for pull requests: those are checked, but only what lands on main is shipped.',
          { code: '  build-and-push:\n    runs-on: ubuntu-latest\n    needs: [test, lint-and-format]\n    if: github.event_name == \'push\'\n    steps:\n      - name: Check out repository\n        uses: actions/checkout@v4\n      - name: Log in to Docker Hub\n        uses: docker/login-action@v3\n        with:\n          username: ${{ secrets.DOCKERHUB_USERNAME }}\n          password: ${{ secrets.DOCKERHUB_TOKEN }}\n      - name: Build and push Docker image\n        uses: docker/build-push-action@v5\n        with:\n          context: .\n          push: true\n          tags: ${{ secrets.DOCKERHUB_USERNAME }}/weather-cleaner:latest', caption: 'The third job in ci.yml' },
        ],
      },
      {
        id: 'whole-journey',
        title: 'The whole journey',
        body: [
          'Put together, one change travels like this:',
          {
            list: [
              'You edit, run `pytest` and `ruff` locally, `git add` and `git commit`.',
              'You push a branch and open a pull request; the checks run on it.',
              'A teammate reviews and merges into main.',
              'The push to main triggers the workflow: lint and tests in parallel, then the gate.',
              'build-and-push logs in with the secrets, builds the image and pushes it to Docker Hub.',
              'Anyone can now `docker pull` and run exactly that version.',
            ],
          },
          'The Map shows this path as an animation: press “Play the journey” there.',
        ],
      },
    ],
  },
]

export const learnChapter = (id: string) => LEARN.find((c) => c.id === id)
