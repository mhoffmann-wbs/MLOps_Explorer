import { useEffect, useState } from 'react'
import { Overview } from './ui/pages/Overview'
import { Placeholder } from './ui/pages/Placeholder'
import { Workspace } from './ui/workspace/Workspace'
import { ROUTES, useRoute } from './ui/routes'
import './App.css'

const LEGEND = [
  ['local', 'Your laptop'],
  ['github', 'GitHub'],
  ['ci', 'GitHub Actions'],
  ['docker', 'Docker'],
  ['registry', 'Docker Hub'],
] as const

export default function App() {
  const [route, go] = useRoute()
  const theme = useTheme()

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden>
            ⑂
          </span>
          <div>
            <h1>MLOps Explorer</h1>
            <p className="muted">Git, GitHub, CI/CD and Docker, simulated so you can try everything</p>
          </div>
        </div>
        <ul className="legend">
          {LEGEND.map(([cat, label]) => (
            <li key={cat}>
              <span className={`swatch cat-${cat}`} />
              {label}
            </li>
          ))}
        </ul>
        <div className="top-actions">
          <button className="btn" onClick={theme.toggle} aria-label="Toggle dark mode">
            {theme.dark ? '☀︎' : '☾'}
          </button>
        </div>
      </header>

      <nav className="tabs" aria-label="Sections">
        {ROUTES.map((r) => (
          <button
            key={r.id}
            className={'tab' + (route.id === r.id ? ' active' : '')}
            aria-current={route.id === r.id ? 'page' : undefined}
            onClick={() => go(r.id)}
          >
            {r.label}
          </button>
        ))}
      </nav>

      <main className="page">
        {route.id === 'overview' ? (
          <Overview />
        ) : route.id === 'workspace' || route.id === 'github' || route.id === 'actions' || route.id === 'docker' ? (
          // GitHub lives inside the workspace, next to the terminal; the tab opens that view.
          <Workspace key={route.id} missionId={route.param} initialView={route.id === 'workspace' ? 'laptop' : route.id} />
        ) : (
          <Placeholder route={route.id as Exclude<typeof route.id, 'overview' | 'workspace' | 'github' | 'actions' | 'docker'>} />
        )}
      </main>
    </div>
  )
}

function useTheme() {
  const [dark, setDark] = useState(() => {
    try {
      const saved = localStorage.getItem('theme')
      if (saved) return saved === 'dark'
    } catch {
      /* storage unavailable */
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  })
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    try {
      localStorage.setItem('theme', dark ? 'dark' : 'light')
    } catch {
      /* storage unavailable */
    }
  }, [dark])
  return { dark, toggle: () => setDark((d) => !d) }
}
