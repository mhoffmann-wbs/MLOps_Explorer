import type { RouteId } from '../routes'
import './pages.css'

const UPCOMING: Record<Exclude<RouteId, 'overview' | 'workspace' | 'github' | 'actions'>, { title: string; text: string; milestone: string }> = {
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

export function Placeholder({ route }: { route: Exclude<RouteId, 'overview' | 'workspace' | 'github' | 'actions'> }) {
  const page = UPCOMING[route]
  return (
    <section className="card placeholder">
      <h2>{page.title}</h2>
      <p className="muted">{page.text}</p>
      <span className="chip">Coming in {page.milestone}</span>
    </section>
  )
}
