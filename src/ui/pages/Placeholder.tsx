import type { RouteId } from '../routes'
import './pages.css'

const UPCOMING: Record<Exclude<RouteId, 'overview'>, { title: string; text: string; milestone: string }> = {
  workspace: {
    title: 'Workspace',
    text: 'Terminal and command buttons, a live commit graph, the three trees (working directory, staging area, repository) and an editor for the project files.',
    milestone: 'M2–M3',
  },
  github: {
    title: 'GitHub',
    text: 'Repositories, forks, pull requests with reviews and line comments, branch protection and secrets.',
    milestone: 'M4',
  },
  actions: {
    title: 'GitHub Actions',
    text: 'Edit ci.yml and watch it run: triggers, a job graph with needs, step logs, and checks on pull requests.',
    milestone: 'M6',
  },
  docker: {
    title: 'Docker',
    text: 'Dockerfile, layers and the build cache, images, containers, volumes, compose and the registry.',
    milestone: 'M7',
  },
  cheatsheet: {
    title: 'Cheat sheet',
    text: 'Every supported command with its flags, a one-line explanation and a small before/after animation.',
    milestone: 'M8',
  },
}

export function Placeholder({ route }: { route: Exclude<RouteId, 'overview'> }) {
  const page = UPCOMING[route]
  return (
    <section className="card placeholder">
      <h2>{page.title}</h2>
      <p className="muted">{page.text}</p>
      <span className="chip">Coming in {page.milestone}</span>
    </section>
  )
}
