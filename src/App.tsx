import { lazy, Suspense, useEffect, useState } from 'react'
import { Home } from './ui/pages/Home'
import { Learn } from './ui/pages/Learn'
import { MapPage } from './ui/pages/MapPage'
import { href, ROUTES, useRoute } from './ui/routes'
import './App.css'

// Home, the map and Learn load without the simulation; the workspace (the whole engine) and the cheat sheet load on demand.
const Workspace = lazy(() => import('./ui/workspace/Workspace').then((m) => ({ default: m.Workspace })))
const CheatSheet = lazy(() => import('./ui/cheatsheet/CheatSheet').then((m) => ({ default: m.CheatSheet })))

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
  const presenter = usePresenter()

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href={href('home')}>
          <span className="logo" aria-hidden>
            ⑂
          </span>
          <div>
            <h1>MLOps Explorer</h1>
            <p className="muted">Git, GitHub, CI/CD and Docker, simulated so you can try everything</p>
          </div>
        </a>
        <ul className="legend">
          {LEGEND.map(([cat, label]) => (
            <li key={cat}>
              <span className={`swatch cat-${cat}`} />
              {label}
            </li>
          ))}
        </ul>
        <div className="top-actions">
          <button
            className={'btn' + (presenter.on ? ' active' : '')}
            onClick={presenter.toggle}
            aria-pressed={presenter.on}
            title="Presenter mode: larger type and step-by-step ◀ ▶ (arrow keys)"
          >
            📽 Present
          </button>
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
        <Suspense fallback={<p className="muted page-loading">Loading…</p>}>
          {route.id === 'home' ? (
            <Home />
          ) : route.id === 'map' ? (
            <MapPage key={route.param} present={presenter.on} focus={route.param} />
          ) : route.id === 'learn' ? (
            <Learn key={route.param} chapterId={route.param} present={presenter.on} />
          ) : route.id === 'cheatsheet' ? (
            <CheatSheet docId={route.param} />
          ) : (
            <Workspace missionId={route.param} present={presenter.on} />
          )}
        </Suspense>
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

/** Presenter mode: larger type everywhere, plus ◀ ▶ stepping on the overview and in missions. */
function usePresenter() {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem('mlops-explorer:present') === '1'
    } catch {
      return false
    }
  })
  useEffect(() => {
    document.documentElement.dataset.present = String(on)
    try {
      localStorage.setItem('mlops-explorer:present', on ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  }, [on])
  return { on, toggle: () => setOn((o) => !o) }
}
