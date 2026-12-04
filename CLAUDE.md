# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

**MLOps Explorer** is an interactive teaching app for git, GitHub (remotes, forks, pull requests, reviews), testing and linting (pytest, ruff), GitHub Actions, Docker and a full CI/CD pipeline. It is a sibling of the RAG Explorer (`../GenAI_playground`) and follows the same conventions. Nothing is real: git, GitHub, the CI runners, Python tooling, Docker and Docker Hub are all simulated in the browser. There are no network calls and no backend, and it builds to a static site.

`PLAN.md` holds the product decisions, the curriculum reference (what must be taught, and the facts, commands and gotchas behind it), the mission list and the milestones. Read it before adding features or content. The original course notebooks have been retired: **`PLAN.md` is now the content source of truth.**

Audience: bootcamp students doing self-study **and** instructors presenting live. Every explanation must stand on its own, and every hands-on view needs a Step-by-Step presenter mode with large visuals. UI and content are in English only. The design is neutral and brand-free with light and dark mode, and the GitHub, Docker Hub and terminal views are look-alikes, not copies of real branding.

## Stack & commands

Vite + React + TypeScript, Vitest, and oxlint, the same setup as the RAG Explorer. Navigation is hash-based (`src/ui/routes.ts`, e.g. `#/workspace`) so deep links work on GitHub Pages.

- `npm run dev`: dev server
- `npm run build`: typecheck + static build to `dist/` (`base: './'` for GitHub Pages)
- `npm run lint` (oxlint) / `npm run typecheck` (`tsc -b`)
- `npm test`: Vitest. One file: `npx vitest run src/sim/git/branching.test.ts`. One test: `npx vitest run -t "recovers a lost commit"`.

Tests cover `src/sim/` (engine, parsers, tool simulators, mission goals and bot scripts). There are no UI or E2E tests. Write engine tests with `Session` from `src/sim/testkit.ts` (`s.ok(cmd)` / `s.fails(cmd)` / `s.edit(path, text)`); to check output wording, compare against what real git prints.

## Architecture

The **simulation engine** is kept strictly separate from the **UI**, as in the RAG Explorer:

- `src/sim/`: pure, deterministic TypeScript with no React imports. Its central type is `World`: every machine (your laptop, teammates' laptops, CI runners), every GitHub repo (with forks, PRs, reviews, secrets and Actions runs), the Docker engine state and the registry.
  - **Command entry point**: `exec(world, machineId, commandLine) → { world, output, events, exitCode }` in `src/sim/world.ts` (handles `&&`, `||`, `;`, quotes, `>`/`>>`). The terminal and the button panel both go through it. Buttons only *type* a command into the terminal; they never mutate state directly, so students always see the command that ran. The editor's only write path is `saveFile(world, machineId, path, content)`.
  - **Handlers** get a `Ctx` (`src/sim/context.ts`) with an immer draft of the world. Throw `Fail` (or `fatal(...)`) for refusals: immer discards the draft, so a failed command never changes the world. Outcomes that *do* change state but still exit non-zero (merge conflicts, stash-pop conflicts) print and set `ctx.exitCode` instead of throwing.
  - **World updates are immutable** (immer, frozen, structurally shared). Every executed command produces a new snapshot. The sandbox time machine (rewind slider), mission resets and "predict the outcome" quizzes all rely on keeping the old snapshots.
  - **Determinism**: commit hashes, timestamps, runner durations and log lines come from seeded functions of the content plus a world clock (`World.clock` advances one minute per command line). The same inputs always give the same graph and the same hashes, which keeps tests and presenter demos stable. `Commit.seq` is the creation order; log and graph order use it, never wall time.
  - **Git model**: commits and the index store full file snapshots (`Tree`: path → content), not blobs. Conflicts are tracked as `Repo.unmerged` paths (index keeps "ours", the working tree gets markers), and an interrupted merge / cherry-pick / revert / rebase is `Repo.op`. The `.git` folder is not in the file system; `src/sim/shell/dotgit.ts` renders a read-only virtual view of it for `ls`/`cat`.
  - Sub-areas: `git/` (refs, index, reflog, stash, status, revisions, graph, command handlers in `git/commands/`), `diff/` (LCS line diff, unified diff/stat output, 3-way merge with conflict markers), `shell/` (tokenizer, file-system helpers, built-ins like `ls`/`cat`/`cd`/`echo`), `github/` (see below), `python/` (tokenizer, parser/AST, interpreter, values; shared by the tools), `tools/` (`env.ts` environments + pip/conda/venv, `pytest.ts`, `lint.ts` + `format.ts` + `ruff.ts`, `python.ts` incl. the project CLI runner, `precommit.ts`), `ci/` (`ci.yml` subset parser, trigger and paths matching, `needs` DAG, step executors, secrets, logs), `docker/` (Dockerfile parser, layer cache keys, images, containers, volumes, `.dockerignore`, multi-stage, compose, registry), `project/` (the fictional weather-cleaner project files and their known-good and known-buggy variants), `missions/` (mission definitions per chapter: start state, goals over `{ world, history }`, reference solution; `runner.ts` has the shared predicates; scripted teammate bots later).
- `src/content/`: explanation text, the command cheat sheet, quizzes and commit-message coaching rules, kept apart from the components that render them.
- `src/sim/session.ts`: the workspace session behind the time machine (a snapshot per step plus a cursor). It is stored in localStorage as its *steps* only and rebuilt by replaying them, so never put anything non-deterministic into the engine.
- `src/ui/workspace/`: `useWorkspace` (mode = sandbox or mission, session, progress, persistence) feeds the terminal, commit graph (`src/ui/graph/`, layout in `layout.ts`), three-trees view, file explorer and CodeMirror editor (`src/ui/editor/`, lazy-loaded because it is large) and mission panel. UI helpers that "type" a command call `type(text, selection)`, which only fills the terminal input; the student still presses Enter. Missions open via `#/workspace/<mission-id>`.
- GitHub (`src/sim/github/`): `World.github` holds users (with SSH keys), repos and pull requests. `transport.ts` implements `git remote/clone/fetch/pull/push`, `ssh-keygen` and `ssh -T` (auth = a machine's `~/.ssh/*.pub` registered on a GitHub user; HTTPS is read-only). `actions.ts` holds everything done on github.com (`applyGithub(world, actor, action)` → refusal message or new world); the GitHub view in the workspace, mission solutions and bots all go through it. `model.ts` derives PR state (commits, conflicts, merge blockers).
- Bots (`src/sim/missions/bots.ts`): scripted teammates fire once when their `when(state, events)` becomes true after a student step, and act through `applyGithub` (`botDoes`) or just post a notice (`botSays`). `react()` runs in both the session and the mission runner, so tests and the UI behave identically. Mission tests list planned "failures" (rejected push, `ssh -T` exit 1, …) in `EXPECTED_FAILURE`.
- `src/ui/`: the overview flow chart, terminal + button panel, commit graph, three-trees view, file explorer + editor (with a conflict resolver), GitHub look-alike (repo, PR conversation / commits / files changed, review), Actions view (job graph + logs), Docker view (layers, images, containers, registry), mission panel, time machine and presenter bar. UI renders `World` snapshots and `events`. It never re-implements engine logic.

### Rules that keep the simulation honest

- **Tool results come from file content, not from mission scripts.** `pytest`, `ruff`, `pip install` and `docker build` evaluate the current simulated files, so a bug introduced in the editor fails locally *and* in CI. They run the real code in the Python interpreter (`src/sim/python/`); anything it can't run (pandas, file I/O, classes) is reported as **not simulated**, never faked as a pass. Keep the project's testable logic in pure functions. Details in `PLAN.md` under "Tool simulation".
- **Error messages imitate the real tools** (wording, hints, exit codes), e.g. a rejected push says to pull first, and a diverged `git pull` without a configured strategy asks you to choose merge, rebase or ff-only. Unsupported commands or flags say so plainly ("not supported in this simulation") and never fail silently.
- **Each mission must be solvable and testable from its start state.** `src/sim/missions/missions.test.ts` plays every mission's reference solution and asserts that every goal becomes true (and that some goal is still open at the start). Add new chapters' missions to it. Bots react to `events`, not to wall-clock time, so the tests stay deterministic.
- `src/sim/types.ts` is the contract between engine and UI. Parallel work splits along it.
