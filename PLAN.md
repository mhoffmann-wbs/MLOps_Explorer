# MLOps Explorer: Implementation Plan

Goal: a fully simulated, highly visual playground where students learn git, GitHub collaboration, testing and linting, GitHub Actions, Docker and CI/CD by doing it. See `CLAUDE.md` for the architecture rules. This file holds the decisions, the curriculum (it replaces the original course notebooks), the missions and the milestones.

## Status

M1–M8 are done: scaffold, git engine, workspace UI, GitHub simulation, the Python tools (interpreter, pytest, ruff, pip/conda/venv, pre-commit), GitHub Actions, Docker with a registry, and the overview map, cheat sheet, quizzes, commit coach and presenter mode. All six chapters are playable.

## Product decisions

| Topic | Decision |
|---|---|
| Driving git | **Both, switchable**: a terminal that takes real commands, plus a button panel that *types* the command into the terminal. Clickable command suggestions in context so beginners don't get stuck. |
| Structure | **Missions + free sandbox**. Missions follow the course storyline with auto-checked goals and hints. The sandbox allows anything and has the time machine. |
| Hands-on topics | All of them: git local + undo, GitHub collaboration + PRs, GitHub Actions / CI/CD, Docker (deep). |
| Audience | Self-study + live presenting: standalone explanations + Step-by-Step presenter mode with large visuals and narration. |
| File editing | Mini editor (free typing) + one-click **scripted edits** in missions. Real line diffs. Merge conflicts show `<<<<<<< / ======= / >>>>>>>` markers and can be resolved in the editor or with *keep mine / keep theirs / keep both* buttons. |
| GitHub Actions | **Editable `ci.yml` drives the run**: a supported YAML subset is parsed and drives an animated job graph and simulated logs. Mistakes produce realistic errors. |
| Git depth | Course scope (below) **plus** `fetch`, `rebase`, `cherry-pick`, tags, detached HEAD. No bisect, interactive rebase or submodules. |
| Storyline project | **New fictional project**: a weather sensor data cleaner + forecaster (see "The project"). Not the course's sentiment-analysis project. |
| pytest / ruff | **Simulated local runs + the same checks as CI steps**. Breaking code locally visibly breaks CI. |
| Landing | **Home page** (what the app is, continue where you left off, the four sections, the chapters with progress). The big end-to-end flow chart is its own **Map** page (see "Overview map"); clicking a node opens its explanation and its missions/sandbox. |
| Navigation | Five sections: **Home · Map · Learn · Missions · Cheat sheet**. GitHub, Actions and Docker are views *inside* the workspace (Missions), not top-level tabs; old `#/overview`, `#/github`, `#/actions`, `#/docker` links redirect. **Learn** (`#/learn/<chapter>`, content in `src/content/learn.ts`) has one long-form chapter per course chapter, expanding the map inspectors into a full explanation, with links to its missions, map nodes, commands and quizzes. |
| Teammates | **Scripted bots + role switch**. Bots push, open PRs and leave reviews in reaction to the student. In PR missions the student can also switch hats (contributor ↔ maintainer). |
| Docker depth | **Deeper**: course scope + `.dockerignore`, multi-stage builds, image size, `docker compose`. |
| Persistence / deploy | Mission progress and sandbox state in `localStorage` (with reset); static deploy to GitHub Pages via a GitHub Actions workflow, like the RAG Explorer. |
| Extras | Time machine (rewind the sandbox to any earlier command), searchable command cheat sheet with mini animations, "predict the outcome" quizzes, conventional-commits coach. |
| Name | **MLOps Explorer** |

Libraries (beyond the RAG Explorer stack): `yaml` (parse `ci.yml` / `docker-compose.yml` with real line/column errors) and CodeMirror 6 (editor, conflict-marker highlighting, line gutter for PR review comments). The commit graph, flow charts and job graphs are hand-made SVG, as in the RAG Explorer.

## Overview map (landing flow chart)

One clickable, animated map of the whole journey. Packets (commits, PRs, images) travel along the edges when a mission or sandbox action triggers them.

```
 YOUR LAPTOP                         GITHUB                                   DOCKER HUB
 ┌──────────────────────────────┐    ┌───────────────────────────────────┐    ┌──────────┐
 │ Working dir → Staging → Repo │──push──▶ origin repo ──▶ Pull request    │    │ registry │
 │      ▲  (restore/reset)      │◀─pull/clone─  ▲ fork      │ review/merge │    │ :latest  │
 └──────┼───────────────────────┘    │          upstream     ▼             │    └────▲─────┘
   editor, pytest, ruff, docker      │  Actions: trigger → lint ∥ test ─▶ build-and-push ─┘
                                     │           (secrets) gate on `needs`  │
                                     └───────────────────────────────────┘
```

Each node opens an inspector with **How it works** (from `src/content/`) and **Try it** (relevant missions + a sandbox shortcut). Chapter progress is shown on the map.

## Screens

- **Workspace** (missions and sandbox share it): terminal + button panel | commit graph (all branches, HEAD, remote-tracking refs, tags; animated on every command) | three-trees view (working dir / staging / repo, with each file's status) | file explorer + editor. Panels can be rearranged; the presenter mode enlarges one at a time.
- **Machine switcher**: tabs per laptop (You, a teammate, a fork clone). Each has its own terminal history.
- **GitHub look-alike**: repo page (files, branches, commits, Fork button, "Compare & pull request" banner after a branch push), PR page (Conversation / Commits / Files changed / Checks), line comments via the `+` in the gutter, "Review changes" → Comment / Approve / Request changes, merge button (merge commit / squash / rebase), close PR, branch protection (require passing checks), Settings → Secrets and variables → Actions.
- **Actions view**: run list (trigger, commit, branch, status), job graph with `needs` edges (parallel jobs side by side), expandable step logs with timing, a re-run button. Skipped jobs are shown greyed out with the reason.
- **Docker view**: Dockerfile ↔ layer stack (each layer: instruction, size, CACHED or rebuilt), images list, containers (status, exit code, logs), volume mappings drawn as host ↔ container links, registry page (repositories, tags, push time).
- **Mission panel**: story text, goals checklist (auto-ticked), hints (progressive), "show solution" (replays the reference sequence step by step), reset.
- **Learn**: one chapter per course chapter with a table of contents, code examples and "watch out" callouts, ending in *Practise it* (missions, map nodes, key commands) and *Check yourself* (the chapter's quizzes). Presenter mode: ◀ ▶ step through the sections and on to the next chapter.
- **Cheat sheet**: every supported command with flags, a one-line explanation and a mini before/after animation.

## The project (fictional storyline)

A small hobby weather-station club collects sensor readings; the repo cleans them and forecasts tomorrow's temperature. Suggested repo name `weather-cleaner`. Teammates are bots with neutral names (e.g. Robin = teammate / "Developer B", Kai = maintainer of the upstream repo, Noor = external contributor).

Files and the intended teaching hooks:

| File | Content | Teaching hooks |
|---|---|---|
| `data/raw_readings.csv` | `station_id,timestamp,temperature,unit,humidity` for a few stations; mixed °C/°F, missing values, one duplicate row | data commits (`data:` prefix), `git log -S` |
| `src/clean.py` | `load_readings(path)`, `to_celsius(value, unit)`, `fill_missing(df)`, `drop_duplicates(df)`, CLI `python src/clean.py --input … --output …` | the unit-conversion bug (`(f - 32) * 9/5` instead of `* 5/9`) for the bug hunt and failing tests; merge-conflict spot |
| `src/forecast.py` | `predict_tomorrow(df, station)` (moving average), CLI `python src/forecast.py --station ST01` | feature branches, PRs |
| `tests/test_clean.py`, `tests/test_forecast.py` | plain asserts, a fixture `sample_readings`, a parametrised conversion test, one `skip`, one `xfail` | pytest chapter |
| `requirements.txt` | `pandas`, `pytest`, `pytest-cov`, `ruff` | the `panda` typo trap (pip fails locally and in CI) |
| `pyproject.toml` | `[tool.ruff.lint] select = ["E", "F", "I", "T20"]` | ruff config |
| `.gitignore` | `.env`, `__pycache__/`, `.venv/`, `outputs/`, `.pytest_cache/` | an `.env` with a fake API key that must not be committed |
| `README.md` | setup (venv / conda), clean, forecast usage | the push/pull conflict |
| `Dockerfile`, `.dockerignore`, `docker-compose.yml` | see Docker section | layer cache, multi-stage, compose |
| `.github/workflows/ci.yml` | built up across chapters | Actions + CI/CD |

`src/sim/project/` keeps every file as text plus a catalogue of **named variants** (e.g. `clean.py@buggy-conversion`, `clean.py@with-print`, `clean.py@unused-import`) used by scripted edits, bots and tool simulators.

## Tool simulation (how results are derived)

Decided in M5 (replacing the earlier "match edits against known variants" idea): a small **Python interpreter** (`src/sim/python/`) runs the actual code.

- **Interpreter**: tokenizer, parser and evaluator for a broad subset: functions (defaults, `*args`, `**kwargs`, closures, lambdas), arithmetic with Python's int/float rules and banker's rounding, strings (methods, f-strings with format specs, `%`), lists, tuples, dicts, sets, comprehensions, slicing, `if`/`for`/`while`/`try`/`with pytest.raises`, `assert`, imports of project modules, `math` and `statistics`, Python's exception classes and messages. Not supported, and reported as such: classes, generators, file I/O, `input()`.
- **Libraries it can't run** (pandas, numpy, argparse, …) are *opaque*: importing works if the package is installed (otherwise a real `ModuleNotFoundError`), but using them raises "not simulated". pytest reports such tests as **not simulated**, never as passed or failed. So the project keeps its testable logic in pure functions (`to_celsius`, `is_plausible`, `moving_average`), and the tests target those.
- **pytest** collects `test_*.py` / `*_test.py`, expands `parametrize`, resolves fixtures (module and `conftest.py`), honours `skip`/`skipif`/`xfail`, and prints pytest-style output with assertion introspection (`assert 324.0 == 100 ± 1.0e-04`, `+  where 324.0 = to_celsius(212, 'F')`). Supports `-v`, `-q`, `-k` (with and/or/not), `-x`, and `--cov=… [--cov-report=term-missing]` with real line coverage (pytest-cov must be installed). Output is 64 columns wide (the workspace terminal's width).
- **ruff check** runs real rules on the AST: F401, F541, F821, F841, E401, E501, E711, E712, E722, E741, I001 (isort-style sections and order), T201, and syntax errors; ruff's default selection (`E4`, `E7`, `E9`, `F`) unless `pyproject.toml` selects more; `--select/--ignore/--fix/--unsafe-fixes`; `# noqa[: codes]`; `ruff rule CODE` / `--all`.
- **ruff format** is a black-style, token-based formatter (quotes, spacing, blank lines, comment spacing, splitting long bracketed lines, magic trailing commas). It is idempotent, and the project's own files are already formatted; tests guard both.
- **python** runs files and `-c` snippets in the interpreter with real tracebacks. The project CLIs (`src/clean.py`, `src/forecast.py`) import the module for real, then emulate the pandas/argparse parts natively while calling the student's interpreted `to_celsius` / `moving_average`, so a bug shows up in the cleaned CSV and the forecast.
- **pip / conda / venv**: per-machine environments (`base`, conda envs, venvs by path), a fake package index with dependencies (`panda` → "No matching distribution found", nothing installed), `pip list/freeze/uninstall`. `pytest`, `ruff`, `pre-commit` exist only once installed in the active environment; the prompt shows `(.venv)`.
- **pre-commit**: `.pre-commit-config.yaml` with `ruff` / `ruff-format` hooks, `pre-commit install|run`; `git commit` runs the hooks on staged Python files and aborts on failure.

## Curriculum reference (replaces the course notebooks)

The app must cover at least the following. The facts, recommendations and gotchas are what the original notebooks taught; keep the explanations consistent with them.

### 1. Git fundamentals (local)

- **Setup**: `git --version`; `git config --global user.name/user.email`; `git config --list`; `git init` creates the hidden `.git` folder, the repository's "brain" (show its contents: HEAD, objects, refs).
- **Three trees**: working directory (files you edit) → staging area ("drafting area" for the next save point) → repository (`.git`, permanent history). Undoing = moving changes back between these areas. This is the core mental model and must be visible at all times in the workspace.
- **Saving**: `git status`, `git diff` (unstaged) / `git diff --staged`, `git add <file>` / `git add .` / `git add dir/`, `git commit -m`, `git rm --cached` (stop tracking a file that should be ignored). `.gitignore` (Python template; keep `.env` and secrets out; ignore environments and caches).
- **Commit frequency, the golden rule**: commit after each logical, self-contained unit of work ("save points in a video game"): a small working feature, a specific bug fix, documentation, and *before* starting a big change. Not on a timer, not once a day. Separate data, code and docs commits.
- **Conventional commits** as used throughout: `feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `data:`, `test:`, `ci:`. The coach checks prefix, imperative mood and length, and flags vague messages ("update", "stuff").
- **History**: `git log`, `--oneline`, `--stat`, `-p`, `--graph`; `git show [hash]`; filters `--since="1 day ago"`, `--author=`, `-- <path>`, `--grep=`; pickaxe `git log -S"text"` to find when a line was added or removed. Workflow: **bug hunt**: a bug is introduced, unrelated "noise" commits follow, find the culprit with `log -p -- file`, `log -S`, `show`.
- **Branching & merging**: `git branch`, `git branch <name>`, `git switch <name>`, `git switch -c <name>` (shortcut), commits on a branch, `git merge <branch>`: **fast-forward** when main hasn't moved vs. **merge commit** when histories diverged (shown in `log --graph`), `git branch -d`. Naming like `feature/…`, `docs/…`. **Merge conflict** workflow: both branches change the same lines → markers → edit to final state → `git add` → `git commit` → delete branch.
- **Undoing mistakes**:
  - `git restore <file>`: discard working-dir changes (irreversible for uncommitted work).
  - `git restore --staged <file>`: unstage, keep the edits.
  - `git commit --amend [-m | --no-edit]`: fix the last commit (message or forgotten file).
  - `git revert <hash>`: new commit that undoes an old one; safe for shared history.
  - `git reset --soft HEAD~n` (keep changes staged) / `--mixed` (default, keep changes unstaged) / `--hard` (discard everything).
  - **Rule**: commits only on your machine → `reset` is fine; already pushed/shared → `revert` ("editing a draft vs correcting a published article").
  - `git stash` / `git stash pop`: park unfinished work for an urgent fix on another branch.
  - `git reflog` + `git reset --hard <hash>`: the ultimate safety net after a "catastrophic" `reset --hard`.
- **Extras beyond the notebooks** (stretch missions): `git fetch` vs `pull`, `git rebase` (and `pull.rebase true`), `git cherry-pick`, `git tag` (lightweight + annotated, push tags), detached HEAD (`git switch --detach` / checking out a hash) and how to rescue commits made there.

### 2. GitHub setup

- **SSH key**: check `ls ~/.ssh`; generate `ssh-keygen -t ed25519 -C "email"`; add the **public** key in GitHub → Settings → SSH keys; test with `ssh -T git@github.com` ("Hi <user>! You've successfully authenticated…"). The private key never leaves the laptop.
- **Workflow A, publish an existing local project**: create an *empty* repo on GitHub (no README/.gitignore, otherwise histories conflict) → `git remote add origin <ssh-url>` → `git remote -v` → `git push -u origin main` (`-u` sets upstream so later `git push` / `git pull` need no arguments).
- **Workflow B, join or start a project**: `git clone <url>` (remote and upstream preconfigured). **Recommendation**: for new projects, create the repo on GitHub first and clone it; use `remote add` only to publish something that already exists locally.

### 3. Push & pull with a teammate

- Rhythm: **pull before you start work, push when a logical change is done**.
- Developer A pushes, Developer B pulls. B then pushes a README change while A commits on the same lines → A's `git push` is **rejected** (remote has work you don't have) → `git pull` on diverged history asks for a strategy:
  - merge (`pull.rebase false`): a merge commit; transparent, doesn't rewrite history, **the recommended default for teams**;
  - rebase (`pull.rebase true`): replays your commits on top, linear history;
  - fast-forward only (`pull.ff only`): refuses when both sides moved.
  - One-time setup: `git config --global pull.rebase false`.
- Pull again → conflict markers in `README.md` → resolve → `git add` → `git commit` → `git push`; B pulls and sees the result. Conflicts are normal, not errors.

### 4. Forking & pull requests

- **Contributor**: Fork (independent copy under your account) → `git clone` your fork → for **each** improvement: new descriptive branch (`git switch -c …`) → edit → `git add` / `git commit -m "feat: …"` → `git push -u origin <branch>` → "Compare & pull request" banner → write a professional PR description → back to `main` and repeat. One change per branch/PR. Ideas: README improvements, docstrings/comments, error handling with `try/except`, a small new function.
- **Maintainer**: Pull requests tab → open the PR → **Files changed** to review → **Conversation** to comment → actions: **Merge** (after a positive comment), **Request changes** (line comment via `+`, then "Review changes" → Request changes → submit), **Close** (politely explain, e.g. duplicate or out of scope).
- **Sync**: after merging on GitHub, `git pull` locally. Full cycle: Fork → Branch → Change → Push → PR → Review → Merge → Sync.
- Extras in the app: keeping a fork in sync with `upstream` (`git remote add upstream`, `git fetch upstream`, merge), updating a PR by pushing more commits to its branch, merge methods (merge commit / squash / rebase), PR checks from CI, branch protection.

### 5. GitHub Actions

- Workflows live in `.github/workflows/*.yml` (exact path matters). Starter workflows exist, but the course builds one by hand to understand each line.
- `name:` display name. `on:` triggers: `push` with `branches: [ main ]` and a `paths:` filter (`"src/**"`, `"tests/**"`, `"data/**"`, `"requirements.txt"`, `".github/workflows/**"`, where `**` means any file or subfolder; a README-only push does **not** trigger), `pull_request` (runs when a PR is opened or updated, so changes are checked *before* merging).
- `jobs:` → job id → `runs-on: ubuntu-latest` (a fresh VM per job), `timeout-minutes: 10` (safety cap that saves free minutes).
- `steps:` list, each `- name:` + either `uses:` (a reusable Action from the Marketplace, pinned to a version: `actions/checkout@v4` downloads the repo onto the runner and is always first; `actions/setup-python@v5` `with: python-version: "3.11"`) or `run:` (shell commands; `|` = literal block for multiple lines: `python -m pip install --upgrade pip`, `pip install -r requirements.txt`, then run the script).
- Push → **Actions** tab → live run, expandable step logs. **When things go wrong**: a red ❌ shows which step failed and why (e.g. `panda` typo in `requirements.txt`, or a failing script); fix, push again, green ✅. YAML indentation errors are reported before anything runs.
- Later chapters add a `test` job (`pytest -v`) and a `lint-and-format` job (`ruff check .` + `ruff format . --check`); jobs without `needs` run **in parallel**.

### 6. pytest

- Install into an environment; tests in `tests/test_*.py`, functions `test_*`, plain `assert`. pytest discovers them automatically.
- Reading failures: assertion rewrite shows expected vs actual values.
- **Fixtures** (`@pytest.fixture`): reusable setup (e.g. a sample DataFrame), injected by parameter name.
- **Parametrisation** (`@pytest.mark.parametrize`): one test, many inputs (each case reported separately).
- Intermediate: testing data shape and columns, missing-value handling, testing model/forecast outputs (range, type, determinism). A short note on **TDD** (write the failing test first).
- Run options: `-v` verbose, `-k "keyword"` select, `-x` stop at first failure. Markers: `@pytest.mark.skip(reason=…)`, `@pytest.mark.xfail` (expected failure, reported as xfail/xpass).
- Coverage: `pytest --cov=src`, `--cov-report=term-missing` (which lines are never tested).
- Challenge pattern: test the project's main functions, bonus DRY refactor using fixtures/parametrize.
- In CI: add `pytest` (and `pytest-cov`) to `requirements.txt`, add a `test` job, see it run next to the other job.

### 7. ruff

- One fast tool for linting **and** formatting. `ruff check` (file or `.`) lists violations with codes and locations. `ruff rule F841` explains a rule; `ruff rule --all` lists everything.
- `ruff check . --fix` applies **safe** fixes only (e.g. removes unused imports, F401). Others (like F841) need a human decision.
- Configure in `pyproject.toml`: `[tool.ruff.lint] select = ["E", "F", "I", "T20"]` (pycodestyle errors, Pyflakes, import sorting, `print` detection T201, because production code should log, not print).
- Formatting: `ruff format . --check` (CI-friendly, exit code only), `--diff` (preview), `ruff format .` (apply), or a single file.
- Exceptions: `# noqa: F841` on a line, used sparingly and deliberately.
- Challenges: configure the ruleset, clean the project, add a lint-and-format CI job (the quality gate). Bonus: a **pre-commit hook** running ruff before every commit (the app can simulate a `.pre-commit-config.yaml` that blocks `git commit` when ruff fails).

### 8. Docker

- Why: "works on my machine" → an image bundles OS, Python, dependencies and code; a container is a running instance of an image.
- Dockerfile, one layer per instruction:
  ```dockerfile
  FROM python:3.11-slim
  WORKDIR /app
  COPY requirements.txt .
  RUN pip install --no-cache-dir -r requirements.txt
  COPY src/ src/
  COPY data/ data/
  CMD ["python", "src/clean.py", "--input", "data/raw_readings.csv", "--output", "data/clean_readings.csv"]
  ```
  Copy `requirements.txt` and install **before** copying the code, so code changes don't invalidate the slow dependency layer (**layer cache**; the app shows CACHED vs rebuilt per layer and lets students reorder lines to see the effect). Copy only the needed folders or use `.dockerignore`.
- Workflow: start Docker Desktop (the engine must be running; the app can simulate "Cannot connect to the Docker daemon") → `docker build -t weather-cleaner .` → `docker images` → `docker run weather-cleaner`.
- Data in/out: output written inside a container is lost with it → **volume** `docker run -v "$(pwd)/data:/app/data" weather-cleaner` (Windows: `%cd%`); override the default command by appending a new one (`… weather-cleaner python src/clean.py --input data/new.csv --output …`).
- Managing: `docker ps` / `ps -a`, `docker rm <id>`, `docker rmi <image>` (fails while containers use it), `docker system prune`.
- Advanced run: `--rm` (auto-remove on exit), `-it … /bin/sh` (interactive shell inside the container: `ls`, `pwd`, `exit`).
- **Deeper (beyond the notebook)**: `.dockerignore` (build context size, keep `.env` out of images), multi-stage builds (`FROM … AS builder`, `COPY --from=builder`) and image size comparison, `docker compose` (`docker-compose.yml` with services, `build`, `volumes`, `depends_on`; `docker compose up/down/ps`), tagging (`name:tag`, `latest`, versions), `docker login` / `docker push` to the registry.

### 9. CI/CD pipeline

- Goal: push to `main` → lint and tests **in parallel** → **gate** → build the Docker image → push it to Docker Hub. No failing or badly formatted code can ever produce a published image.
- **Secrets**: never write passwords in code or workflows. Create a Docker Hub **access token** (Account Settings → Personal access tokens → name it e.g. `github-actions-token`, Read & Write, copy it immediately because it is shown once) → GitHub repo → Settings → Secrets and variables → Actions → New repository secret: `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN`. Access in YAML via `${{ secrets.NAME }}`; values are masked as `***` in logs. The app flags hard-coded credentials in `ci.yml` as a security problem.
- Final workflow (the app's reference solution, adapted to the weather project):
  ```yaml
  name: CI
  on:
    push:
      branches: [ main ]
      paths: ["src/**", "tests/**", "data/**", "requirements.txt", ".github/workflows/**"]
    pull_request:
      paths: ["src/**", "tests/**", "data/**", "requirements.txt", ".github/workflows/**"]
  jobs:
    lint-and-format:
      runs-on: ubuntu-latest
      steps:
        - name: Check out repository
          uses: actions/checkout@v4
        - name: Set up Python
          uses: actions/setup-python@v5
          with:
            python-version: "3.11"
        - name: Install dependencies
          run: |
            python -m pip install --upgrade pip
            pip install -r requirements.txt
        - name: Run linter and formatter checks
          run: |
            ruff check .
            ruff format . --check
    test:
      runs-on: ubuntu-latest
      steps:
        # checkout, setup-python, install dependencies (as above)
        - name: Run tests with pytest
          run: pytest -v
    build-and-push:
      runs-on: ubuntu-latest
      needs: [test, lint-and-format]
      steps:
        - name: Check out repository
          uses: actions/checkout@v4
        - name: Log in to Docker Hub
          uses: docker/login-action@v3
          with:
            username: ${{ secrets.DOCKERHUB_USERNAME }}
            password: ${{ secrets.DOCKERHUB_TOKEN }}
        - name: Build and push Docker image
          uses: docker/build-push-action@v5
          with:
            context: .
            push: true
            tags: ${{ secrets.DOCKERHUB_USERNAME }}/weather-cleaner:latest
  ```
  `needs` is the quality gate: `build-and-push` doesn't start until both jobs succeed (skipped otherwise). The Actions graph draws the `needs` edges. Verify: Actions tab all green → registry shows `weather-cleaner:latest`.
- Supported YAML subset in the simulator: `name`, `on` (`push`, `pull_request`, `workflow_dispatch`; `branches`, `paths`), `jobs.<id>` (`runs-on`, `needs`, `timeout-minutes`, `if` with `github.ref == 'refs/heads/main'` / `github.event_name`), `steps` (`name`, `uses` with a known-actions catalogue, `with`, `run`), `env`, `${{ secrets.* }}`. Anything else → a clear "not supported in this simulation" notice.

## Missions

Each mission: story intro, start `World`, goals (predicates over `World` / events), progressive hints, optional quiz checkpoints ("predict the graph after this merge"), reference solution (replayable, and used in Vitest).

**Ch. 1 Local git**
1. *Hello, repository*: config, init, peek into `.git`, first status.
2. *First save points*: add/diff/commit README, requirements, data and code as separate commits; the `.env` trap → `.gitignore` (+ `git rm --cached` if already staged).
3. *History detective*: unit-conversion bug hidden behind noise commits; find it with `log -p`, `log -S`, `show`; fix with a `fix:` commit.
4. *Branch out*: feature branch, fast-forward merge; then parallel work on `main` → merge commit; then a conflict in `clean.py` → resolve.
5. *Undo everything*: restore, restore --staged, amend, revert vs reset (soft/mixed/hard), stash for an urgent hotfix, reflog rescue after `reset --hard`.
6. *(Stretch) Rewriting history*: rebase a feature branch, cherry-pick a hotfix, tag a release, escape detached HEAD.

**Ch. 2 GitHub**
1. *Keys to the castle*: ssh-keygen, add public key, `ssh -T`.
2. *Publish vs clone*: Workflow A (remote add, push -u) and Workflow B (clone).
3. *Team rhythm*: Robin pushes; you pull. Then rejected push → pull strategy → README conflict → resolve → push; Robin pulls.
4. *Contributor*: fork Kai's upstream, clone, three PRs on three branches; Kai-bot merges one, requests changes on one (you push a follow-up commit), closes one.
5. *Maintainer*: Noor-bot opens PRs on your repo; review files changed, line comments, approve/merge, request changes, close; `git pull` to sync. Keep your fork in sync with `upstream`.

**Ch. 3 Quality**
1. *First tests*: run pytest, read a failure, fix the bug, fixtures, parametrize, `-v -k -x`, skip/xfail, coverage.
2. *Lint & format*: ruff check, rule explanations, `--fix`, configure `pyproject.toml`, find the `print` (T201), format check/diff/apply, `# noqa`. Bonus: pre-commit hook.

**Ch. 4 GitHub Actions**
1. *First workflow*: build `ci.yml` piece by piece (triggers, job, steps), push, watch logs; a README-only push doesn't trigger.
2. *Red to green*: the `panda` typo, a failing test, a YAML indentation error.
3. *Parallel checks + PR checks*: test and lint jobs in parallel; open a PR with a bug, see the failing check on the PR, enable branch protection, fix it, merge.

**Ch. 5 Docker**
1. *First image*: write the Dockerfile, daemon-not-running error, build, images, run.
2. *Layer cache*: change code vs change requirements, reorder instructions, see what rebuilds.
3. *Data in, data out*: volumes, overriding CMD, ps/rm/rmi/prune, `--rm`, `-it` shell.
4. *(Deeper) Slim & composed*: `.dockerignore`, multi-stage, image size, compose.

**Ch. 6 CI/CD**
1. *Secrets*: token on the registry, GitHub secrets; the hard-coded password trap.
2. *The full pipeline*: `build-and-push` with `needs`; feature branch → PR → checks → merge → main run → image `:latest` in the registry. The overview map animates end to end.

## Milestones

### M1: Scaffold & repo hygiene ✅
- Vite + React + TS, oxlint, Vitest (copy the RAG Explorer setup and versions), theme tokens (light/dark), app shell with routing between Overview / Workspace / GitHub / Actions / Docker / Cheat sheet.
- `.gitignore`, GitHub Pages deploy workflow, README.

### M2: Git engine (`src/sim/git/`) ✅
- `types.ts` (`World`, machines, repo objects, refs, index, reflog, stash, events, `CommandResult`).
- Command-line tokenizer (quotes, `--flag=value`, `-am`), dispatcher, deterministic hashes and clock.
- Line diff (Myers) + 3-way merge with conflict markers.
- Commands: config, init, status, add, rm --cached, diff (--staged), commit (-m, -am, --amend, --no-edit), log (all listed flags, -S, --grep, --graph), show, branch (-d/-D), switch (-c, --detach), checkout (hash/branch, compat), merge (ff / merge commit / conflicts / --abort), restore (--staged), reset (--soft/--mixed/--hard, HEAD~n, hash), revert, stash (push/pop/list), reflog, tag, rebase, cherry-pick.
- Vitest per command + the Ch. 1 mission reference solutions.
- Done beyond the original scope: shell built-ins (`cd`, `ls`, `cat`, `mkdir`, `touch`, `rm`, `mv`, `echo` with `>`/`>>`, `&&`/`||`/`;`), a read-only virtual `.git` folder, and the engine side of Ch. 1 missions (`src/sim/missions/`: start states, goals, reference solutions). M3 adds their story text and hints.

### M3: Workspace UI ✅
- Terminal (history, tab-completion of commands/branches/files, clickable suggestions), button panel that types commands, commit graph (lanes, animated transitions), three-trees view, file explorer + CodeMirror editor + conflict resolver, machine switcher.
- Mission panel + Ch. 1 missions playable. Sandbox + time machine + localStorage persistence.
- Done as planned, except the machine switcher: it arrives with M4, when there is a second machine (a teammate's laptop).

### M4: GitHub simulation ✅
- Remotes, clone/fetch/pull (strategies)/push (rejections, `-u`, delete branch), SSH key state, forks + `upstream`.
- GitHub look-alike UI: repo, branches, compare banner, PRs (conversation, commits, files changed, line comments, reviews, merge methods, close), branch protection, secrets settings.
- Bot framework (event-driven scripts) + Ch. 2 missions with tests.
- Done. Notes: the GitHub "browser" lives inside the workspace (💻 Laptop / 🌐 GitHub switch; the top-level GitHub tab opens that view). Teammates are bots (Robin, Kai, Noor), so in missions "switching hats" is read-only (`Mission.hats`: view GitHub as Kai or Noor); the sandbox can act as any user. PR checks came with M6. Added after M8: `git branch -vv`, `git remote show`, and editing files on github.com (edit, create, delete; commit to the branch or to a new branch + pull request; branch protection enforced; without write access the change goes to a branch in your fork, which GitHub creates if needed).

### M5: Tools (`src/sim/tools/`) ✅
- python/pip/conda simulators, ruff (lint + format), pytest (discovery, behaviour checks, markers, coverage) as described in "Tool simulation"; pre-commit hook.
- Ch. 3 missions with tests.
- Done; see "Tool simulation" above for what was built (a Python interpreter instead of variant matching).

### M6: GitHub Actions ✅
- `ci.yml` parser (with `yaml` error locations), trigger/paths matching, `needs` DAG, runner step executors reusing M5 tools, secrets masking, deterministic logs/durations.
- Actions UI (run list, job graph, logs), PR checks + branch protection integration. Ch. 4 missions with tests.
- Done. Notes: runs execute synchronously when triggered (push, merge, PR opened/updated, `run-workflow`) on an ephemeral runner machine through the real `exec()`, so `pip`, `pytest` and `ruff` evaluate the pushed files; the UI replays fresh runs as queued → in progress → done. `src/sim/ci/uses.ts` is the actions catalogue: the `docker/*` actions are stubs that M7 replaces. Not supported: `matrix`, step outputs / `needs.*` contexts, tag pushes, `types` filters, reusable workflows, enforced `timeout-minutes`; each says so in the run's problems.

### M7: Docker ✅
- Dockerfile parser, build context + `.dockerignore`, layer cache keys, multi-stage, image sizes, containers/volumes/`-it` shell, compose subset, registry + `docker login/push/pull`, `docker/build-push-action` integration in CI.
- Docker UI. Ch. 5 + Ch. 6 missions with tests.
- Done. Notes: builds run each instruction on a build machine through the real `exec()` (so `pip install` failures fail the build); layers are file + package diffs, cache keys chain parent + instruction + copied content; containers run on their own `fs` machine with bind mounts synced back to the host; `docker run -it … sh` attaches the terminal (`Machine.attached`). The registry is a Docker Hub look-alike (`World.registry`, website actions in `src/sim/docker/hub.ts`, a `hub` step type next to `github`); CI's `docker/*` actions build on the runner and carry registry changes back into the world. Missions can use `{ command: (s) => string }` steps for commands that depend on state (a fresh token). Later: `USER` (with `-u` and `whoami`, resolved against the image's `/etc/passwd`, which `useradd` / `adduser -D` extend) and `LABEL` are modelled in the image config. Not supported (each says so): `--password-stdin` and pipes, `--mount`/`--network`/`--env-file`, `docker network/cp/commit/save`, registries other than Docker Hub, compose beyond up/down/ps/logs/build/start/stop/run.

### M8: Overview map, content & presenter ✅
- Landing flow chart with animated packets driven by events, node inspectors, chapter progress.
- Explanations for every node and command in `src/content/`, cheat sheet with mini animations, quizzes, conventional-commits coach.
- Step-by-Step presenter mode (◀ ▶ / arrow keys, narration, large type), responsive polish, README.
- Done. Notes: the map (`src/content/map.ts`: nodes, edges, inspector text, tour) is hand-made SVG; `src/ui/overview/packets.ts` turns a step's events into packets (a workflow run fans out into its jobs, coloured by result), on the overview ("Play the journey") and in the workspace's 🗺 Map view. The cheat sheet (`src/content/commands.ts`) covers every git subcommand and shell built-in (a test enforces it), docker/compose, the Python tools, Dockerfile instructions and `ci.yml` keys; its examples run in the engine (`src/content/demos.ts`). Quizzes (`src/content/quizzes.ts`) appear in the map inspector and after a mission is solved; `predict` scenarios are replayed in a test to check the answer key. The commit coach (`src/content/commitCoach.ts`) never flags the missions' own commits (tested). Presenter mode zooms the app 1.25×; in a mission ▶ plays the next reference-solution step through the session (so the terminal shows it) and narrates it with `narrate()` from the cheat sheet, ◀ rewinds the time machine; in the sandbox ◀ ▶ walk the time machine; on the overview they run the guided tour.

## Still open

Nothing from the plan or from the post-M8 list is left. Remaining limits, by design:

- **Cheat sheet**: `clear` has no before/after example (it has no visible effect).
- **Docker users**: accounts live in the image's real `/etc/passwd` (`useradd` on Debian/Ubuntu, `adduser -D` on Alpine; Debian's interactive `adduser` is not simulated). File ownership and permissions are not modelled, so a non-root user can write anywhere.
- **Verification**: no UI tests in the repository by design; every mission's reference solution is played through the real UI in a browser before releases (presenter ▶, all goals must tick, no console errors).
- **Out of scope on purpose** (each says "not supported in this simulation"): see the notes under M6 and M7.

## Working agreements
- Commit at the end of each milestone (or meaningful sub-step).
- Parallel work is handed to subagents with narrow scopes; `src/sim/types.ts` is the contract between engine and UI.
- When changing a project file variant, tool rule or bot script, rerun all mission tests; every mission must stay solvable from its start state.
