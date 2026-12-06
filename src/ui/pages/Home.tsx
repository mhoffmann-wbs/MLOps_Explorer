import { useState } from 'react'
import { CHAPTERS, MISSION_INDEX } from '../../content/chapters'
import { href, type RouteId } from '../routes'
import { loadCompleted } from '../workspace/progress'
import { nextMission } from './labels'
import './pages.css'

const SECTIONS: { id: RouteId; icon: string; title: string; text: string }[] = [
  { id: 'map', icon: '🗺', title: 'Map', text: 'The whole journey of a change on one animated chart. Click a box for a short explanation of that step.' },
  { id: 'learn', icon: '📖', title: 'Learn', text: 'Six chapters that explain git, GitHub, testing, Actions, Docker and CI/CD in full, with examples.' },
  { id: 'workspace', icon: '🎯', title: 'Missions', text: 'Hands-on tasks with a terminal, a commit graph, GitHub and Docker, checked as you go. Or play freely in the sandbox.' },
  { id: 'cheatsheet', icon: '⌨', title: 'Cheat sheet', text: 'Every command the simulation knows, with its flags and a before-and-after example.' },
]

export function Home() {
  const [completed] = useState(loadCompleted)
  const next = nextMission(completed)
  const started = completed.length > 0
  const allDone = completed.length >= MISSION_INDEX.length

  return (
    <div className="home">
      <section className="hero">
        <h2>From your laptop to production, one command at a time</h2>
        <p>
          Learn git, GitHub, pull requests, testing, GitHub Actions, Docker and a full CI/CD pipeline by doing it. Everything runs as a simulation in
          your browser, so nothing you try can break a real repository, and nothing needs installing.
        </p>
        <p className="intro-actions">
          <a className="btn primary" href={href('workspace', next.id)}>
            {allDone ? 'Replay the first mission' : started ? `Continue: ${next.title}` : 'Start with the first mission'} →
          </a>
          <a className="btn" href={href('learn')}>
            Read first
          </a>
          <a className="btn" href={href('workspace')}>
            Open the sandbox
          </a>
        </p>
        {started && (
          <p className="muted home-progress">
            {completed.length} of {MISSION_INDEX.length} missions solved
          </p>
        )}
      </section>

      <ul className="home-sections">
        {SECTIONS.map((s) => (
          <li key={s.id}>
            <a className="card home-section" href={href(s.id)}>
              <span className="home-icon" aria-hidden>
                {s.icon}
              </span>
              <strong>{s.title}</strong>
              <span className="muted">{s.text}</span>
            </a>
          </li>
        ))}
      </ul>

      <h2 className="overview-h2">The course</h2>
      <ol className="chapters">
        {CHAPTERS.map((c, i) => {
          const missions = c.missions
          const done = missions.filter((m) => completed.includes(m.id)).length
          return (
            <li key={c.id} className={`card chapter cat-${c.category}`}>
              <span className="chapter-num">{done === missions.length && done ? '✓' : i + 1}</span>
              <div>
                <h2>{c.title}</h2>
                <p className="muted">{c.summary}</p>
                <div className="chapter-progress" role="progressbar" aria-valuemin={0} aria-valuemax={missions.length} aria-valuenow={done} aria-label={`${c.title} progress`}>
                  <span style={{ width: `${missions.length ? (done / missions.length) * 100 : 0}%` }} />
                </div>
                <p className="chapter-read">
                  <a href={href('learn', c.id)}>📖 Read the chapter</a>
                </p>
                <ul className="missions">
                  {missions.map((m) => (
                    <li key={m.id}>
                      <a className={'chip mission-link' + (completed.includes(m.id) ? ' done' : '')} href={href('workspace', m.id)}>
                        {completed.includes(m.id) ? '✓ ' : ''}
                        {m.title} →
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
