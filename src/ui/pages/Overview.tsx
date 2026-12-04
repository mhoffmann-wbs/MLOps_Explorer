import { CHAPTERS } from '../../content/chapters'
import './pages.css'

// Until the end-to-end flow chart lands (M8), the overview lists the chapters in course order.
export function Overview() {
  return (
    <div className="overview">
      <p className="intro muted">
        Learn git, GitHub, testing, GitHub Actions, Docker and CI/CD by doing it. Everything here is simulated in your browser, so
        nothing you try can break a real repository.
      </p>
      <ol className="chapters">
        {CHAPTERS.map((c, i) => (
          <li key={c.id} className={`card chapter cat-${c.category}`}>
            <span className="chapter-num">{i + 1}</span>
            <div>
              <h2>{c.title}</h2>
              <p className="muted">{c.summary}</p>
              <ul className="missions">
                {c.missions.map((m) => (
                  <li key={m} className="chip">
                    {m}
                  </li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}
