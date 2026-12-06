import { useMemo, useState } from 'react'
import { MISSION_INDEX } from '../../content/chapters'
import { LEARN } from '../../content/learn'
import { MAP_EDGES, MAP_NODES, nodeById, TOUR } from '../../content/map'
import { quizzesForNode } from '../../content/quizzes'
import { FlowMap } from '../overview/FlowMap'
import { journeyPackets, type Packet } from '../overview/packets'
import { usePresenterKeys } from '../present/keys'
import { Prose } from '../quiz/Prose'
import { QuizCard } from '../quiz/QuizCard'
import { href } from '../routes'
import { loadCompleted } from '../workspace/progress'
import { commandLabel, missionTitle } from './labels'
import './pages.css'

/** The flow chart of the whole journey. `focus` (#/map/<node>) opens that node's inspector, e.g. from the Learn page. */
export function MapPage({ present, focus }: { present: boolean; focus?: string }) {
  const [completed] = useState(loadCompleted)
  const [selected, setSelected] = useState<string | null>(() => (focus && MAP_NODES.some((n) => n.id === focus) ? focus : null))
  const [anim, setAnim] = useState<{ packets: Packet[]; nonce: number }>({ packets: [], nonce: 0 })
  const [tour, setTour] = useState(-1)

  const progress = useMemo(
    () => Object.fromEntries(MAP_NODES.map((n) => [n.id, { done: n.missions.filter((m) => completed.includes(m)).length, total: n.missions.length }])),
    [completed],
  )
  const play = (packets: Packet[]) => setAnim((a) => ({ packets, nonce: a.nonce + 1 }))

  const goTour = (i: number) => {
    const clamped = Math.max(0, Math.min(TOUR.length - 1, i))
    const id = TOUR[clamped]
    setTour(clamped)
    setSelected(id)
    // Arriving packets along the edges into this node, so the audience sees where it comes from.
    const into = MAP_EDGES.filter((e) => e.to === id && (clamped === 0 || TOUR.slice(0, clamped).includes(e.from)))
    play(into.map((e) => ({ edge: e.id, hop: 0, tone: 'neutral' })))
  }
  usePresenterKeys(present, () => goTour(tour - 1), () => goTour(tour + 1))

  const node = selected ? nodeById(selected) : null
  const quizzes = node ? quizzesForNode(node.id) : []
  const chapter = node ? LEARN.find((c) => c.nodes.includes(node.id)) : undefined

  return (
    <div className="overview">
      <p className="intro muted">
        The whole journey of a change, from your editor to Docker Hub. Click any box to see how it works, which commands belong to it and where to
        practise it.
      </p>
      <p className="intro-actions">
        <a className="btn primary" href={href('workspace', MISSION_INDEX[0].id)}>
          Start with the first mission
        </a>
        <a className="btn" href={href('learn')}>
          Read the chapters
        </a>
        <button className="btn" onClick={() => play(journeyPackets())}>
          ▶ Play the journey
        </button>
      </p>

      {present && (
        <div className="tour-bar card">
          <button className="btn" onClick={() => goTour(tour - 1)} disabled={tour <= 0} aria-label="Previous stop">
            ◀
          </button>
          <div className="tour-text" aria-live="polite">
            {tour < 0 ? (
              <span className="muted">Guided tour: press ▶ or the → key to follow a change from your editor to Docker Hub.</span>
            ) : (
              <>
                <span className="tour-step">
                  {tour + 1}/{TOUR.length} · {nodeById(TOUR[tour]).label}
                </span>
                <span className="tour-say">
                  <Prose text={nodeById(TOUR[tour]).tour} />
                </span>
              </>
            )}
          </div>
          <button className="btn primary" onClick={() => goTour(tour + 1)} disabled={tour >= TOUR.length - 1} aria-label="Next stop">
            ▶
          </button>
        </div>
      )}

      <div className={'overview-grid' + (node ? ' with-inspector' : '')}>
        <section className="card map-card">
          <FlowMap packets={anim.packets} nonce={anim.nonce} selected={selected} onSelect={(id) => setSelected(id === selected ? null : id)} progress={progress} />
        </section>

        {node && (
          <aside className={`card inspector cat-${node.category}`} aria-label={`${node.label}: how it works`}>
            <div className="inspector-head">
              <h2>{node.label}</h2>
              <button className="btn small" onClick={() => setSelected(null)} aria-label="Close">
                ✕
              </button>
            </div>
            <h3 className="section-title">How it works</h3>
            {node.text.map((p, i) => (
              <p key={i}>
                <Prose text={p} />
              </p>
            ))}
            {chapter && (
              <p>
                <a className="inspector-learn" href={href('learn', chapter.id)}>
                  📖 Read the full chapter →
                </a>
              </p>
            )}
            <h3 className="section-title">Commands</h3>
            <p className="inspector-commands">
              {node.commands.map((c) => (
                <a key={c} className="chip mission-link" href={href('cheatsheet', c)}>
                  {commandLabel(c)}
                </a>
              ))}
            </p>
            <h3 className="section-title">Try it</h3>
            <ul className="inspector-missions">
              {node.missions.map((id) => (
                <li key={id}>
                  <a href={href('workspace', id)} className={completed.includes(id) ? 'done' : ''}>
                    {completed.includes(id) ? '✓ ' : ''}
                    {missionTitle(id)} →
                  </a>
                </li>
              ))}
              <li>
                <a href={href('workspace')}>🧪 Free sandbox →</a>
              </li>
            </ul>
            {quizzes.length > 0 && (
              <>
                <h3 className="section-title">Check yourself</h3>
                {quizzes.map((q) => (
                  <QuizCard key={q.id} quiz={q} />
                ))}
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}
