import { CHAPTERS } from '../../content/chapters'
import { MISSIONS } from '../../sim/missions'
import { href } from '../routes'
import './pages.css'

// Until the end-to-end flow chart lands (M8), the overview lists the chapters in course order.
export function Overview() {
  return (
    <div className="overview">
      <p className="intro muted">
        Learn git, GitHub, testing, GitHub Actions, Docker and CI/CD by doing it. Everything here is simulated in your browser, so
        nothing you try can break a real repository.
      </p>
      <p className="intro-actions">
        <a className="btn primary" href={href('workspace', MISSIONS[0].id)}>
          Start with the first mission
        </a>
        <a className="btn" href={href('workspace')}>
          Open the sandbox
        </a>
      </p>
      <ol className="chapters">
        {CHAPTERS.map((c, i) => (
          <li key={c.id} className={`card chapter cat-${c.category}`}>
            <span className="chapter-num">{i + 1}</span>
            <div>
              <h2>{c.title}</h2>
              <p className="muted">{c.summary}</p>
              <ul className="missions">
                {c.missions.map((title) => {
                  const mission = MISSIONS.find((m) => m.chapter === c.id && title.startsWith(m.title))
                  return (
                    <li key={title}>
                      {mission ? (
                        <a className="chip mission-link" href={href('workspace', mission.id)}>
                          {title} →
                        </a>
                      ) : (
                        <span className="chip" title="Coming soon">
                          {title}
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}
