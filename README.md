# MLOps Explorer

An interactive, fully simulated playground for learning git, GitHub (remotes, forks, pull requests, code review), pytest and ruff, GitHub Actions, Docker and a complete CI/CD pipeline. Students type real commands, edit project files and watch the commit graph, pull requests, workflow runs and Docker images react.

Nothing is real: there is no git, Docker, network access or backend. Everything is a small deterministic simulation in the browser, so every effect is reproducible and nothing can break.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # simulation tests
npm run build    # static site in dist/
```

Pushing to `main` deploys the site to GitHub Pages (`.github/workflows/deploy.yml`).

## Status

Work in progress. See `PLAN.md` for the scope, the curriculum, the missions and the milestones.
