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
- `npm test`: Vitest (`--passWithNoTests` until the engine has tests). One file: `npx vitest run src/sim/git/merge.test.ts`. One test: `npx vitest run -t "rejects non-fast-forward push"`.

Tests cover `src/sim/` (engine, parsers, tool simulators, mission goals and bot scripts). There are no UI or E2E tests.

## Architecture

The **simulation engine** is kept strictly separate from the **UI**, as in the RAG Explorer:

- `src/sim/`: pure, deterministic TypeScript with no React imports. Its central type is `World`: every machine (your laptop, teammates' laptops, CI runners), every GitHub repo (with forks, PRs, reviews, secrets and Actions runs), the Docker engine state and the registry.
  - **Command entry point**: `exec(world, machineId, commandLine) → { world, output, events }`. The terminal and the button panel both go through it. Buttons only *type* a command into the terminal; they never mutate state directly, so students always see the command that ran.
  - **World updates are immutable**. Every executed command produces a new snapshot. The sandbox time machine (rewind slider), mission resets and "predict the outcome" quizzes all rely on keeping the old snapshots.
  - **Determinism**: commit hashes, timestamps, runner durations and log lines come from seeded functions of the content plus a world clock. The same inputs always give the same graph and the same hashes, which keeps tests and presenter demos stable.
  - Sub-areas: `git/` (objects, refs, index, reflog, stash, line diff, 3-way merge with conflict markers, command handlers), `github/` (remotes, push/fetch/clone, forks, PRs, reviews, merge methods, branch protection), `tools/` (shell basics, `python`, `pip`, `pytest`, `ruff` simulators that read the simulated files), `ci/` (`ci.yml` subset parser, trigger and paths matching, `needs` DAG, step executors, secrets, logs), `docker/` (Dockerfile parser, layer cache keys, images, containers, volumes, `.dockerignore`, multi-stage, compose, registry), `project/` (the fictional weather-cleaner project files and their known-good and known-buggy variants), `missions/` (mission definitions, goal predicates, scripted teammate bots).
- `src/content/`: explanation text, the command cheat sheet, quizzes and commit-message coaching rules, kept apart from the components that render them.
- `src/ui/`: the overview flow chart, terminal + button panel, commit graph, three-trees view, file explorer + editor (with a conflict resolver), GitHub look-alike (repo, PR conversation / commits / files changed, review), Actions view (job graph + logs), Docker view (layers, images, containers, registry), mission panel, time machine and presenter bar. UI renders `World` snapshots and `events`. It never re-implements engine logic.

### Rules that keep the simulation honest

- **Tool results come from file content, not from mission scripts.** `pytest`, `ruff`, `pip install` and `docker build` evaluate the current simulated files, so a bug introduced in the editor fails locally *and* in CI. How free-form edits are judged is described in `PLAN.md` under "Tool simulation".
- **Error messages imitate the real tools** (wording, hints, exit codes), e.g. a rejected push says to pull first, and a diverged `git pull` without a configured strategy asks you to choose merge, rebase or ff-only. Unsupported commands or flags say so plainly ("not supported in this simulation") and never fail silently.
- **Each mission must be solvable and testable from its start state.** Each mission has a Vitest case that plays a reference command sequence and asserts that every goal predicate becomes true. Bots react to `events`, not to wall-clock time, so the tests stay deterministic.
- `src/sim/types.ts` is the contract between engine and UI. Parallel work splits along it.
