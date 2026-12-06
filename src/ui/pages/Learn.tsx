import { useEffect, useRef, useState } from 'react'
import { CHAPTERS } from '../../content/chapters'
import { LEARN, type LearnBlock } from '../../content/learn'
import { nodeById } from '../../content/map'
import { quizzesForNode } from '../../content/quizzes'
import { usePresenterKeys } from '../present/keys'
import { Prose } from '../quiz/Prose'
import { QuizCard } from '../quiz/QuizCard'
import { href } from '../routes'
import { loadCompleted } from '../workspace/progress'
import { commandLabel } from './labels'
import './pages.css'

/** Long-form chapters (#/learn/<chapter>). In presenter mode ◀ ▶ walk through the sections and on into the next chapter. */
export function Learn({ chapterId, present }: { chapterId?: string; present: boolean }) {
  const [completed] = useState(loadCompleted)
  const index = Math.max(0, LEARN.findIndex((c) => c.id === chapterId))
  const chapter = LEARN[index]
  const info = CHAPTERS.find((c) => c.id === chapter.id)!
  const [active, setActive] = useState(-1)
  const sectionRefs = useRef<(HTMLElement | null)[]>([])
  const quizzes = [...new Map(chapter.nodes.flatMap(quizzesForNode).map((q) => [q.id, q])).values()]

  // App keys this page by chapter, so the state starts fresh on each one; only the scroll position needs resetting.
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [])

  const show = (i: number) => {
    setActive(i)
    sectionRefs.current[i]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  usePresenterKeys(
    present,
    () => (active > 0 ? show(active - 1) : index > 0 && (window.location.hash = href('learn', LEARN[index - 1].id))),
    () => (active < chapter.sections.length - 1 ? show(active + 1) : index < LEARN.length - 1 && (window.location.hash = href('learn', LEARN[index + 1].id))),
  )

  const prev = LEARN[index - 1]
  const next = LEARN[index + 1]
  const title = (id: string) => CHAPTERS.find((c) => c.id === id)!.title

  return (
    <div className="learn">
      <nav className="learn-toc card" aria-label="Chapters">
        <ol>
          {LEARN.map((c, i) => (
            <li key={c.id} className={c.id === chapter.id ? 'current' : ''}>
              <a href={href('learn', c.id)} aria-current={c.id === chapter.id ? 'page' : undefined}>
                <span className={`toc-num cat-${CHAPTERS.find((x) => x.id === c.id)!.category}`}>{i + 1}</span>
                {title(c.id)}
              </a>
              {c.id === chapter.id && (
                <ul>
                  {c.sections.map((s, j) => (
                    <li key={s.id}>
                      <button className={'link' + (j === active ? ' active' : '')} onClick={() => show(j)}>
                        {s.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </nav>

      <article className={`learn-article cat-${info.category}`}>
        <header className="learn-head">
          <p className="section-title">
            Chapter {index + 1} of {LEARN.length}
          </p>
          <h2>{info.title}</h2>
          <p className="learn-lead">
            <Prose text={chapter.lead} />
          </p>
          {present && <p className="muted">Presenter: ▶ or → steps through the sections.</p>}
        </header>

        {chapter.sections.map((s, i) => (
          <section
            key={s.id}
            ref={(el) => {
              sectionRefs.current[i] = el
            }}
            className={'learn-section' + (present && i === active ? ' active' : '')}
          >
            <h3>{s.title}</h3>
            {s.body.map((b, j) => (
              <Block key={j} block={b} />
            ))}
          </section>
        ))}

        <section className="learn-section learn-practice card">
          <h3>Practise it</h3>
          <ul className="missions">
            {info.missions.map((m) => (
              <li key={m.id}>
                <a className={'chip mission-link' + (completed.includes(m.id) ? ' done' : '')} href={href('workspace', m.id)}>
                  {completed.includes(m.id) ? '✓ ' : ''}
                  {m.title} →
                </a>
              </li>
            ))}
          </ul>
          <h4 className="section-title">On the map</h4>
          <p className="inspector-commands">
            {chapter.nodes.map((n) => (
              <a key={n} className="chip mission-link" href={href('map', n)}>
                {nodeById(n).label}
              </a>
            ))}
          </p>
          <h4 className="section-title">Key commands</h4>
          <p className="inspector-commands">
            {chapter.commands.map((c) => (
              <a key={c} className="chip mission-link" href={href('cheatsheet', c)}>
                {commandLabel(c)}
              </a>
            ))}
          </p>
        </section>

        {quizzes.length > 0 && (
          <section className="learn-section">
            <h3>Check yourself</h3>
            {quizzes.map((q) => (
              <QuizCard key={q.id} quiz={q} />
            ))}
          </section>
        )}

        <nav className="learn-pager" aria-label="Previous and next chapter">
          {prev ? (
            <a className="btn" href={href('learn', prev.id)}>
              ← {title(prev.id)}
            </a>
          ) : (
            <span />
          )}
          {next && (
            <a className="btn primary" href={href('learn', next.id)}>
              {title(next.id)} →
            </a>
          )}
        </nav>
      </article>
    </div>
  )
}

function Block({ block }: { block: LearnBlock }) {
  if (typeof block === 'string')
    return (
      <p>
        <Prose text={block} />
      </p>
    )
  if ('list' in block)
    return (
      <ul>
        {block.list.map((item) => (
          <li key={item}>
            <Prose text={item} />
          </li>
        ))}
      </ul>
    )
  if ('code' in block)
    return (
      <figure className="learn-code">
        {block.caption && <figcaption>{block.caption}</figcaption>}
        <pre>
          <code>{block.code}</code>
        </pre>
      </figure>
    )
  return (
    <p className="learn-tip">
      <strong>Watch out: </strong>
      <Prose text={block.tip} />
    </p>
  )
}
