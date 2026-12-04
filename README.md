# MLOps Explorer

An interactive, fully simulated playground for learning git, GitHub (remotes, forks, pull requests, code review), pytest and ruff, GitHub Actions, Docker and a complete CI/CD pipeline. Students type real commands, edit project files and watch the commit graph, pull requests, workflow runs and Docker images react.

Nothing is real: there is no git, Docker, network access or backend. Everything is a small deterministic simulation in the browser, so every effect is reproducible and nothing can break.

## What's inside

- **Overview map**: the whole journey of a change, from the working directory through GitHub and GitHub Actions to Docker Hub. Click a box for how it works, its commands, its missions and a quiz; "Play the journey" animates it end to end.
- **Workspace**: terminal (with a button panel that only *types* commands), commit graph, three-trees view, file explorer and editor, a GitHub look-alike with pull requests and Actions, a Docker view and a registry, plus a 🗺 map that animates every command. A time machine rewinds any step.
- **22 missions in six chapters** (local git, GitHub, quality, GitHub Actions, Docker, CI/CD) with auto-checked goals, hints, a replayable reference solution and "predict the outcome" checkpoint quizzes. A commit coach gives feedback on every commit message (conventional commits).
- **Cheat sheet**: every supported command, Dockerfile instruction and workflow key, with before/after examples computed by the simulation.
- **Presenter mode** (📽 Present): larger type for projectors, a guided tour of the map, and ◀ ▶ (arrow keys or a clicker) to play a mission's solution one narrated step at a time. Panels can be enlarged one at a time.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # simulation tests
npm run build    # static site in dist/
```

Pushing to `main` deploys the site to GitHub Pages (`.github/workflows/deploy.yml`): https://mhoffmann-wbs.github.io/MLOps_Explorer/

## Status

All milestones (M1–M8) are done. `PLAN.md` holds the product decisions, the curriculum, the missions and the milestones; `CLAUDE.md` describes the architecture.
